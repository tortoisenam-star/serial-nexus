import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Pause,
  Pin,
  PinOff,
  Play,
  Search,
  Trash2,
} from 'lucide-react';
import type { ByteSpan, ByteSpanColorRole, PacketRecord } from '@serial-nexus/shared';
import { api } from '../../api/client';
import { useNexusStore } from '../../store/useNexusStore';

interface PacketInspectorViewProps {
  sessionId: string;
  externalPackets?: PacketRecord[];
}

const SPAN_ACCENT: Record<ByteSpanColorRole, { border: string; bg: string; text: string }> = {
  header: { border: '#06b6d4', bg: 'rgba(6, 182, 212, 0.12)', text: '#22d3ee' },
  address: { border: '#8b5cf6', bg: 'rgba(139, 92, 246, 0.12)', text: '#a78bfa' },
  command: { border: '#f59e0b', bg: 'rgba(245, 158, 11, 0.12)', text: '#fbbf24' },
  length: { border: '#14b8a6', bg: 'rgba(20, 184, 166, 0.12)', text: '#2dd4bf' },
  payload: { border: '#3b82f6', bg: 'rgba(59, 130, 246, 0.12)', text: '#60a5fa' },
  checksum: { border: '#10b981', bg: 'rgba(16, 185, 129, 0.12)', text: '#34d399' },
  trailer: { border: '#71717a', bg: 'rgba(113, 113, 122, 0.12)', text: '#a1a1aa' },
  error: { border: '#f43f5e', bg: 'rgba(244, 63, 94, 0.15)', text: '#fb7185' },
};

export const PacketInspectorView: React.FC<PacketInspectorViewProps> = ({
  sessionId,
  externalPackets,
}) => {
  const allPackets = useNexusStore((s) => s.packets);
  const sessions = useNexusStore((s) => s.sessions);
  const ui = useNexusStore((s) => s.ui);
  const anchorPacketId = useNexusStore((s) => s.anchorPacketId);
  const anchorTimestampMs = useNexusStore((s) => s.anchorTimestampMs);
  const selectedPacketId = useNexusStore((s) => s.selectedPacketId);
  const pausedStream = useNexusStore((s) => s.pausedStream);
  const setAnchorPacket = useNexusStore((s) => s.setAnchorPacket);
  const setSelectedPacketId = useNexusStore((s) => s.setSelectedPacketId);
  const togglePausedStream = useNexusStore((s) => s.togglePausedStream);
  const clearPacketsLocal = useNexusStore((s) => s.clearPacketsLocal);

  const [searchText, setSearchText] = useState('');
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [onlyBookmarked, setOnlyBookmarked] = useState(false);
  const [hoveredSpanKey, setHoveredSpanKey] = useState<string | null>(null);
  const [hoveredByteIdx, setHoveredByteIdx] = useState<number | null>(null);

  // Direct-manipulation 1:1 draggable inspector pane width
  const [inspectorWidth, setInspectorWidth] = useState(348);
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);

  const sourceList = externalPackets ?? allPackets;

  const filteredPackets = useMemo(() => {
    const allowedSet =
      sessionId === 'UNIFIED'
        ? new Set(ui.unifiedPortIds.length > 0 ? ui.unifiedPortIds : sessions.map((s) => s.id))
        : new Set([sessionId]);

    const q = searchText.trim().toLowerCase();
    return sourceList
      .filter((p) => (externalPackets ? true : allowedSet.has(p.sessionId)))
      .filter((p) => {
        if (onlyErrors && p.valid && p.checksumValid !== false) return false;
        if (onlyBookmarked && !p.bookmarked) return false;
        if (q) {
          return (
            p.summary.toLowerCase().includes(q) ||
            p.rawHex.toLowerCase().includes(q) ||
            p.rawAscii.toLowerCase().includes(q) ||
            p.portLabel.toLowerCase().includes(q)
          );
        }
        return true;
      });
  }, [
    sourceList,
    sessionId,
    ui.unifiedPortIds,
    sessions,
    externalPackets,
    onlyErrors,
    onlyBookmarked,
    searchText,
  ]);

  const selectedPacket = useMemo(() => {
    if (selectedPacketId) {
      const hit = filteredPackets.find((p) => p.id === selectedPacketId);
      if (hit) return hit;
    }
    return filteredPackets[filteredPackets.length - 1] ?? null;
  }, [filteredPackets, selectedPacketId]);

  const hexBytes = useMemo(() => {
    if (!selectedPacket) return [];
    return selectedPacket.rawHex.split(/\s+/).filter(Boolean);
  }, [selectedPacket]);

  const byteRows = useMemo(() => {
    const rows: Array<{ offset: number; bytes: Array<{ hex: string; idx: number }> }> = [];
    for (let i = 0; i < hexBytes.length; i += 8) {
      rows.push({
        offset: i,
        bytes: hexBytes.slice(i, i + 8).map((hex, j) => ({ hex, idx: i + j })),
      });
    }
    return rows;
  }, [hexBytes]);

  const findSpanForByte = (byteIdx: number): ByteSpan | undefined => {
    return selectedPacket?.spans.find(
      (sp) => byteIdx >= sp.startByte && byteIdx < sp.endByte
    );
  };

  const handleClear = async () => {
    if (sessionId === 'UNIFIED') {
      clearPacketsLocal();
      await Promise.all(sessions.map((s) => api.clearSessionPackets(s.id).catch(() => {})));
    } else {
      clearPacketsLocal(sessionId);
      await api.clearSessionPackets(sessionId).catch(() => {});
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 gap-2">
      {/* Compact Filter Toolbar */}
      <div className="snx-panel rounded-xl px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 absolute left-2.5 top-2"
              style={{ color: 'var(--text-muted)' }}
            />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Hex / ASCII / 요약 검색..."
              className="snx-input pl-8 pr-3 py-1 text-xs rounded-lg w-52"
            />
          </div>

          <button
            type="button"
            onClick={() => setOnlyErrors((v) => !v)}
            className="snx-btn px-2.5 py-1 text-xs"
            style={
              onlyErrors
                ? {
                    background: 'rgba(244, 63, 94, 0.14)',
                    borderColor: 'rgba(244, 63, 94, 0.45)',
                    color: '#fb7185',
                  }
                : undefined
            }
          >
            <AlertTriangle className="w-3.5 h-3.5" /> 오류만
          </button>

          <button
            type="button"
            onClick={() => setOnlyBookmarked((v) => !v)}
            className="snx-btn px-2.5 py-1 text-xs"
            style={
              onlyBookmarked
                ? {
                    background: 'rgba(245, 158, 11, 0.14)',
                    borderColor: 'rgba(245, 158, 11, 0.45)',
                    color: '#fbbf24',
                  }
                : undefined
            }
          >
            <Bookmark className="w-3.5 h-3.5" /> 북마크만
          </button>

          {anchorTimestampMs !== null && (
            <button
              type="button"
              onClick={() => setAnchorPacket(null)}
              className="snx-btn px-2.5 py-1 text-xs"
              style={{
                background: 'rgba(59, 130, 246, 0.14)',
                borderColor: 'rgba(59, 130, 246, 0.45)',
                color: 'var(--accent-signal)',
              }}
              title="고정된 T0 기준점 해제"
            >
              <PinOff className="w-3.5 h-3.5" /> T0 기준 해제
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {filteredPackets.length} pkts
          </span>
          {!externalPackets && (
            <>
              <button
                type="button"
                onClick={togglePausedStream}
                className="snx-btn px-2.5 py-1 text-xs"
                style={
                  pausedStream
                    ? {
                        background: 'rgba(245, 158, 11, 0.16)',
                        borderColor: 'rgba(245, 158, 11, 0.45)',
                        color: '#fbbf24',
                      }
                    : undefined
                }
              >
                {pausedStream ? (
                  <>
                    <Play className="w-3.5 h-3.5" /> 재개
                  </>
                ) : (
                  <>
                    <Pause className="w-3.5 h-3.5" /> 일시정지
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => void handleClear()}
                className="snx-btn p-1.5 hover:!text-rose-400"
                title="로그 비우기"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Resizable Packet Stream + Logic-Analyzer Dissector */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-0">
        {/* Packet Table */}
        <div className="snx-panel flex-1 min-w-0 min-h-0 overflow-auto rounded-xl">
          <table className="w-full text-left border-collapse text-xs">
            <thead
              className="sticky top-0 z-10 snx-eyebrow"
              style={{
                background: 'var(--bg-subtle)',
                borderBottom: '1px solid var(--border-subtle)',
              }}
            >
              <tr>
                <th className="py-2 px-2 w-7 text-center">T0</th>
                <th className="py-2 px-2">시각 / Δt</th>
                {anchorTimestampMs !== null && <th className="py-2 px-2">T0 Δt</th>}
                {sessionId === 'UNIFIED' && <th className="py-2 px-2">채널</th>}
                <th className="py-2 px-2">역할</th>
                <th className="py-2 px-2">요약 (Decoded)</th>
                <th className="py-2 px-2">Hex</th>
                <th className="py-2 px-2 text-center">CRC</th>
              </tr>
            </thead>
            <tbody>
              {filteredPackets.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-14 text-center" style={{ color: 'var(--text-muted)' }}>
                    표시할 패킷이 없습니다.
                  </td>
                </tr>
              )}
              {[...filteredPackets].reverse().slice(0, 350).map((p, idx, arr) => {
                const isSelected = selectedPacket?.id === p.id;
                const isAnchor = anchorPacketId === p.id;
                const anchorDelta =
                  anchorTimestampMs !== null ? p.timestampMs - anchorTimestampMs : null;
                const crossPortDelta =
                  idx < arr.length - 1 ? p.timestampMs - arr[idx + 1].timestampMs : p.deltaMs;

                return (
                  <tr
                    key={p.id}
                    onClick={() => setSelectedPacketId(p.id)}
                    className="cursor-pointer snx-row-hover"
                    style={{
                      borderBottom: '1px solid var(--border-subtle)',
                      background: isSelected
                        ? 'var(--bg-selected)'
                        : p.bookmarked
                          ? 'rgba(245, 158, 11, 0.06)'
                          : 'transparent',
                      boxShadow: isSelected
                        ? 'inset 2.5px 0 0 var(--accent-signal)'
                        : undefined,
                    }}
                  >
                    <td className="py-1.5 px-2 text-center">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setAnchorPacket(isAnchor ? null : p);
                        }}
                        className="p-0.5 rounded snx-press"
                        style={{
                          color: isAnchor ? 'var(--accent-signal)' : 'var(--text-muted)',
                          opacity: isAnchor ? 1 : 0.45,
                        }}
                        title="이 패킷을 기준 시간 T0로 고정"
                      >
                        <Pin className="w-3 h-3" />
                      </button>
                    </td>
                    <td className="py-1.5 px-2 mono whitespace-nowrap text-[11px]">
                      <div>{formatTimeMs(p.timestampMs)}</div>
                      <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        +{sessionId === 'UNIFIED' ? crossPortDelta : p.deltaMs}ms
                      </div>
                    </td>
                    {anchorTimestampMs !== null && (
                      <td
                        className="py-1.5 px-2 mono whitespace-nowrap text-[11px] font-semibold"
                        style={{ color: 'var(--accent-signal)' }}
                      >
                        {isAnchor ? 'T0' : `${anchorDelta! >= 0 ? '+' : ''}${anchorDelta}ms`}
                      </td>
                    )}
                    {sessionId === 'UNIFIED' && (
                      <td className="py-1.5 px-2 whitespace-nowrap">
                        <span
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10.5px] font-medium"
                          style={{
                            background: 'var(--bg-subtle)',
                            border: '1px solid var(--border-subtle)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: p.portColor }}
                          />
                          {p.portLabel}
                        </span>
                      </td>
                    )}
                    <td className="py-1.5 px-2 whitespace-nowrap">
                      <RoleBadge pkt={p} />
                    </td>
                    <td className="py-1.5 px-2 max-w-[220px] truncate font-medium">
                      {p.bookmarked && (
                        <Bookmark className="w-3 h-3 inline mr-1 text-amber-400 fill-amber-400" />
                      )}
                      {p.summary}
                    </td>
                    <td
                      className="py-1.5 px-2 mono text-[11px] max-w-[130px] truncate"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {p.rawHex}
                    </td>
                    <td className="py-1.5 px-2 text-center">
                      {p.checksumValid === undefined ? (
                        <span style={{ color: 'var(--text-muted)' }}>·</span>
                      ) : p.checksumValid ? (
                        <span className="mono text-[10.5px] font-semibold text-emerald-500">
                          OK
                        </span>
                      ) : (
                        <span className="mono text-[10.5px] font-semibold text-rose-500">
                          ERR
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* 1:1 Pointer-Captured Draggable Resizer */}
        <div
          role="separator"
          aria-orientation="vertical"
          title="드래그하여 패킷 해독 패널 너비 조절"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            dragRef.current = { startX: e.clientX, startW: inspectorWidth };
          }}
          onPointerMove={(e) => {
            if (!dragRef.current) return;
            const delta = dragRef.current.startX - e.clientX;
            const next = Math.max(270, Math.min(560, dragRef.current.startW + delta));
            setInspectorWidth(next);
          }}
          onPointerUp={() => {
            dragRef.current = null;
          }}
          className="hidden lg:flex w-2.5 shrink-0 cursor-col-resize items-center justify-center group"
        >
          <div
            className="w-[2px] h-10 rounded-full transition-colors group-hover:bg-zinc-400/70"
            style={{ background: 'var(--border-strong)' }}
          />
        </div>

        {/* Logic-Analyzer ByteSpan Inspector */}
        <div
          className="snx-panel shrink-0 min-h-0 flex flex-col rounded-xl p-3.5 overflow-auto mt-2 lg:mt-0"
          style={{ width: undefined, maxWidth: '100%', flexBasis: `${inspectorWidth}px` }}
        >
          {!selectedPacket ? (
            <div className="m-auto text-xs" style={{ color: 'var(--text-muted)' }}>
              패킷을 선택하면 바이트 구조와 필드가 표시됩니다.
            </div>
          ) : (
            <div className="flex flex-col gap-3.5">
              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="font-semibold flex items-center gap-1.5">
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: selectedPacket.portColor }}
                    />
                    #{selectedPacket.seq} · {selectedPacket.protocolName}
                  </span>
                  <span className="mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {selectedPacket.byteLength} B
                    {selectedPacket.turnaroundMs !== undefined &&
                      ` · RTT ${selectedPacket.turnaroundMs}ms`}
                  </span>
                </div>
                <div
                  className="text-xs rounded-lg p-2.5"
                  style={{
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  {selectedPacket.summary}
                </div>
                {selectedPacket.errorReason && (
                  <div className="mt-1.5 text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg p-2">
                    {selectedPacket.errorReason}
                  </div>
                )}
              </div>

              {/* Offset-Ruled Hex Dump Grid */}
              <div>
                <div className="snx-eyebrow mb-1.5">Hex Dump (Byte ↔ Field Sync)</div>
                <div
                  className="rounded-lg p-2.5 space-y-1.5"
                  style={{
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  {byteRows.map((row) => (
                    <div key={row.offset} className="flex items-center gap-2">
                      <span
                        className="mono text-[10px] w-6 shrink-0"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {row.offset.toString(16).toUpperCase().padStart(2, '0')}
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {row.bytes.map(({ hex, idx }) => {
                          const span = findSpanForByte(idx);
                          const accent = span ? SPAN_ACCENT[span.colorRole] : null;
                          const isHighlighted =
                            (hoveredSpanKey && span?.fieldKey === hoveredSpanKey) ||
                            hoveredByteIdx === idx;

                          return (
                            <span
                              key={idx}
                              onMouseEnter={() => {
                                setHoveredByteIdx(idx);
                                if (span) setHoveredSpanKey(span.fieldKey);
                              }}
                              onMouseLeave={() => {
                                setHoveredByteIdx(null);
                                setHoveredSpanKey(null);
                              }}
                              title={
                                span
                                  ? `[${idx}] ${span.label}: ${span.displayValue}`
                                  : `Byte [${idx}]`
                              }
                              className="mono text-[11.5px] px-1.5 py-0.5 rounded cursor-default"
                              style={{
                                background: isHighlighted
                                  ? accent?.bg || 'var(--bg-selected)'
                                  : accent
                                    ? 'rgba(128,128,140,0.08)'
                                    : 'transparent',
                                borderBottom: `2px solid ${accent ? accent.border : 'transparent'}`,
                                color: isHighlighted
                                  ? accent?.text || 'var(--text-primary)'
                                  : 'var(--text-primary)',
                                transition:
                                  'background-color 110ms ease, color 110ms ease',
                              }}
                            >
                              {hex}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  <div
                    className="pt-1.5 mt-1.5 mono text-[11px] break-all"
                    style={{
                      borderTop: '1px solid var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    ASCII: {selectedPacket.rawAscii}
                  </div>
                </div>
              </div>

              {/* Decoded Spans */}
              <div>
                <div className="snx-eyebrow mb-1.5">Decoded Spans & Fields</div>
                <div className="flex flex-col gap-1">
                  {selectedPacket.spans.map((sp, i) => {
                    const accent = SPAN_ACCENT[sp.colorRole];
                    const active =
                      hoveredSpanKey === sp.fieldKey ||
                      (hoveredByteIdx !== null &&
                        hoveredByteIdx >= sp.startByte &&
                        hoveredByteIdx < sp.endByte);

                    return (
                      <div
                        key={`${sp.fieldKey}_${i}`}
                        onMouseEnter={() => setHoveredSpanKey(sp.fieldKey)}
                        onMouseLeave={() => setHoveredSpanKey(null)}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs"
                        style={{
                          background: active ? accent.bg : 'var(--bg-subtle)',
                          border: active
                            ? `1px solid ${accent.border}`
                            : '1px solid var(--border-subtle)',
                          transition:
                            'background-color 110ms ease, border-color 110ms ease',
                        }}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-1.5 h-3.5 rounded-full shrink-0"
                            style={{ backgroundColor: accent.border }}
                          />
                          <span
                            className="mono text-[10px] shrink-0"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {sp.startByte}..{sp.endByte - 1}
                          </span>
                          <span className="font-medium truncate">{sp.label}</span>
                        </div>
                        <span className="mono font-semibold whitespace-nowrap">
                          {sp.displayValue}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const RoleBadge: React.FC<{ pkt: PacketRecord }> = ({ pkt }) => {
  if (pkt.role === 'exception') {
    return (
      <span className="mono px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-500/15 text-rose-400 border border-rose-500/30">
        EXC
      </span>
    );
  }
  if (pkt.role === 'debug_log') {
    return (
      <span className="mono px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 text-amber-400 border border-amber-500/30">
        LOG
      </span>
    );
  }
  if (pkt.role === 'master_req' || pkt.origin === 'LOCAL_TX') {
    return (
      <span
        className="mono px-1.5 py-0.5 rounded text-[10px] font-semibold"
        style={{
          background: 'rgba(59, 130, 246, 0.14)',
          color: '#60a5fa',
          border: '1px solid rgba(59, 130, 246, 0.28)',
        }}
      >
        REQ →
      </span>
    );
  }
  if (pkt.role === 'slave_res' || pkt.origin === 'SIM_TX') {
    return (
      <span className="mono px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/12 text-emerald-400 border border-emerald-500/25">
        ← RES
      </span>
    );
  }
  return (
    <span
      className="mono px-1.5 py-0.5 rounded text-[10px] font-semibold"
      style={{
        background: 'var(--bg-subtle)',
        color: 'var(--text-secondary)',
        border: '1px solid var(--border-subtle)',
      }}
    >
      RX
    </span>
  );
};

function formatTimeMs(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}
