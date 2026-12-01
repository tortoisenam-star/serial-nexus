import { createServer, type Server as HttpServer } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cors from 'cors';
import express, { type Express } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type {
  ChecksumAlgo,
  DeclarativeProtocolSpec,
  PacketRecord,
  SequenceStep,
  SerialSessionSnapshot,
  TriggerAlertEvent,
  WatchItemState,
  WorkspaceProfile,
  WorkspaceUiState,
} from '@serial-nexus/shared';
import { createSerialNexusMcpServer } from '../mcp/createMcpServer.js';
import {
  parseDeclarativeYamlOrJson,
  serializeDeclarativeToYaml,
} from '../protocols/DeclarativeProtocolCompiler.js';
import {
  analyzePacketCorpus,
  generateProtocolSpecDocument,
  parseCFirmwareSnippet,
} from '../protocols/ReverseEngineerEngine.js';
import type { SessionManager } from '../sessions/SessionManager.js';
import { SequenceRunner } from '../sessions/SequenceRunner.js';

export function getLanAccessUrls(port: number): Array<{ iface: string; address: string; url: string }> {
  const nets = os.networkInterfaces();
  const out: Array<{ iface: string; address: string; url: string }> = [];
  for (const [iface, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    for (const a of addrs) {
      if (a.family === 'IPv4' && !a.internal) {
        out.push({
          iface,
          address: a.address,
          url: `http://${a.address}:${port}`,
        });
      }
    }
  }
  return out;
}

export interface ServerBundle {
  app: Express;
  httpServer: HttpServer;
  wss: WebSocketServer;
  close: () => Promise<void>;
}

export function createHttpServer(
  manager: SessionManager,
  opts: { port: number; webDistDir?: string }
): ServerBundle {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '10mb' }));

  const seqRunner = new SequenceRunner(manager);

  // ===== Health & Network Info =====
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      name: 'Serial Nexus',
      version: '1.0.0',
      port: opts.port,
      lanUrls: getLanAccessUrls(opts.port),
      sessionCount: manager.listSessions().length,
    });
  });

  // ===== Ports & Sessions =====
  app.get('/api/ports', async (_req, res) => {
    res.json(await manager.transportMgr.listPorts());
  });

  app.get('/api/sessions', (_req, res) => {
    res.json(manager.listSessions());
  });

  app.post('/api/sessions', async (req, res) => {
    try {
      const body = req.body as Partial<SerialSessionSnapshot> & {
        portPath?: string;
        autoOpen?: boolean;
      };
      const snap = manager.createSession(body);
      if (body.autoOpen !== false) {
        await manager.getSession(snap.id)?.open();
      }
      res.json(manager.getSession(snap.id)?.toSnapshot() ?? snap);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch('/api/sessions/:id', async (req, res) => {
    try {
      const s = manager.getSession(req.params.id);
      if (!s) {
        res.status(404).json({ error: 'Session not found' });
        return;
      }
      res.json(await s.updateConfig(req.body as Partial<SerialSessionSnapshot>));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/api/sessions/:id', async (req, res) => {
    const ok = await manager.deleteSession(req.params.id);
    res.json({ deleted: ok });
  });

  app.post('/api/sessions/:id/open', async (req, res) => {
    try {
      const s = manager.getSession(req.params.id);
      if (!s) {
        res.status(404).json({ error: 'Session not found' });
        return;
      }
      await s.open();
      res.json(s.toSnapshot());
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/sessions/:id/close', async (req, res) => {
    const s = manager.getSession(req.params.id);
    if (!s) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    await s.close();
    res.json(s.toSnapshot());
  });

  app.post('/api/sessions/:id/signals', async (req, res) => {
    try {
      const s = manager.getSession(req.params.id);
      if (!s) {
        res.status(404).json({ error: 'Session not found' });
        return;
      }
      const signals = await s.setModemSignals(req.body as { rts?: boolean; dtr?: boolean });
      res.json(signals);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ===== TX / Modbus Write / Packets / Watches =====
  app.post('/api/sessions/:id/send', async (req, res) => {
    try {
      const s = manager.getSession(req.params.id);
      if (!s) {
        res.status(404).json({ error: 'Session not found' });
        return;
      }
      const result = await s.sendFromInput(
        req.body as {
          mode: 'hex' | 'ascii';
          payload: string;
          appendChecksum?: ChecksumAlgo;
          appendCrlf?: boolean;
          expectResponse?: boolean;
        }
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/sessions/:id/modbus-write', async (req, res) => {
    try {
      const s = manager.getSession(req.params.id);
      if (!s) {
        res.status(404).json({ error: 'Session not found' });
        return;
      }
      const { slaveId = 1, address = 0, values = [0], isCoil = false } = req.body as {
        slaveId?: number;
        address?: number;
        values?: number[];
        isCoil?: boolean;
      };
      const protoId = s.protocolId === 'modbus-ascii' ? 'modbus-ascii' : 'modbus-rtu';
      const plugin = manager.registry.getPlugin(protoId);
      const fc = isCoil ? 5 : values.length > 1 ? 16 : 6;
      const bytes = plugin.encode!(
        { action: 'modbus_write', slaveId, functionCode: fc, startAddress: address, values },
        { sessionId: s.id }
      );
      res.json(await s.sendRaw(bytes, { expectResponse: true }));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/sessions/:id/packets', (req, res) => {
    const s = manager.getSession(req.params.id);
    if (!s) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    res.json(
      s.getPackets({
        limit: Number(req.query.limit || 250),
        onlyErrors: req.query.onlyErrors === 'true',
        onlyBookmarked: req.query.onlyBookmarked === 'true',
        hexContains: req.query.hexContains ? String(req.query.hexContains) : undefined,
        textContains: req.query.textContains ? String(req.query.textContains) : undefined,
      })
    );
  });

  app.post('/api/sessions/:id/clear', (req, res) => {
    const s = manager.getSession(req.params.id);
    if (!s) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    s.clearPackets();
    res.json({ ok: true });
  });

  app.get('/api/sessions/:id/watches', (req, res) => {
    const s = manager.getSession(req.params.id);
    if (!s) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    res.json(s.getWatchItems());
  });

  // ===== Unified Multi-Port Endpoints =====
  app.get('/api/unified/packets', (req, res) => {
    const ids = req.query.sessionIds
      ? String(req.query.sessionIds).split(',').filter(Boolean)
      : undefined;
    res.json(
      manager.getMergedPackets({
        sessionIds: ids,
        limit: Number(req.query.limit || 400),
        onlyErrors: req.query.onlyErrors === 'true',
        onlyBookmarked: req.query.onlyBookmarked === 'true',
        hexContains: req.query.hexContains ? String(req.query.hexContains) : undefined,
        textContains: req.query.textContains ? String(req.query.textContains) : undefined,
      })
    );
  });

  app.get('/api/unified/watches', (req, res) => {
    const ids = req.query.sessionIds
      ? String(req.query.sessionIds).split(',').filter(Boolean)
      : undefined;
    res.json(manager.getAllWatchItems(ids));
  });

  app.post('/api/unified/analyze-window', (req, res) => {
    res.json(manager.analyzeMultiPortWindow(req.body || {}));
  });

  app.post('/api/sequences/run', async (req, res) => {
    try {
      const { steps } = req.body as { steps: SequenceStep[] };
      if (!Array.isArray(steps) || steps.length === 0) {
        res.status(400).json({ error: 'steps array is required' });
        return;
      }
      res.json(await seqRunner.run(steps));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ===== Protocols Studio & Hot-Reload =====
  app.get('/api/protocols', (_req, res) => {
    res.json(manager.registry.listSummaries());
  });

  app.get('/api/protocols/:id', (req, res) => {
    const data = manager.registry.getPluginWithSource(req.params.id);
    if (!data) {
      res.status(404).json({ error: 'Protocol not found' });
      return;
    }
    res.json(data);
  });

  app.post('/api/protocols/test', async (req, res) => {
    const { sourceCode, format, sampleHexFrames } = req.body as {
      sourceCode: string;
      format: 'yaml' | 'json' | 'ts';
      sampleHexFrames: string[];
    };
    res.json(await manager.registry.dryRunTest(sourceCode, format, sampleHexFrames || []));
  });

  app.post('/api/protocols/save', async (req, res) => {
    try {
      const { fileName, sourceCode } = req.body as { fileName: string; sourceCode: string };
      res.json(await manager.registry.savePluginFile(fileName, sourceCode));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/protocols/reverse-engineer', (req, res) => {
    try {
      const { hexSamples, sessionId, limit, baselineHex, currentHex, protocolId, protocolName } =
        (req.body || {}) as {
          hexSamples?: string[];
          sessionId?: string;
          limit?: number;
          baselineHex?: string;
          currentHex?: string;
          protocolId?: string;
          protocolName?: string;
        };
      let samples = Array.isArray(hexSamples) ? hexSamples : [];
      if (samples.length === 0 && sessionId) {
        const s = manager.getSession(sessionId);
        if (s) {
          samples = s.getPackets({ limit: limit ?? 60 }).map((p) => p.rawHex);
        }
      }
      res.json(
        analyzePacketCorpus({
          hexSamples: samples,
          baselineHex,
          currentHex,
          protocolId,
          protocolName,
        })
      );
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/protocols/parse-c', (req, res) => {
    try {
      const { code, protocolId, protocolName } = (req.body || {}) as {
        code: string;
        protocolId?: string;
        protocolName?: string;
      };
      if (!code || typeof code !== 'string') {
        res.status(400).json({ error: 'code string is required' });
        return;
      }
      res.json(parseCFirmwareSnippet(code, protocolId, protocolName));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/protocols/export-spec', (req, res) => {
    try {
      const { sourceCode, format, spec, protocolId, docFormat } = (req.body || {}) as {
        sourceCode?: string;
        format?: 'yaml' | 'json';
        spec?: DeclarativeProtocolSpec;
        protocolId?: string;
        docFormat?: 'markdown' | 'csv';
      };
      let resolvedSpec: DeclarativeProtocolSpec | undefined = spec;
      if (!resolvedSpec && sourceCode) {
        resolvedSpec = parseDeclarativeYamlOrJson(sourceCode, format ?? 'yaml');
      } else if (!resolvedSpec && protocolId) {
        const pluginWithSrc = manager.registry.getPluginWithSource(protocolId);
        if (pluginWithSrc?.sourceCode) {
          const fmt =
            pluginWithSrc.summary.sourceType === 'declarative-json' ? 'json' : 'yaml';
          resolvedSpec = parseDeclarativeYamlOrJson(pluginWithSrc.sourceCode, fmt);
        }
      }
      if (!resolvedSpec) {
        res.status(400).json({ error: 'Provide sourceCode, spec, or a declarative protocolId' });
        return;
      }
      res.json(generateProtocolSpecDocument(resolvedSpec, docFormat ?? 'markdown'));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/protocols/spec-convert', (req, res) => {
    try {
      const { sourceCode, format, spec } = (req.body || {}) as {
        sourceCode?: string;
        format?: 'yaml' | 'json';
        spec?: DeclarativeProtocolSpec;
      };
      if (sourceCode) {
        const parsed = parseDeclarativeYamlOrJson(sourceCode, format ?? 'yaml');
        res.json({ spec: parsed });
        return;
      }
      if (spec) {
        const yaml = serializeDeclarativeToYaml(spec);
        res.json({ yaml, json: JSON.stringify(spec, null, 2) });
        return;
      }
      res.status(400).json({ error: 'Provide sourceCode or spec' });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ===== SQLite Recordings, Export/Import & Replay/Reparse =====
  app.get('/api/recordings', (_req, res) => {
    res.json({
      recordings: manager.storage.listRecordings(),
      activeGroupRecording: manager.getActiveGroupRecording(),
    });
  });

  app.post('/api/recordings/session/:id/start', (req, res) => {
    try {
      const name = (req.body as { name?: string })?.name;
      res.json(manager.startSessionRecording(req.params.id, name));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/recordings/session/:id/stop', (req, res) => {
    res.json(manager.stopSessionRecording(req.params.id));
  });

  app.post('/api/recordings/group/start', (req, res) => {
    const { sessionIds, name } = (req.body || {}) as { sessionIds?: string[]; name?: string };
    res.json(manager.startGroupRecording(sessionIds, name));
  });

  app.post('/api/recordings/group/stop', (_req, res) => {
    res.json(manager.stopGroupRecording());
  });

  app.get('/api/recordings/:id/packets', (req, res) => {
    res.json(
      manager.storage.queryPackets({
        recordingId: req.params.id,
        onlyErrors: req.query.onlyErrors === 'true',
        onlyBookmarked: req.query.onlyBookmarked === 'true',
        limit: Number(req.query.limit || 1000),
      })
    );
  });

  app.post('/api/recordings/:id/reparse', (req, res) => {
    try {
      const { protocolIdOverride } = (req.body || {}) as { protocolIdOverride?: string };
      res.json(
        manager.storage.reparseRecording(req.params.id, manager.registry, protocolIdOverride)
      );
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/recordings/:id/export', (req, res) => {
    const format = (req.query.format as 'jsonl' | 'csv' | 'hex') || 'jsonl';
    const content = manager.storage.exportRecording(req.params.id, format);
    const ext = format === 'hex' ? 'hex.log' : format;
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.id}.${ext}"`);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(content);
  });

  app.post('/api/recordings/import-hex', (req, res) => {
    try {
      const { name, hexText, protocolId } = req.body as {
        name: string;
        hexText: string;
        protocolId?: string;
      };
      const lines = hexText.split(/\r?\n/);
      res.json(
        manager.storage.importHexLogAsRecording(
          name || `Imported ${new Date().toLocaleTimeString()}`,
          lines,
          manager.registry,
          protocolId || 'raw-gap'
        )
      );
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/api/recordings/:id', (req, res) => {
    manager.storage.deleteRecording(req.params.id);
    res.json({ deleted: true });
  });

  // ===== Workspace State & .snx.json Profiles =====
  app.get('/api/workspace', (_req, res) => {
    res.json(manager.getWorkspaceProfile());
  });

  app.patch('/api/workspace/ui', (req, res) => {
    res.json(manager.updateUiState(req.body as Partial<WorkspaceUiState>));
  });

  app.post('/api/workspace/apply', async (req, res) => {
    try {
      res.json(await manager.applyWorkspaceProfile(req.body as WorkspaceProfile, true));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/profiles', (_req, res) => {
    res.json(manager.listProfiles());
  });

  app.post('/api/profiles/save', (req, res) => {
    const { name } = req.body as { name: string };
    res.json(manager.saveProfileAs(name || 'Custom Profile'));
  });

  app.post('/api/profiles/load', async (req, res) => {
    try {
      const { fileName } = req.body as { fileName: string };
      res.json(await manager.loadProfileFile(fileName));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ===== Streamable HTTP MCP Endpoint (Stateless for concurrent AI clients) =====
  app.post('/mcp', async (req, res) => {
    const server = createSerialNexusMcpServer(manager);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: err instanceof Error ? err.message : 'MCP error' },
          id: null,
        });
      }
    }
  });

  app.get('/mcp', (_req, res) => {
    res.status(405).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed on stateless /mcp endpoint; use POST' },
      id: null,
    });
  });

  // ===== Serve Static Built Web UI =====
  if (opts.webDistDir && fs.existsSync(opts.webDistDir)) {
    app.use(express.static(opts.webDistDir));
    app.get(/.*/, (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/mcp')) {
        next();
        return;
      }
      res.sendFile(path.join(opts.webDistDir!, 'index.html'));
    });
  }

  // ===== Batched WebSocket Hub (50ms window for 60fps UI) =====
  const httpServer = createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  let pendingPackets: PacketRecord[] = [];
  const pendingWatches = new Map<string, WatchItemState>();
  let pendingAlerts: TriggerAlertEvent[] = [];

  const broadcast = (payload: unknown) => {
    const text = JSON.stringify(payload);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(text);
      }
    }
  };

  const batchTimer = setInterval(() => {
    if (
      pendingPackets.length === 0 &&
      pendingWatches.size === 0 &&
      pendingAlerts.length === 0
    ) {
      return;
    }
    const packets = pendingPackets;
    const watches = [...pendingWatches.values()];
    const alerts = pendingAlerts;
    pendingPackets = [];
    pendingWatches.clear();
    pendingAlerts = [];
    broadcast({ type: 'batch', packets, watches, alerts });
  }, 50);

  const onPacket = (pkt: PacketRecord, changedWatches: WatchItemState[]) => {
    pendingPackets.push(pkt);
    for (const w of changedWatches) {
      pendingWatches.set(`${w.sessionId}::${w.key}`, w);
    }
  };
  const onSessionUpdate = (snap: SerialSessionSnapshot) => {
    broadcast({ type: 'sessionUpdate', session: snap });
  };
  const onSessionCreated = (snap: SerialSessionSnapshot) => {
    broadcast({ type: 'sessionCreated', session: snap });
  };
  const onSessionDeleted = (sessionId: string) => {
    broadcast({ type: 'sessionDeleted', sessionId });
  };
  const onTrigger = (alert: TriggerAlertEvent) => {
    pendingAlerts.push(alert);
  };
  const onProtocolsReloaded = (protocols: unknown) => {
    broadcast({ type: 'protocolsReloaded', protocols });
  };

  manager.on('packet', onPacket);
  manager.on('sessionUpdate', onSessionUpdate);
  manager.on('sessionCreated', onSessionCreated);
  manager.on('sessionDeleted', onSessionDeleted);
  manager.on('trigger', onTrigger);
  manager.on('protocolsReloaded', onProtocolsReloaded);

  wss.on('connection', (ws) => {
    ws.send(
      JSON.stringify({
        type: 'hello',
        workspace: manager.getWorkspaceProfile(),
        protocols: manager.registry.listSummaries(),
        watches: manager.getAllWatchItems(),
        recentPackets: manager.getMergedPackets({ limit: 180 }),
        activeGroupRecording: manager.getActiveGroupRecording(),
      })
    );
  });

  const close = async () => {
    clearInterval(batchTimer);
    manager.off('packet', onPacket);
    manager.off('sessionUpdate', onSessionUpdate);
    manager.off('sessionCreated', onSessionCreated);
    manager.off('sessionDeleted', onSessionDeleted);
    manager.off('trigger', onTrigger);
    manager.off('protocolsReloaded', onProtocolsReloaded);
    for (const c of wss.clients) c.terminate();
    await new Promise<void>((r) => wss.close(() => r()));
    httpServer.closeAllConnections?.();
    await new Promise<void>((r) => httpServer.close(() => r()));
  };

  return { app, httpServer, wss, close };
}
