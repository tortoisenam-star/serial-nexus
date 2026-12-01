import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHttpServer, getLanAccessUrls } from './api/createHttpApp.js';
import { PluginRegistry } from './protocols/PluginRegistry.js';
import { TransportManager } from './serial/TransportManager.js';
import { SessionManager } from './sessions/SessionManager.js';
import { StorageEngine } from './storage/StorageEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const workspaceDir = process.env.SERIAL_NEXUS_WORKSPACE || path.join(repoRoot, 'workspace');
const pluginsDir = path.join(workspaceDir, 'plugins');
const dataDir = path.join(workspaceDir, 'data');
const profilesDir = path.join(workspaceDir, 'profiles');
const webDistDir = path.resolve(__dirname, '../../web/dist');
const port = Number(process.env.PORT || 4580);

async function main() {
  const transportMgr = new TransportManager();
  const registry = new PluginRegistry(pluginsDir);
  await registry.init();

  const storage = new StorageEngine(path.join(dataDir, 'serial-nexus.sqlite'));
  const manager = new SessionManager(dataDir, profilesDir, transportMgr, registry, storage);
  await manager.init(true);

  const serverBundle = createHttpServer(manager, { port, webDistDir });

  await new Promise<void>((resolve) => {
    serverBundle.httpServer.listen(port, '0.0.0.0', () => resolve());
  });

  const lanUrls = getLanAccessUrls(port);
  console.log(`\n=======================================================`);
  console.log(`  Serial Nexus Core Engine running on port ${port}`);
  console.log(`  Local Web UI : http://localhost:${port}`);
  for (const l of lanUrls) {
    console.log(`  Remote Web UI: ${l.url}  (${l.iface})`);
  }
  console.log(`  MCP Endpoint : http://localhost:${port}/mcp`);
  console.log(`  Plugins Dir  : ${pluginsDir}`);
  console.log(`=======================================================\n`);

  const shutdown = async () => {
    console.log('\nShutting down Serial Nexus...');
    await serverBundle.close();
    await manager.dispose();
    registry.dispose();
    storage.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('Failed to start Serial Nexus:', err);
  process.exit(1);
});
