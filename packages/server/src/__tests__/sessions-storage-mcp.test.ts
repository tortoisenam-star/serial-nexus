import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHttpServer, type ServerBundle } from '../api/createHttpApp.js';
import { PluginRegistry } from '../protocols/PluginRegistry.js';
import { TransportManager } from '../serial/TransportManager.js';
import { SequenceRunner } from '../sessions/SequenceRunner.js';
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
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'serial-nexus-e2e-'));
  const pluginsDir = path.join(tmpDir, 'plugins');
  const dataDir = path.join(tmpDir, 'data');
  const profilesDir = path.join(tmpDir, 'profiles');

  const transportMgr = new TransportManager();
  const registry = new PluginRegistry(pluginsDir);
  await registry.init();
  const storage = new StorageEngine(path.join(dataDir, 'test.sqlite'));
  const manager = new SessionManager(dataDir, profilesDir, transportMgr, registry, storage);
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

describe('Multi-UART Sessions, HIL Slave, SQLite Replay & MCP E2E', () => {
  it('runs cross-port overheat protection behavioral sequence across 3 virtual UARTs', async () => {
    const h = await createTestHarness();
    const runner = new SequenceRunner(h.manager);

    // Wait briefly for initial Modbus poll + UART2/3 traffic
    await new Promise((r) => setTimeout(r, 700));

    const res = await runner.run([
      {
        id: 'inject_overheat',
        type: 'tx_hex',
        sessionId: 'uart2-sensor',
        hex: '02 10 01 02 03 B6 00 03',
      },
      { id: 'wait_ctrl', type: 'wait_ms', ms: 600 },
      {
        id: 'verify_inv_derate',
        type: 'assert_watch',
        sessionId: 'uart1-modbus',
        watchKey: 'modbus:1:holding:0',
        operator: '<=',
        expected: 35,
        timeoutMs: 2500,
      },
      {
        id: 'verify_fw_log',
        type: 'assert_packet',
        sessionId: 'uart3-fwlog',
        summaryContains: 'OVERHEAT_DERATE',
        withinMs: 2000,
      },
      {
        id: 'restore_temp',
        type: 'tx_hex',
        sessionId: 'uart2-sensor',
        hex: '02 10 02 00 00 00 00 03',
      },
    ]);

    expect(res.passed).toBe(true);
    expect(res.steps.every((s) => s.passed)).toBe(true);

    const analysis = h.manager.analyzeMultiPortWindow({ windowBeforeMs: 2500, windowAfterMs: 500 });
    expect(analysis.packetCount).toBeGreaterThan(3);
    expect(analysis.portSummary.length).toBeGreaterThanOrEqual(2);
  });

  it('supports Loopback Poller <-> Slave HIL Responder with Fault Injection & SQLite Re-parse', async () => {
    const h = await createTestHarness();

    h.manager.createSession({
      id: 'loop-master',
      label: 'Loop Master',
      mode: 'poller',
      protocolId: 'modbus-rtu',
      serialConfig: {
        portPath: 'SIM://LOOPBACK-A',
        baudRate: 115200,
        dataBits: 8,
        stopBits: 1,
        parity: 'none',
        rtscts: false,
        autoReconnect: false,
        rts: true,
        dtr: true,
      },
    });

    h.manager.createSession({
      id: 'loop-slave',
      label: 'Loop Slave',
      mode: 'slave',
      protocolId: 'modbus-rtu',
      serialConfig: {
        portPath: 'SIM://LOOPBACK-B',
        baudRate: 115200,
        dataBits: 8,
        stopBits: 1,
        parity: 'none',
        rtscts: false,
        autoReconnect: false,
        rts: true,
        dtr: true,
      },
      slaveConfig: {
        enabled: true,
        slaveId: 7,
        responseDelayMs: 5,
        faultInjection: { dropNextCount: 0, dropRatePercent: 0, corruptCrc: false },
        registers: { 0: 1234, 1: 5678 },
        coils: {},
        generators: [],
      },
    });

    await h.manager.getSession('loop-master')!.open();
    await h.manager.getSession('loop-slave')!.open();

    const rec = h.manager.startGroupRecording(['loop-master', 'loop-slave'], 'Loopback Capture');
    const runner = new SequenceRunner(h.manager);
    const okRead = await runner.run([
      {
        id: 'read_ok',
        type: 'modbus_read',
        sessionId: 'loop-master',
        slaveId: 7,
        startAddress: 0,
        quantity: 2,
      },
      {
        id: 'assert_1234',
        type: 'assert_watch',
        sessionId: 'loop-master',
        watchKey: 'modbus:7:holding:0',
        operator: '==',
        expected: 1234,
        timeoutMs: 1000,
      },
    ]);
    expect(okRead.passed).toBe(true);

    // Inject dropNextCount=1 -> next read must time out
    await h.manager.getSession('loop-slave')!.updateConfig({
      slaveConfig: {
        ...h.manager.getSession('loop-slave')!.slaveConfig,
        faultInjection: { dropNextCount: 1, dropRatePercent: 0, corruptCrc: false },
      },
    });
    const timedOutRead = await runner.run([
      {
        id: 'read_timeout',
        type: 'modbus_read',
        sessionId: 'loop-master',
        slaveId: 7,
        startAddress: 0,
        quantity: 2,
      },
    ]);
    expect(timedOutRead.passed).toBe(false);

    const stopped = h.manager.stopGroupRecording();
    expect(stopped?.packetCount).toBeGreaterThanOrEqual(2);

    const exportedCsv = h.storage.exportRecording(rec.id, 'csv');
    expect(exportedCsv).toContain('Loop Master');

    const reparsed = h.storage.reparseRecording(rec.id, h.registry, 'modbus-rtu');
    expect(reparsed.total).toBeGreaterThanOrEqual(2);
    expect(reparsed.validCount).toBeGreaterThanOrEqual(2);
  });

  it('connects real MCP Client over StreamableHTTP and Stdio Bridge and invokes tools', async () => {
    const h = await createTestHarness();

    // 1. StreamableHTTPClientTransport E2E
    const httpClient = new Client({ name: 'test-http-client', version: '1.0.0' });
    const httpTransport = new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${h.port}/mcp`)
    );
    await httpClient.connect(httpTransport);

    const tools = await httpClient.listTools();
    const toolNames = tools.tools.map((t) => t.name);
    expect(toolNames).toContain('list_ports');
    expect(toolNames).toContain('modbus_read');
    expect(toolNames).toContain('test_protocol_parser');
    expect(toolNames).toContain('save_protocol_plugin');
    expect(toolNames).toContain('analyze_multi_port_window');
    expect(toolNames).toContain('run_serial_sequence');

    const portsRes = await httpClient.callTool({ name: 'list_ports', arguments: {} });
    expect(JSON.stringify(portsRes)).toContain('SIM://UART1-MODBUS-INV');

    const writeRes = await httpClient.callTool({
      name: 'modbus_write',
      arguments: { sessionId: 'uart1-modbus', slaveId: 1, address: 0, values: [720] },
    });
    expect(JSON.stringify(writeRes)).toContain('720');

    const dryRes = await httpClient.callTool({
      name: 'test_protocol_parser',
      arguments: {
        format: 'yaml',
        sourceCode: `
id: mcp-custom-test
name: MCP Custom Test
framing:
  mode: silence-gap
  gapMs: 10
minLength: 4
fields:
  - key: magic
    label: Magic
    offset: 0
    type: uint8
  - key: temp
    label: Temp
    offset: 1
    type: uint16
    scale: 0.1
    unit: "C"
`,
        sampleHexFrames: ['AA 01 F4 00'],
      },
    });
    expect(JSON.stringify(dryRes)).toContain('50');

    const saveRes = await httpClient.callTool({
      name: 'save_protocol_plugin',
      arguments: {
        fileName: 'mcp-saved.yaml',
        sourceCode: `
id: mcp-saved
name: MCP Saved Proto
framing:
  mode: silence-gap
minLength: 2
fields:
  - key: code
    label: Code
    offset: 0
    type: uint8
`,
      },
    });
    expect(JSON.stringify(saveRes)).toContain('mcp-saved');
    await httpClient.close();

    // 2. StdioClientTransport E2E against stdio-bridge.ts
    const serverPkgRoot = path.resolve(import.meta.dirname, '../..');
    const repoRoot = path.resolve(serverPkgRoot, '../..');
    const stdioClient = new Client({ name: 'test-stdio-client', version: '1.0.0' });
    const stdioTransport = new StdioClientTransport({
      command: process.execPath,
      args: [
        '--no-warnings',
        path.join(repoRoot, 'node_modules/tsx/dist/cli.mjs'),
        path.join(serverPkgRoot, 'src/mcp/stdio-bridge.ts'),
      ],
      env: {
        ...process.env,
        SERIAL_NEXUS_PORT: String(h.port),
        SERIAL_NEXUS_URL: `http://127.0.0.1:${h.port}`,
      },
      stderr: 'pipe',
    });

    await stdioClient.connect(stdioTransport);
    const stdioTools = await stdioClient.listTools();
    expect(stdioTools.tools.some((t) => t.name === 'list_sessions')).toBe(true);
    const sessRes = await stdioClient.callTool({ name: 'list_sessions', arguments: {} });
    expect(JSON.stringify(sessRes)).toContain('uart1-modbus');
    await stdioClient.close();
  });

  it('supports low baud rates (1200/2400/4800) and adjustable packetTimeoutMs via HTTP API', async () => {
    const h = await createTestHarness();
    const baseUrl = `http://127.0.0.1:${h.port}`;

    const createRes = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        label: 'Low Baud Test',
        portPath: 'SIM://LOOPBACK-A',
        baudRate: 1200,
        parity: 'even',
        mode: 'sniffer',
        protocolId: 'raw-gap',
        packetTimeoutMs: 75,
        autoOpen: false,
      }),
    });
    expect(createRes.ok).toBe(true);
    const created = (await createRes.json()) as {
      id: string;
      serialConfig: { baudRate: number; parity: string };
      packetTimeoutMs?: number | null;
    };
    expect(created.serialConfig.baudRate).toBe(1200);
    expect(created.serialConfig.parity).toBe('even');
    expect(created.packetTimeoutMs).toBe(75);

    const patchRes = await fetch(`${baseUrl}/api/sessions/${encodeURIComponent(created.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serialConfig: { baudRate: 2400 },
        packetTimeoutMs: 120,
      }),
    });
    expect(patchRes.ok).toBe(true);
    const patched = (await patchRes.json()) as {
      serialConfig: { baudRate: number };
      packetTimeoutMs?: number | null;
    };
    expect(patched.serialConfig.baudRate).toBe(2400);
    expect(patched.packetTimeoutMs).toBe(120);

    const clearRes = await fetch(`${baseUrl}/api/sessions/${encodeURIComponent(created.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ packetTimeoutMs: null }),
    });
    expect(clearRes.ok).toBe(true);
    const cleared = (await clearRes.json()) as { packetTimeoutMs?: number | null };
    expect(cleared.packetTimeoutMs).toBeUndefined();
  });
});
