import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  hexToBytes,
  type DecodedPacket,
  type ProtocolPlugin,
  type ProtocolPluginSummary,
} from '@serial-nexus/shared';
import { modbusAsciiProtocol } from './builtins/modbus-ascii.js';
import { modbusRtuProtocol } from './builtins/modbus-rtu.js';
import { lineAsciiProtocol } from './builtins/line-ascii.js';
import { rawGapProtocol } from './builtins/raw-gap.js';
import { stxEtxBinaryProtocol } from './builtins/stx-etx-binary.js';
import { compileDeclarativeProtocol } from './DeclarativeProtocolCompiler.js';

interface RegisteredEntry {
  plugin: ProtocolPlugin;
  summary: ProtocolPluginSummary;
  sourceCode?: string;
}

export class PluginRegistry extends EventEmitter {
  private entries = new Map<string, RegisteredEntry>();
  private watcher: fs.FSWatcher | null = null;
  private reloadTimer: NodeJS.Timeout | null = null;

  constructor(private readonly pluginsDir: string) {
    super();
    this.registerBuiltins();
  }

  private registerBuiltins(): void {
    const builtins: ProtocolPlugin[] = [
      modbusRtuProtocol,
      modbusAsciiProtocol,
      stxEtxBinaryProtocol,
      lineAsciiProtocol,
      rawGapProtocol,
    ];
    for (const p of builtins) {
      this.entries.set(p.id, {
        plugin: p,
        summary: {
          id: p.id,
          name: p.name,
          version: p.version,
          description: p.description,
          sourceType: 'builtin',
          framing: p.framing,
          editable: false,
        },
      });
    }
  }

  async init(): Promise<void> {
    fs.mkdirSync(this.pluginsDir, { recursive: true });
    await this.reloadCustomPlugins();
    this.startWatching();
  }

  startWatching(): void {
    if (this.watcher) return;
    try {
      this.watcher = fs.watch(this.pluginsDir, () => {
        if (this.reloadTimer) clearTimeout(this.reloadTimer);
        this.reloadTimer = setTimeout(() => {
          void this.reloadCustomPlugins();
        }, 120);
      });
    } catch {
      // Ignore watch failure on restricted filesystems
    }
  }

  dispose(): void {
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.watcher?.close();
    this.watcher = null;
  }

  async reloadCustomPlugins(): Promise<void> {
    // Remove previous custom entries, keep builtins
    for (const [id, entry] of [...this.entries.entries()]) {
      if (entry.summary.sourceType !== 'builtin') {
        this.entries.delete(id);
      }
    }

    if (!fs.existsSync(this.pluginsDir)) return;
    const files = fs.readdirSync(this.pluginsDir).sort();

    for (const file of files) {
      const fullPath = path.join(this.pluginsDir, file);
      if (!fs.statSync(fullPath).isFile()) continue;

      if (file.endsWith('.yaml') || file.endsWith('.yml') || file.endsWith('.json')) {
        const format = file.endsWith('.json') ? 'json' : 'yaml';
        const content = fs.readFileSync(fullPath, 'utf8');
        try {
          const plugin = compileDeclarativeProtocol(content, format);
          this.entries.set(plugin.id, {
            plugin,
            sourceCode: content,
            summary: {
              id: plugin.id,
              name: plugin.name,
              version: plugin.version,
              description: plugin.description,
              sourceType: format === 'json' ? 'declarative-json' : 'declarative-yaml',
              filePath: fullPath,
              framing: plugin.framing,
              editable: true,
            },
          });
        } catch (err) {
          const errId = `error:${file}`;
          this.entries.set(errId, {
            plugin: rawGapProtocol,
            sourceCode: content,
            summary: {
              id: errId,
              name: `${file} (Load Error)`,
              version: '0.0.0',
              sourceType: format === 'json' ? 'declarative-json' : 'declarative-yaml',
              filePath: fullPath,
              framing: { mode: 'silence-gap', gapMs: 12 },
              editable: true,
              loadError: err instanceof Error ? err.message : String(err),
            },
          });
        }
      } else if (
        file.endsWith('.protocol.ts') ||
        file.endsWith('.protocol.js') ||
        file.endsWith('.protocol.mjs')
      ) {
        const content = fs.readFileSync(fullPath, 'utf8');
        try {
          const modUrl = `${pathToFileURL(fullPath).href}?v=${Date.now()}`;
          const mod = await import(modUrl);
          const plugin: ProtocolPlugin | undefined = mod.default ?? mod.plugin;
          if (!plugin || typeof plugin.decode !== 'function' || !plugin.id) {
            throw new Error('Script plugin must export default defineProtocol({ id, name, framing, decode })');
          }
          this.entries.set(plugin.id, {
            plugin,
            sourceCode: content,
            summary: {
              id: plugin.id,
              name: plugin.name,
              version: plugin.version ?? '1.0.0',
              description: plugin.description,
              sourceType: 'script-ts',
              filePath: fullPath,
              framing: plugin.framing ?? { mode: 'silence-gap', gapMs: 12 },
              editable: true,
            },
          });
        } catch (err) {
          const errId = `error:${file}`;
          this.entries.set(errId, {
            plugin: rawGapProtocol,
            sourceCode: content,
            summary: {
              id: errId,
              name: `${file} (Compile Error)`,
              version: '0.0.0',
              sourceType: 'script-ts',
              filePath: fullPath,
              framing: { mode: 'silence-gap', gapMs: 12 },
              editable: true,
              loadError: err instanceof Error ? err.message : String(err),
            },
          });
        }
      }
    }

    this.emit('reloaded', this.listSummaries());
  }

  listSummaries(): ProtocolPluginSummary[] {
    return [...this.entries.values()].map((e) => e.summary);
  }

  getPlugin(id: string): ProtocolPlugin {
    return this.entries.get(id)?.plugin ?? rawGapProtocol;
  }

  getPluginWithSource(id: string): { summary: ProtocolPluginSummary; sourceCode?: string } | null {
    const e = this.entries.get(id);
    if (!e) return null;
    return { summary: e.summary, sourceCode: e.sourceCode };
  }

  async dryRunTest(
    sourceCode: string,
    format: 'yaml' | 'json' | 'ts',
    sampleHexFrames: string[]
  ): Promise<{
    ok: boolean;
    error?: string;
    pluginSummary?: { id: string; name: string; version: string };
    results: Array<{ hex: string; decoded: DecodedPacket }>;
  }> {
    let plugin: ProtocolPlugin;
    try {
      if (format === 'yaml' || format === 'json') {
        plugin = compileDeclarativeProtocol(sourceTextOrThrow(sourceCode), format);
      } else {
        const tmpFile = path.join(this.pluginsDir, `.dryrun-${Date.now()}.protocol.ts`);
        fs.writeFileSync(tmpFile, sourceCode, 'utf8');
        try {
          const mod = await import(`${pathToFileURL(tmpFile).href}?v=${Date.now()}`);
          plugin = mod.default ?? mod.plugin;
          if (!plugin || typeof plugin.decode !== 'function') {
            throw new Error('Must export default defineProtocol(...)');
          }
        } finally {
          fs.rmSync(tmpFile, { force: true });
        }
      }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        results: [],
      };
    }

    const results: Array<{ hex: string; decoded: DecodedPacket }> = [];
    for (const hex of sampleHexFrames) {
      const bytes = hexToBytes(hex);
      try {
        const decoded = plugin.decode(bytes, {
          sessionId: 'dryrun',
          origin: 'BUS_RX',
          timestampMs: Date.now(),
        });
        results.push({ hex, decoded });
      } catch (err) {
        results.push({
          hex,
          decoded: {
            protocolId: plugin.id,
            protocolName: plugin.name,
            valid: false,
            role: 'raw',
            summary: `Plugin runtime error: ${err instanceof Error ? err.message : String(err)}`,
            spans: [],
            fields: [],
            errorReason: err instanceof Error ? err.message : String(err),
          },
        });
      }
    }

    return {
      ok: true,
      pluginSummary: { id: plugin.id, name: plugin.name, version: plugin.version },
      results,
    };
  }

  async savePluginFile(
    fileName: string,
    sourceCode: string
  ): Promise<{ filePath: string; summaries: ProtocolPluginSummary[] }> {
    const sanitized = path.basename(fileName).replace(/[^A-Za-z0-9._-]/g, '_');
    const validExt =
      sanitized.endsWith('.yaml') ||
      sanitized.endsWith('.yml') ||
      sanitized.endsWith('.json') ||
      sanitized.endsWith('.protocol.ts') ||
      sanitized.endsWith('.protocol.js');
    if (!validExt) {
      throw new Error(
        'Plugin filename must end with .yaml, .yml, .json, .protocol.ts, or .protocol.js'
      );
    }
    const target = path.join(this.pluginsDir, sanitized);
    fs.writeFileSync(target, sourceCode, 'utf8');
    await this.reloadCustomPlugins();
    return { filePath: target, summaries: this.listSummaries() };
  }
}

function sourceTextOrThrow(s: string): string {
  if (!s.trim()) throw new Error('Source code cannot be empty');
  return s;
}
