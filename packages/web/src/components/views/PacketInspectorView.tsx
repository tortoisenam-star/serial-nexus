import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Check,
  CheckCircle2,
  Copy,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Pin,
  PinOff,
  Play,
  RotateCcw,
  Rows2,
  Search,
  Table2,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type { ByteSpan, ByteSpanColorRole, PacketRecord } from '@serial-nexus/shared';
import { api } from '../../api/client';
import { useNexusStore } from '../../store/useNexusStore';
import {
  compileHighlightRules,
  compilePattern,
  loadHighlightRules,
  packetMatchesMatcher,
  resolveLineHighlight,
  saveHighlightRules,
  tokenizeHighlights,
  type CompiledHighlightRule,
  type HighlightRule,
} from '../../utils/logHighlight';
import { HighlightRulesPopover } from '../HighlightRulesPopover';

type PacketColId = 't0' | 'time' | 't0Delta' | 'channel' | 'role' | 'summary' | 'hex' | 'crc';
type ErrorFilterMode = 'all' | 'errors' | 'valid';

const DEFAULT_COL_ORDER: PacketColId[] = [
  't0',
  'time',
  't0Delta',
  'channel',
  'role',
  'summary',
  'hex',
  'crc',
];

const DEFAULT_COL_WIDTHS: Record<PacketColId, number> = {
  t0: 38,
  time: 98,
  t0Delta: 78,
  channel: 120,
  role: 78,
  summary: 300,
  hex: 200,
  crc: 56,
};

const COL_LABELS: Record<PacketColId, string> = {
  t0: 'T0',
  time: '시각 / Δt',
  t0Delta: 'T0 Δt',
  channel: '채널',
  role: '역할',
  summary: '요약 (Decoded)',
  hex: 'Hex',
  crc: 'CRC',
};

const COL_PREFS_KEY = 'snx_packet_cols_v1';

function loadColPrefs(): { order: PacketColId[]; widths: Record<PacketColId, number> } {
  try {
    const raw = localStorage.getItem(COL_PREFS_KEY);
    if (!raw) return { order: [...DEFAULT_COL_ORDER], widths: { ...DEFAULT_COL_WIDTHS } };
    const parsed = JSON.parse(raw) as {
      order?: string[];
      widths?: Partial<Record<PacketColId, number>>;
    };
    const validOrder: PacketColId[] = [];
    if (Array.isArray(parsed.order)) {
      for (const id of parsed.order) {
        if ((DEFAULT_COL_ORDER as string[]).includes(id) && !validOrder.includes(id as PacketColId)) {
          validOrder.push(id as PacketColId);
        }
      }
    }
    for (const id of DEFAULT_COL_ORDER) {
      if (!validOrder.includes(id)) validOrder.push(id);
    }
    const widths: Record<PacketColId, number> = { ...DEFAULT_COL_WIDTHS };
    if (parsed.widths && typeof parsed.widths === 'object') {
      for (const id of DEFAULT_COL_ORDER) {
        const w = parsed.widths[id];
        if (typeof w === 'number' && Number.isFinite(w) && w >= 34 && w <= 900) {
          widths[id] = Math.round(w);
        }
      }
    }
    return { order: validOrder, widths };
  } catch {
    return { order: [...DEFAULT_COL_ORDER], widths: { ...DEFAULT_COL_WIDTHS } };
  }
}

function isErrorPacket(p: PacketRecord): boolean {
  return !p.valid || p.checksumValid === false;
}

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
  const [searchCase, setSearchCase] = useState(false);
  const [searchWholeWord, setSearchWholeWord] = useState(false);
  const [searchRegex, setSearchRegex] = useState(false);
  const [errorFilter, setErrorFilter] = useState<ErrorFilterMode>('all');
  const [onlyBookmarked, setOnlyBookmarked] = useState(false);
  const [splitSearchMode, setSplitSearchMode] = useState(true);
  const [viewMode, setViewMode] = useState<'table' | 'log'>('table');
  const [logShowTime, setLogShowTime] = useState(true);
  const [logShowSummary, setLogShowSummary] = useState(true);
  const [logShowHex, setLogShowHex] = useState(true);
  const [logShowAscii, setLogShowAscii] = useState(false);
  const [copiedFeedback, setCopiedFeedback] = useState(false);
  const [highlightRules, setHighlightRules] = useState<HighlightRule[]>(() => loadHighlightRules());
  const [hoveredSpanKey, setHoveredSpanKey] = useState<string | null>(null);
  const [hoveredByteIdx, setHoveredByteIdx] = useState<number | null>(null);

  useEffect(() => {
    saveHighlightRules(highlightRules);
  }, [highlightRules]);

  const compiledHighlightRules = useMemo(
    () => compileHighlightRules(highlightRules),
    [highlightRules]
  );

  const searchMatcher = useMemo(
    () =>
      compilePattern(searchText, {
        caseSensitive: searchCase,
        wholeWord: searchWholeWord,
        isRegex: searchRegex,
      }),
    [searchText, searchCase, searchWholeWord, searchRegex]
  );

  // Column order & widths (persisted in localStorage)
  const initialCols = useMemo(() => loadColPrefs(), []);
  const [colOrder, setColOrder] = useState<PacketColId[]>(initialCols.order);
  const [colWidths, setColWidths] = useState<Record<PacketColId, number>>(initialCols.widths);
  const [dragColId, setDragColId] = useState<PacketColId | null>(null);
  const [dragOverColId, setDragOverColId] = useState<PacketColId | null>(null);
  const colResizeRef = useRef<{ colId: PacketColId; startX: number; startW: number } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(COL_PREFS_KEY, JSON.stringify({ order: colOrder, widths: colWidths }));
    } catch {
      // ignore storage quota errors
    }
  }, [colOrder, colWidths]);

  const isCustomColLayout = useMemo(() => {
    if (colOrder.some((id, i) => id !== DEFAULT_COL_ORDER[i])) return true;
    return DEFAULT_COL_ORDER.some((id) => colWidths[id] !== DEFAULT_COL_WIDTHS[id]);
  }, [colOrder, colWidths]);

  const resetColumns = () => {
    setColOrder([...DEFAULT_COL_ORDER]);
    setColWidths({ ...DEFAULT_COL_WIDTHS });
  };

  const visibleCols = useMemo(() => {
    return colOrder.filter((id) => {
      if (id === 't0Delta' && anchorTimestampMs === null) return false;
      if (id === 'channel' && sessionId !== 'UNIFIED') return false;
      return true;
    });
  }, [colOrder, anchorTimestampMs, sessionId]);

  const reorderCol = (fromId: PacketColId, toId: PacketColId) => {
    if (fromId === toId) return;
    setColOrder((prev) => {
      const next = [...prev];
      const fromIdx = next.indexOf(fromId);
      const toIdx = next.indexOf(toId);
      if (fromIdx === -1 || toIdx === -1) return prev;
      next.splice(fromIdx, 1);
      next.splice(toIdx, 0, fromId);
      return next;
    });
  };

  // Direct-manipulation 1:1 draggable inspector pane width & search drawer height
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('snx_inspector_open_v1');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('snx_inspector_open_v1', String(inspectorOpen));
    } catch {
      // ignore storage errors
    }
  }, [inspectorOpen]);
  const [inspectorWidth, setInspectorWidth] = useState(348);
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);
  const [searchPaneHeight, setSearchPaneHeight] = useState(260);
  const searchDragRef = useRef<{ startY: number; startH: number } | null>(null);

  const sourceList = externalPackets ?? allPackets;
  const hasActiveFilter = searchText.trim().length > 0 || errorFilter !== 'all' || onlyBookmarked;

  const basePackets = useMemo(() => {
    const allowedSet =
      sessionId === 'UNIFIED'
        ? new Set(ui.unifiedPortIds.length > 0 ? ui.unifiedPortIds : sessions.map((s) => s.id))
        : new Set([sessionId]);

    return sourceList.filter((p) => (externalPackets ? true : allowedSet.has(p.sessionId)));
  }, [sourceList, sessionId, ui.unifiedPortIds, sessions, externalPackets]);

  const filteredPackets = useMemo(() => {
    const hasSearch = searchText.trim().length > 0;
    if (!hasSearch && errorFilter === 'all' && !onlyBookmarked) return basePackets;
    return basePackets.filter((p) => {
      if (errorFilter === 'errors' && !isErrorPacket(p)) return false;
      if (errorFilter === 'valid' && isErrorPacket(p)) return false;
      if (onlyBookmarked && !p.bookmarked) return false;
      if (hasSearch) {
        if (searchMatcher.error) return false;
        return packetMatchesMatcher(p, searchMatcher.regex);
      }
      return true;
    });
  }, [basePackets, errorFilter, onlyBookmarked, searchText, searchMatcher]);

  const mainDisplayPackets = hasActiveFilter && splitSearchMode ? basePackets : filteredPackets;
  const showSplitSearchPane = hasActiveFilter && splitSearchMode;

  const selectedPacket = useMemo(() => {
    if (selectedPacketId) {
      const hit = basePackets.find((p) => p.id === selectedPacketId);
      if (hit) return hit;
    }
    const fallbackList = showSplitSearchPane && filteredPackets.length > 0 ? filteredPackets : mainDisplayPackets;
    return fallbackList[fallbackList.length - 1] ?? null;
  }, [basePackets, filteredPackets, mainDisplayPackets, showSplitSearchPane, selectedPacketId]);

  const clearAllFilters = () => {
    setSearchText('');
    setErrorFilter('all');
    setOnlyBookmarked(false);
  };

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

  const renderPacketTable = (
    rows: PacketRecord[],
    keyPrefix: string,
    emptyText: string,
    compactHeader = false
  ) => {
    const totalTableWidth = visibleCols.reduce((acc, id) => acc + colWidths[id], 0);
    return (
      <table
        className="text-left border-collapse text-xs table-fixed"
        style={{ width: `${totalTableWidth}px`, minWidth: '100%' }}
      >
        <colgroup>
          {visibleCols.map((colId) => (
            <col key={colId} style={{ width: `${colWidths[colId]}px` }} />
          ))}
        </colgroup>
        <thead
          className="sticky top-0 z-10 snx-eyebrow"
          style={{
            background: 'var(--bg-subtle)',
            borderBottom: '1px solid var(--border-subtle)',
          }}
        >
          <tr>
            {visibleCols.map((colId) => {
              const isCenter = colId === 't0' || colId === 'crc';
              const isDragTarget = dragOverColId === colId && dragColId !== colId;
              return (
                <th
                  key={colId}
                  draggable
                  onDragStart={(e) => {
                    setDragColId(colId);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', colId);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dragOverColId !== colId) setDragOverColId(colId);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const from = (dragColId || e.dataTransfer.getData('text/plain')) as PacketColId;
                    if (from) reorderCol(from, colId);
                    setDragColId(null);
                    setDragOverColId(null);
                  }}
                  onDragEnd={() => {
                    setDragColId(null);
                    setDragOverColId(null);
                  }}
                  title="드래그하여 열 순서 변경 · 우측 경계선 드래그로 너비 조절"
                  className={`relative select-none cursor-grab active:cursor-grabbing ${
                    compactHeader ? 'py-1.5 px-2' : 'py-2 px-2'
                  } ${isCenter ? 'text-center' : ''}`}
                  style={{
                    opacity: dragColId === colId ? 0.45 : 1,
                    boxShadow: isDragTarget ? 'inset 2px 0 0 var(--accent-signal)' : undefined,
                  }}
                >
                  <span className="block truncate pr-1">{COL_LABELS[colId]}</span>
                  <div
                    draggable={false}
                    onClick={(e) => e.stopPropagation()}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      colResizeRef.current = {
                        colId,
                        startX: e.clientX,
                        startW: colWidths[colId],
                      };
                    }}
                    onPointerMove={(e) => {
                      if (!colResizeRef.current || colResizeRef.current.colId !== colId) return;
                      const delta = e.clientX - colResizeRef.current.startX;
                      const next = Math.max(34, Math.min(900, colResizeRef.current.startW + delta));
                      setColWidths((prev) => ({ ...prev, [colId]: Math.round(next) }));
                    }}
                    onPointerUp={(e) => {
                      if (colResizeRef.current?.colId === colId) {
                        colResizeRef.current = null;
                      }
                      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                        e.currentTarget.releasePointerCapture(e.pointerId);
                      }
                    }}
                    title="드래그하여 열 너비 조절"
                    className="absolute right-0 top-0 bottom-0 w-2 cursor-col-resize hover:bg-blue-400/40 transition-colors"
                  />
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td
                colSpan={visibleCols.length}
                className={compactHeader ? 'py-8 text-center' : 'py-14 text-center'}
                style={{ color: 'var(--text-muted)' }}
              >
                {emptyText}
              </td>
            </tr>
          )}
          {[...rows].reverse().slice(0, 350).map((p, idx, arr) => {
            const isSelected = selectedPacket?.id === p.id;
            const isAnchor = anchorPacketId === p.id;
            const lineHighlight = resolveLineHighlight(p, compiledHighlightRules);
            const anchorDelta =
              anchorTimestampMs !== null ? p.timestampMs - anchorTimestampMs : null;
            const crossPortDelta =
              idx < arr.length - 1 ? p.timestampMs - arr[idx + 1].timestampMs : p.deltaMs;

            return (
              <tr
                key={`${keyPrefix}${p.id}`}
                onClick={() => setSelectedPacketId(p.id)}
                className="cursor-pointer snx-row-hover"
                style={{
                  borderBottom: '1px solid var(--border-subtle)',
                  background: isSelected
                    ? 'var(--bg-selected)'
                    : p.bookmarked
                      ? 'rgba(245, 158, 11, 0.06)'
                      : 'transparent',
                  color: lineHighlight ? lineHighlight.lineText : undefined,
                  boxShadow: isSelected
                    ? 'inset 2.5px 0 0 var(--accent-signal)'
                    : undefined,
                }}
              >
                {visibleCols.map((colId) => {
                  switch (colId) {
                    case 't0':
                      return (
                        <td key={colId} className="py-1.5 px-2 text-center">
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
                      );
                    case 'time':
                      return (
                        <td key={colId} className="py-1.5 px-2 mono whitespace-nowrap text-[11px] overflow-hidden">
                          <div className="truncate">{formatTimeMs(p.timestampMs)}</div>
                          <div className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
                            +{sessionId === 'UNIFIED' ? crossPortDelta : p.deltaMs}ms
                          </div>
                        </td>
                      );
                    case 't0Delta':
                      return (
                        <td
                          key={colId}
                          className="py-1.5 px-2 mono whitespace-nowrap text-[11px] font-semibold truncate"
                          style={{ color: 'var(--accent-signal)' }}
                        >
                          {isAnchor ? 'T0' : `${anchorDelta! >= 0 ? '+' : ''}${anchorDelta}ms`}
                        </td>
                      );
                    case 'channel':
                      return (
                        <td key={colId} className="py-1.5 px-2 whitespace-nowrap overflow-hidden">
                          <span
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10.5px] font-medium max-w-full"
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
                            <span className="truncate">{p.portLabel}</span>
                          </span>
                        </td>
                      );
                    case 'role':
                      return (
                        <td key={colId} className="py-1.5 px-2 whitespace-nowrap overflow-hidden">
                          <RoleBadge pkt={p} />
                        </td>
                      );
                    case 'summary':
                      return (
                        <td
                          key={colId}
                          className="py-1.5 px-2 truncate font-medium select-text"
                          title={p.summary}
                        >
                          {p.bookmarked && (
                            <Bookmark className="w-3 h-3 inline mr-1 text-amber-400 fill-amber-400" />
                          )}
                          <HighlightedText
                            text={p.summary}
                            rules={compiledHighlightRules}
                            searchRegex={searchMatcher.regex}
                          />
                        </td>
                      );
                    case 'hex':
                      return (
                        <td
                          key={colId}
                          className="py-1.5 px-2 mono text-[11px] truncate select-text"
                          style={{ color: lineHighlight ? lineHighlight.lineText : 'var(--text-secondary)' }}
                          title={p.rawHex}
                        >
                          <HighlightedText
                            text={p.rawHex}
                            rules={compiledHighlightRules}
                            searchRegex={searchMatcher.regex}
                          />
                        </td>
                      );
                    case 'crc':
                      return (
                        <td key={colId} className="py-1.5 px-2 text-center whitespace-nowrap">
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
                      );
                  }
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    );
  };

  const formatPacketAsLogLine = (p: PacketRecord): string => {
    const parts: string[] = [];
    if (logShowTime) parts.push(`[${formatTimeMs(p.timestampMs)}]`);
    if (sessionId === 'UNIFIED') parts.push(`[${p.portLabel}]`);
    parts.push(p.origin === 'LOCAL_TX' ? 'TX >' : 'RX <');
    if (logShowSummary) parts.push(p.summary);
    if (logShowHex) parts.push(logShowSummary ? `| ${p.rawHex}` : p.rawHex);
    if (logShowAscii && p.rawAscii) parts.push(`| ${p.rawAscii}`);
    return parts.join(' ');
  };

  const handleCopyList = async (list: PacketRecord[]) => {
    const lines = [...list].reverse().slice(0, 350).map(formatPacketAsLogLine);
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedFeedback(true);
      setTimeout(() => setCopiedFeedback(false), 1500);
    } catch {
      // clipboard blocked
    }
  };

  const renderLogView = (rows: PacketRecord[], keyPrefix: string, emptyText: string) => {
    const visible = [...rows].reverse().slice(0, 350);
    if (visible.length === 0) {
      return (
        <div className="py-12 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
          {emptyText}
        </div>
      );
    }
    return (
      <div className="mono text-[11.5px] leading-[1.55] p-2 select-text font-normal">
        {visible.map((p) => {
          const isSelected = selectedPacket?.id === p.id;
          const lineHighlight = resolveLineHighlight(p, compiledHighlightRules);
          const lineText = formatPacketAsLogLine(p);
          return (
            <div
              key={`${keyPrefix}log_${p.id}`}
              onClick={() => setSelectedPacketId(p.id)}
              className="px-2 py-0.5 rounded whitespace-pre-wrap break-all cursor-text transition-colors"
              style={{
                background: isSelected ? 'var(--bg-selected)' : 'transparent',
                color: lineHighlight ? lineHighlight.lineText : 'var(--text-primary)',
                boxShadow: isSelected
                  ? 'inset 2.5px 0 0 var(--accent-signal)'
                  : undefined,
              }}
            >
              <HighlightedText
                text={lineText}
                rules={compiledHighlightRules}
                searchRegex={searchMatcher.regex}
              />
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full min-h-0 gap-2">
      {/* Compact Filter Toolbar */}
      <div className="snx-panel rounded-xl px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Search + Aa / |ab| / .* options */}
          <div className="flex items-center gap-1">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 absolute left-2.5 top-2"
                style={{ color: searchMatcher.error ? '#fb7185' : 'var(--text-muted)' }}
              />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Hex / ASCII / 요약 검색..."
                title={searchMatcher.error ? `정규식 오류: ${searchMatcher.error}` : '검색어 입력'}
                className="snx-input pl-8 pr-2.5 py-1 text-xs rounded-lg w-48"
                style={searchMatcher.error ? { borderColor: '#f43f5e' } : undefined}
              />
            </div>
            <button
              type="button"
              onClick={() => setSearchCase((v) => !v)}
              className="snx-btn px-1.5 py-1 mono text-[10.5px]"
              style={
                searchCase
                  ? {
                      background: 'rgba(59, 130, 246, 0.16)',
                      borderColor: 'rgba(59, 130, 246, 0.45)',
                      color: 'var(--accent-signal)',
                    }
                  : undefined
              }
              title="대소문자 구분 (Aa)"
            >
              Aa
            </button>
            <button
              type="button"
              onClick={() => setSearchWholeWord((v) => !v)}
              className="snx-btn px-1.5 py-1 mono text-[10.5px]"
              style={
                searchWholeWord
                  ? {
                      background: 'rgba(59, 130, 246, 0.16)',
                      borderColor: 'rgba(59, 130, 246, 0.45)',
                      color: 'var(--accent-signal)',
                    }
                  : undefined
              }
              title="단어 단위 일치 (|ab|)"
            >
              |ab|
            </button>
            <button
              type="button"
              onClick={() => setSearchRegex((v) => !v)}
              className="snx-btn px-1.5 py-1 mono text-[10.5px]"
              style={
                searchRegex
                  ? {
                      background: 'rgba(59, 130, 246, 0.16)',
                      borderColor: 'rgba(59, 130, 246, 0.45)',
                      color: 'var(--accent-signal)',
                    }
                  : undefined
              }
              title="정규식 검색 (.*)"
            >
              .*
            </button>
          </div>

          <HighlightRulesPopover rules={highlightRules} onChange={setHighlightRules} />

          <button
            type="button"
            onClick={() => setErrorFilter((v) => (v === 'errors' ? 'all' : 'errors'))}
            className="snx-btn px-2.5 py-1 text-xs"
            style={
              errorFilter === 'errors'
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
            onClick={() => setErrorFilter((v) => (v === 'valid' ? 'all' : 'valid'))}
            className="snx-btn px-2.5 py-1 text-xs"
            style={
              errorFilter === 'valid'
                ? {
                    background: 'rgba(16, 185, 129, 0.14)',
                    borderColor: 'rgba(16, 185, 129, 0.45)',
                    color: '#34d399',
                  }
                : undefined
            }
            title="체크섬/프레임 오류가 없는 정상 패킷만 표시"
          >
            <CheckCircle2 className="w-3.5 h-3.5" /> 정상만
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

          <button
            type="button"
            onClick={() => setSplitSearchMode((v) => !v)}
            className="snx-btn px-2.5 py-1 text-xs"
            style={
              splitSearchMode
                ? {
                    background: 'rgba(59, 130, 246, 0.14)',
                    borderColor: 'rgba(59, 130, 246, 0.4)',
                    color: 'var(--accent-signal)',
                  }
                : undefined
            }
            title={
              splitSearchMode
                ? '검색/필터 결과를 하단 별도 패널에 표시 (상단 실시간 모니터링 유지)'
                : '메인 패킷 목록에서 직접 필터링'
            }
          >
            <Rows2 className="w-3.5 h-3.5" /> {splitSearchMode ? '검색 분리창' : '직접 필터'}
          </button>

          {hasActiveFilter && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="snx-btn px-2 py-1 text-xs"
              title="검색 및 필터 초기화"
            >
              <X className="w-3.5 h-3.5" /> 초기화
            </button>
          )}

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

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {/* Table vs Terminal Log View Switch */}
          <div
            className="inline-flex rounded-lg p-0.5"
            style={{ background: 'var(--bg-subtle)', border: '1px solid var(--border-subtle)' }}
          >
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className="px-2 py-0.5 rounded-md inline-flex items-center gap-1 text-[11px] font-medium"
              style={
                viewMode === 'table'
                  ? { background: 'var(--bg-elevated)', color: 'var(--text-primary)' }
                  : { color: 'var(--text-muted)' }
              }
              title="컬럼 테이블 보기"
            >
              <Table2 className="w-3 h-3" /> 테이블
            </button>
            <button
              type="button"
              onClick={() => setViewMode('log')}
              className="px-2 py-0.5 rounded-md inline-flex items-center gap-1 text-[11px] font-medium"
              style={
                viewMode === 'log'
                  ? { background: 'var(--bg-elevated)', color: 'var(--text-primary)' }
                  : { color: 'var(--text-muted)' }
              }
              title="드래그 복사에 최적화된 터미널 로그 보기"
            >
              <Terminal className="w-3 h-3" /> 로그
            </button>
          </div>

          {viewMode === 'log' && (
            <div className="inline-flex items-center gap-1">
              {[
                { label: '시각', val: logShowTime, set: setLogShowTime },
                { label: '요약', val: logShowSummary, set: setLogShowSummary },
                { label: 'HEX', val: logShowHex, set: setLogShowHex },
                { label: 'ASCII', val: logShowAscii, set: setLogShowAscii },
              ].map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => opt.set((v) => !v)}
                  className="snx-btn px-1.5 py-0.5 text-[10.5px]"
                  style={
                    opt.val
                      ? { borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }
                      : { color: 'var(--text-muted)', opacity: 0.5 }
                  }
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => void handleCopyList(showSplitSearchPane ? filteredPackets : mainDisplayPackets)}
            className="snx-btn px-2 py-1 text-xs"
            title="표시 중인 로그를 텍스트로 클립보드 복사"
          >
            {copiedFeedback ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" /> 복사됨
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" /> 복사
              </>
            )}
          </button>

          {viewMode === 'table' && isCustomColLayout && (
            <button
              type="button"
              onClick={resetColumns}
              className="snx-btn px-2 py-1 text-xs"
              title="열 순서와 너비를 기본값으로 복원"
            >
              <RotateCcw className="w-3 h-3" /> 열 초기화
            </button>
          )}

          <span className="mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {hasActiveFilter
              ? `${filteredPackets.length} / ${basePackets.length} pkts`
              : `${basePackets.length} pkts`}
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

          <button
            type="button"
            onClick={() => setInspectorOpen((v) => !v)}
            className="snx-btn px-2 py-1 text-xs"
            style={
              inspectorOpen
                ? {
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }
                : { color: 'var(--text-muted)' }
            }
            title={inspectorOpen ? '우측 패킷 해독 패널 접기' : '우측 패킷 해독 패널 펼치기'}
          >
            {inspectorOpen ? (
              <>
                <PanelRightClose className="w-3.5 h-3.5" /> 해독
              </>
            ) : (
              <>
                <PanelRightOpen className="w-3.5 h-3.5" /> 해독
              </>
            )}
          </button>
        </div>
      </div>

      {/* Resizable Packet Stream + Optional Split Search Drawer + Logic-Analyzer Dissector */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-0">
        {/* Left Column: Live Packet Stream + Docked Search Results Pane */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-0">
          {/* Main Live Packet Table / Terminal Log */}
          <div className="snx-panel flex-1 min-w-0 min-h-0 overflow-auto rounded-xl">
            {viewMode === 'log'
              ? renderLogView(mainDisplayPackets, '', '표시할 패킷이 없습니다.')
              : renderPacketTable(mainDisplayPackets, '', '표시할 패킷이 없습니다.', false)}
          </div>

          {/* Docked Search / Filter Results Panel (keeps live stream uninterrupted above) */}
          {showSplitSearchPane && (
            <>
              <div
                role="separator"
                aria-orientation="horizontal"
                title="드래그하여 검색 결과 패널 높이 조절"
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  searchDragRef.current = { startY: e.clientY, startH: searchPaneHeight };
                }}
                onPointerMove={(e) => {
                  if (!searchDragRef.current) return;
                  const delta = searchDragRef.current.startY - e.clientY;
                  const next = Math.max(120, Math.min(540, searchDragRef.current.startH + delta));
                  setSearchPaneHeight(next);
                }}
                onPointerUp={() => {
                  searchDragRef.current = null;
                }}
                className="h-2.5 shrink-0 cursor-row-resize flex items-center justify-center group"
              >
                <div
                  className="h-[2px] w-12 rounded-full transition-colors group-hover:bg-zinc-400/70"
                  style={{ background: 'var(--border-strong)' }}
                />
              </div>

              <div
                className="snx-panel shrink-0 min-h-0 flex flex-col rounded-xl overflow-hidden"
                style={{
                  height: `${searchPaneHeight}px`,
                  borderColor: 'rgba(59, 130, 246, 0.35)',
                }}
              >
                <div
                  className="px-3 py-1.5 flex items-center justify-between gap-2 shrink-0 text-xs"
                  style={{
                    background: 'var(--bg-subtle)',
                    borderBottom: '1px solid var(--border-subtle)',
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent-signal)' }} />
                    <span className="font-semibold truncate">
                      검색 / 필터 결과
                      {searchText.trim() && (
                        <span className="ml-1.5 mono font-normal" style={{ color: 'var(--accent-signal)' }}>
                          "{searchText.trim()}"
                        </span>
                      )}
                      {errorFilter === 'errors' && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] bg-rose-500/15 text-rose-400">
                          오류만
                        </span>
                      )}
                      {errorFilter === 'valid' && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] bg-emerald-500/15 text-emerald-400">
                          정상만
                        </span>
                      )}
                      {onlyBookmarked && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] bg-amber-500/15 text-amber-400">
                          북마크만
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {filteredPackets.length}건 일치
                    </span>
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="snx-btn p-1"
                      title="검색 결과 패널 닫기 및 필터 초기화"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                <div className="flex-1 min-h-0 overflow-auto">
                  {viewMode === 'log'
                    ? renderLogView(filteredPackets, 'flt_', '조건에 일치하는 패킷이 없습니다.')
                    : renderPacketTable(filteredPackets, 'flt_', '조건에 일치하는 패킷이 없습니다.', true)}
                </div>
              </div>
            </>
          )}
        </div>

        {/* 1:1 Pointer-Captured Draggable Resizer & Logic-Analyzer ByteSpan Inspector */}
        {inspectorOpen && (
          <>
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

            <div
              className="snx-panel shrink-0 min-h-0 flex flex-col rounded-xl p-3.5 overflow-auto mt-2 lg:mt-0"
              style={{ width: undefined, maxWidth: '100%', flexBasis: `${inspectorWidth}px` }}
            >
              {!selectedPacket ? (
                <div className="flex flex-col h-full">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setInspectorOpen(false)}
                      className="snx-btn p-1"
                      title="패킷 해독 패널 접기"
                    >
                      <PanelRightClose className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="m-auto text-xs" style={{ color: 'var(--text-muted)' }}>
                    패킷을 선택하면 바이트 구조와 필드가 표시됩니다.
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-3.5">
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
                      <span className="font-semibold flex items-center gap-1.5 min-w-0 truncate">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: selectedPacket.portColor }}
                        />
                        <span className="truncate">
                          #{selectedPacket.seq} · {selectedPacket.protocolName}
                        </span>
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {selectedPacket.byteLength} B
                          {selectedPacket.turnaroundMs !== undefined &&
                            ` · RTT ${selectedPacket.turnaroundMs}ms`}
                        </span>
                        <button
                          type="button"
                          onClick={() => setInspectorOpen(false)}
                          className="snx-btn p-1"
                          title="패킷 해독 패널 접기"
                        >
                          <PanelRightClose className="w-3 h-3" />
                        </button>
                      </div>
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
          </>
        )}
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

const HighlightedText: React.FC<{
  text: string;
  rules: CompiledHighlightRule[];
  searchRegex: RegExp | null;
}> = ({ text, rules, searchRegex }) => {
  const segments = tokenizeHighlights(text, rules, searchRegex);
  if (segments.length === 1 && !segments[0].highlight) {
    return <>{text}</>;
  }
  return (
    <>
      {segments.map((seg, i) =>
        seg.highlight ? (
          <span
            key={i}
            className="font-semibold"
            style={{
              backgroundColor: 'transparent',
              color: seg.highlight.text,
            }}
          >
            {seg.text}
          </span>
        ) : (
          <React.Fragment key={i}>{seg.text}</React.Fragment>
        )
      )}
    </>
  );
};
