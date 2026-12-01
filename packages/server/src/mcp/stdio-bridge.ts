import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

const PORT = Number(process.env.SERIAL_NEXUS_PORT || process.env.PORT || 4580);
const BASE_URL = process.env.SERIAL_NEXUS_URL || `http://127.0.0.1:${PORT}`;
const MCP_URL = new URL(`${BASE_URL}/mcp`);

async function isServerAlive(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE_URL}/api/health`, { signal: AbortSignal.timeout(1000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureServerRunning(): Promise<void> {
  if (await isServerAlive()) return;
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const serverEntry = path.resolve(__dirname, '../index.ts');
  const tsxCli = path.resolve(__dirname, '../../../../node_modules/tsx/dist/cli.mjs');

  process.stderr.write(`[serial-nexus stdio-bridge] Starting background Serial Nexus server at ${BASE_URL}...\n`);
  const child = spawn(process.execPath, ['--no-warnings', tsxCli, serverEntry], {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, PORT: String(PORT), NO_BROWSER: '1' },
  });
  child.unref();

  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    if (await isServerAlive()) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for Serial Nexus server at ${BASE_URL}`);
}

async function main(): Promise<void> {
  await ensureServerRunning();

  const stdio = new StdioServerTransport();
  const httpClient = new StreamableHTTPClientTransport(MCP_URL);

  stdio.onmessage = (msg) => {
    void httpClient.send(msg).catch((err) => {
      process.stderr.write(`[serial-nexus stdio-bridge] HTTP send error: ${String(err)}\n`);
    });
  };

  httpClient.onmessage = (msg) => {
    void stdio.send(msg).catch((err) => {
      process.stderr.write(`[serial-nexus stdio-bridge] Stdio send error: ${String(err)}\n`);
    });
  };

  stdio.onclose = () => {
    void httpClient.close();
    process.exit(0);
  };

  httpClient.onerror = (err) => {
    process.stderr.write(`[serial-nexus stdio-bridge] HTTP transport error: ${String(err)}\n`);
  };

  await httpClient.start();
  await stdio.start();
}

main().catch((err) => {
  process.stderr.write(`[serial-nexus stdio-bridge] Fatal: ${String(err)}\n`);
  process.exit(1);
});
