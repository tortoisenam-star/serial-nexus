import { EventEmitter } from 'node:events';
import {
  appendChecksum,
  crc16Modbus,
  xor8,
  type ModemSignals,
  type SerialConfig,
  type SerialPortInfo,
} from '@serial-nexus/shared';
import type { SerialTransport } from './TransportTypes.js';

export const VIRTUAL_PORTS: SerialPortInfo[] = [
  {
    path: 'SIM://UART1-MODBUS-INV',
    friendlyName: 'Virtual UART1: MCU ↔ Inverter & EEV (Modbus RTU)',
    manufacturer: 'Serial Nexus HIL Bench',
    isVirtual: true,
    description:
      'RS-485 bus with Inverter (Slave 1) & EEV Valve (Slave 2). Responds to Modbus RTU and emits realistic bus traffic in Sniffer mode.',
  },
  {
    path: 'SIM://UART2-STX-SENSOR',
    friendlyName: 'Virtual UART2: Binary Sensor Board (STX/ETX)',
    manufacturer: 'Serial Nexus HIL Bench',
    isVirtual: true,
    description:
      '0x02 [ADDR][CMD][LEN][DischTemp x10][HighPress x10][Flags][Mode][XOR8] 0x03 binary telemetry & command channel.',
  },
  {
    path: 'SIM://UART3-FW-LOG',
    friendlyName: 'Virtual UART3: Main MCU Debug Console (printf)',
    manufacturer: 'Serial Nexus HIL Bench',
    isVirtual: true,
    description:
      'Firmware UART telemetry synchronized with UART1 & UART2 physics (auto-triggers OVERHEAT_DERATE when discharge temp >= 90.0°C).',
  },
  {
    path: 'SIM://ASCII-DEVICE',
    friendlyName: 'Virtual ASCII Instrument (AT / SET / GET)',
    manufacturer: 'Serial Nexus HIL Bench',
    isVirtual: true,
    description: 'Interactive CR/LF ASCII telemetry & command responder.',
  },
  {
    path: 'SIM://LOOPBACK-A',
    friendlyName: 'Virtual Cross-Cable Port A (↔ LOOPBACK-B)',
    manufacturer: 'Serial Nexus HIL Bench',
    isVirtual: true,
    description: 'TX on LOOPBACK-A arrives as RX on LOOPBACK-B.',
  },
  {
    path: 'SIM://LOOPBACK-B',
    friendlyName: 'Virtual Cross-Cable Port B (↔ LOOPBACK-A)',
    manufacturer: 'Serial Nexus HIL Bench',
    isVirtual: true,
    description: 'TX on LOOPBACK-B arrives as RX on LOOPBACK-A.',
  },
];

interface CoupledPhysicsState {
  targetHzX10: number; // 600 = 60.0 Hz
  actualHzX10: number;
  busVoltage: number; // V
  currentX10: number; // A * 10
  igbtTempX10: number; // °C * 10
  dischTempX10: number; // °C * 10 (coupled to UART2 + UART3)
  highPressX10: number; // bar * 10
  superheatX10: number; // °C * 10
  eevPulse: number; // 0..480
  statusBits: number; // 16-bit flags
  faultCode: number;
  fwState: 'NORMAL' | 'OVERHEAT_DERATE' | 'FAULT_STOP';
  manualTempOverrideX10: number | null;
  tickCount: number;
}

class VirtualEmbeddedBench extends EventEmitter {
  private physics: CoupledPhysicsState = {
    targetHzX10: 600,
    actualHzX10: 585,
    busVoltage: 540,
    currentX10: 124,
    igbtTempX10: 542,
    dischTempX10: 764,
    highPressX10: 214,
    superheatX10: 42,
    eevPulse: 245,
    statusBits: 0x0003, // bit0: RUN, bit1: COMP_ACTIVE
    faultCode: 0,
    fwState: 'NORMAL',
    manualTempOverrideX10: null,
    tickCount: 0,
  };

  private transportsByPath = new Map<string, Set<VirtualSerialTransport>>();
  private physicsTimer: NodeJS.Timeout | null = null;
  private uart1TrafficTimer: NodeJS.Timeout | null = null;
  private uart2Timer: NodeJS.Timeout | null = null;
  private uart3Timer: NodeJS.Timeout | null = null;
  private asciiTimer: NodeJS.Timeout | null = null;

  register(transport: VirtualSerialTransport): void {
    let set = this.transportsByPath.get(transport.config.portPath);
    if (!set) {
      set = new Set();
      this.transportsByPath.set(transport.config.portPath, set);
    }
    set.add(transport);
    this.ensureTimers();
  }

  unregister(transport: VirtualSerialTransport): void {
    const set = this.transportsByPath.get(transport.config.portPath);
    if (set) {
      set.delete(transport);
      if (set.size === 0) this.transportsByPath.delete(transport.config.portPath);
    }
    if (this.totalOpenCount() === 0) {
      this.stopTimers();
    }
  }

  private totalOpenCount(): number {
    let n = 0;
    for (const s of this.transportsByPath.values()) n += s.size;
    return n;
  }

  private emitToPath(portPath: string, bytes: Uint8Array): void {
    const set = this.transportsByPath.get(portPath);
    if (!set) return;
    for (const t of set) {
      if (t.isOpen) t.receiveFromBench(bytes);
    }
  }

  private hasActiveSniffer(portPath: string): boolean {
    const set = this.transportsByPath.get(portPath);
    if (!set) return false;
    for (const t of set) {
      if (t.isOpen && t.simMode === 'sniffer') return true;
    }
    return false;
  }

  private ensureTimers(): void {
    if (!this.physicsTimer) {
      this.physicsTimer = setInterval(() => this.stepPhysics(), 200);
    }
    if (!this.uart1TrafficTimer) {
      this.uart1TrafficTimer = setInterval(() => {
        if (this.hasActiveSniffer('SIM://UART1-MODBUS-INV')) {
          this.emitUart1SnifferPair();
        }
      }, 650);
    }
    if (!this.uart2Timer) {
      this.uart2Timer = setInterval(() => {
        if (this.transportsByPath.has('SIM://UART2-STX-SENSOR')) {
          this.emitUart2SensorTelemetry();
        }
      }, 300);
    }
    if (!this.uart3Timer) {
      this.uart3Timer = setInterval(() => {
        if (this.transportsByPath.has('SIM://UART3-FW-LOG')) {
          this.emitUart3FwLog();
        }
      }, 450);
    }
    if (!this.asciiTimer) {
      this.asciiTimer = setInterval(() => {
        if (this.transportsByPath.has('SIM://ASCII-DEVICE')) {
          const line = `TEMP=${(this.physics.dischTempX10 / 10).toFixed(1)},PRESS=${(this.physics.highPressX10 / 10).toFixed(1)},RPM=${Math.round((this.physics.actualHzX10 / 10) * 30)}\r\n`;
          this.emitToPath('SIM://ASCII-DEVICE', Buffer.from(line, 'ascii'));
        }
      }, 800);
    }
  }

  private stopTimers(): void {
    for (const t of [
      this.physicsTimer,
      this.uart1TrafficTimer,
      this.uart2Timer,
      this.uart3Timer,
      this.asciiTimer,
    ]) {
      if (t) clearInterval(t);
    }
    this.physicsTimer = null;
    this.uart1TrafficTimer = null;
    this.uart2Timer = null;
    this.uart3Timer = null;
    this.asciiTimer = null;
  }

  private stepPhysics(): void {
    const p = this.physics;
    p.tickCount++;
    const wave = Math.sin(p.tickCount * 0.18);

    // Discharge temperature either tracks natural wave or manual overheat override
    if (p.manualTempOverrideX10 !== null) {
      p.dischTempX10 = p.manualTempOverrideX10;
    } else {
      p.dischTempX10 = Math.round(765 + wave * 35);
    }

    // Firmware protection logic (coupled across UART2 -> UART3 -> UART1!)
    const prevState = p.fwState;
    if (p.faultCode !== 0) {
      p.fwState = 'FAULT_STOP';
      p.targetHzX10 = 0;
      p.statusBits = 0x0008; // bit3: FAULT
    } else if (p.dischTempX10 >= 900) {
      p.fwState = 'OVERHEAT_DERATE';
      p.targetHzX10 = Math.min(p.targetHzX10, 350); // derate to 35.0 Hz
      p.statusBits = 0x0007; // RUN + COMP + DERATE_WARN
    } else {
      p.fwState = 'NORMAL';
      if (p.targetHzX10 === 0 && p.statusBits === 0x0008) {
        p.targetHzX10 = 600;
      }
      p.statusBits = 0x0003;
    }

    if (prevState !== p.fwState && this.transportsByPath.has('SIM://UART3-FW-LOG')) {
      const reason =
        p.fwState === 'OVERHEAT_DERATE'
          ? 'DISCH_TEMP_HIGH'
          : p.fwState === 'FAULT_STOP'
            ? 'EXT_FAULT'
            : 'TEMP_RECOVERED';
      const msg = `[STATE] ${prevState} -> ${p.fwState} reason=${reason} disch_temp=${(p.dischTempX10 / 10).toFixed(1)} target_hz=${(p.targetHzX10 / 10).toFixed(1)}\r\n`;
      this.emitToPath('SIM://UART3-FW-LOG', Buffer.from(msg, 'ascii'));
    }

    // Smoothly track actual Hz toward target Hz
    const diff = p.targetHzX10 - p.actualHzX10;
    p.actualHzX10 += Math.round(diff * 0.35);
    p.currentX10 = Math.max(15, Math.round((p.actualHzX10 / 600) * 125 + wave * 4));
    p.igbtTempX10 = Math.round(480 + (p.actualHzX10 / 600) * 65 + wave * 8);
    p.highPressX10 = Math.round(180 + (p.actualHzX10 / 600) * 40 + wave * 6);
    p.superheatX10 = Math.round(42 + Math.cos(p.tickCount * 0.14) * 5);
    p.eevPulse = Math.max(80, Math.min(480, Math.round(220 + (p.actualHzX10 / 600) * 45)));
  }

  private emitUart1SnifferPair(): void {
    // Alternates polling Slave 1 (Inverter 0x0000..7) and Slave 2 (EEV 0x0000..2)
    const pollSlave2 = this.physics.tickCount % 3 === 0;
    const req = pollSlave2
      ? appendChecksum('crc16_modbus', new Uint8Array([2, 3, 0, 0, 0, 2]))
      : appendChecksum('crc16_modbus', new Uint8Array([1, 3, 0, 0, 0, 8]));
    this.emitToPath('SIM://UART1-MODBUS-INV', req);

    setTimeout(() => {
      const res = this.handleModbusRequest(req);
      if (res) this.emitToPath('SIM://UART1-MODBUS-INV', res);
    }, 18);
  }

  private emitUart2SensorTelemetry(): void {
    const p = this.physics;
    const payload = new Uint8Array(12);
    payload[0] = 0x02; // STX
    payload[1] = 0x10; // Sensor board Addr
    payload[2] = 0x81; // Telemetry response CMD
    payload[3] = 0x06; // Payload len
    payload[4] = (p.dischTempX10 >>> 8) & 0xff;
    payload[5] = p.dischTempX10 & 0xff;
    payload[6] = (p.highPressX10 >>> 8) & 0xff;
    payload[7] = p.highPressX10 & 0xff;
    payload[8] = p.dischTempX10 >= 900 ? 0x03 : 0x01; // bit0=OK, bit1=OVERHEAT
    payload[9] = p.fwState === 'OVERHEAT_DERATE' ? 2 : 1;
    payload[10] = xor8(payload.subarray(1, 10));
    payload[11] = 0x03; // ETX
    this.emitToPath('SIM://UART2-STX-SENSOR', payload);
  }

  private emitUart3FwLog(): void {
    const p = this.physics;
    const line = `[CTRL] state=${p.fwState} target_hz=${(p.targetHzX10 / 10).toFixed(1)} actual_hz=${(p.actualHzX10 / 10).toFixed(1)} disch_temp=${(p.dischTempX10 / 10).toFixed(1)} superheat=${(p.superheatX10 / 10).toFixed(1)}\r\n`;
    this.emitToPath('SIM://UART3-FW-LOG', Buffer.from(line, 'ascii'));
  }

  handleWrite(portPath: string, data: Uint8Array): void {
    if (portPath === 'SIM://LOOPBACK-A') {
      setTimeout(() => this.emitToPath('SIM://LOOPBACK-B', data), 4);
      return;
    }
    if (portPath === 'SIM://LOOPBACK-B') {
      setTimeout(() => this.emitToPath('SIM://LOOPBACK-A', data), 4);
      return;
    }
    if (portPath === 'SIM://UART1-MODBUS-INV') {
      const res = this.handleModbusRequest(data);
      if (res) {
        setTimeout(() => this.emitToPath('SIM://UART1-MODBUS-INV', res), 12);
      }
      return;
    }
    if (portPath === 'SIM://UART2-STX-SENSOR') {
      this.handleUart2Command(data);
      return;
    }
    if (portPath === 'SIM://ASCII-DEVICE') {
      const txt = Buffer.from(data).toString('ascii').trim();
      if (!txt) return;
      let reply = `OK ${txt}\r\n`;
      if (txt.toUpperCase() === 'AT' || txt.toUpperCase() === 'PING') {
        reply = 'OK PONG\r\n';
      } else if (txt.toUpperCase().startsWith('SET TEMP=')) {
        const val = Number(txt.slice(9));
        if (!Number.isNaN(val)) {
          this.physics.manualTempOverrideX10 = Math.round(val * 10);
          this.stepPhysics();
          reply = `OK TEMP=${val.toFixed(1)}\r\n`;
        }
      } else if (txt.toUpperCase() === 'RESET TEMP') {
        this.physics.manualTempOverrideX10 = null;
        reply = 'OK TEMP=AUTO\r\n';
      }
      setTimeout(() => this.emitToPath('SIM://ASCII-DEVICE', Buffer.from(reply, 'ascii')), 10);
    }
  }

  private handleUart2Command(data: Uint8Array): void {
    // Allow overriding simulated discharge temp via STX CMD=0x01 [temp_hi][temp_lo], or CMD=0x02 clear override
    if (data.length >= 6 && data[0] === 0x02 && data[data.length - 1] === 0x03) {
      const cmd = data[2];
      if (cmd === 0x01 && data.length >= 8) {
        this.physics.manualTempOverrideX10 = (data[4] << 8) | data[5];
        this.stepPhysics();
      } else if (cmd === 0x02) {
        this.physics.manualTempOverrideX10 = null;
        this.stepPhysics();
      }
      this.emitUart2SensorTelemetry();
    }
  }

  private getSlaveRegister(slaveId: number, addr: number): number {
    const p = this.physics;
    if (slaveId === 1) {
      switch (addr) {
        case 0:
          return p.targetHzX10;
        case 1:
          return p.actualHzX10;
        case 2:
          return p.busVoltage;
        case 3:
          return p.currentX10;
        case 4:
          return p.igbtTempX10;
        case 5:
          return p.dischTempX10;
        case 6:
          return p.statusBits;
        case 7:
          return p.faultCode;
        default:
          return 0;
      }
    }
    if (slaveId === 2) {
      switch (addr) {
        case 0:
          return p.eevPulse;
        case 1:
          return p.superheatX10;
        default:
          return 0;
      }
    }
    return 0;
  }

  private setSlaveRegister(slaveId: number, addr: number, val: number): void {
    const p = this.physics;
    if (slaveId === 1) {
      if (addr === 0) p.targetHzX10 = val & 0xffff;
      else if (addr === 5) p.manualTempOverrideX10 = val === 0 ? null : val & 0xffff;
      else if (addr === 6) p.statusBits = val & 0xffff;
      else if (addr === 7) p.faultCode = val & 0xffff;
      this.stepPhysics();
    } else if (slaveId === 2) {
      if (addr === 0) p.eevPulse = val & 0xffff;
    }
  }

  private handleModbusRequest(req: Uint8Array): Uint8Array | null {
    if (req.length < 4) return null;
    const expectedCrc = crc16Modbus(req.subarray(0, req.length - 2));
    const actualCrc = req[req.length - 2] | (req[req.length - 1] << 8);
    if (expectedCrc !== actualCrc) return null;

    const slaveId = req[0];
    if (slaveId !== 1 && slaveId !== 2) return null;
    const fc = req[1];

    if (fc === 0x03 || fc === 0x04) {
      if (req.length < 8) return null;
      const start = (req[2] << 8) | req[3];
      const qty = Math.min(32, (req[4] << 8) | req[5]);
      const pdu = new Uint8Array(3 + qty * 2);
      pdu[0] = slaveId;
      pdu[1] = fc;
      pdu[2] = qty * 2;
      for (let i = 0; i < qty; i++) {
        const val = this.getSlaveRegister(slaveId, start + i);
        pdu[3 + i * 2] = (val >>> 8) & 0xff;
        pdu[4 + i * 2] = val & 0xff;
      }
      return appendChecksum('crc16_modbus', pdu);
    }

    if (fc === 0x06 && req.length >= 8) {
      const addr = (req[2] << 8) | req[3];
      const val = (req[4] << 8) | req[5];
      this.setSlaveRegister(slaveId, addr, val);
      return new Uint8Array(req.subarray(0, 8));
    }

    if (fc === 0x10 && req.length >= 9) {
      const start = (req[2] << 8) | req[3];
      const qty = (req[4] << 8) | req[5];
      for (let i = 0; i < qty; i++) {
        const off = 7 + i * 2;
        if (off + 1 < req.length - 2) {
          this.setSlaveRegister(slaveId, start + i, (req[off] << 8) | req[off + 1]);
        }
      }
      return appendChecksum('crc16_modbus', req.subarray(0, 6));
    }

    return appendChecksum('crc16_modbus', new Uint8Array([slaveId, fc | 0x80, 0x01]));
  }
}

export const virtualBench = new VirtualEmbeddedBench();

export class VirtualSerialTransport extends EventEmitter implements SerialTransport {
  private _isOpen = false;
  public simMode: 'poller' | 'sniffer' | 'slave' = 'poller';

  constructor(public readonly config: SerialConfig) {
    super();
  }

  get isOpen(): boolean {
    return this._isOpen;
  }

  setSimulationMode(opts: { mode: 'poller' | 'sniffer' | 'slave' }): void {
    this.simMode = opts.mode;
  }

  async open(): Promise<void> {
    if (this._isOpen) return;
    this._isOpen = true;
    virtualBench.register(this);
  }

  async close(): Promise<void> {
    if (!this._isOpen) return;
    this._isOpen = false;
    virtualBench.unregister(this);
    this.emit('close', false);
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this._isOpen) throw new Error(`Virtual port ${this.config.portPath} is closed`);
    virtualBench.handleWrite(this.config.portPath, data);
  }

  receiveFromBench(bytes: Uint8Array): void {
    if (this._isOpen) {
      this.emit('data', new Uint8Array(bytes));
    }
  }

  async setSignals(signals: { rts?: boolean; dtr?: boolean }): Promise<void> {
    if (signals.rts !== undefined) this.config.rts = signals.rts;
    if (signals.dtr !== undefined) this.config.dtr = signals.dtr;
  }

  async getSignals(): Promise<ModemSignals> {
    return { cts: true, dsr: true, dcd: this._isOpen, ring: false };
  }
}
