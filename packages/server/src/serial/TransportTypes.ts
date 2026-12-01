import { EventEmitter } from 'node:events';
import type { ModemSignals, SerialConfig } from '@serial-nexus/shared';

export interface SerialTransportEvents {
  data: (chunk: Uint8Array) => void;
  close: (unexpected: boolean, reason?: string) => void;
  error: (err: Error) => void;
  signals: (signals: ModemSignals) => void;
}

export interface SerialTransport extends EventEmitter {
  readonly isOpen: boolean;
  readonly config: SerialConfig;
  open(): Promise<void>;
  close(): Promise<void>;
  write(data: Uint8Array): Promise<void>;
  setSignals(signals: { rts?: boolean; dtr?: boolean }): Promise<void>;
  getSignals(): Promise<ModemSignals>;
  /** For virtual ports: lets session tell bench whether passive bus simulation should run */
  setSimulationMode?(opts: { mode: 'poller' | 'sniffer' | 'slave' }): void;
}
