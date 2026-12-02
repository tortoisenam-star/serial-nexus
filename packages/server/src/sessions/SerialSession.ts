import { EventEmitter } from 'node:events';
import {
  appendChecksum,
  bytesToAsciiPrintable,
  bytesToHex,
  extractBits16,
  hexToBytes,
  readNumericValue,
  type ChecksumAlgo,
  type DecodedPacket,
  type FramingConfig,
  type MacroCommand,
  type ModemSignals,
  type NumericDataType,
  type ObservedRequestContext,
  type PacketOrigin,
  type PacketRecord,
  type PollBlock,
  type RegisterMapEntry,
  type SerialConfig,
  type SerialSessionSnapshot,
  type SessionMetrics,
  type SessionMode,
  type SlaveResponderConfig,
  type SlaveStateAccessor,
  type TriggerAlertEvent,
  type TriggerRule,
  type WatchItemState,
} from '@serial-nexus/shared';
import type { PluginRegistry } from '../protocols/PluginRegistry.js';
import { StreamFramer } from '../protocols/StreamFramer.js';
import type { TransportManager } from '../serial/TransportManager.js';
import type { SerialTransport } from '../serial/TransportTypes.js';

interface TxQueueItem {
  bytes: Uint8Array;
  expectResponse: boolean;
  timeoutMs: number;
  pollBlockId?: string;
  resolve: (res: { sentAtMs: number; responsePacket?: PacketRecord; timedOut: boolean }) => void;
  reject: (err: Error) => void;
}

const MAX_RING_PACKETS = 5000;

export class SerialSession extends EventEmitter {
  public id: string;
  public label: string;
  public color: string;
  public mode: SessionMode;
  public protocolId: string;
  public serialConfig: SerialConfig;
  public framingOverride?: FramingConfig;
  public packetTimeoutMs?: number;
  public responseTimeoutMs: number;
  public interPollDelayMs: number;
  public pollBlocks: PollBlock[];
  public registerMap: RegisterMapEntry[];
  public macros: MacroCommand[];
  public triggers: TriggerRule[];
  public slaveConfig: SlaveResponderConfig;
  public modemSignals: ModemSignals = { cts: false, dsr: false, dcd: false, ring: false };
  public recordingId: string | null = null;
  public lastError?: string;
  public reconnecting = false;

  private transport: SerialTransport | null = null;
  private framer: StreamFramer;
  private ringBuffer: PacketRecord[] = [];
  private watchMap = new Map<string, WatchItemState>();
  private rawRegCache = new Map<string, number>(); // key: `${slaveId}:${regType}:${addr}`
  private lastObservedReqBySlave = new Map<number, ObservedRequestContext>();
  private seq = 0;
  private lastPacketTs = 0;
  private lastRequestTs = 0;
  private lastTxBytes?: Uint8Array;
  private lastTxDecoded?: DecodedPacket;

  private metrics: SessionMetrics = {
    txPackets: 0,
    rxPackets: 0,
    txBytes: 0,
    rxBytes: 0,
    crcErrors: 0,
    timeouts: 0,
    avgRttMs: 0,
    maxRttMs: 0,
    bytesPerSec: 0,
  };
  private rttSamples: number[] = [];
  private recentByteWindow: Array<{ ts: number; bytes: number }> = [];

  private txQueue: TxQueueItem[] = [];
  private txBusy = false;
  private pendingTxWaiter: {
    item: TxQueueItem;
    sentAtMs: number;
    timer: NodeJS.Timeout;
    done: () => void;
  } | null = null;

  private pollTimers = new Map<string, NodeJS.Timeout>();
  private slaveGenTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private slaveSimStartMs = Date.now();
  private intentionalClose = false;

  constructor(
    snapshot: SerialSessionSnapshot,
    private readonly transportMgr: TransportManager,
    private readonly registry: PluginRegistry
  ) {
    super();
    this.id = snapshot.id;
    this.label = snapshot.label;
    this.color = snapshot.color;
    this.mode = snapshot.mode;
    this.protocolId = snapshot.protocolId;
    this.serialConfig = { ...snapshot.serialConfig };
    this.framingOverride = snapshot.framingOverride;
    this.packetTimeoutMs =
      snapshot.packetTimeoutMs !== null &&
      snapshot.packetTimeoutMs !== undefined &&
      Number.isFinite(snapshot.packetTimeoutMs) &&
      snapshot.packetTimeoutMs > 0
        ? Math.max(1, Math.round(snapshot.packetTimeoutMs))
        : undefined;
    this.responseTimeoutMs = snapshot.responseTimeoutMs ?? 450;
    this.interPollDelayMs = snapshot.interPollDelayMs ?? 30;
    this.pollBlocks = structuredClone(snapshot.pollBlocks ?? []);
    this.registerMap = structuredClone(snapshot.registerMap ?? []);
    this.macros = structuredClone(snapshot.macros ?? []);
    this.triggers = structuredClone(snapshot.triggers ?? []);
    this.slaveConfig = structuredClone(
      snapshot.slaveConfig ?? {
        enabled: false,
        slaveId: 1,
        responseDelayMs: 10,
        faultInjection: { dropNextCount: 0, dropRatePercent: 0, corruptCrc: false },
        registers: { 0: 600, 1: 585, 2: 540, 3: 120 },
        coils: {},
        generators: [],
      }
    );

    this.framer = new StreamFramer(
      this.getEffectiveFraming(),
      this.serialConfig.baudRate,
      (frame, ts) => this.handleIncomingFrame(frame, ts),
      this.packetTimeoutMs
    );
  }

  get isOpen(): boolean {
    return this.transport?.isOpen ?? false;
  }

  getEffectiveFraming(): FramingConfig {
    if (this.framingOverride) return this.framingOverride;
    return this.registry.getPlugin(this.protocolId).framing;
  }

  refreshProtocolFraming(): void {
    this.framer.updateConfig(
      this.getEffectiveFraming(),
      this.serialConfig.baudRate,
      this.packetTimeoutMs
    );
  }

  toSnapshot(): SerialSessionSnapshot {
    this.updateBytesPerSec();
    return {
      id: this.id,
      label: this.label,
      color: this.color,
      mode: this.mode,
      protocolId: this.protocolId,
      connected: this.isOpen,
      reconnecting: this.reconnecting,
      recordingId: this.recordingId,
      serialConfig: { ...this.serialConfig },
      modemSignals: { ...this.modemSignals },
      framingOverride: this.framingOverride,
      packetTimeoutMs: this.packetTimeoutMs,
      responseTimeoutMs: this.responseTimeoutMs,
      interPollDelayMs: this.interPollDelayMs,
      pollBlocks: structuredClone(this.pollBlocks),
      registerMap: structuredClone(this.registerMap),
      macros: structuredClone(this.macros),
      triggers: structuredClone(this.triggers),
      slaveConfig: structuredClone(this.slaveConfig),
      metrics: { ...this.metrics },
      lastError: this.lastError,
    };
  }

  async open(): Promise<void> {
    if (this.isOpen) return;
    this.intentionalClose = false;
    this.reconnecting = false;
    this.lastError = undefined;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const t = this.transportMgr.createTransport(this.serialConfig);
    t.setSimulationMode?.({ mode: this.mode });

    t.on('data', (chunk: Uint8Array) => {
      this.metrics.rxBytes += chunk.length;
      this.recentByteWindow.push({ ts: Date.now(), bytes: chunk.length });
      this.framer.push(chunk, Date.now());
    });

    t.on('signals', (signals: ModemSignals) => {
      this.modemSignals = signals;
      this.emit('sessionUpdate', this.toSnapshot());
    });

    t.on('error', (err: Error) => {
      this.lastError = err.message;
      this.emit('sessionUpdate', this.toSnapshot());
    });

    t.on('close', (unexpected: boolean, reason?: string) => {
      this.stopPollers();
      this.stopSlaveGenerators();
      this.transport = null;
      if (unexpected && !this.intentionalClose && this.serialConfig.autoReconnect) {
        this.reconnecting = true;
        this.lastError = reason ?? 'Port disconnected, reconnecting...';
        this.scheduleReconnect();
      }
      this.emit('sessionUpdate', this.toSnapshot());
    });

    try {
      await t.open();
      this.transport = t;
      this.modemSignals = await t.getSignals();
      this.refreshProtocolFraming();
      this.startPollers();
      this.startSlaveGenerators();
      this.emit('sessionUpdate', this.toSnapshot());
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.emit('sessionUpdate', this.toSnapshot());
      throw err;
    }
  }

  async close(): Promise<void> {
    this.intentionalClose = true;
    this.reconnecting = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopPollers();
    this.stopSlaveGenerators();
    if (this.pendingTxWaiter) {
      clearTimeout(this.pendingTxWaiter.timer);
      const waiter = this.pendingTxWaiter;
      this.pendingTxWaiter = null;
      waiter.item.resolve({ sentAtMs: waiter.sentAtMs, timedOut: true });
      waiter.done();
    }
    this.txQueue = [];
    this.txBusy = false;
    this.framer.dispose();
    if (this.transport) {
      await this.transport.close();
      this.transport = null;
    }
    this.emit('sessionUpdate', this.toSnapshot());
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.intentionalClose) return;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (this.intentionalClose || this.isOpen) return;
      try {
        await this.open();
      } catch {
        if (!this.intentionalClose && this.serialConfig.autoReconnect) {
          this.scheduleReconnect();
        }
      }
    }, 1500);
  }

  async updateConfig(patch: Partial<SerialSessionSnapshot>): Promise<SerialSessionSnapshot> {
    const wasOpen = this.isOpen;
    const portChanged =
      patch.serialConfig &&
      (patch.serialConfig.portPath !== this.serialConfig.portPath ||
        patch.serialConfig.baudRate !== this.serialConfig.baudRate ||
        patch.serialConfig.dataBits !== this.serialConfig.dataBits ||
        patch.serialConfig.stopBits !== this.serialConfig.stopBits ||
        patch.serialConfig.parity !== this.serialConfig.parity);

    if (patch.label !== undefined) this.label = patch.label;
    if (patch.color !== undefined) this.color = patch.color;
    if (patch.mode !== undefined) {
      this.mode = patch.mode;
      this.transport?.setSimulationMode?.({ mode: this.mode });
    }
    if (patch.protocolId !== undefined) this.protocolId = patch.protocolId;
    if (patch.framingOverride !== undefined) this.framingOverride = patch.framingOverride;
    if (patch.packetTimeoutMs !== undefined) {
      this.packetTimeoutMs =
        patch.packetTimeoutMs !== null &&
        Number.isFinite(patch.packetTimeoutMs) &&
        patch.packetTimeoutMs > 0
          ? Math.max(1, Math.round(patch.packetTimeoutMs))
          : undefined;
    }
    if (patch.responseTimeoutMs !== undefined) this.responseTimeoutMs = patch.responseTimeoutMs;
    if (patch.interPollDelayMs !== undefined) this.interPollDelayMs = patch.interPollDelayMs;
    if (patch.serialConfig !== undefined) {
      this.serialConfig = { ...this.serialConfig, ...patch.serialConfig };
    }
    if (patch.pollBlocks !== undefined) this.pollBlocks = structuredClone(patch.pollBlocks);
    if (patch.registerMap !== undefined) {
      this.registerMap = structuredClone(patch.registerMap);
      this.recomputeMappedWatches();
    }
    if (patch.macros !== undefined) this.macros = structuredClone(patch.macros);
    if (patch.triggers !== undefined) this.triggers = structuredClone(patch.triggers);
    if (patch.slaveConfig !== undefined) {
      this.slaveConfig = structuredClone(patch.slaveConfig);
      if (this.isOpen) this.startSlaveGenerators();
    }

    this.refreshProtocolFraming();

    if (wasOpen && portChanged) {
      await this.close();
      await this.open();
    } else if (this.isOpen) {
      this.startPollers();
    }

    const snap = this.toSnapshot();
    this.emit('sessionUpdate', snap);
    return snap;
  }

  async setModemSignals(signals: { rts?: boolean; dtr?: boolean }): Promise<ModemSignals> {
    if (signals.rts !== undefined) this.serialConfig.rts = signals.rts;
    if (signals.dtr !== undefined) this.serialConfig.dtr = signals.dtr;
    if (this.transport) {
      await this.transport.setSignals(signals);
      this.modemSignals = await this.transport.getSignals();
    }
    this.emit('sessionUpdate', this.toSnapshot());
    return this.modemSignals;
  }

  // ===== TX / Poller Queue =====

  sendRaw(
    bytes: Uint8Array,
    opts?: { expectResponse?: boolean; timeoutMs?: number; pollBlockId?: string }
  ): Promise<{ sentAtMs: number; responsePacket?: PacketRecord; timedOut: boolean }> {
    if (!this.isOpen) {
      return Promise.reject(new Error(`Session "${this.label}" (${this.serialConfig.portPath}) is not open`));
    }
    return new Promise((resolve, reject) => {
      this.txQueue.push({
        bytes,
        expectResponse: opts?.expectResponse ?? false,
        timeoutMs: opts?.timeoutMs ?? this.responseTimeoutMs,
        pollBlockId: opts?.pollBlockId,
        resolve,
        reject,
      });
      void this.pumpTxQueue();
    });
  }

  async sendFromInput(opts: {
    mode: 'hex' | 'ascii';
    payload: string;
    appendChecksum?: ChecksumAlgo;
    appendCrlf?: boolean;
    expectResponse?: boolean;
  }): Promise<{ sentAtMs: number; responsePacket?: PacketRecord; timedOut: boolean; rawHex: string }> {
    let bytes: Uint8Array;
    if (opts.mode === 'hex') {
      bytes = hexToBytes(opts.payload);
    } else {
      const txt = opts.appendCrlf && !opts.payload.endsWith('\n') ? `${opts.payload}\r\n` : opts.payload;
      bytes = Buffer.from(txt, 'utf8');
    }
    if (opts.appendChecksum && opts.appendChecksum !== 'none') {
      bytes = appendChecksum(opts.appendChecksum, bytes);
    }
    const res = await this.sendRaw(bytes, { expectResponse: opts.expectResponse ?? false });
    return { ...res, rawHex: bytesToHex(bytes) };
  }

  private async pumpTxQueue(): Promise<void> {
    if (this.txBusy || this.txQueue.length === 0) return;
    if (!this.transport || !this.transport.isOpen) return;

    this.txBusy = true;
    const item = this.txQueue.shift()!;
    const sentAtMs = Date.now();

    try {
      const decodedTx = this.decodeFrame(item.bytes, 'LOCAL_TX', sentAtMs);
      this.lastTxBytes = item.bytes;
      this.lastTxDecoded = decodedTx;
      this.lastRequestTs = sentAtMs;

      this.recordPacket(item.bytes, 'LOCAL_TX', sentAtMs, decodedTx);

      this.metrics.txPackets++;
      this.metrics.txBytes += item.bytes.length;
      this.recentByteWindow.push({ ts: sentAtMs, bytes: item.bytes.length });

      if (item.pollBlockId) {
        const blk = this.pollBlocks.find((b) => b.id === item.pollBlockId);
        if (blk) blk.txCount++;
      }

      if (item.expectResponse) {
        await new Promise<void>((resWait) => {
          const timer = setTimeout(() => {
            if (this.pendingTxWaiter?.item === item) {
              this.pendingTxWaiter = null;
              this.metrics.timeouts++;
              if (item.pollBlockId) {
                const blk = this.pollBlocks.find((b) => b.id === item.pollBlockId);
                if (blk) {
                  blk.timeoutCount++;
                  blk.lastError = 'Response timeout';
                }
              }
              this.evaluateTriggersOnTimeout(sentAtMs);
              item.resolve({ sentAtMs, timedOut: true });
              resWait();
            }
          }, item.timeoutMs);

          this.pendingTxWaiter = { item, sentAtMs, timer, done: resWait };
          void this.transport!.write(item.bytes).catch((err) => {
            clearTimeout(timer);
            if (this.pendingTxWaiter?.item === item) {
              this.pendingTxWaiter = null;
              item.reject(err instanceof Error ? err : new Error(String(err)));
              resWait();
            }
          });
        });
      } else {
        await this.transport.write(item.bytes);
        item.resolve({ sentAtMs, timedOut: false });
      }
    } catch (err) {
      item.reject(err instanceof Error ? err : new Error(String(err)));
    } finally {
      if (this.interPollDelayMs > 0) {
        await new Promise((r) => setTimeout(r, this.interPollDelayMs));
      }
      this.txBusy = false;
      if (this.txQueue.length > 0 && this.isOpen) {
        void this.pumpTxQueue();
      }
    }
  }

  private startPollers(): void {
    this.stopPollers();
    if (!this.isOpen || this.mode !== 'poller') return;

    for (const block of this.pollBlocks) {
      if (!block.enabled) continue;
      const runPoll = () => {
        if (!this.isOpen || this.mode !== 'poller') return;
        // Avoid backing up TX queue if previous poll for same block is still queued
        if (this.txQueue.some((q) => q.pollBlockId === block.id)) return;
        try {
          let bytes: Uint8Array;
          if (block.customHexPayload && block.customHexPayload.trim()) {
            bytes = hexToBytes(block.customHexPayload);
          } else {
            const plugin = this.registry.getPlugin(block.protocolId || this.protocolId);
            if (!plugin.encode) return;
            bytes = plugin.encode(
              {
                action: 'modbus_read',
                slaveId: block.slaveId,
                functionCode: block.functionCode,
                startAddress: block.startAddress,
                quantity: block.quantity,
              },
              { sessionId: this.id, registerMap: this.registerMap }
            );
          }
          void this.sendRaw(bytes, {
            expectResponse: true,
            timeoutMs: this.responseTimeoutMs,
            pollBlockId: block.id,
          }).catch(() => {});
        } catch (err) {
          block.lastError = err instanceof Error ? err.message : String(err);
        }
      };

      // Fire first poll promptly
      setTimeout(runPoll, 40);
      const timer = setInterval(runPoll, Math.max(50, block.intervalMs));
      this.pollTimers.set(block.id, timer);
    }
  }

  private stopPollers(): void {
    for (const t of this.pollTimers.values()) clearInterval(t);
    this.pollTimers.clear();
  }

  // ===== Slave HIL Signal Generators & Auto-Responder =====

  private startSlaveGenerators(): void {
    this.stopSlaveGenerators();
    if (!this.isOpen || !this.slaveConfig.enabled) return;
    this.slaveSimStartMs = Date.now();
    this.slaveGenTimer = setInterval(() => {
      if (!this.slaveConfig.enabled) return;
      const elapsed = Date.now() - this.slaveSimStartMs;
      for (const gen of this.slaveConfig.generators) {
        if (!gen.enabled || gen.mode === 'static') continue;
        const period = Math.max(200, gen.stepOrPeriodMs);
        const phase = (elapsed % period) / period;
        let val = gen.min;
        if (gen.mode === 'ramp') {
          val = Math.round(gen.min + (gen.max - gen.min) * phase);
        } else if (gen.mode === 'sine') {
          const s = (Math.sin(phase * Math.PI * 2) + 1) / 2;
          val = Math.round(gen.min + (gen.max - gen.min) * s);
        } else if (gen.mode === 'toggle') {
          val = phase < 0.5 ? gen.min : gen.max;
        }
        this.slaveConfig.registers[gen.address] = val & 0xffff;
      }
    }, 100);
  }

  private stopSlaveGenerators(): void {
    if (this.slaveGenTimer) {
      clearInterval(this.slaveGenTimer);
      this.slaveGenTimer = null;
    }
  }

  private createSlaveAccessor(): SlaveStateAccessor {
    return {
      getRegister: (_type, address) => this.slaveConfig.registers[address] ?? 0,
      setRegister: (_type, address, value) => {
        this.slaveConfig.registers[address] = value & 0xffff;
        this.emit('sessionUpdate', this.toSnapshot());
      },
      getCoil: (_type, address) => Boolean(this.slaveConfig.coils[address]),
      setCoil: (_type, address, value) => {
        this.slaveConfig.coils[address] = value;
        this.emit('sessionUpdate', this.toSnapshot());
      },
    };
  }

  // ===== Incoming Frame Processing =====

  private handleIncomingFrame(raw: Uint8Array, timestampMs: number): void {
    const decoded = this.decodeFrame(raw, 'BUS_RX', timestampMs);

    let turnaroundMs: number | undefined;
    if (decoded.role === 'master_req') {
      this.lastRequestTs = timestampMs;
    } else if (decoded.role === 'slave_res' || decoded.role === 'exception') {
      if (this.pendingTxWaiter) {
        turnaroundMs = Math.max(0, timestampMs - this.pendingTxWaiter.sentAtMs);
      } else if (this.lastRequestTs > 0 && timestampMs - this.lastRequestTs < 2000) {
        turnaroundMs = Math.max(0, timestampMs - this.lastRequestTs);
      }
    }

    const pkt = this.recordPacket(raw, 'BUS_RX', timestampMs, decoded, turnaroundMs);

    this.metrics.rxPackets++;
    if (decoded.checksumValid === false || !decoded.valid) {
      this.metrics.crcErrors++;
    }
    if (turnaroundMs !== undefined) {
      this.rttSamples.push(turnaroundMs);
      if (this.rttSamples.length > 100) this.rttSamples.shift();
      const sum = this.rttSamples.reduce((a, b) => a + b, 0);
      this.metrics.avgRttMs = Number((sum / this.rttSamples.length).toFixed(1));
      this.metrics.maxRttMs = Math.max(this.metrics.maxRttMs, turnaroundMs);
    }

    // Complete pending half-duplex TX transaction
    if (this.pendingTxWaiter) {
      const waiter = this.pendingTxWaiter;
      this.pendingTxWaiter = null;
      clearTimeout(waiter.timer);
      if (waiter.item.pollBlockId) {
        const blk = this.pollBlocks.find((b) => b.id === waiter.item.pollBlockId);
        if (blk) {
          blk.rxCount++;
          blk.lastRttMs = turnaroundMs;
          if (decoded.checksumValid === false) {
            blk.crcErrorCount++;
            blk.lastError = 'CRC mismatch';
          } else {
            blk.lastError = undefined;
          }
        }
      }
      waiter.item.resolve({ sentAtMs: waiter.sentAtMs, responsePacket: pkt, timedOut: false });
      waiter.done();
    }

    // Slave Auto-Responder (HIL-lite)
    if (
      (this.mode === 'slave' || this.slaveConfig.enabled) &&
      this.slaveConfig.enabled &&
      decoded.role === 'master_req'
    ) {
      this.maybeAutoRespond(raw, decoded);
    }
  }

  private maybeAutoRespond(req: Uint8Array, decoded: DecodedPacket): void {
    const fi = this.slaveConfig.faultInjection;
    if (fi.dropNextCount > 0) {
      fi.dropNextCount--;
      this.emit('sessionUpdate', this.toSnapshot());
      return; // Intentional timeout fault injection
    }
    if (fi.dropRatePercent > 0 && Math.random() * 100 < fi.dropRatePercent) {
      return;
    }

    const plugin = this.registry.getPlugin(this.protocolId);
    if (!plugin.autoRespond) return;
    let res = plugin.autoRespond(req, decoded, this.createSlaveAccessor(), this.slaveConfig.slaveId);
    if (!res) return;

    if (fi.corruptCrc && res.length >= 2) {
      res = new Uint8Array(res);
      res[res.length - 1] ^= 0xff;
    }

    const delay = Math.max(0, this.slaveConfig.responseDelayMs);
    setTimeout(() => {
      if (!this.isOpen || !this.transport) return;
      const now = Date.now();
      const decOut = this.decodeFrame(res!, 'SIM_TX', now);
      this.recordPacket(res!, 'SIM_TX', now, decOut);
      this.metrics.txPackets++;
      this.metrics.txBytes += res!.length;
      void this.transport.write(res!).catch(() => {});
    }, delay);
  }

  private decodeFrame(raw: Uint8Array, origin: PacketOrigin, timestampMs: number): DecodedPacket {
    const plugin = this.registry.getPlugin(this.protocolId);
    try {
      return plugin.decode(raw, {
        sessionId: this.id,
        origin,
        timestampMs,
        lastTxBytes: this.lastTxBytes,
        lastTxDecoded: this.lastTxDecoded,
        lastObservedRequestBySlave: this.lastObservedReqBySlave,
        registerMap: this.registerMap,
      });
    } catch (err) {
      return {
        protocolId: plugin.id,
        protocolName: plugin.name,
        valid: false,
        role: 'raw',
        summary: `Plugin exception: ${err instanceof Error ? err.message : String(err)}`,
        spans: [],
        fields: [],
        errorReason: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private recordPacket(
    raw: Uint8Array,
    origin: PacketOrigin,
    timestampMs: number,
    decoded: DecodedPacket,
    turnaroundMs?: number
  ): PacketRecord {
    this.seq++;
    const deltaMs = this.lastPacketTs === 0 ? 0 : Math.max(0, timestampMs - this.lastPacketTs);
    this.lastPacketTs = timestampMs;

    const pkt: PacketRecord = {
      id: `${this.id}_${this.seq}_${timestampMs}`,
      sessionId: this.id,
      portPath: this.serialConfig.portPath,
      portLabel: this.label,
      portColor: this.color,
      seq: this.seq,
      timestampMs,
      deltaMs,
      origin,
      role: decoded.role,
      turnaroundMs,
      rawHex: bytesToHex(raw),
      rawAscii: bytesToAsciiPrintable(raw),
      byteLength: raw.length,
      protocolId: decoded.protocolId,
      protocolName: decoded.protocolName,
      valid: decoded.valid,
      checksumValid: decoded.checksumValid,
      expectedChecksumHex: decoded.expectedChecksumHex,
      actualChecksumHex: decoded.actualChecksumHex,
      summary: decoded.summary,
      spans: decoded.spans,
      fields: decoded.fields,
      errorReason: decoded.errorReason,
    };

    const changedWatches = this.updateWatchStates(decoded, timestampMs);
    this.evaluateTriggersOnPacket(pkt, changedWatches, timestampMs);

    this.ringBuffer.push(pkt);
    if (this.ringBuffer.length > MAX_RING_PACKETS) {
      this.ringBuffer.shift();
    }

    this.emit('packet', pkt, changedWatches);
    return pkt;
  }

  private updateWatchStates(decoded: DecodedPacket, timestampMs: number): WatchItemState[] {
    const changed: WatchItemState[] = [];
    if (!decoded.valid) return changed;

    // 1. Update raw register cache from registerUpdates (Modbus RTU/ASCII)
    if (decoded.registerUpdates && decoded.registerUpdates.length > 0) {
      for (const u of decoded.registerUpdates) {
        this.rawRegCache.set(`${u.slaveId}:${u.registerType}:${u.address}`, u.rawValue);
      }

      // Apply any matching RegisterMapEntries first
      const coveredKeys = new Set<string>();
      for (const entry of this.registerMap) {
        if (entry.registerType === 'field') continue;
        const w0 = this.rawRegCache.get(`${entry.slaveId}:${entry.registerType}:${entry.address}`);
        if (w0 === undefined) continue;

        const key = `modbus:${entry.slaveId}:${entry.registerType}:${entry.address}`;
        coveredKeys.add(key);

        let rawVal: number | string | boolean = w0;
        let scaledVal: number | string | boolean = w0;
        let hexDisplay = `0x${w0.toString(16).toUpperCase().padStart(4, '0')}`;
        let bitBreakdown: WatchItemState['bitBreakdown'] = extractBits16(w0, entry.bitLabels);

        const is32 =
          entry.dataType === 'uint32' ||
          entry.dataType === 'int32' ||
          entry.dataType === 'float32';

        if (is32) {
          const w1 = this.rawRegCache.get(`${entry.slaveId}:${entry.registerType}:${entry.address + 1}`) ?? 0;
          coveredKeys.add(`modbus:${entry.slaveId}:${entry.registerType}:${entry.address + 1}`);
          const bytes = new Uint8Array([
            (w0 >>> 8) & 0xff,
            w0 & 0xff,
            (w1 >>> 8) & 0xff,
            w1 & 0xff,
          ]);
          rawVal = readNumericValue(bytes, 0, entry.dataType as NumericDataType, entry.wordOrder);
          scaledVal =
            entry.scale === 1 && entry.offset === 0
              ? rawVal
              : Number((rawVal * entry.scale + entry.offset).toFixed(4));
          hexDisplay = `0x${bytesToHex(bytes, '')}`;
          bitBreakdown = undefined;
        } else if (entry.dataType === 'int16') {
          rawVal = w0 > 0x7fff ? w0 - 0x10000 : w0;
          scaledVal =
            entry.scale === 1 && entry.offset === 0
              ? rawVal
              : Number((rawVal * entry.scale + entry.offset).toFixed(4));
        } else if (entry.dataType === 'boolean') {
          rawVal = w0 ? 1 : 0;
          scaledVal = Boolean(w0);
        } else {
          scaledVal =
            entry.scale === 1 && entry.offset === 0
              ? w0
              : Number((w0 * entry.scale + entry.offset).toFixed(4));
        }

        const enumLabel = entry.enumMap?.[String(rawVal)];
        const prev = this.watchMap.get(key);
        const numVal = typeof scaledVal === 'number' ? scaledVal : undefined;
        const item: WatchItemState = {
          key,
          sessionId: this.id,
          portPath: this.serialConfig.portPath,
          portLabel: this.label,
          portColor: this.color,
          sourceGroup: `Slave #${entry.slaveId} (${entry.registerType})`,
          slaveId: entry.slaveId,
          registerType: entry.registerType,
          address: entry.address,
          name: entry.name,
          dataType: entry.dataType,
          wordOrder: entry.wordOrder,
          scale: entry.scale,
          offset: entry.offset,
          unit: entry.unit,
          rawValue: rawVal,
          scaledValue: scaledVal,
          previousValue: prev?.scaledValue,
          hexDisplay,
          binaryDisplay: (w0 & 0xffff).toString(2).padStart(16, '0'),
          enumLabel,
          bitBreakdown,
          min: numVal !== undefined ? (prev?.min !== undefined ? Math.min(prev.min, numVal) : numVal) : undefined,
          max: numVal !== undefined ? (prev?.max !== undefined ? Math.max(prev.max, numVal) : numVal) : undefined,
          updateCount: (prev?.updateCount ?? 0) + 1,
          lastUpdatedMs: timestampMs,
          writable: entry.writable ?? (entry.registerType === 'holding' || entry.registerType === 'coil'),
          description: entry.description,
        };
        this.watchMap.set(key, item);
        changed.push(item);
      }

      // Also expose any unmapped registers received in this packet!
      for (const u of decoded.registerUpdates) {
        const key = `modbus:${u.slaveId}:${u.registerType}:${u.address}`;
        if (coveredKeys.has(key)) continue;
        const prev = this.watchMap.get(key);
        const item: WatchItemState = {
          key,
          sessionId: this.id,
          portPath: this.serialConfig.portPath,
          portLabel: this.label,
          portColor: this.color,
          sourceGroup: `Slave #${u.slaveId} (${u.registerType})`,
          slaveId: u.slaveId,
          registerType: u.registerType,
          address: u.address,
          name: prev?.name ?? `Reg 0x${u.address.toString(16).toUpperCase().padStart(4, '0')}`,
          dataType: prev?.dataType ?? (u.registerType === 'coil' || u.registerType === 'discrete' ? 'boolean' : 'uint16'),
          wordOrder: prev?.wordOrder ?? 'AB_CD',
          scale: prev?.scale ?? 1,
          offset: prev?.offset ?? 0,
          unit: prev?.unit ?? '',
          rawValue: u.rawValue,
          scaledValue:
            prev && (prev.scale !== 1 || prev.offset !== 0)
              ? Number((u.rawValue * prev.scale + prev.offset).toFixed(4))
              : u.rawValue,
          previousValue: prev?.scaledValue,
          hexDisplay: `0x${(u.rawValue & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`,
          binaryDisplay: (u.rawValue & 0xffff).toString(2).padStart(16, '0'),
          bitBreakdown: extractBits16(u.rawValue),
          min: prev?.min !== undefined ? Math.min(prev.min, u.rawValue) : u.rawValue,
          max: prev?.max !== undefined ? Math.max(prev.max, u.rawValue) : u.rawValue,
          updateCount: (prev?.updateCount ?? 0) + 1,
          lastUpdatedMs: timestampMs,
          writable: u.registerType === 'holding' || u.registerType === 'coil',
        };
        this.watchMap.set(key, item);
        changed.push(item);
      }
    }

    // 2. Update decoded protocol fields (STX-ETX, YAML plugins, Line ASCII key=value)
    for (const f of decoded.fields) {
      if (!f.watchable || f.key.startsWith('modbus:')) continue;
      const mapEntry = this.registerMap.find(
        (m) => m.registerType === 'field' && m.fieldKey === f.key
      );
      const prev = this.watchMap.get(f.key);
      const numVal = typeof f.scaledValue === 'number' ? f.scaledValue : undefined;
      const rawNum = typeof f.rawValue === 'number' ? f.rawValue : 0;

      const item: WatchItemState = {
        key: f.key,
        sessionId: this.id,
        portPath: this.serialConfig.portPath,
        portLabel: this.label,
        portColor: this.color,
        sourceGroup: decoded.protocolName,
        name: mapEntry?.name ?? f.label,
        dataType: (mapEntry?.dataType ?? f.dataType) as WatchItemState['dataType'],
        wordOrder: 'AB_CD',
        scale: mapEntry?.scale ?? 1,
        offset: mapEntry?.offset ?? 0,
        unit: mapEntry?.unit ?? f.unit ?? '',
        rawValue: f.rawValue,
        scaledValue: f.scaledValue,
        previousValue: prev?.scaledValue,
        hexDisplay:
          typeof f.rawValue === 'number'
            ? `0x${(f.rawValue & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`
            : String(f.rawValue),
        binaryDisplay: typeof f.rawValue === 'number' ? (rawNum & 0xffff).toString(2).padStart(16, '0') : '-',
        enumLabel: f.enumLabel,
        bitBreakdown: f.bitBreakdown,
        min: numVal !== undefined ? (prev?.min !== undefined ? Math.min(prev.min, numVal) : numVal) : undefined,
        max: numVal !== undefined ? (prev?.max !== undefined ? Math.max(prev.max, numVal) : numVal) : undefined,
        updateCount: (prev?.updateCount ?? 0) + 1,
        lastUpdatedMs: timestampMs,
        writable: false,
      };
      this.watchMap.set(f.key, item);
      changed.push(item);
    }

    return changed;
  }

  private recomputeMappedWatches(): void {
    // Clear previous modbus watch items cleanly so updated registerMap names/scales reflect
    for (const key of [...this.watchMap.keys()]) {
      if (key.startsWith('modbus:')) {
        const existing = this.watchMap.get(key)!;
        const entry = this.registerMap.find(
          (m) =>
            m.registerType === existing.registerType &&
            m.slaveId === existing.slaveId &&
            m.address === existing.address
        );
        if (entry) {
          existing.name = entry.name;
          existing.scale = entry.scale;
          existing.offset = entry.offset;
          existing.unit = entry.unit;
          existing.dataType = entry.dataType;
          existing.wordOrder = entry.wordOrder;
        }
      }
    }
    this.emit('watchUpdate', this.getWatchItems());
  }

  // ===== Triggers =====

  private evaluateTriggersOnTimeout(ts: number): void {
    for (const rule of this.triggers) {
      if (!rule.enabled || rule.conditionType !== 'timeout') continue;
      if (rule.lastTriggeredMs && ts - rule.lastTriggeredMs < rule.cooldownMs) continue;
      this.fireTrigger(rule, `Response timeout on ${this.label}`, ts);
    }
  }

  private evaluateTriggersOnPacket(
    pkt: PacketRecord,
    changedWatches: WatchItemState[],
    ts: number
  ): void {
    // Auto-bookmark firmware [STATE] or [ERR] debug logs
    if (pkt.role === 'debug_log' && /\[STATE\]/i.test(pkt.summary)) {
      pkt.bookmarked = true;
      pkt.bookmarkReason = 'FW State Transition';
    } else if (pkt.role === 'exception') {
      pkt.bookmarked = true;
      pkt.bookmarkReason = pkt.summary;
    }

    for (const rule of this.triggers) {
      if (!rule.enabled) continue;
      if (rule.lastTriggeredMs && ts - rule.lastTriggeredMs < rule.cooldownMs) continue;

      let matched = false;
      let reason = rule.name;

      if (rule.conditionType === 'crc_error' && (pkt.checksumValid === false || !pkt.valid)) {
        matched = true;
        reason = `${rule.name}: ${pkt.errorReason ?? 'Checksum/Frame error'}`;
      } else if (
        rule.conditionType === 'hex_contains' &&
        rule.thresholdValue !== undefined &&
        pkt.rawHex.replace(/\s+/g, '').includes(String(rule.thresholdValue).replace(/\s+/g, '').toUpperCase())
      ) {
        matched = true;
        reason = `${rule.name}: matched Hex ${rule.thresholdValue}`;
      } else if (rule.conditionType === 'state_change' && pkt.role === 'debug_log' && /\[STATE\]/i.test(pkt.summary)) {
        matched = true;
        reason = `${rule.name}: ${pkt.summary}`;
      } else if (rule.conditionType === 'watch_threshold' && rule.targetKey) {
        const w = changedWatches.find((c) => c.key === rule.targetKey);
        if (w && compareValues(w.scaledValue, rule.operator ?? '>=', rule.thresholdValue ?? 0)) {
          matched = true;
          reason = `${rule.name}: ${w.name}=${w.scaledValue}${w.unit}`;
        }
      }

      if (matched) {
        if (rule.actions.bookmark) {
          pkt.bookmarked = true;
          pkt.bookmarkReason = reason;
        }
        this.fireTrigger(rule, reason, ts, pkt.id);
      }
    }
  }

  private fireTrigger(rule: TriggerRule, message: string, ts: number, packetId?: string): void {
    rule.hitCount++;
    rule.lastTriggeredMs = ts;

    const alert: TriggerAlertEvent = {
      id: `trig_${rule.id}_${ts}`,
      sessionId: this.id,
      portLabel: this.label,
      ruleId: rule.id,
      ruleName: rule.name,
      message,
      timestampMs: ts,
      packetId,
      alertSound: rule.actions.alertSound,
    };

    if (rule.actions.sendMacroId) {
      const macro = this.macros.find((m) => m.id === rule.actions.sendMacroId);
      if (macro && this.isOpen) {
        void this.sendFromInput({
          mode: macro.mode === 'modbus' ? 'hex' : macro.mode,
          payload: macro.payload,
          appendChecksum: macro.appendChecksum,
          appendCrlf: macro.appendCrlf,
        }).catch(() => {});
      }
    }

    this.emit('trigger', alert, rule.actions.startRecording);
  }

  // ===== Queries & Helpers =====

  getPackets(opts?: {
    limit?: number;
    onlyErrors?: boolean;
    onlyBookmarked?: boolean;
    hexContains?: string;
    textContains?: string;
  }): PacketRecord[] {
    let list = this.ringBuffer;
    if (opts?.onlyErrors) {
      list = list.filter((p) => !p.valid || p.checksumValid === false);
    }
    if (opts?.onlyBookmarked) {
      list = list.filter((p) => p.bookmarked);
    }
    if (opts?.hexContains) {
      const needle = opts.hexContains.replace(/\s+/g, '').toUpperCase();
      list = list.filter((p) => p.rawHex.replace(/\s+/g, '').includes(needle));
    }
    if (opts?.textContains) {
      const needle = opts.textContains.toLowerCase();
      list = list.filter(
        (p) =>
          p.summary.toLowerCase().includes(needle) ||
          p.rawAscii.toLowerCase().includes(needle)
      );
    }
    const limit = opts?.limit ?? 200;
    return list.slice(-limit);
  }

  getWatchItems(): WatchItemState[] {
    return [...this.watchMap.values()].sort((a, b) => a.key.localeCompare(b.key));
  }

  clearPackets(): void {
    this.ringBuffer = [];
    this.seq = 0;
  }

  private updateBytesPerSec(): void {
    const now = Date.now();
    this.recentByteWindow = this.recentByteWindow.filter((e) => now - e.ts <= 2000);
    const total = this.recentByteWindow.reduce((acc, e) => acc + e.bytes, 0);
    this.metrics.bytesPerSec = Math.round(total / 2);
  }
}

export function compareValues(
  actual: string | number | boolean,
  op: '==' | '!=' | '>' | '>=' | '<' | '<=' | 'contains',
  expected: string | number
): boolean {
  if (op === 'contains') {
    return String(actual).toLowerCase().includes(String(expected).toLowerCase());
  }
  const numA = Number(actual);
  const numE = Number(expected);
  const bothNum = !Number.isNaN(numA) && !Number.isNaN(numE) && String(actual).trim() !== '' && String(expected).trim() !== '';
  if (bothNum) {
    switch (op) {
      case '==':
        return numA === numE;
      case '!=':
        return numA !== numE;
      case '>':
        return numA > numE;
      case '>=':
        return numA >= numE;
      case '<':
        return numA < numE;
      case '<=':
        return numA <= numE;
    }
  }
  if (op === '==') return String(actual) === String(expected);
  if (op === '!=') return String(actual) !== String(expected);
  return false;
}
