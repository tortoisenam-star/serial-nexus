import { SerialPort } from 'serialport';
import type { SerialConfig, SerialPortInfo } from '@serial-nexus/shared';
import { HardwareSerialTransport } from './HardwareSerialTransport.js';
import type { SerialTransport } from './TransportTypes.js';
import { VIRTUAL_PORTS, VirtualSerialTransport } from './VirtualEmbeddedBench.js';

export class TransportManager {
  async listPorts(): Promise<SerialPortInfo[]> {
    let hwPorts: SerialPortInfo[] = [];
    try {
      const raw = await SerialPort.list();
      hwPorts = raw.map((p) => ({
        path: p.path,
        manufacturer: p.manufacturer,
        serialNumber: p.serialNumber,
        pnpId: p.pnpId,
        vendorId: p.vendorId,
        productId: p.productId,
        friendlyName: (p as unknown as { friendlyName?: string }).friendlyName || p.path,
        isVirtual: false,
      }));
    } catch {
      hwPorts = [];
    }
    return [...VIRTUAL_PORTS, ...hwPorts];
  }

  createTransport(config: SerialConfig): SerialTransport {
    if (config.portPath.startsWith('SIM://')) {
      return new VirtualSerialTransport(config);
    }
    return new HardwareSerialTransport(config);
  }
}
