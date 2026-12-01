import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  bytesToAsciiPrintable,
  bytesToHex,
  hexToBytes,
  type DecodedPacket,
  type PacketRecord,
  type RecordingInfo,
} from '@serial-nexus/shared';
import type { PluginRegistry } from '../protocols/PluginRegistry.js';

export interface PacketQueryFilter {
  recordingId?: string;
  sessionId?: string;
  portPath?: string;
  onlyErrors?: boolean;
  onlyBookmarked?: boolean;
  hexContains?: string;
  textContains?: string;
  fromTs?: number;
  toTs?: number;
  limit?: number;
  offset?: number;
}

export class StorageEngine {
  private db: DatabaseSync;

  constructor(private readonly dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS recordings (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        session_ids_json TEXT NOT NULL,
        port_paths_json TEXT NOT NULL,
        started_at_ms INTEGER NOT NULL,
        ended_at_ms INTEGER,
        packet_count INTEGER NOT NULL DEFAULT 0,
        is_group INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS packets (
        id TEXT PRIMARY KEY,
        recording_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        port_path TEXT NOT NULL,
        port_label TEXT NOT NULL,
        port_color TEXT NOT NULL,
        seq INTEGER NOT NULL,
        timestamp_ms INTEGER NOT NULL,
        delta_ms REAL NOT NULL,
        origin TEXT NOT NULL,
        role TEXT NOT NULL,
        turnaround_ms REAL,
        raw_bytes BLOB NOT NULL,
        raw_hex TEXT NOT NULL,
        raw_ascii TEXT NOT NULL,
        byte_length INTEGER NOT NULL,
        protocol_id TEXT NOT NULL,
        protocol_name TEXT NOT NULL,
        valid INTEGER NOT NULL,
        checksum_valid INTEGER,
        summary TEXT NOT NULL,
        decoded_json TEXT NOT NULL,
        bookmarked INTEGER NOT NULL DEFAULT 0,
        bookmark_reason TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_packets_rec_ts ON packets(recording_id, timestamp_ms, seq);
      CREATE INDEX IF NOT EXISTS idx_packets_rec_valid ON packets(recording_id, valid, checksum_valid);
    `);
  }

  close(): void {
    this.db.close();
  }

  startRecording(opts: {
    id: string;
    name: string;
    sessionIds: string[];
    portPaths: string[];
    isGroup: boolean;
  }): RecordingInfo {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO recordings (id, name, session_ids_json, port_paths_json, started_at_ms, packet_count, is_group)
         VALUES (?, ?, ?, ?, ?, 0, ?)`
      )
      .run(
        opts.id,
        opts.name,
        JSON.stringify(opts.sessionIds),
        JSON.stringify(opts.portPaths),
        now,
        opts.isGroup ? 1 : 0
      );

    return {
      id: opts.id,
      name: opts.name,
      sessionIds: opts.sessionIds,
      portPaths: opts.portPaths,
      startedAtMs: now,
      endedAtMs: null,
      packetCount: 0,
      isGroup: opts.isGroup,
    };
  }

  stopRecording(recordingId: string): RecordingInfo | null {
    const now = Date.now();
    this.db.prepare(`UPDATE recordings SET ended_at_ms = ? WHERE id = ?`).run(now, recordingId);
    return this.getRecording(recordingId);
  }

  getRecording(recordingId: string): RecordingInfo | null {
    const row = this.db
      .prepare(`SELECT * FROM recordings WHERE id = ?`)
      .get(recordingId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return this.mapRecordingRow(row);
  }

  listRecordings(): RecordingInfo[] {
    const rows = this.db
      .prepare(`SELECT * FROM recordings ORDER BY started_at_ms DESC LIMIT 200`)
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapRecordingRow(r));
  }

  deleteRecording(recordingId: string): void {
    this.db.prepare(`DELETE FROM packets WHERE recording_id = ?`).run(recordingId);
    this.db.prepare(`DELETE FROM recordings WHERE id = ?`).run(recordingId);
  }

  appendPacket(recordingId: string, pkt: PacketRecord): void {
    const rawBytes = hexToBytes(pkt.rawHex);
    const decodedJson = JSON.stringify({
      spans: pkt.spans,
      fields: pkt.fields,
      expectedChecksumHex: pkt.expectedChecksumHex,
      actualChecksumHex: pkt.actualChecksumHex,
      errorReason: pkt.errorReason,
    });

    this.db
      .prepare(
        `INSERT OR REPLACE INTO packets (
          id, recording_id, session_id, port_path, port_label, port_color,
          seq, timestamp_ms, delta_ms, origin, role, turnaround_ms,
          raw_bytes, raw_hex, raw_ascii, byte_length,
          protocol_id, protocol_name, valid, checksum_valid,
          summary, decoded_json, bookmarked, bookmark_reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        pkt.id,
        recordingId,
        pkt.sessionId,
        pkt.portPath,
        pkt.portLabel,
        pkt.portColor,
        pkt.seq,
        pkt.timestampMs,
        pkt.deltaMs,
        pkt.origin,
        pkt.role,
        pkt.turnaroundMs ?? null,
        rawBytes,
        pkt.rawHex,
        pkt.rawAscii,
        pkt.byteLength,
        pkt.protocolId,
        pkt.protocolName,
        pkt.valid ? 1 : 0,
        pkt.checksumValid === undefined ? null : pkt.checksumValid ? 1 : 0,
        pkt.summary,
        decodedJson,
        pkt.bookmarked ? 1 : 0,
        pkt.bookmarkReason ?? null
      );

    this.db
      .prepare(`UPDATE recordings SET packet_count = packet_count + 1 WHERE id = ?`)
      .run(recordingId);
  }

  queryPackets(filter: PacketQueryFilter): PacketRecord[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (filter.recordingId) {
      clauses.push('recording_id = ?');
      params.push(filter.recordingId);
    }
    if (filter.sessionId) {
      clauses.push('session_id = ?');
      params.push(filter.sessionId);
    }
    if (filter.portPath) {
      clauses.push('port_path = ?');
      params.push(filter.portPath);
    }
    if (filter.onlyErrors) {
      clauses.push('(valid = 0 OR checksum_valid = 0)');
    }
    if (filter.onlyBookmarked) {
      clauses.push('bookmarked = 1');
    }
    if (filter.hexContains) {
      clauses.push('UPPER(raw_hex) LIKE ?');
      params.push(`%${filter.hexContains.trim().toUpperCase()}%`);
    }
    if (filter.textContains) {
      clauses.push('(summary LIKE ? OR raw_ascii LIKE ?)');
      const pat = `%${filter.textContains}%`;
      params.push(pat, pat);
    }
    if (filter.fromTs !== undefined) {
      clauses.push('timestamp_ms >= ?');
      params.push(filter.fromTs);
    }
    if (filter.toTs !== undefined) {
      clauses.push('timestamp_ms <= ?');
      params.push(filter.toTs);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(2000, Math.max(1, filter.limit ?? 500));
    const offset = Math.max(0, filter.offset ?? 0);

    const rows = this.db
      .prepare(
        `SELECT * FROM packets ${where} ORDER BY timestamp_ms ASC, seq ASC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as Array<Record<string, unknown>>;

    return rows.map((r) => this.mapPacketRow(r));
  }

  reparseRecording(
    recordingId: string,
    registry: PluginRegistry,
    protocolIdOverride?: string
  ): { total: number; validCount: number; invalidCount: number; packets: PacketRecord[] } {
    const packets = this.queryPackets({ recordingId, limit: 2000 });
    const updateStmt = this.db.prepare(
      `UPDATE packets
       SET protocol_id = ?, protocol_name = ?, role = ?, valid = ?, checksum_valid = ?, summary = ?, decoded_json = ?
       WHERE id = ?`
    );

    const lastObservedBySession = new Map<string, Map<number, { slaveId: number; functionCode: number; startAddress: number; quantity: number; timestampMs: number }>>();

    let validCount = 0;
    let invalidCount = 0;
    const updated: PacketRecord[] = [];

    this.db.exec('BEGIN');
    try {
      for (const pkt of packets) {
        const targetProto = protocolIdOverride || pkt.protocolId;
        const plugin = registry.getPlugin(targetProto);
        let obsMap = lastObservedBySession.get(pkt.sessionId);
        if (!obsMap) {
          obsMap = new Map();
          lastObservedBySession.set(pkt.sessionId, obsMap);
        }

        const raw = hexToBytes(pkt.rawHex);
        let decoded: DecodedPacket;
        try {
          decoded = plugin.decode(raw, {
            sessionId: pkt.sessionId,
            origin: pkt.origin,
            timestampMs: pkt.timestampMs,
            lastObservedRequestBySlave: obsMap,
          });
        } catch (err) {
          decoded = {
            protocolId: plugin.id,
            protocolName: plugin.name,
            valid: false,
            role: 'raw',
            summary: `Decode error: ${err instanceof Error ? err.message : String(err)}`,
            spans: [],
            fields: [],
            errorReason: err instanceof Error ? err.message : String(err),
          };
        }

        if (decoded.valid) validCount++;
        else invalidCount++;

        const decodedJson = JSON.stringify({
          spans: decoded.spans,
          fields: decoded.fields,
          expectedChecksumHex: decoded.expectedChecksumHex,
          actualChecksumHex: decoded.actualChecksumHex,
          errorReason: decoded.errorReason,
        });

        updateStmt.run(
          decoded.protocolId,
          decoded.protocolName,
          decoded.role,
          decoded.valid ? 1 : 0,
          decoded.checksumValid === undefined ? null : decoded.checksumValid ? 1 : 0,
          decoded.summary,
          decodedJson,
          pkt.id
        );

        updated.push({
          ...pkt,
          protocolId: decoded.protocolId,
          protocolName: decoded.protocolName,
          role: decoded.role,
          valid: decoded.valid,
          checksumValid: decoded.checksumValid,
          expectedChecksumHex: decoded.expectedChecksumHex,
          actualChecksumHex: decoded.actualChecksumHex,
          summary: decoded.summary,
          spans: decoded.spans,
          fields: decoded.fields,
          errorReason: decoded.errorReason,
        });
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return { total: updated.length, validCount, invalidCount, packets: updated };
  }

  exportRecording(recordingId: string, format: 'jsonl' | 'csv' | 'hex'): string {
    const packets = this.queryPackets({ recordingId, limit: 2000 });
    if (format === 'jsonl') {
      return packets.map((p) => JSON.stringify(p)).join('\n');
    }
    if (format === 'hex') {
      return packets
        .map((p) => `${new Date(p.timestampMs).toISOString()} [${p.portLabel}] ${p.origin} | ${p.rawHex}`)
        .join('\n');
    }
    const header = 'seq,timestamp_ms,iso_time,delta_ms,port_path,port_label,origin,role,protocol_id,valid,checksum_valid,raw_hex,summary';
    const rows = packets.map((p) =>
      [
        p.seq,
        p.timestampMs,
        new Date(p.timestampMs).toISOString(),
        p.deltaMs.toFixed(2),
        csvCell(p.portPath),
        csvCell(p.portLabel),
        p.origin,
        p.role,
        p.protocolId,
        p.valid,
        p.checksumValid ?? '',
        csvCell(p.rawHex),
        csvCell(p.summary),
      ].join(',')
    );
    return [header, ...rows].join('\n');
  }

  importHexLogAsRecording(
    name: string,
    hexLines: string[],
    registry: PluginRegistry,
    protocolId = 'raw-gap',
    portLabel = 'IMPORTED'
  ): RecordingInfo {
    const recId = `rec_imp_${Date.now()}`;
    const info = this.startRecording({
      id: recId,
      name,
      sessionIds: ['imported'],
      portPaths: ['IMPORTED'],
      isGroup: false,
    });

    const plugin = registry.getPlugin(protocolId);
    let seq = 0;
    const baseTs = Date.now();
    for (const line of hexLines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const bytes = hexToBytes(trimmed);
      if (bytes.length === 0) continue;
      seq++;
      const ts = baseTs + seq * 20;
      const decoded = plugin.decode(bytes, {
        sessionId: 'imported',
        origin: 'BUS_RX',
        timestampMs: ts,
      });
      this.appendPacket(recId, {
        id: `pkt_imp_${seq}_${ts}`,
        sessionId: 'imported',
        portPath: 'IMPORTED',
        portLabel,
        portColor: '#94a3b8',
        seq,
        timestampMs: ts,
        deltaMs: 20,
        origin: 'BUS_RX',
        role: decoded.role,
        rawHex: bytesToHex(bytes),
        rawAscii: bytesToAsciiPrintable(bytes),
        byteLength: bytes.length,
        protocolId: decoded.protocolId,
        protocolName: decoded.protocolName,
        valid: decoded.valid,
        checksumValid: decoded.checksumValid,
        expectedChecksumHex: decoded.expectedChecksumHex,
        actualChecksumHex: decoded.actualChecksumHex,
        summary: decoded.summary,
        spans: decoded.spans,
        fields: decoded.fields,
        errorReason: decoded.errorReason,
      });
    }
    this.stopRecording(recId);
    return this.getRecording(recId) ?? info;
  }

  private mapRecordingRow(row: Record<string, unknown>): RecordingInfo {
    return {
      id: String(row.id),
      name: String(row.name),
      sessionIds: JSON.parse(String(row.session_ids_json || '[]')),
      portPaths: JSON.parse(String(row.port_paths_json || '[]')),
      startedAtMs: Number(row.started_at_ms),
      endedAtMs: row.ended_at_ms === null ? null : Number(row.ended_at_ms),
      packetCount: Number(row.packet_count),
      isGroup: Boolean(row.is_group),
    };
  }

  private mapPacketRow(row: Record<string, unknown>): PacketRecord {
    const decodedExtra = JSON.parse(String(row.decoded_json || '{}'));
    return {
      id: String(row.id),
      sessionId: String(row.session_id),
      portPath: String(row.port_path),
      portLabel: String(row.port_label),
      portColor: String(row.port_color),
      seq: Number(row.seq),
      timestampMs: Number(row.timestamp_ms),
      deltaMs: Number(row.delta_ms),
      origin: String(row.origin) as PacketRecord['origin'],
      role: String(row.role) as PacketRecord['role'],
      turnaroundMs: row.turnaround_ms === null ? undefined : Number(row.turnaround_ms),
      rawHex: String(row.raw_hex),
      rawAscii: String(row.raw_ascii),
      byteLength: Number(row.byte_length),
      protocolId: String(row.protocol_id),
      protocolName: String(row.protocol_name),
      valid: Boolean(row.valid),
      checksumValid:
        row.checksum_valid === null ? undefined : Boolean(row.checksum_valid),
      expectedChecksumHex: decodedExtra.expectedChecksumHex,
      actualChecksumHex: decodedExtra.actualChecksumHex,
      summary: String(row.summary),
      spans: decodedExtra.spans ?? [],
      fields: decodedExtra.fields ?? [],
      errorReason: decodedExtra.errorReason,
      bookmarked: Boolean(row.bookmarked),
      bookmarkReason: row.bookmark_reason ? String(row.bookmark_reason) : undefined,
    };
  }
}

function csvCell(v: string): string {
  return `"${v.replace(/"/g, '""')}"`;
}
