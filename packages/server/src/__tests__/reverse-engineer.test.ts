import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  bytesToHex,
  computeModifiedChecksum,
  hexToBytes,
} from '@serial-nexus/shared';
import { createHttpServer, type ServerBundle } from '../api/createHttpApp.js';
import {
  compileDeclarativeProtocol,
  parseDeclarativeYamlOrJson,
  serializeDeclarativeToYaml,
} from '../protocols/DeclarativeProtocolCompiler.js';
import {
  analyzePacketCorpus,
  generateProtocolSpecDocument,
  parseCFirmwareSnippet,
} from '../protocols/ReverseEngineerEngine.js';
import { PluginRegistry } from '../protocols/PluginRegistry.js';
import { TransportManager } from '../serial/TransportManager.js';
import { SessionManager } from '../sessions/SessionManager.js';
import { StorageEngine } from '../storage/StorageEngine.js';

interface TestHarness {
  tmpDir: string;
  registry: PluginRegistry;
  storage: StorageEngine;
  manager: SessionManager;
  server: ServerBundle;
  port: number;
}

const harnesses: TestHarness[] = [];

async function createTestHarness(): Promise<TestHarness> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'serial-nexus-re-'));
  const transportMgr = new TransportManager();
  const registry = new PluginRegistry(path.join(tmpDir, 'plugins'));
  await registry.init();
  const storage = new StorageEngine(path.join(tmpDir, 'data', 're-test.sqlite'));
  const manager = new SessionManager(
    path.join(tmpDir, 'data'),
    path.join(tmpDir, 'profiles'),
    transportMgr,
    registry,
    storage
  );
  await manager.init(true);
  const server = createHttpServer(manager, { port: 0 });
  await new Promise<void>((resolve) => {
    server.httpServer.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.httpServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const h = { tmpDir, registry, storage, manager, server, port };
  harnesses.push(h);
  return h;
}

afterEach(async () => {
  while (harnesses.length > 0) {
    const h = harnesses.pop()!;
    await h.server.close();
    await h.manager.dispose();
    h.registry.dispose();
    h.storage.close();
    fs.rmSync(h.tmpDir, { recursive: true, force: true });
  }
});

describe('Hybrid Reverse Engineering Engine & Multi-Variant Compiler', () => {
  it('computes modified checksums (invert, xorOut, addOffset, crc16_custom)', () => {
    const payload = hexToBytes('10 02 01 FF');
    const invXor = computeModifiedChecksum('xor8', payload, { invert: true });
    expect(bytesToHex(invXor)).toBe('13');

    const ccittXorOut = computeModifiedChecksum('crc16_ccitt', payload, { xorOut: 0xffff });
    const baseCcitt = computeModifiedChecksum('crc16_ccitt', payload);
    expect(ccittXorOut[0]).toBe(baseCcitt[0] ^ 0xff);
    expect(ccittXorOut[1]).toBe(baseCcitt[1] ^ 0xff);

    const modCustom = computeModifiedChecksum('crc16_custom', payload, {
      customPoly: 0xa001,
      customInit: 0xffff,
      littleEndian: true,
    });
    const modStd = computeModifiedChecksum('crc16_modbus', payload);
    expect(bytesToHex(modCustom)).toBe(bytesToHex(modStd));
  });

  it('compiles and decodes Multi-Variant YAML protocol (same port, multiple CMDs & bitfields)', () => {
    const hvacPath = path.resolve(
      import.meta.dirname,
      '../../../../workspace/plugins/multi-variant-hvac.yaml'
    );
    const yamlText = fs.readFileSync(hvacPath, 'utf-8');
    const plugin = compileDeclarativeProtocol(yamlText, 'yaml');

    // Variant 1: Poll Request CMD 0x10
    const poll = plugin.decode(hexToBytes('AA 55 10 02 01 FF 13'), {
      sessionId: 's1',
      origin: 'BUS_RX',
      timestampMs: 1,
    });
    expect(poll.valid).toBe(true);
    expect(poll.role).toBe('master_req');
    expect(poll.checksumValid).toBe(true);
    expect(poll.summary).toContain('Unit #1');

    // Variant 2: Sensor Telemetry CMD 0x90 (25.0°C = 0x00FA, 55% = 0x37, 1500 rpm = 0x05DC)
    const telem = plugin.decode(hexToBytes('AA 55 90 05 00 FA 37 05 DC 7E'), {
      sessionId: 's1',
      origin: 'BUS_RX',
      timestampMs: 2,
    });
    expect(telem.valid).toBe(true);
    expect(telem.role).toBe('slave_res');
    expect(telem.checksumValid).toBe(true);
    expect(telem.fields.find((f) => f.key.endsWith('supply_temp'))?.scaledValue).toBe(25);
    expect(telem.fields.find((f) => f.key.endsWith('fan_rpm'))?.scaledValue).toBe(1500);

    // Variant 3: Fault Bitfield Flags CMD 0x91 (0x03 -> compressor_on=1, defrost_active=1)
    const fault = plugin.decode(hexToBytes('AA 55 91 02 03 04 6B'), {
      sessionId: 's1',
      origin: 'BUS_RX',
      timestampMs: 3,
    });
    expect(fault.valid).toBe(true);
    expect(fault.role).toBe('async_event');
    expect(fault.fields.find((f) => f.key.endsWith('compressor_on'))?.scaledValue).toBe(1);
    expect(fault.fields.find((f) => f.key.endsWith('defrost_active'))?.scaledValue).toBe(1);
  });

  it('auto-clusters multi-variant corpus, solves ~XOR8 and algebraic CRC xorOut, and computes baseline diff', () => {
    const corpus = [
      'AA 55 10 02 01 FF 13',
      'AA 55 10 02 02 FF 10',
      'AA 55 90 05 00 FA 37 05 DC 7E',
      'AA 55 90 05 01 0E 3C 06 40 1F',
      'AA 55 90 05 01 22 41 06 A4 AA',
      'AA 55 91 02 03 04 6B',
      'AA 55 91 02 01 00 6D',
    ];
    const re = analyzePacketCorpus({
      hexSamples: corpus,
      baselineHex: 'AA 55 90 05 00 FA 37 05 DC 7E',
      currentHex: 'AA 55 90 05 01 0E 3C 06 40 1F',
    });

    expect(re.totalSamples).toBe(7);
    expect(re.clusters.length).toBe(3);

    for (const c of re.clusters) {
      const top = c.checksumCandidates[0];
      expect(top).toBeDefined();
      expect(top.confidence).toBe(1);
      expect(top.algo).toBe('xor8');
      // Since 0xAA ^ 0x55 = 0xFF, XOR8[0..-1] and ~XOR8[2..-1] are both exact mathematical solutions
      expect(
        c.checksumCandidates.some(
          (m) => m.algo === 'xor8' && m.modifiers?.invert === true && m.startOffset === 2 && m.confidence === 1
        )
      ).toBe(true);
    }

    expect(re.baselineDiff).toBeDefined();
    expect(re.baselineDiff!.filter((d) => d.changed).map((d) => d.offset)).toContain(4);
    expect(re.baselineDiff![4].numericDelta).toBe(1);

    // Verify synthesized YAML compiles cleanly
    const compiled = compileDeclarativeProtocol(re.draftYaml, 'yaml');
    for (const hex of corpus) {
      const dec = compiled.decode(hexToBytes(hex), {
        sessionId: 'test',
        origin: 'BUS_RX',
        timestampMs: 100,
      });
      expect(dec.valid).toBe(true);
    }

    // Algebraic ^xorOut recovery test
    const f1Payload = hexToBytes('55 01 04 11 22 33 44');
    const f2Payload = hexToBytes('55 01 04 AA BB CC DD');
    const cs1 = computeModifiedChecksum('crc16_ccitt', f1Payload, { xorOut: 0xa55a });
    const cs2 = computeModifiedChecksum('crc16_ccitt', f2Payload, { xorOut: 0xa55a });
    const xorSolved = analyzePacketCorpus({
      hexSamples: [
        `${bytesToHex(f1Payload)} ${bytesToHex(cs1)}`,
        `${bytesToHex(f2Payload)} ${bytesToHex(cs2)}`,
      ],
    });
    expect(
      xorSolved.clusters[0].checksumCandidates.some(
        (m) => m.algo === 'crc16_ccitt' && m.modifiers?.xorOut === 0xa55a && m.confidence === 1
      )
    ).toBe(true);
  });

  it('extracts C packed structs/bitfields and exports Markdown & Excel CSV specs', () => {
    const cCode = `
      #define SOF_BYTE 0xAA
      typedef struct __attribute__((packed)) {
        uint8_t stx;
        uint8_t cmd;
        uint8_t len;
        int16_t temp_x10;
        uint8_t alarm_flag : 1;
        uint8_t mode_bits : 3;
        uint8_t xor_cs;
      } SensorPacket;
    `;
    const cRes = parseCFirmwareSnippet(cCode, 'c-struct-test', 'C Struct Test');
    expect(cRes.draftProtocol.fields?.some((f) => f.key === 'temp_x10' && f.scale === 0.1)).toBe(true);
    expect(
      cRes.draftProtocol.fields?.some(
        (f) => f.type === 'bitfield' && f.bitOffset === 1 && f.bitLength === 3
      )
    ).toBe(true);

    const parsed = parseDeclarativeYamlOrJson(cRes.draftYaml, 'yaml');
    const roundTripYaml = serializeDeclarativeToYaml(parsed);
    expect(roundTripYaml).toContain('c-struct-test');

    const mdDoc = generateProtocolSpecDocument(parsed, 'markdown');
    expect(mdDoc.filename).toBe('c-struct-test-protocol-spec.md');
    expect(mdDoc.content).toContain('| Offset | Len | Key | Label |');
    expect(mdDoc.content).toContain('temp_x10');

    const csvDoc = generateProtocolSpecDocument(parsed, 'csv');
    expect(csvDoc.filename).toBe('c-struct-test-protocol-spec.csv');
    expect(csvDoc.content.startsWith('\uFEFF')).toBe(true);
    expect(csvDoc.content).toContain('temp_x10');
  });

  it('exposes reverse_engineer_packets, extract_c_protocol_hints, and generate_protocol_spec_doc via MCP Streamable HTTP', async () => {
    const h = await createTestHarness();
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${h.port}/mcp`));
    const client = new Client({ name: 're-mcp-test', version: '1.0.0' });
    await client.connect(transport);

    const tools = await client.listTools();
    const names = tools.tools.map((t) => t.name);
    expect(names).toContain('reverse_engineer_packets');
    expect(names).toContain('extract_c_protocol_hints');
    expect(names).toContain('generate_protocol_spec_doc');

    const reRes = await client.callTool({
      name: 'reverse_engineer_packets',
      arguments: {
        hexSamples: [
          'AA 55 10 02 01 FF 13',
          'AA 55 10 02 02 FF 10',
          'AA 55 90 05 00 FA 37 05 DC 7E',
        ],
      },
    });
    const reParsed = JSON.parse((reRes.content as Array<{ text: string }>)[0].text);
    expect(reParsed.clusters.length).toBe(2);

    const docRes = await client.callTool({
      name: 'generate_protocol_spec_doc',
      arguments: {
        sourceCode: reParsed.draftYaml,
        docFormat: 'markdown',
      },
    });
    const docParsed = JSON.parse((docRes.content as Array<{ text: string }>)[0].text);
    expect(docParsed.content).toContain('## 2. Frame Variants');

    await client.close();
  });
});
