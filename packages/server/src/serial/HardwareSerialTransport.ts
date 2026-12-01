import { EventEmitter } from 'node:events';
import { SerialPort } from 'serialport';
import type { ModemSignals, SerialConfig } from '@serial-nexus/shared';
import type { SerialTransport } from './TransportTypes.js';

export class HardwareSerialTransport extends EventEmitter implements SerialTransport {
  private port: SerialPort | null = null;
  private intentionalClose = false;
  private signalTimer: NodeJS.Timeout | null = null;
  private lastSignals: ModemSignals = {
    cts: false,
    dsr: false,
    dcd: false,
    ring: false,
  };

  constructor(public readonly config: SerialConfig) {
    super();
  }

  get isOpen(): boolean {
    return this.port?.isOpen ?? false;
  }

  async open(): Promise<void> {
    if (this.port?.isOpen) return;
    this.intentionalClose = false;

    await new Promise<void>((resolve, reject) => {
      const sp = new SerialPort(
        {
          path: this.config.portPath,
          baudRate: this.config.baudRate,
          dataBits: this.config.dataBits,
          stopBits: this.config.stopBits,
          parity: this.config.parity,
          rtscts: this.config.rtscts,
          autoOpen: false,
        }
      );

      sp.on('data', (buf: Buffer) => {
        this.emit('data', new Uint8Array(buf));
      });

      sp.on('error', (err: Error) => {
        this.emit('error', err);
      });

      sp.on('close', () => {
        this.stopSignalPolling();
        const unexpected = !this.intentionalClose;
        this.port = null;
        this.emit('close', unexpected, unexpected ? 'Port closed unexpectedly' : undefined);
      });

      sp.open(async (err) => {
        if (err) {
          reject(err);
          return;
        }
        this.port = sp;
        try {
          await this.setSignals({ rts: this.config.rts, dtr: this.config.dtr });
        } catch {
          // Some virtual/driver COM ports do not support modem line control
        }
        this.startSignalPolling();
        resolve();
      });
    });
  }

  async close(): Promise<void> {
    this.intentionalClose = true;
    this.stopSignalPolling();
    const sp = this.port;
    if (!sp || !sp.isOpen) {
      this.port = null;
      return;
    }
    await new Promise<void>((resolve) => {
      sp.close(() => {
        this.port = null;
        resolve();
      });
    });
  }

  async write(data: Uint8Array): Promise<void> {
    const sp = this.port;
    if (!sp || !sp.isOpen) {
      throw new Error(`Port ${this.config.portPath} is not open`);
    }
    await new Promise<void>((resolve, reject) => {
      sp.write(Buffer.from(data), (err) => {
        if (err) {
          reject(err);
          return;
        }
        sp.drain((drainErr) => {
          if (drainErr) reject(drainErr);
          else resolve();
        });
      });
    });
  }

  async setSignals(signals: { rts?: boolean; dtr?: boolean }): Promise<void> {
    if (signals.rts !== undefined) this.config.rts = signals.rts;
    if (signals.dtr !== undefined) this.config.dtr = signals.dtr;
    const sp = this.port;
    if (!sp || !sp.isOpen) return;
    await new Promise<void>((resolve, reject) => {
      sp.set({ rts: this.config.rts, dtr: this.config.dtr }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  async getSignals(): Promise<ModemSignals> {
    const sp = this.port;
    if (!sp || !sp.isOpen) return this.lastSignals;
    return new Promise<ModemSignals>((resolve) => {
      sp.get((err, status) => {
        if (err || !status) {
          resolve(this.lastSignals);
          return;
        }
        this.lastSignals = {
          cts: Boolean(status.cts),
          dsr: Boolean(status.dsr),
          dcd: Boolean(status.dcd),
          ring: Boolean((status as { ri?: boolean }).ri),
        };
        resolve(this.lastSignals);
      });
    });
  }

  private startSignalPolling(): void {
    this.stopSignalPolling();
    this.signalTimer = setInterval(async () => {
      const next = await this.getSignals();
      this.emit('signals', next);
    }, 500);
  }

  private stopSignalPolling(): void {
    if (this.signalTimer) {
      clearInterval(this.signalTimer);
      this.signalTimer = null;
    }
  }
}
