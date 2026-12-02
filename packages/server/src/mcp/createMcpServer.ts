import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  hexToBytes,
  type ChecksumAlgo,
  type DeclarativeProtocolSpec,
  type PollBlock,
  type RegisterMapEntry,
  type SequenceStep,
} from '@serial-nexus/shared';
import { parseDeclarativeYamlOrJson } from '../protocols/DeclarativeProtocolCompiler.js';
import {
  analyzePacketCorpus,
  generateProtocolSpecDocument,
  parseCFirmwareSnippet,
} from '../protocols/ReverseEngineerEngine.js';
import type { SessionManager } from '../sessions/SessionManager.js';
import { SequenceRunner } from '../sessions/SequenceRunner.js';

function jsonResult(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  };
}

export function createSerialNexusMcpServer(manager: SessionManager): McpServer {
  const mcp = new McpServer({
    name: 'serial-nexus',
    version: '1.0.0',
  });

  const seqRunner = new SequenceRunner(manager);

  // ===== 1. Port & Session Management =====

  mcp.registerTool(
    'list_ports',
    {
      description: 'List all available Windows physical COM ports and built-in virtual SIM:// embedded ports.',
    },
    async () => jsonResult(await manager.transportMgr.listPorts())
  );

  mcp.registerTool(
    'list_sessions',
    {
      description: 'List all configured serial port sessions, their open status, mode, protocol, and metrics.',
    },
    async () => jsonResult(manager.listSessions())
  );

  mcp.registerTool(
    'create_session',
    {
      description: 'Create a new serial port session (and optionally open it immediately).',
      inputSchema: {
        id: z.string().optional(),
        label: z.string().optional(),
        portPath: z.string().describe('COM port path (e.g. COM3) or SIM:// port path'),
        baudRate: z.number().int().optional().default(115200),
        parity: z.enum(['none', 'even', 'odd', 'mark', 'space']).optional().default('none'),
        dataBits: z.union([z.literal(5), z.literal(6), z.literal(7), z.literal(8)]).optional().default(8),
        stopBits: z.union([z.literal(1), z.literal(1.5), z.literal(2)]).optional().default(1),
        mode: z.enum(['poller', 'sniffer', 'slave']).optional().default('poller'),
        protocolId: z.string().optional().default('modbus-rtu'),
        packetTimeoutMs: z.number().int().min(0).nullable().optional(),
        autoOpen: z.boolean().optional().default(true),
      },
    },
    async (args) => {
      const snap = manager.createSession({
        id: args.id,
        label: args.label,
        mode: args.mode,
        protocolId: args.protocolId,
        packetTimeoutMs: args.packetTimeoutMs,
        serialConfig: {
          portPath: args.portPath,
          baudRate: args.baudRate,
          dataBits: args.dataBits,
          stopBits: args.stopBits,
          parity: args.parity,
          rtscts: false,
          autoReconnect: true,
          rts: true,
          dtr: true,
        },
      });
      if (args.autoOpen) {
        await manager.getSession(snap.id)?.open();
      }
      return jsonResult(manager.getSession(snap.id)?.toSnapshot() ?? snap);
    }
  );

  mcp.registerTool(
    'open_port',
    {
      description: 'Open the serial port for an existing session.',
      inputSchema: { sessionId: z.string() },
    },
    async ({ sessionId }) => {
      const s = manager.getSession(sessionId);
      if (!s) throw new Error(`Session "${sessionId}" not found`);
      await s.open();
      return jsonResult(s.toSnapshot());
    }
  );

  mcp.registerTool(
    'close_port',
    {
      description: 'Close the serial port for an existing session.',
      inputSchema: { sessionId: z.string() },
    },
    async ({ sessionId }) => {
      const s = manager.getSession(sessionId);
      if (!s) throw new Error(`Session "${sessionId}" not found`);
      await s.close();
      return jsonResult(s.toSnapshot());
    }
  );

  mcp.registerTool(
    'configure_session',
    {
      description: 'Update session configuration (baudRate, parity, mode, protocolId, packetTimeoutMs, responseTimeoutMs, etc.).',
      inputSchema: {
        sessionId: z.string(),
        label: z.string().optional(),
        mode: z.enum(['poller', 'sniffer', 'slave']).optional(),
        protocolId: z.string().optional(),
        baudRate: z.number().int().optional(),
        parity: z.enum(['none', 'even', 'odd', 'mark', 'space']).optional(),
        portPath: z.string().optional(),
        packetTimeoutMs: z.number().int().min(0).nullable().optional(),
        responseTimeoutMs: z.number().int().optional(),
        interPollDelayMs: z.number().int().optional(),
      },
    },
    async (args) => {
      const s = manager.getSession(args.sessionId);
      if (!s) throw new Error(`Session "${args.sessionId}" not found`);
      const updated = await s.updateConfig({
        label: args.label,
        mode: args.mode,
        protocolId: args.protocolId,
        packetTimeoutMs: args.packetTimeoutMs,
        responseTimeoutMs: args.responseTimeoutMs,
        interPollDelayMs: args.interPollDelayMs,
        serialConfig:
          args.baudRate || args.parity || args.portPath
            ? {
                ...s.serialConfig,
                baudRate: args.baudRate ?? s.serialConfig.baudRate,
                parity: args.parity ?? s.serialConfig.parity,
                portPath: args.portPath ?? s.serialConfig.portPath,
              }
            : undefined,
      });
      return jsonResult(updated);
    }
  );

  mcp.registerTool(
    'set_modem_signals',
    {
      description: 'Toggle RTS/DTR hardware control lines and inspect CTS/DSR/DCD signals.',
      inputSchema: {
        sessionId: z.string(),
        rts: z.boolean().optional(),
        dtr: z.boolean().optional(),
      },
    },
    async ({ sessionId, rts, dtr }) => {
      const s = manager.getSession(sessionId);
      if (!s) throw new Error(`Session "${sessionId}" not found`);
      return jsonResult(await s.setModemSignals({ rts, dtr }));
    }
  );

  mcp.registerTool(
    'delete_session',
    {
      description: 'Close and delete a serial session.',
      inputSchema: { sessionId: z.string() },
    },
    async ({ sessionId }) => jsonResult({ deleted: await manager.deleteSession(sessionId) })
  );

  // ===== 2. Active TX, Modbus, Poller & Slave HIL =====

  mcp.registerTool(
    'send_packet',
    {
      description: 'Transmit raw Hex or ASCII bytes on a serial session, optionally appending a checksum and awaiting response.',
      inputSchema: {
        sessionId: z.string(),
        mode: z.enum(['hex', 'ascii']).default('hex'),
        payload: z.string().describe('Hex string like "01 03 00 00 00 02" or ASCII string'),
        appendChecksum: z
          .enum([
            'none',
            'crc16_modbus',
            'crc16_ccitt',
            'crc16_xmodem',
            'crc8',
            'lrc',
            'xor8',
            'sum8',
            'twos_complement_8',
            'sum16_be',
            'sum16_le',
          ])
          .optional()
          .default('none'),
        appendCrlf: z.boolean().optional().default(false),
        expectResponse: z.boolean().optional().default(true),
      },
    },
    async (args) => {
      const s = manager.getSession(args.sessionId);
      if (!s) throw new Error(`Session "${args.sessionId}" not found`);
      return jsonResult(
        await s.sendFromInput({
          mode: args.mode,
          payload: args.payload,
          appendChecksum: args.appendChecksum as ChecksumAlgo,
          appendCrlf: args.appendCrlf,
          expectResponse: args.expectResponse,
        })
      );
    }
  );

  mcp.registerTool(
    'modbus_read',
    {
      description: 'Send a Modbus RTU/ASCII read request (FC 1,2,3,4) and return decoded response.',
      inputSchema: {
        sessionId: z.string(),
        slaveId: z.number().int().min(1).max(247).default(1),
        functionCode: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).default(3),
        startAddress: z.number().int().min(0).max(65535),
        quantity: z.number().int().min(1).max(125).default(1),
      },
    },
    async (args) => {
      const s = manager.getSession(args.sessionId);
      if (!s) throw new Error(`Session "${args.sessionId}" not found`);
      const protoId = s.protocolId === 'modbus-ascii' ? 'modbus-ascii' : 'modbus-rtu';
      const plugin = manager.registry.getPlugin(protoId);
      const bytes = plugin.encode!(
        {
          action: 'modbus_read',
          slaveId: args.slaveId,
          functionCode: args.functionCode,
          startAddress: args.startAddress,
          quantity: args.quantity,
        },
        { sessionId: s.id }
      );
      return jsonResult(await s.sendRaw(bytes, { expectResponse: true }));
    }
  );

  mcp.registerTool(
    'modbus_write',
    {
      description: 'Write a single/multiple Modbus holding register (FC 6/16) or coil (FC 5).',
      inputSchema: {
        sessionId: z.string(),
        slaveId: z.number().int().min(1).max(247).default(1),
        address: z.number().int().min(0).max(65535),
        values: z.array(z.number().int()).min(1),
        isCoil: z.boolean().optional().default(false),
      },
    },
    async (args) => {
      const s = manager.getSession(args.sessionId);
      if (!s) throw new Error(`Session "${args.sessionId}" not found`);
      const protoId = s.protocolId === 'modbus-ascii' ? 'modbus-ascii' : 'modbus-rtu';
      const plugin = manager.registry.getPlugin(protoId);
      const fc = args.isCoil ? 5 : args.values.length > 1 ? 16 : 6;
      const bytes = plugin.encode!(
        {
          action: 'modbus_write',
          slaveId: args.slaveId,
          functionCode: fc,
          startAddress: args.address,
          values: args.values,
        },
        { sessionId: s.id }
      );
      return jsonResult(await s.sendRaw(bytes, { expectResponse: true }));
    }
  );

  mcp.registerTool(
    'upsert_poll_block',
    {
      description: 'Create or update a periodic polling block in a session.',
      inputSchema: {
        sessionId: z.string(),
        id: z.string().optional(),
        name: z.string(),
        enabled: z.boolean().default(true),
        intervalMs: z.number().int().min(50).default(500),
        slaveId: z.number().int().min(1).max(247).default(1),
        functionCode: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).default(3),
        startAddress: z.number().int().min(0).default(0),
        quantity: z.number().int().min(1).max(125).default(8),
      },
    },
    async (args) => {
      const s = manager.getSession(args.sessionId);
      if (!s) throw new Error(`Session "${args.sessionId}" not found`);
      const blockId = args.id || `poll_${Date.now().toString(36)}`;
      const blocks = [...s.pollBlocks];
      const existingIdx = blocks.findIndex((b) => b.id === blockId);
      const next: PollBlock = {
        id: blockId,
        name: args.name,
        enabled: args.enabled,
        intervalMs: args.intervalMs,
        protocolId: s.protocolId,
        slaveId: args.slaveId,
        functionCode: args.functionCode,
        startAddress: args.startAddress,
        quantity: args.quantity,
        txCount: existingIdx >= 0 ? blocks[existingIdx].txCount : 0,
        rxCount: existingIdx >= 0 ? blocks[existingIdx].rxCount : 0,
        timeoutCount: existingIdx >= 0 ? blocks[existingIdx].timeoutCount : 0,
        crcErrorCount: existingIdx >= 0 ? blocks[existingIdx].crcErrorCount : 0,
      };
      if (existingIdx >= 0) blocks[existingIdx] = next;
      else blocks.push(next);
      return jsonResult(await s.updateConfig({ pollBlocks: blocks }));
    }
  );

  mcp.registerTool(
    'delete_poll_block',
    {
      description: 'Remove a periodic poll block from a session.',
      inputSchema: { sessionId: z.string(), pollBlockId: z.string() },
    },
    async ({ sessionId, pollBlockId }) => {
      const s = manager.getSession(sessionId);
      if (!s) throw new Error(`Session "${sessionId}" not found`);
      return jsonResult(
        await s.updateConfig({
          pollBlocks: s.pollBlocks.filter((b) => b.id !== pollBlockId),
        })
      );
    }
  );

  mcp.registerTool(
    'configure_slave_responder',
    {
      description: 'Configure Slave Auto-Responder (HIL-lite) registers, signal generators, and response delay.',
      inputSchema: {
        sessionId: z.string(),
        enabled: z.boolean().optional(),
        slaveId: z.number().int().optional(),
        responseDelayMs: z.number().int().min(0).optional(),
        registers: z.record(z.number().int()).optional(),
      },
    },
    async (args) => {
      const s = manager.getSession(args.sessionId);
      if (!s) throw new Error(`Session "${args.sessionId}" not found`);
      const nextReg: Record<number, number> = { ...s.slaveConfig.registers };
      if (args.registers) {
        for (const [k, v] of Object.entries(args.registers)) {
          nextReg[Number(k)] = v & 0xffff;
        }
      }
      const updated = await s.updateConfig({
        slaveConfig: {
          ...s.slaveConfig,
          enabled: args.enabled ?? s.slaveConfig.enabled,
          slaveId: args.slaveId ?? s.slaveConfig.slaveId,
          responseDelayMs: args.responseDelayMs ?? s.slaveConfig.responseDelayMs,
          registers: nextReg,
        },
      });
      return jsonResult(updated.slaveConfig);
    }
  );

  mcp.registerTool(
    'inject_slave_fault',
    {
      description: 'Inject communication faults on a Slave Responder (drop next N responses, drop rate %, corrupt CRC) to test MCU failsafe behavior.',
      inputSchema: {
        sessionId: z.string(),
        dropNextCount: z.number().int().min(0).optional(),
        dropRatePercent: z.number().min(0).max(100).optional(),
        corruptCrc: z.boolean().optional(),
      },
    },
    async (args) => {
      const s = manager.getSession(args.sessionId);
      if (!s) throw new Error(`Session "${args.sessionId}" not found`);
      const updated = await s.updateConfig({
        slaveConfig: {
          ...s.slaveConfig,
          faultInjection: {
            dropNextCount: args.dropNextCount ?? s.slaveConfig.faultInjection.dropNextCount,
            dropRatePercent: args.dropRatePercent ?? s.slaveConfig.faultInjection.dropRatePercent,
            corruptCrc: args.corruptCrc ?? s.slaveConfig.faultInjection.corruptCrc,
          },
        },
      });
      return jsonResult(updated.slaveConfig.faultInjection);
    }
  );

  // ===== 3. Observability & Diagnostics =====

  mcp.registerTool(
    'get_watch_snapshot',
    {
      description: 'Get current live Watch Table values (all decoded registers/fields) for one session or all sessions.',
      inputSchema: { sessionId: z.string().optional() },
    },
    async ({ sessionId }) => {
      if (sessionId) {
        const s = manager.getSession(sessionId);
        if (!s) throw new Error(`Session "${sessionId}" not found`);
        return jsonResult(s.getWatchItems());
      }
      return jsonResult(manager.getAllWatchItems());
    }
  );

  mcp.registerTool(
    'query_packets',
    {
      description: 'Query recent packets in memory or from a saved SQLite recording, with filters for errors, bookmarks, hex, or text.',
      inputSchema: {
        sessionId: z.string().optional(),
        recordingId: z.string().optional(),
        onlyErrors: z.boolean().optional().default(false),
        onlyBookmarked: z.boolean().optional().default(false),
        hexContains: z.string().optional(),
        textContains: z.string().optional(),
        limit: z.number().int().min(1).max(500).optional().default(60),
      },
    },
    async (args) => {
      if (args.recordingId) {
        return jsonResult(
          manager.storage.queryPackets({
            recordingId: args.recordingId,
            sessionId: args.sessionId,
            onlyErrors: args.onlyErrors,
            onlyBookmarked: args.onlyBookmarked,
            hexContains: args.hexContains,
            textContains: args.textContains,
            limit: args.limit,
          })
        );
      }
      if (args.sessionId) {
        const s = manager.getSession(args.sessionId);
        if (!s) throw new Error(`Session "${args.sessionId}" not found`);
        return jsonResult(s.getPackets(args));
      }
      return jsonResult(manager.getMergedPackets(args));
    }
  );

  mcp.registerTool(
    'inspect_packet_bytes',
    {
      description: 'Decode any raw Hex byte array through a specific protocol plugin to inspect ByteSpans and Fields.',
      inputSchema: {
        protocolId: z.string().default('modbus-rtu'),
        rawHex: z.string(),
      },
    },
    async ({ protocolId, rawHex }) => {
      const plugin = manager.registry.getPlugin(protocolId);
      const bytes = hexToBytes(rawHex);
      return jsonResult(
        plugin.decode(bytes, {
          sessionId: 'inspect',
          origin: 'BUS_RX',
          timestampMs: Date.now(),
        })
      );
    }
  );

  mcp.registerTool(
    'get_bookmarks',
    {
      description: 'Return all automatically or manually bookmarked anomaly/state-transition packets across sessions.',
      inputSchema: { sessionId: z.string().optional(), limit: z.number().int().optional().default(50) },
    },
    async ({ sessionId, limit }) => {
      const list = sessionId
        ? manager.getSession(sessionId)?.getPackets({ onlyBookmarked: true, limit }) ?? []
        : manager.getMergedPackets({ onlyBookmarked: true, limit });
      return jsonResult(list);
    }
  );

  mcp.registerTool(
    'get_session_metrics',
    {
      description: 'Return TX/RX counts, throughput, average/max RTT, CRC errors, and timeouts.',
      inputSchema: { sessionId: z.string().optional() },
    },
    async ({ sessionId }) => {
      if (sessionId) {
        const s = manager.getSession(sessionId);
        if (!s) throw new Error(`Session "${sessionId}" not found`);
        return jsonResult(s.toSnapshot().metrics);
      }
      return jsonResult(
        manager.listSessions().map((s) => ({
          sessionId: s.id,
          label: s.label,
          connected: s.connected,
          metrics: s.metrics,
        }))
      );
    }
  );

  // ===== 4. Protocol Engineering & Hot-Reload =====

  mcp.registerTool(
    'list_protocols',
    {
      description: 'List all built-in and custom YAML/JSON/TypeScript protocol plugins.',
    },
    async () => jsonResult(manager.registry.listSummaries())
  );

  mcp.registerTool(
    'get_protocol_plugin',
    {
      description: 'Get metadata and source code (for editable custom plugins) of a protocol plugin.',
      inputSchema: { protocolId: z.string() },
    },
    async ({ protocolId }) => {
      const res = manager.registry.getPluginWithSource(protocolId);
      if (!res) throw new Error(`Protocol "${protocolId}" not found`);
      return jsonResult(res);
    }
  );

  mcp.registerTool(
    'test_protocol_parser',
    {
      description:
        'Dry-run test a candidate declarative YAML/JSON or TypeScript protocol plugin against sample Hex frames (or recent packets captured from a live session) BEFORE saving.',
      inputSchema: {
        format: z.enum(['yaml', 'json', 'ts']),
        sourceCode: z.string(),
        sampleHexFrames: z.array(z.string()).optional(),
        fromSessionId: z.string().optional(),
        fromSessionLimit: z.number().int().optional().default(5),
      },
    },
    async (args) => {
      let samples = args.sampleHexFrames ?? [];
      if (samples.length === 0 && args.fromSessionId) {
        const s = manager.getSession(args.fromSessionId);
        if (s) {
          samples = s.getPackets({ limit: args.fromSessionLimit }).map((p) => p.rawHex);
        }
      }
      return jsonResult(await manager.registry.dryRunTest(args.sourceCode, args.format, samples));
    }
  );

  mcp.registerTool(
    'save_protocol_plugin',
    {
      description:
        'Save a custom protocol plugin file (.yaml, .json, or .protocol.ts) into workspace/plugins/ and immediately hot-reload all active sessions.',
      inputSchema: {
        fileName: z.string().describe('e.g. my-inverter.yaml or my-protocol.protocol.ts'),
        sourceCode: z.string(),
      },
    },
    async ({ fileName, sourceCode }) => {
      return jsonResult(await manager.registry.savePluginFile(fileName, sourceCode));
    }
  );

  mcp.registerTool(
    'import_register_map',
    {
      description: 'Apply a register map array to a serial session.',
      inputSchema: {
        sessionId: z.string(),
        registerMap: z.array(z.any()),
      },
    },
    async ({ sessionId, registerMap }) => {
      const s = manager.getSession(sessionId);
      if (!s) throw new Error(`Session "${sessionId}" not found`);
      const updated = await s.updateConfig({ registerMap: registerMap as RegisterMapEntry[] });
      return jsonResult({ count: updated.registerMap.length, sessionId: updated.id });
    }
  );

  mcp.registerTool(
    'reparse_recording',
    {
      description: 'Retroactively re-decode all raw frames in a SQLite recording using a specified or newly updated protocol plugin.',
      inputSchema: {
        recordingId: z.string(),
        protocolIdOverride: z.string().optional(),
      },
    },
    async ({ recordingId, protocolIdOverride }) => {
      const res = manager.storage.reparseRecording(recordingId, manager.registry, protocolIdOverride);
      return jsonResult({
        total: res.total,
        validCount: res.validCount,
        invalidCount: res.invalidCount,
        samplePackets: res.packets.slice(0, 10),
      });
    }
  );

  // ===== 5. Specialized Embedded Multi-UART AI Tools =====

  mcp.registerTool(
    'apply_device_profile',
    {
      description:
        'One-shot setup tool for AI agents reading firmware headers/specs: saves an optional custom protocol plugin, sets session protocol + registerMap + pollBlocks + macros in one call.',
      inputSchema: {
        sessionId: z.string(),
        pluginFileName: z.string().optional(),
        pluginSourceCode: z.string().optional(),
        protocolId: z.string(),
        registerMap: z.array(z.any()).optional(),
        pollBlocks: z.array(z.any()).optional(),
        macros: z.array(z.any()).optional(),
      },
    },
    async (args) => {
      const s = manager.getSession(args.sessionId);
      if (!s) throw new Error(`Session "${args.sessionId}" not found`);
      if (args.pluginFileName && args.pluginSourceCode) {
        await manager.registry.savePluginFile(args.pluginFileName, args.pluginSourceCode);
      }
      const updated = await s.updateConfig({
        protocolId: args.protocolId,
        registerMap: args.registerMap as RegisterMapEntry[] | undefined,
        pollBlocks: args.pollBlocks as PollBlock[] | undefined,
        macros: args.macros,
      });
      return jsonResult({ applied: true, session: updated });
    }
  );

  mcp.registerTool(
    'analyze_multi_port_window',
    {
      description:
        'Extract a time-synchronized merged packet timeline with Cross-Port Δt (ms) across all open UART/COM ports around a timestamp or bookmark packet ID to diagnose inter-board timing & behavioral bugs.',
      inputSchema: {
        centerTimestampMs: z.number().optional(),
        bookmarkPacketId: z.string().optional(),
        windowBeforeMs: z.number().int().optional().default(2000),
        windowAfterMs: z.number().int().optional().default(2000),
        sessionIds: z.array(z.string()).optional(),
      },
    },
    async (args) => jsonResult(manager.analyzeMultiPortWindow(args))
  );

  mcp.registerTool(
    'run_serial_sequence',
    {
      description:
        'Execute a multi-step behavioral HIL test sequence across multiple serial ports (e.g. write register or send hex -> wait -> assert watch value or packet) and return Pass/Fail timing diagnostics.',
      inputSchema: {
        steps: z.array(z.any()).min(1),
      },
    },
    async ({ steps }) => jsonResult(await seqRunner.run(steps as SequenceStep[]))
  );

  // ===== 6. Hybrid Reverse Engineering & Spec Generation Tools =====

  mcp.registerTool(
    'reverse_engineer_packets',
    {
      description:
        'Analyze captured hex packets (either provided directly or pulled from an active session) to auto-cluster variants by CMD/length, compute per-byte entropy heatmaps, solve standard + modified checksums (~invert, ^xorOut, +offset, endianness), perform baseline diff, and synthesize a draft multi-variant YAML protocol.',
      inputSchema: {
        hexSamples: z.array(z.string()).optional(),
        fromSessionId: z.string().optional(),
        fromSessionLimit: z.number().int().optional().default(50),
        baselineHex: z.string().optional(),
        currentHex: z.string().optional(),
        protocolId: z.string().optional(),
        protocolName: z.string().optional(),
      },
    },
    async (args) => {
      let samples = args.hexSamples ?? [];
      if (samples.length === 0 && args.fromSessionId) {
        const s = manager.getSession(args.fromSessionId);
        if (!s) throw new Error(`Session "${args.fromSessionId}" not found`);
        samples = s.getPackets({ limit: args.fromSessionLimit }).map((p) => p.rawHex);
      }
      return jsonResult(
        analyzePacketCorpus({
          hexSamples: samples,
          baselineHex: args.baselineHex,
          currentHex: args.currentHex,
          protocolId: args.protocolId,
          protocolName: args.protocolName,
        })
      );
    }
  );

  mcp.registerTool(
    'extract_c_protocol_hints',
    {
      description:
        'Parse a C/C++ firmware snippet (#define constants, packed struct & bitfields, tx_buf[] packing assignments, CRC/XOR hints) into a draft Serial Nexus declarative YAML protocol specification.',
      inputSchema: {
        code: z.string(),
        protocolId: z.string().optional(),
        protocolName: z.string().optional(),
      },
    },
    async ({ code, protocolId, protocolName }) =>
      jsonResult(parseCFirmwareSnippet(code, protocolId, protocolName))
  );

  mcp.registerTool(
    'generate_protocol_spec_doc',
    {
      description:
        'Export a verified declarative protocol definition (by protocolId or inline YAML/JSON sourceCode) into an engineering Markdown table or Excel-ready UTF-8 CSV specification.',
      inputSchema: {
        protocolId: z.string().optional(),
        sourceCode: z.string().optional(),
        format: z.enum(['yaml', 'json']).optional().default('yaml'),
        docFormat: z.enum(['markdown', 'csv']).optional().default('markdown'),
      },
    },
    async ({ protocolId, sourceCode, format, docFormat }) => {
      let resolvedSpec: DeclarativeProtocolSpec | undefined;
      if (sourceCode) {
        resolvedSpec = parseDeclarativeYamlOrJson(sourceCode, format);
      } else if (protocolId) {
        const pluginWithSrc = manager.registry.getPluginWithSource(protocolId);
        if (!pluginWithSrc?.sourceCode) {
          throw new Error(`Declarative YAML/JSON source not found for protocol "${protocolId}"`);
        }
        const fmt =
          pluginWithSrc.summary.sourceType === 'declarative-json' ? 'json' : 'yaml';
        resolvedSpec = parseDeclarativeYamlOrJson(pluginWithSrc.sourceCode, fmt);
      }
      if (!resolvedSpec) {
        throw new Error('Provide either protocolId (declarative) or sourceCode');
      }
      return jsonResult(generateProtocolSpecDocument(resolvedSpec, docFormat));
    }
  );

  return mcp;
}
