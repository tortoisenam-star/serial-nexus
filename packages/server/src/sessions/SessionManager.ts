import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import type {
  PacketRecord,
  RecordingInfo,
  RegisterMapEntry,
  SerialSessionSnapshot,
  TriggerAlertEvent,
  WatchItemState,
  WorkspaceProfile,
  WorkspaceUiState,
} from '@serial-nexus/shared';
import type { PluginRegistry } from '../protocols/PluginRegistry.js';
import type { TransportManager } from '../serial/TransportManager.js';
import type { StorageEngine } from '../storage/StorageEngine.js';
import { SerialSession } from './SerialSession.js';

const PORT_PALETTE = [
  '#38bdf8', // Sky
  '#34d399', // Emerald
  '#f59e0b', // Amber
  '#a78bfa', // Violet
  '#fb7185', // Rose
  '#22d3ee', // Cyan
  '#f97316', // Orange
];

export const DEFAULT_HVAC_REGISTER_MAP: RegisterMapEntry[] = [
  {
    id: 'reg_target_hz',
    slaveId: 1,
    registerType: 'holding',
    address: 0,
    name: 'Inverter Target Freq',
    dataType: 'uint16',
    wordOrder: 'AB_CD',
    scale: 0.1,
    offset: 0,
    unit: 'Hz',
    writable: true,
    description: 'Compressor target frequency command (0.1 Hz)',
  },
  {
    id: 'reg_actual_hz',
    slaveId: 1,
    registerType: 'holding',
    address: 1,
    name: 'Inverter Actual Freq',
    dataType: 'uint16',
    wordOrder: 'AB_CD',
    scale: 0.1,
    offset: 0,
    unit: 'Hz',
    writable: false,
    description: 'Actual compressor running frequency',
  },
  {
    id: 'reg_bus_v',
    slaveId: 1,
    registerType: 'holding',
    address: 2,
    name: 'DC Bus Voltage',
    dataType: 'uint16',
    wordOrder: 'AB_CD',
    scale: 1,
    offset: 0,
    unit: 'V',
    writable: false,
  },
  {
    id: 'reg_current',
    slaveId: 1,
    registerType: 'holding',
    address: 3,
    name: 'Compressor Current',
    dataType: 'uint16',
    wordOrder: 'AB_CD',
    scale: 0.1,
    offset: 0,
    unit: 'A',
    writable: false,
  },
  {
    id: 'reg_igbt_temp',
    slaveId: 1,
    registerType: 'holding',
    address: 4,
    name: 'IGBT Module Temp',
    dataType: 'int16',
    wordOrder: 'AB_CD',
    scale: 0.1,
    offset: 0,
    unit: '°C',
    writable: false,
  },
  {
    id: 'reg_disch_temp',
    slaveId: 1,
    registerType: 'holding',
    address: 5,
    name: 'Discharge Temp (Inv)',
    dataType: 'int16',
    wordOrder: 'AB_CD',
    scale: 0.1,
    offset: 0,
    unit: '°C',
    writable: true,
    description: 'Set >= 900 (90.0°C) or 0 for auto to test overheat protection',
  },
  {
    id: 'reg_status_bits',
    slaveId: 1,
    registerType: 'holding',
    address: 6,
    name: 'Inverter Status Flags',
    dataType: 'binary16',
    wordOrder: 'AB_CD',
    scale: 1,
    offset: 0,
    unit: '',
    writable: true,
    bitLabels: {
      0: 'RUN_ENABLED',
      1: 'COMP_ACTIVE',
      2: 'OVERHEAT_DERATE',
      3: 'FAULT_STOP',
    },
  },
  {
    id: 'reg_fault_code',
    slaveId: 1,
    registerType: 'holding',
    address: 7,
    name: 'Inverter Fault Code',
    dataType: 'uint16',
    wordOrder: 'AB_CD',
    scale: 1,
    offset: 0,
    unit: '',
    writable: true,
    enumMap: {
      '0': 'NO_FAULT',
      '1': 'OVER_CURRENT',
      '2': 'DISCH_OVERHEAT',
      '3': 'DC_OVERVOLT',
    },
  },
  {
    id: 'reg_eev_pulse',
    slaveId: 2,
    registerType: 'holding',
    address: 0,
    name: 'EEV Valve Steps',
    dataType: 'uint16',
    wordOrder: 'AB_CD',
    scale: 1,
    offset: 0,
    unit: 'pls',
    writable: true,
  },
  {
    id: 'reg_superheat',
    slaveId: 2,
    registerType: 'holding',
    address: 1,
    name: 'Suction Superheat',
    dataType: 'int16',
    wordOrder: 'AB_CD',
    scale: 0.1,
    offset: 0,
    unit: '°C',
    writable: false,
  },
];

export function createDefaultWorkspaceProfile(): WorkspaceProfile {
  const s1: SerialSessionSnapshot = {
    id: 'uart1-modbus',
    label: 'UART1 · Inverter Bus',
    color: PORT_PALETTE[0],
    mode: 'poller',
    protocolId: 'modbus-rtu',
    connected: false,
    reconnecting: false,
    recordingId: null,
    serialConfig: {
      portPath: 'SIM://UART1-MODBUS-INV',
      baudRate: 115200,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      rtscts: false,
      autoReconnect: true,
      rts: true,
      dtr: true,
    },
    modemSignals: { cts: true, dsr: true, dcd: true, ring: false },
    responseTimeoutMs: 450,
    interPollDelayMs: 30,
    pollBlocks: [
      {
        id: 'poll_inv_main',
        name: 'Inverter Status (Slave 1)',
        enabled: true,
        intervalMs: 400,
        protocolId: 'modbus-rtu',
        slaveId: 1,
        functionCode: 3,
        startAddress: 0,
        quantity: 8,
        txCount: 0,
        rxCount: 0,
        timeoutCount: 0,
        crcErrorCount: 0,
      },
      {
        id: 'poll_eev',
        name: 'EEV Valve (Slave 2)',
        enabled: true,
        intervalMs: 700,
        protocolId: 'modbus-rtu',
        slaveId: 2,
        functionCode: 3,
        startAddress: 0,
        quantity: 2,
        txCount: 0,
        rxCount: 0,
        timeoutCount: 0,
        crcErrorCount: 0,
      },
    ],
    registerMap: structuredClone(DEFAULT_HVAC_REGISTER_MAP),
    macros: [
      {
        id: 'mac_set_75hz',
        name: 'Set Inverter 75.0 Hz',
        mode: 'hex',
        payload: '01 06 00 00 02 EE',
        appendChecksum: 'crc16_modbus',
        description: 'Write Target Freq = 750 (75.0 Hz)',
      },
      {
        id: 'mac_set_60hz',
        name: 'Set Inverter 60.0 Hz',
        mode: 'hex',
        payload: '01 06 00 00 02 58',
        appendChecksum: 'crc16_modbus',
        description: 'Write Target Freq = 600 (60.0 Hz)',
      },
    ],
    triggers: [
      {
        id: 'trig_crc',
        name: 'CRC / Frame Error Bookmark',
        enabled: true,
        conditionType: 'crc_error',
        actions: {
          bookmark: true,
          alertVisual: true,
          alertSound: false,
          startRecording: false,
        },
        hitCount: 0,
        cooldownMs: 500,
      },
      {
        id: 'trig_timeout',
        name: 'Response Timeout Bookmark',
        enabled: true,
        conditionType: 'timeout',
        actions: {
          bookmark: true,
          alertVisual: true,
          alertSound: false,
          startRecording: false,
        },
        hitCount: 0,
        cooldownMs: 500,
      },
    ],
    slaveConfig: {
      enabled: false,
      slaveId: 1,
      responseDelayMs: 10,
      faultInjection: { dropNextCount: 0, dropRatePercent: 0, corruptCrc: false },
      registers: { 0: 600, 1: 585, 2: 540, 3: 124 },
      coils: {},
      generators: [],
    },
    metrics: {
      txPackets: 0,
      rxPackets: 0,
      txBytes: 0,
      rxBytes: 0,
      crcErrors: 0,
      timeouts: 0,
      avgRttMs: 0,
      maxRttMs: 0,
      bytesPerSec: 0,
    },
  };

  const s2: SerialSessionSnapshot = {
    id: 'uart2-sensor',
    label: 'UART2 · STX Sensor',
    color: PORT_PALETTE[1],
    mode: 'sniffer',
    protocolId: 'stx-etx-binary',
    connected: false,
    reconnecting: false,
    recordingId: null,
    serialConfig: {
      portPath: 'SIM://UART2-STX-SENSOR',
      baudRate: 115200,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      rtscts: false,
      autoReconnect: true,
      rts: true,
      dtr: true,
    },
    modemSignals: { cts: true, dsr: true, dcd: true, ring: false },
    responseTimeoutMs: 450,
    interPollDelayMs: 20,
    pollBlocks: [],
    registerMap: [],
    macros: [
      {
        id: 'mac_overheat_95',
        name: 'Inject Overheat 95.0°C',
        mode: 'hex',
        payload: '02 10 01 02 03 B6 00 03',
        description: 'Force simulated sensor discharge temp to 95.0°C (triggers MCU protection)',
      },
      {
        id: 'mac_overheat_reset',
        name: 'Restore Auto Temp',
        mode: 'hex',
        payload: '02 10 02 00 00 00 00 03',
        description: 'Restore normal discharge temperature simulation',
      },
    ],
    triggers: [
      {
        id: 'trig_overheat',
        name: 'Discharge Temp >= 90.0°C',
        enabled: true,
        conditionType: 'watch_threshold',
        targetKey: 'disch_temp',
        operator: '>=',
        thresholdValue: 90,
        actions: {
          bookmark: true,
          alertVisual: true,
          alertSound: false,
          startRecording: false,
        },
        hitCount: 0,
        cooldownMs: 3000,
      },
    ],
    slaveConfig: {
      enabled: false,
      slaveId: 16,
      responseDelayMs: 5,
      faultInjection: { dropNextCount: 0, dropRatePercent: 0, corruptCrc: false },
      registers: {},
      coils: {},
      generators: [],
    },
    metrics: {
      txPackets: 0,
      rxPackets: 0,
      txBytes: 0,
      rxBytes: 0,
      crcErrors: 0,
      timeouts: 0,
      avgRttMs: 0,
      maxRttMs: 0,
      bytesPerSec: 0,
    },
  };

  const s3: SerialSessionSnapshot = {
    id: 'uart3-fwlog',
    label: 'UART3 · FW Debug',
    color: PORT_PALETTE[2],
    mode: 'sniffer',
    protocolId: 'line-ascii',
    connected: false,
    reconnecting: false,
    recordingId: null,
    serialConfig: {
      portPath: 'SIM://UART3-FW-LOG',
      baudRate: 921600,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      rtscts: false,
      autoReconnect: true,
      rts: true,
      dtr: true,
    },
    modemSignals: { cts: true, dsr: true, dcd: true, ring: false },
    responseTimeoutMs: 450,
    interPollDelayMs: 20,
    pollBlocks: [],
    registerMap: [],
    macros: [],
    triggers: [
      {
        id: 'trig_fw_state',
        name: 'FW State Machine Transition',
        enabled: true,
        conditionType: 'state_change',
        actions: {
          bookmark: true,
          alertVisual: true,
          alertSound: false,
          startRecording: false,
        },
        hitCount: 0,
        cooldownMs: 300,
      },
    ],
    slaveConfig: {
      enabled: false,
      slaveId: 1,
      responseDelayMs: 5,
      faultInjection: { dropNextCount: 0, dropRatePercent: 0, corruptCrc: false },
      registers: {},
      coils: {},
      generators: [],
    },
    metrics: {
      txPackets: 0,
      rxPackets: 0,
      txBytes: 0,
      rxBytes: 0,
      crcErrors: 0,
      timeouts: 0,
      avgRttMs: 0,
      maxRttMs: 0,
      bytesPerSec: 0,
    },
  };

  return {
    name: 'Embedded Multi-UART Demo Bench',
    updatedAtMs: Date.now(),
    sessions: [s1, s2, s3],
    ui: {
      layoutMode: 'unified',
      activeTab: 'UNIFIED',
      activeView: 'packets',
      addressMode: 'hex0',
      unifiedPortIds: [s1.id, s2.id, s3.id],
      pinnedChartKeys: [
        'uart1-modbus::modbus:1:holding:1',
        'uart2-sensor::disch_temp',
        'uart3-fwlog::ascii:target_hz',
      ],
      splitPanes: [
        { paneId: 'pane-1', sessionId: 'uart1-modbus', view: 'watch' },
        { paneId: 'pane-2', sessionId: 'uart2-sensor', view: 'packets' },
        { paneId: 'pane-3', sessionId: 'uart3-fwlog', view: 'packets' },
        { paneId: 'pane-4', sessionId: 'UNIFIED', view: 'chart' },
      ],
    },
  };
}

export class SessionManager extends EventEmitter {
  private sessions = new Map<string, SerialSession>();
  private uiState: WorkspaceUiState;
  private workspaceName: string;
  private groupRecordingId: string | null = null;
  private groupSessionIds = new Set<string>();
  private saveTimer: NodeJS.Timeout | null = null;
  private disposed = false;

  constructor(
    private readonly dataDir: string,
    private readonly profilesDir: string,
    public readonly transportMgr: TransportManager,
    public readonly registry: PluginRegistry,
    public readonly storage: StorageEngine
  ) {
    super();
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.profilesDir, { recursive: true });

    const activePath = path.join(this.dataDir, 'active-workspace.snx.json');
    let profile: WorkspaceProfile;
    if (fs.existsSync(activePath)) {
      try {
        profile = JSON.parse(fs.readFileSync(activePath, 'utf8')) as WorkspaceProfile;
      } catch {
        profile = createDefaultWorkspaceProfile();
      }
    } else {
      profile = createDefaultWorkspaceProfile();
    }

    this.workspaceName = profile.name;
    this.uiState = profile.ui;

    for (const s of profile.sessions) {
      this.attachSession(s);
    }

    this.registry.on('reloaded', () => {
      for (const s of this.sessions.values()) {
        s.refreshProtocolFraming();
      }
      this.emit('protocolsReloaded', this.registry.listSummaries());
    });
  }

  async init(autoOpenVirtualDemo = true): Promise<void> {
    if (autoOpenVirtualDemo) {
      for (const s of this.sessions.values()) {
        if (s.serialConfig.portPath.startsWith('SIM://')) {
          try {
            await s.open();
          } catch {
            // Ignore auto-open error
          }
        }
      }
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.saveActiveWorkspaceSync();
    for (const s of this.sessions.values()) {
      await s.close();
    }
  }

  private attachSession(snapshot: SerialSessionSnapshot): SerialSession {
    const session = new SerialSession(snapshot, this.transportMgr, this.registry);

    session.on('packet', (pkt: PacketRecord, changedWatches: WatchItemState[]) => {
      if (session.recordingId) {
        this.storage.appendPacket(session.recordingId, pkt);
      } else if (this.groupRecordingId && this.groupSessionIds.has(session.id)) {
        this.storage.appendPacket(this.groupRecordingId, pkt);
      }
      this.emit('packet', pkt, changedWatches);
    });

    session.on('sessionUpdate', (snap: SerialSessionSnapshot) => {
      this.scheduleWorkspaceSave();
      this.emit('sessionUpdate', snap);
    });

    session.on('watchUpdate', (items: WatchItemState[]) => {
      this.emit('watchUpdate', session.id, items);
    });

    session.on('trigger', (alert: TriggerAlertEvent, shouldStartRecording: boolean) => {
      if (shouldStartRecording && !session.recordingId) {
        this.startSessionRecording(session.id, `AutoTrigger_${session.label}`);
      }
      this.emit('trigger', alert);
    });

    this.sessions.set(session.id, session);
    return session;
  }

  listSessions(): SerialSessionSnapshot[] {
    return [...this.sessions.values()].map((s) => s.toSnapshot());
  }

  getSession(id: string): SerialSession | undefined {
    return this.sessions.get(id);
  }

  createSession(
    input: Partial<SerialSessionSnapshot> & {
      portPath?: string;
      baudRate?: number;
      dataBits?: 5 | 6 | 7 | 8;
      stopBits?: 1 | 1.5 | 2;
      parity?: 'none' | 'even' | 'odd' | 'mark' | 'space';
    }
  ): SerialSessionSnapshot {
    const idx = this.sessions.size;
    const id = input.id || `port_${Date.now().toString(36)}_${idx}`;
    const portPath = input.serialConfig?.portPath || input.portPath || 'SIM://LOOPBACK-A';
    const packetTimeoutMs =
      input.packetTimeoutMs !== null &&
      input.packetTimeoutMs !== undefined &&
      Number.isFinite(input.packetTimeoutMs) &&
      input.packetTimeoutMs > 0
        ? Math.max(1, Math.round(input.packetTimeoutMs))
        : undefined;
    const snap: SerialSessionSnapshot = {
      id,
      label: input.label || portPath.replace('SIM://', ''),
      color: input.color || PORT_PALETTE[idx % PORT_PALETTE.length],
      mode: input.mode || 'poller',
      protocolId: input.protocolId || 'modbus-rtu',
      connected: false,
      reconnecting: false,
      recordingId: null,
      serialConfig: {
        portPath,
        baudRate: input.serialConfig?.baudRate ?? input.baudRate ?? 115200,
        dataBits: input.serialConfig?.dataBits ?? input.dataBits ?? 8,
        stopBits: input.serialConfig?.stopBits ?? input.stopBits ?? 1,
        parity: input.serialConfig?.parity ?? input.parity ?? 'none',
        rtscts: input.serialConfig?.rtscts ?? false,
        autoReconnect: input.serialConfig?.autoReconnect ?? true,
        rts: input.serialConfig?.rts ?? true,
        dtr: input.serialConfig?.dtr ?? true,
      },
      modemSignals: { cts: false, dsr: false, dcd: false, ring: false },
      framingOverride: input.framingOverride,
      packetTimeoutMs,
      responseTimeoutMs: input.responseTimeoutMs ?? 450,
      interPollDelayMs: input.interPollDelayMs ?? 30,
      pollBlocks: input.pollBlocks ?? [],
      registerMap: input.registerMap ?? [],
      macros: input.macros ?? [],
      triggers: input.triggers ?? [],
      slaveConfig: input.slaveConfig ?? {
        enabled: false,
        slaveId: 1,
        responseDelayMs: 10,
        faultInjection: { dropNextCount: 0, dropRatePercent: 0, corruptCrc: false },
        registers: {},
        coils: {},
        generators: [],
      },
      metrics: {
        txPackets: 0,
        rxPackets: 0,
        txBytes: 0,
        rxBytes: 0,
        crcErrors: 0,
        timeouts: 0,
        avgRttMs: 0,
        maxRttMs: 0,
        bytesPerSec: 0,
      },
    };

    const s = this.attachSession(snap);
    if (!this.uiState.unifiedPortIds.includes(id)) {
      this.uiState.unifiedPortIds.push(id);
    }
    this.scheduleWorkspaceSave();
    const out = s.toSnapshot();
    this.emit('sessionCreated', out);
    return out;
  }

  async deleteSession(id: string): Promise<boolean> {
    const s = this.sessions.get(id);
    if (!s) return false;
    await s.close();
    this.sessions.delete(id);
    this.uiState.unifiedPortIds = this.uiState.unifiedPortIds.filter((x) => x !== id);
    if (this.uiState.activeTab === id) {
      this.uiState.activeTab = 'UNIFIED';
    }
    this.scheduleWorkspaceSave();
    this.emit('sessionDeleted', id);
    return true;
  }

  // ===== Unified Multi-Port Queries =====

  getMergedPackets(opts?: {
    sessionIds?: string[];
    limit?: number;
    onlyErrors?: boolean;
    onlyBookmarked?: boolean;
    hexContains?: string;
    textContains?: string;
  }): PacketRecord[] {
    const targetIds =
      opts?.sessionIds && opts.sessionIds.length > 0
        ? new Set(opts.sessionIds)
        : new Set(this.sessions.keys());

    const merged: PacketRecord[] = [];
    for (const s of this.sessions.values()) {
      if (!targetIds.has(s.id)) continue;
      merged.push(
        ...s.getPackets({
          limit: opts?.limit ?? 400,
          onlyErrors: opts?.onlyErrors,
          onlyBookmarked: opts?.onlyBookmarked,
          hexContains: opts?.hexContains,
          textContains: opts?.textContains,
        })
      );
    }

    merged.sort((a, b) => a.timestampMs - b.timestampMs || a.seq - b.seq);
    const limit = opts?.limit ?? 400;
    return merged.slice(-limit);
  }

  getAllWatchItems(sessionIds?: string[]): WatchItemState[] {
    const filterSet = sessionIds && sessionIds.length > 0 ? new Set(sessionIds) : null;
    const out: WatchItemState[] = [];
    for (const s of this.sessions.values()) {
      if (filterSet && !filterSet.has(s.id)) continue;
      out.push(...s.getWatchItems());
    }
    return out;
  }

  analyzeMultiPortWindow(opts: {
    centerTimestampMs?: number;
    bookmarkPacketId?: string;
    windowBeforeMs?: number;
    windowAfterMs?: number;
    sessionIds?: string[];
  }): {
    centerTimestampMs: number;
    anchorPacket?: PacketRecord;
    packetCount: number;
    packetsWithCrossPortDelta: Array<PacketRecord & { relativeToCenterMs: number; crossPortDeltaMs: number }>;
    portSummary: Array<{ sessionId: string; label: string; count: number; errors: number }>;
  } {
    const all = this.getMergedPackets({ sessionIds: opts.sessionIds, limit: 2000 });
    let center = opts.centerTimestampMs ?? Date.now();
    let anchor: PacketRecord | undefined;

    if (opts.bookmarkPacketId) {
      anchor = all.find((p) => p.id === opts.bookmarkPacketId);
      if (anchor) center = anchor.timestampMs;
    } else if (opts.centerTimestampMs === undefined && all.length > 0) {
      const bookmarked = [...all].reverse().find((p) => p.bookmarked);
      if (bookmarked) {
        anchor = bookmarked;
        center = bookmarked.timestampMs;
      } else {
        center = all[all.length - 1].timestampMs;
      }
    }

    const before = opts.windowBeforeMs ?? 2000;
    const after = opts.windowAfterMs ?? 2000;
    const windowPackets = all.filter(
      (p) => p.timestampMs >= center - before && p.timestampMs <= center + after
    );

    const summaryMap = new Map<string, { sessionId: string; label: string; count: number; errors: number }>();
    let prevTs = windowPackets[0]?.timestampMs ?? center;

    const annotated = windowPackets.map((p, idx) => {
      const crossPortDeltaMs = idx === 0 ? 0 : p.timestampMs - prevTs;
      prevTs = p.timestampMs;
      const entry = summaryMap.get(p.sessionId) ?? {
        sessionId: p.sessionId,
        label: p.portLabel,
        count: 0,
        errors: 0,
      };
      entry.count++;
      if (!p.valid || p.checksumValid === false) entry.errors++;
      summaryMap.set(p.sessionId, entry);
      return {
        ...p,
        relativeToCenterMs: p.timestampMs - center,
        crossPortDeltaMs,
      };
    });

    return {
      centerTimestampMs: center,
      anchorPacket: anchor,
      packetCount: annotated.length,
      packetsWithCrossPortDelta: annotated,
      portSummary: [...summaryMap.values()],
    };
  }

  // ===== Recording Controls (Per-Session & Group) =====

  startSessionRecording(sessionId: string, name?: string): RecordingInfo {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error(`Session ${sessionId} not found`);
    if (s.recordingId) {
      const existing = this.storage.getRecording(s.recordingId);
      if (existing) return existing;
    }
    const id = `rec_${sessionId}_${Date.now()}`;
    const info = this.storage.startRecording({
      id,
      name: name || `${s.label} (${new Date().toLocaleTimeString()})`,
      sessionIds: [s.id],
      portPaths: [s.serialConfig.portPath],
      isGroup: false,
    });
    s.recordingId = id;
    this.emit('sessionUpdate', s.toSnapshot());
    return info;
  }

  stopSessionRecording(sessionId: string): RecordingInfo | null {
    const s = this.sessions.get(sessionId);
    if (!s || !s.recordingId) return null;
    const info = this.storage.stopRecording(s.recordingId);
    s.recordingId = null;
    this.emit('sessionUpdate', s.toSnapshot());
    return info;
  }

  startGroupRecording(sessionIds?: string[], name?: string): RecordingInfo {
    if (this.groupRecordingId) {
      this.stopGroupRecording();
    }
    const targets = (sessionIds && sessionIds.length > 0
      ? sessionIds
      : [...this.sessions.keys()]
    ).filter((id) => this.sessions.has(id));

    const portPaths = targets.map((id) => this.sessions.get(id)!.serialConfig.portPath);
    const id = `rec_group_${Date.now()}`;
    const info = this.storage.startRecording({
      id,
      name: name || `Multi-Port Group (${targets.length} ports)`,
      sessionIds: targets,
      portPaths,
      isGroup: true,
    });
    this.groupRecordingId = id;
    this.groupSessionIds = new Set(targets);
    this.emit('groupRecordingUpdate', info);
    return info;
  }

  stopGroupRecording(): RecordingInfo | null {
    if (!this.groupRecordingId) return null;
    const info = this.storage.stopRecording(this.groupRecordingId);
    this.groupRecordingId = null;
    this.groupSessionIds.clear();
    this.emit('groupRecordingUpdate', null);
    return info;
  }

  getActiveGroupRecording(): RecordingInfo | null {
    return this.groupRecordingId ? this.storage.getRecording(this.groupRecordingId) : null;
  }

  // ===== Workspace State & Profiles (.snx.json) =====

  getWorkspaceProfile(): WorkspaceProfile {
    return {
      name: this.workspaceName,
      updatedAtMs: Date.now(),
      sessions: this.listSessions(),
      ui: structuredClone(this.uiState),
    };
  }

  updateUiState(patch: Partial<WorkspaceUiState>): WorkspaceUiState {
    this.uiState = { ...this.uiState, ...patch };
    this.scheduleWorkspaceSave();
    this.emit('uiStateUpdate', this.uiState);
    return this.uiState;
  }

  async applyWorkspaceProfile(profile: WorkspaceProfile, openVirtual = true): Promise<WorkspaceProfile> {
    for (const s of [...this.sessions.values()]) {
      await s.close();
    }
    this.sessions.clear();

    this.workspaceName = profile.name || 'Loaded Workspace';
    this.uiState = structuredClone(profile.ui);
    for (const snap of profile.sessions) {
      const s = this.attachSession(snap);
      if (openVirtual && s.serialConfig.portPath.startsWith('SIM://')) {
        await s.open().catch(() => {});
      }
    }
    this.saveActiveWorkspaceSync();
    const out = this.getWorkspaceProfile();
    this.emit('workspaceLoaded', out);
    return out;
  }

  listProfiles(): Array<{ fileName: string; name: string; updatedAtMs: number; sessionCount: number }> {
    if (!fs.existsSync(this.profilesDir)) return [];
    const files = fs.readdirSync(this.profilesDir).filter((f) => f.endsWith('.snx.json'));
    const out: Array<{ fileName: string; name: string; updatedAtMs: number; sessionCount: number }> = [];
    for (const f of files) {
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(this.profilesDir, f), 'utf8')) as WorkspaceProfile;
        out.push({
          fileName: f,
          name: parsed.name,
          updatedAtMs: parsed.updatedAtMs,
          sessionCount: parsed.sessions?.length ?? 0,
        });
      } catch {
        // Skip invalid profile file
      }
    }
    return out;
  }

  saveProfileAs(profileName: string): { fileName: string; profile: WorkspaceProfile } {
    const slug = profileName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9가-힣_-]+/g, '-')
      .replace(/^-|-$/g, '') || 'profile';
    const fileName = `${slug}.snx.json`;
    this.workspaceName = profileName;
    const profile = this.getWorkspaceProfile();
    fs.writeFileSync(path.join(this.profilesDir, fileName), JSON.stringify(profile, null, 2), 'utf8');
    this.saveActiveWorkspaceSync();
    return { fileName, profile };
  }

  async loadProfileFile(fileName: string): Promise<WorkspaceProfile> {
    const full = path.join(this.profilesDir, path.basename(fileName));
    if (!fs.existsSync(full)) throw new Error(`Profile ${fileName} not found`);
    const parsed = JSON.parse(fs.readFileSync(full, 'utf8')) as WorkspaceProfile;
    return this.applyWorkspaceProfile(parsed, true);
  }

  private scheduleWorkspaceSave(): void {
    if (this.disposed) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveActiveWorkspaceSync();
    }, 300);
  }

  private saveActiveWorkspaceSync(): void {
    try {
      const profile = this.getWorkspaceProfile();
      fs.writeFileSync(
        path.join(this.dataDir, 'active-workspace.snx.json'),
        JSON.stringify(profile, null, 2),
        'utf8'
      );
    } catch {
      // Ignore write error on shutdown
    }
  }
}
