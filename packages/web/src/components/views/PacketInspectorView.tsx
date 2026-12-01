import React, { useMemo, useState } from 'react';
import {
  Bookmark,
  Pause,
  Pin,
  PinOff,
  Play,
  Search,
  Trash2,
  AlertTriangle,
} from 'lucide-react';
import type { ByteSpan, ByteSpanColorRole, PacketRecord } from '@serial-nexus/shared';
import { api } from '../../api/client';
import { useNexusStore } from '../../store/useNexusStore';

interface PacketInspectorViewProps {
  sessionId: string; // 'UNIFIED' or specific sessionId
  externalPackets?: PacketRecord[]; // Optional for Recording Replay
}

const SPAN_COLORS: Record<ByteSpanColorRole, string> = {
  header: 'bg-cyan-500/25 text-cyan-200 border-cyan-500/50',
  address: 'bg-violet-500/25 text-violet-200 border-violet-500/50',
  command: 'bg-amber-500/25 text-amber-200 border-amber-500/50',
  length: 'bg-teal-500/25 text-teal-200 border-teal-500/50',
  payload: 'bg-sky-500/25 text-sky-200 border-sky-500/50',
  checksum: 'bg-emerald-500/25 text-emerald-200 border-emerald-500/50',
  trailer: 'bg-slate-500/25 text-slate-300 border-slate-500/50',
  error: 'bg-rose-500/30 text-rose-200 border-rose-500/60',
};

export const PacketInspectorView: React.FC<PacketInspectorViewProps> = ({
  sessionId,
  externalPackets,
}) => {
  const allPackets = useNexusStore((s) => s.packets);
  const sessions = useNexusStore((s) => s.sessions);
  const ui = useNexusStore((s) => s.ui);
  const darkTheme = useNexusStore((s) => s.darkTheme);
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

  const surface = darkTheme ? 'bg-slate-900/80 border-slate-800' : 'bg-white border-slate-200';

  return (
    <div className="flex flex-col h-full min-h-0 gap-2">
      {/* Filter Toolbar */}
      <div className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border ${surface}`}>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-slate-400" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Hex / ASCII / 요약 검색..."
              className={`pl-8 pr-3 py-1 text-xs rounded border outline-none ${
                darkTheme
                  ? 'bg-slate-950 border-slate-700 text-slate-200 focus:border-sky-500'
                  : 'bg-slate-50 border-slate-300 text-slate-900'
              }`}
            />
          </div>

          <button
            onClick={() => setOnlyErrors((v) => !v)}
            className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs border transition ${
              onlyErrors
                ? 'bg-rose-500/20 border-rose-500/60 text-rose-300'
                : 'border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" /> 오류만
          </button>

          <button
            onClick={() => setOnlyBookmarked((v) => !v)}
            className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs border transition ${
              onlyBookmarked
                ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                : 'border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" /> 북마크만
          </button>

          {anchorTimestampMs !== null && (
            <button
              onClick={() => setAnchorPacket(null)}
              className="flex items-center gap-1 px-2.5 py-1 rounded text-xs bg-cyan-500/20 border border-cyan-500/50 text-cyan-300"
              title="고정된 T0 기준점 해제"
            >
              <PinOff className="w-3.5 h-3.5" /> T0 기준 해제
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="text-slate-400">{filteredPackets.length} 패킷</span>
          {!externalPackets && (
            <>
              <button
                onClick={togglePausedStream}
                className={`flex items-center gap-1 px-2.5 py-1 rounded border transition ${
                  pausedStream
                    ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                    : 'border-slate-700 text-slate-300 hover:border-sky-500'
                }`}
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
                onClick={handleClear}
                className="flex items-center gap-1 px-2 py-1 rounded border border-slate-700 text-slate-400 hover:text-rose-400 transition"
                title="로그 지우기"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Packet List + Dissector Split */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-2">
        {/* Packet Table (8 cols) */}
        <div className={`lg:col-span-8 min-h-0 overflow-auto rounded-lg border ${surface}`}>
          <table className="w-full text-left border-collapse text-xs">
            <thead
              className={`sticky top-0 z-10 text-[11px] uppercase ${
                darkTheme ? 'bg-slate-950 text-slate-400' : 'bg-slate-100 text-slate-600'
              }`}
            >
              <tr>
                <th className="py-1.5 px-2 w-7">T0</th>
                <th className="py-1.5 px-2">시각 / Δt</th>
                {anchorTimestampMs !== null && <th className="py-1.5 px-2">T0 Δt</th>}
                {sessionId === 'UNIFIED' && <th className="py-1.5 px-2">포트</th>}
                <th className="py-1.5 px-2">구분</th>
                <th className="py-1.5 px-2">요약 (Decoded Summary)</th>
                <th className="py-1.5 px-2">Hex</th>
                <th className="py-1.5 px-2 text-center">CRC</th>
              </tr>
            </thead>
            <tbody>
              {filteredPackets.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-500">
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
                    className={`border-b cursor-pointer transition ${
                      darkTheme ? 'border-slate-800/70' : 'border-slate-200'
                    } ${
                      isSelected
                        ? 'bg-sky-500/20'
                        : p.bookmarked
                          ? 'bg-amber-500/10 hover:bg-amber-500/20'
                          : darkTheme
                            ? 'hover:bg-slate-800/40'
                            : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-1 px-2">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setAnchorPacket(isAnchor ? null : p);
                        }}
                        className={`p-0.5 rounded ${
                          isAnchor
                            ? 'text-cyan-400 bg-cyan-500/20'
                            : 'text-slate-600 hover:text-cyan-400'
                        }`}
                        title="이 패킷을 기준 시간 T0로 고정"
                      >
                        <Pin className="w-3 h-3" />
                      </button>
                    </td>
                    <td className="py-1 px-2 mono whitespace-nowrap text-[11px]">
                      <div>{formatTimeMs(p.timestampMs)}</div>
                      <div className="text-[10px] text-slate-500">
                        +{sessionId === 'UNIFIED' ? crossPortDelta : p.deltaMs}ms
                      </div>
                    </td>
                    {anchorTimestampMs !== null && (
                      <td className="py-1 px-2 mono whitespace-nowrap text-[11px] font-semibold text-cyan-400">
                        {isAnchor
                          ? 'T0'
                          : `${anchorDelta! >= 0 ? '+' : ''}${anchorDelta}ms`}
                      </td>
                    )}
                    {sessionId === 'UNIFIED' && (
                      <td className="py-1 px-2 whitespace-nowrap">
                        <span
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium border"
                          style={{
                            borderColor: `${p.portColor}55`,
                            backgroundColor: `${p.portColor}15`,
                            color: p.portColor,
                          }}
                        >
                          {p.portLabel}
                        </span>
                      </td>
                    )}
                    <td className="py-1 px-2 whitespace-nowrap">
                      <RoleBadge pkt={p} />
                    </td>
                    <td className="py-1 px-2 max-w-[300px] truncate font-medium">
                      {p.bookmarked && (
                        <Bookmark className="w-3 h-3 inline mr-1 text-amber-400 fill-amber-400" />
                      )}
                      {p.summary}
                    </td>
                    <td className="py-1 px-2 mono text-[11px] text-slate-400 max-w-[200px] truncate">
                      {p.rawHex}
                    </td>
                    <td className="py-1 px-2 text-center">
                      {p.checksumValid === undefined ? (
                        <span className="text-slate-500">-</span>
                      ) : p.checksumValid ? (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 text-[10px] font-semibold">
                          OK
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-400 text-[10px] font-semibold">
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

        {/* Bidirectional ByteSpan Inspector (4 cols) */}
        <div className={`lg:col-span-4 min-h-0 flex flex-col rounded-lg border p-3 overflow-auto ${surface}`}>
          {!selectedPacket ? (
            <div className="m-auto text-xs text-slate-500">
              패킷을 선택하면 바이트 구간과 파싱 필드가 양방향 하이라이트됩니다.
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="font-semibold text-sky-400">
                    #{selectedPacket.seq} · {selectedPacket.protocolName}
                  </span>
                  <span className="mono text-[11px] text-slate-400">
                    {selectedPacket.byteLength} bytes
                    {selectedPacket.turnaroundMs !== undefined &&
                      ` · RTT ${selectedPacket.turnaroundMs}ms`}
                  </span>
                </div>
                <div className="text-xs text-slate-300 bg-slate-950/50 border border-slate-800 rounded p-2">
                  {selectedPacket.summary}
                </div>
                {selectedPacket.errorReason && (
                  <div className="mt-1.5 text-xs text-rose-300 bg-rose-500/15 border border-rose-500/40 rounded p-2">
                    {selectedPacket.errorReason}
                  </div>
                )}
              </div>

              {/* Interactive Byte Grid */}
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-400 mb-1.5">
                  Hex Bytes (바이트에 마우스를 올리면 필드가 강조됩니다)
                </div>
                <div className="flex flex-wrap gap-1">
                  {hexBytes.map((hexByte, idx) => {
                    const span = findSpanForByte(idx);
                    const isHighlighted =
                      (hoveredSpanKey && span?.fieldKey === hoveredSpanKey) ||
                      hoveredByteIdx === idx;
                    const colorCls = span
                      ? SPAN_COLORS[span.colorRole]
                      : 'bg-slate-800 text-slate-300 border-slate-700';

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
                        title={span ? `${span.label}: ${span.displayValue}` : `Byte [${idx}]`}
                        className={`mono text-xs px-1.5 py-0.5 rounded border cursor-default transition ${colorCls} ${
                          isHighlighted ? 'ring-2 ring-white scale-110 z-10' : ''
                        }`}
                      >
                        {hexByte}
                      </span>
                    );
                  })}
                </div>
                <div className="mt-2 mono text-[11px] text-slate-400 break-all bg-slate-950/50 rounded p-1.5 border border-slate-800">
                  ASCII: {selectedPacket.rawAscii}
                </div>
              </div>

              {/* Decoded Spans & Fields */}
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-400 mb-1.5">
                  Decoded Spans & Fields
                </div>
                <div className="flex flex-col gap-1">
                  {selectedPacket.spans.map((sp, i) => {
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
                        className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded border text-xs transition ${
                          active
                            ? 'bg-sky-500/20 border-sky-400'
                            : 'bg-slate-950/40 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`mono text-[10px] px-1.5 py-0.5 rounded border ${
                              SPAN_COLORS[sp.colorRole]
                            }`}
                          >
                            [{sp.startByte}..{sp.endByte - 1}]
                          </span>
                          <span className="font-medium truncate">{sp.label}</span>
                        </div>
                        <span className="mono text-slate-200 font-semibold whitespace-nowrap">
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
      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-500/20 text-rose-300 border border-rose-500/40">
        EXC
      </span>
    );
  }
  if (pkt.role === 'debug_log') {
    return (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/40">
        FW LOG
      </span>
    );
  }
  if (pkt.role === 'master_req' || pkt.origin === 'LOCAL_TX') {
    return (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-sky-500/20 text-sky-300 border border-sky-500/40">
        REQ →
      </span>
    );
  }
  if (pkt.role === 'slave_res' || pkt.origin === 'SIM_TX') {
    return (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
        ← RES
      </span>
    );
  }
  return (
    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-700/60 text-slate-300">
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
