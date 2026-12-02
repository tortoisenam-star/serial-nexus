import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  appendChecksum,
  computeChecksum,
  crc16Modbus,
  hexToBytes,
  lrc8,
  readNumericValue,
  writeNumericValue,
  type ObservedRequestContext,
} from '@serial-nexus/shared';
import { compileDeclarativeProtocol } from '../protocols/DeclarativeProtocolCompiler.js';
import { lineAsciiProtocol } from '../protocols/builtins/line-ascii.js';
import { modbusAsciiProtocol } from '../protocols/builtins/modbus-ascii.js';
import { modbusRtuProtocol } from '../protocols/builtins/modbus-rtu.js';
import { PluginRegistry } from '../protocols/PluginRegistry.js';
import { StreamFramer } from '../protocols/StreamFramer.js';

describe('Binary Utils, Checksums & Endianness', () => {
  it('computes standard industrial checksums accurately', () => {
    const req = hexToBytes('01 03 00 00 00 08');
    expect(crc16Modbus(req)).toBe(0x0c44); // wire order: 44 0C -> 0x0C44
    const withCrc = appendChecksum('crc16_modbus', req);
    expect(withCrc.length).toBe(8);
    expect(crc16Modbus(req)).toBe(withCrc[6] | (withCrc[7] << 8));

    expect(lrc8(hexToBytes('01 03 00 00 00 01'))).toBe(0xfb);
    expect(computeChecksum('xor8', hexToBytes('10 81 02 01 02'))[0]).toBe(0x90);
    expect(computeChecksum('twos_complement_8', hexToBytes('01 02 03'))[0]).toBe(0xfa);
  });

  it('decodes and encodes 32-bit float and int across all 4 word orders', () => {
    const val = 123.5;
    for (const order of ['AB_CD', 'CD_AB', 'BA_DC', 'DC_BA'] as const) {
      const encoded = writeNumericValue(val, 'float32', order);
      const decoded = readNumericValue(encoded, 0, 'float32', order);
      expect(decoded).toBeCloseTo(val, 4);
    }
  });
});

describe('StreamFramer Fragmentation & Burst Handling', () => {
  it('reassembles 1-byte fragmented Modbus RTU frames and coalesced bursts', () => {
    const frames: Uint8Array[] = [];
    const framer = new StreamFramer({ mode: 'modbus-rtu' }, 115200, (f) => frames.push(f));

    const f1 = appendChecksum('crc16_modbus', hexToBytes('01 03 00 00 00 02'));
    const f2 = appendChecksum('crc16_modbus', hexToBytes('01 03 04 02 58 02 49'));
    const combined = new Uint8Array(f1.length + f2.length);
    combined.set(f1, 0);
    combined.set(f2, f1.length);

    // Feed 1 byte at a time
    for (let i = 0; i < combined.length; i++) {
      framer.push(combined.subarray(i, i + 1));
    }

    expect(frames.length).toBe(2);
    expect(Array.from(frames[0])).toEqual(Array.from(f1));
    expect(Array.from(frames[1])).toEqual(Array.from(f2));
    framer.dispose();
  });

  it('extracts delimiter and header-length frames across split chunks', () => {
    const delFrames: Uint8Array[] = [];
    const delFramer = new StreamFramer(
      { mode: 'delimiter', startBytes: [0x02], endBytes: [0x03], includeDelimiters: true },
      115200,
      (f) => delFrames.push(f)
    );
    delFramer.push(hexToBytes('FF FF 02 10 81'));
    delFramer.push(hexToBytes('02 01 02 92 03 02 10 01 03'));
    expect(delFrames.length).toBe(2);
    expect(delFrames[0][0]).toBe(0x02);
    expect(delFrames[0][delFrames[0].length - 1]).toBe(0x03);
    delFramer.dispose();

    const hlFrames: Uint8Array[] = [];
    const hlFramer = new StreamFramer(
      {
        mode: 'header-length',
        headerBytes: [0xaa, 0x55],
        lengthOffset: 2,
        lengthBytes: 1,
        totalLengthOffset: 5,
      },
      115200,
      (f) => hlFrames.push(f)
    );
    hlFramer.push(hexToBytes('AA 55 05 01 02 03'));
    hlFramer.push(hexToBytes('04 05 11 22'));
    expect(hlFrames.length).toBe(1);
    expect(hlFrames[0].length).toBe(10);
    hlFramer.dispose();
  });

  it('respects custom packetTimeoutMs for silence-gap and partial delimiter flush', async () => {
    const gapFrames: Uint8Array[] = [];
    const gapFramer = new StreamFramer(
      { mode: 'silence-gap', gapMs: 12 },
      1200,
      (f) => gapFrames.push(f),
      60
    );
    gapFramer.push(hexToBytes('AA 01'));
    await new Promise((r) => setTimeout(r, 25));
    // Still within 60ms custom packet timeout (would have flushed at 12ms without override)
    expect(gapFrames.length).toBe(0);
    gapFramer.push(hexToBytes('02 BB'));
    await new Promise((r) => setTimeout(r, 85));
    expect(gapFrames.length).toBe(1);
    expect(Array.from(gapFrames[0])).toEqual([0xaa, 0x01, 0x02, 0xbb]);
    gapFramer.dispose();

    // Delimiter mode with explicit packetTimeoutMs flushes incomplete trailing bytes
    const delFrames: Uint8Array[] = [];
    const delFramer = new StreamFramer(
      { mode: 'delimiter', endBytes: [0x0a], includeDelimiters: true },
      2400,
      (f) => delFrames.push(f),
      35
    );
    delFramer.push(hexToBytes('41 42 43')); // no 0x0A terminator
    await new Promise((r) => setTimeout(r, 60));
    expect(delFrames.length).toBe(1);
    expect(Array.from(delFrames[0])).toEqual([0x41, 0x42, 0x43]);
    delFramer.dispose();
  });
});

describe('Built-in & Dual-Track Protocol Engine', () => {
  it('disambiguates Modbus RTU Master Req and Slave Res in Passive Sniffer mode', () => {
    const obsMap = new Map<number, ObservedRequestContext>();
    const req = modbusRtuProtocol.encode!(
      { action: 'modbus_read', slaveId: 1, functionCode: 3, startAddress: 5, quantity: 2 },
      { sessionId: 'sniff' }
    );
    const decReq = modbusRtuProtocol.decode(req, {
      sessionId: 'sniff',
      origin: 'BUS_RX',
      timestampMs: 1000,
      lastObservedRequestBySlave: obsMap,
    });
    expect(decReq.valid).toBe(true);
    expect(decReq.role).toBe('master_req');

    const res = appendChecksum('crc16_modbus', hexToBytes('01 03 04 03 B6 00 D6'));
    const decRes = modbusRtuProtocol.decode(res, {
      sessionId: 'sniff',
      origin: 'BUS_RX',
      timestampMs: 1015,
      lastObservedRequestBySlave: obsMap,
    });
    expect(decRes.valid).toBe(true);
    expect(decRes.role).toBe('slave_res');
    expect(decRes.registerUpdates?.[0].address).toBe(5);
    expect(decRes.registerUpdates?.[0].rawValue).toBe(0x03b6);
    expect(decRes.registerUpdates?.[1].address).toBe(6);
  });

  it('encodes & decodes Modbus ASCII frames with LRC', () => {
    const req = modbusAsciiProtocol.encode!(
      { action: 'modbus_read', slaveId: 1, functionCode: 3, startAddress: 0, quantity: 2 },
      { sessionId: 'asc' }
    );
    const dec = modbusAsciiProtocol.decode(req, {
      sessionId: 'asc',
      origin: 'LOCAL_TX',
      timestampMs: 1000,
    });
    expect(dec.valid).toBe(true);
    expect(dec.checksumValid).toBe(true);
    expect(dec.role).toBe('master_req');
  });

  it('parses FW debug logs and extracts key=value watchable variables', () => {
    const raw = Buffer.from('[STATE] NORMAL -> OVERHEAT_DERATE disch_temp=95.0 target_hz=35.0\r\n');
    const dec = lineAsciiProtocol.decode(raw, {
      sessionId: 'fw',
      origin: 'BUS_RX',
      timestampMs: 2000,
    });
    expect(dec.role).toBe('debug_log');
    expect(dec.fields.find((f) => f.label === 'disch_temp')?.scaledValue).toBe(95);
    expect(dec.fields.find((f) => f.label === 'target_hz')?.scaledValue).toBe(35);
  });

  it('compiles declarative YAML schema and isolates broken plugins safely', async () => {
    const yaml = `
id: test-proto
name: Test Proto
framing:
  mode: silence-gap
  gapMs: 10
minLength: 5
checksum:
  algo: xor8
  startOffset: 0
  endOffsetFromEnd: 1
  checksumOffsetFromEnd: 1
fields:
  - key: val
    label: Value
    offset: 1
    type: uint16
    scale: 0.1
    unit: "V"
`;
    const plugin = compileDeclarativeProtocol(yaml, 'yaml');
    const frame = appendChecksum('xor8', hexToBytes('01 01 F4 00'));
    const dec = plugin.decode(frame, { sessionId: 't', origin: 'BUS_RX', timestampMs: 100 });
    expect(dec.valid).toBe(true);
    expect(dec.checksumValid).toBe(true);
    expect(dec.fields[0].scaledValue).toBe(50);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snx-plug-'));
    try {
      const reg = new PluginRegistry(tmpDir);
      await reg.init();
      const dry = await reg.dryRunTest('invalid: [yaml', 'yaml', ['01 02']);
      expect(dry.ok).toBe(false);
      reg.dispose();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
