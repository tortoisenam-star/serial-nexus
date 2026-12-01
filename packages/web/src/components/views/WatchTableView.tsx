import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  Edit3,
  LineChart,
  Search,
  Upload,
} from 'lucide-react';
import {
  formatRegisterAddress,
  type AddressDisplayMode,
  type RegisterMapEntry,
  type WatchItemState,
} from '@serial-nexus/shared';
import { api } from '../../api/client';
import { useNexusStore } from '../../store/useNexusStore';
import { SegmentedControl } from '../ui/Primitives';

interface WatchTableViewProps {
  sessionId: string;
}

const ADDR_OPTIONS: Array<{ id: AddressDisplayMode; label: string }> = [
  { id: 'hex0', label: '0x0000' },
  { id: 'dec0', label: '0 Dec' },
  { id: 'plc1', label: '40001 PLC' },
];

export const WatchTableView: React.FC<WatchTableViewProps> = ({ sessionId }) => {
  const watches = useNexusStore((s) => s.watches);
  const sessions = useNexusStore((s) => s.sessions);
  const ui = useNexusStore((s) => s.ui);
  const setUiPatch = useNexusStore((s) => s.setUiPatch);
  const togglePinChartKey = useNexusStore((s) => s.togglePinChartKey);

  const [filterText, setFilterText] = useState('');
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());
  const [writeTarget, setWriteTarget] = useState<WatchItemState | null>(null);
  const [writeValue, setWriteValue] = useState('');
  const [writeMsg, setWriteMsg] = useState<string | null>(null);

  const items = useMemo(() => {
    const allowedSet =
      sessionId === 'UNIFIED'
        ? new Set(ui.unifiedPortIds.length > 0 ? ui.unifiedPortIds : sessions.map((s) => s.id))
        : new Set([sessionId]);

    const q = filterText.trim().toLowerCase();
    return Object.values(watches)
      .filter((w) => allowedSet.has(w.sessionId))
      .filter((w) => {
        if (!q) return true;
        return (
          w.name.toLowerCase().includes(q) ||
          w.key.toLowerCase().includes(q) ||
          w.portLabel.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.portLabel.localeCompare(b.portLabel) || a.key.localeCompare(b.key));
  }, [watches, sessionId, ui.unifiedPortIds, sessions, filterText]);

  const toggleExpand = (compositeKey: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(compositeKey)) next.delete(compositeKey);
      else next.add(compositeKey);
      return next;
    });
  };

  const handleWriteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!writeTarget || writeTarget.address === undefined) return;
    try {
      const num = Number(writeValue);
      if (Number.isNaN(num)) throw new Error('Invalid number');
      const rawToSend =
        writeTarget.scale && writeTarget.scale !== 0
          ? Math.round((num - writeTarget.offset) / writeTarget.scale)
          : Math.round(num);

      await api.modbusWrite(writeTarget.sessionId, {
        slaveId: writeTarget.slaveId ?? 1,
        address: writeTarget.address,
        values: [rawToSend],
        isCoil: writeTarget.registerType === 'coil',
      });
      setWriteMsg(`Wrote ${rawToSend} (eng: ${num}) to 0x${writeTarget.address.toString(16)}`);
      setWriteTarget(null);
      setTimeout(() => setWriteMsg(null), 2500);
    } catch (err) {
      setWriteMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const exportCsvMap = () => {
    const targetSession = sessions.find((s) => s.id === sessionId) ?? sessions[0];
    if (!targetSession) return;
    const header =
      'slaveId,registerType,address,name,dataType,wordOrder,scale,offset,unit,writable,description';
    const rows = targetSession.registerMap.map((r) =>
      [
        r.slaveId,
        r.registerType,
        r.address,
        `"${r.name.replace(/"/g, '""')}"`,
        r.dataType,
        r.wordOrder,
        r.scale,
        r.offset,
        `"${r.unit}"`,
        r.writable ?? true,
        `"${(r.description ?? '').replace(/"/g, '""')}"`,
      ].join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${targetSession.id}-register-map.csv`;
    a.click();
  };

  const importCsvOrJsonMap = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const targetSession = sessions.find((s) => s.id === sessionId) ?? sessions[0];
    if (!targetSession) return;

    const text = await file.text();
    let entries: RegisterMapEntry[] = [];
    if (file.name.endsWith('.json')) {
      entries = JSON.parse(text) as RegisterMapEntry[];
    } else {
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
        if (cols.length < 4) continue;
        entries.push({
          id: `imp_${i}_${Date.now()}`,
          slaveId: Number(cols[0]) || 1,
          registerType: (cols[1] as RegisterMapEntry['registerType']) || 'holding',
          address: Number(cols[2]) || 0,
          name: cols[3] || `Reg ${cols[2]}`,
          dataType: (cols[4] as RegisterMapEntry['dataType']) || 'uint16',
          wordOrder: (cols[5] as RegisterMapEntry['wordOrder']) || 'AB_CD',
          scale: Number(cols[6]) || 1,
          offset: Number(cols[7]) || 0,
          unit: cols[8] || '',
          writable: cols[9] !== 'false',
          description: cols[10] || undefined,
        });
      }
    }
    await api.updateSession(targetSession.id, { registerMap: entries });
    setWriteMsg(`Imported ${entries.length} register map entries to ${targetSession.label}`);
    setTimeout(() => setWriteMsg(null), 2500);
    ev.target.value = '';
  };

  return (
    <div className="flex flex-col h-full min-h-0 gap-2">
      {/* Toolbar */}
      <div className="snx-panel rounded-xl px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 absolute left-2.5 top-2"
              style={{ color: 'var(--text-muted)' }}
            />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="레지스터 / 필드 / 채널 검색..."
              className="snx-input pl-8 pr-3 py-1 text-xs rounded-lg w-56"
            />
          </div>

          <SegmentedControl
            options={ADDR_OPTIONS}
            value={ui.addressMode}
            onChange={(m) => setUiPatch({ addressMode: m })}
            size="xs"
          />
        </div>

        <div className="flex items-center gap-2 text-xs">
          {writeMsg && (
            <span className="px-2.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
              {writeMsg}
            </span>
          )}
          <span className="mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {items.length} items
          </span>
          {sessionId !== 'UNIFIED' && (
            <>
              <button
                type="button"
                onClick={exportCsvMap}
                className="snx-btn px-2.5 py-1 text-xs"
                title="레지스터 맵 CSV 내보내기"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
              <label className="snx-btn px-2.5 py-1 text-xs cursor-pointer">
                <Upload className="w-3.5 h-3.5" /> 맵 가져오기
                <input
                  type="file"
                  accept=".csv,.json"
                  onChange={importCsvOrJsonMap}
                  className="hidden"
                />
              </label>
            </>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="snx-panel flex-1 min-h-0 overflow-auto rounded-xl">
        <table className="w-full text-left border-collapse text-xs">
          <thead
            className="sticky top-0 z-10 snx-eyebrow"
            style={{
              background: 'var(--bg-subtle)',
              borderBottom: '1px solid var(--border-subtle)',
            }}
          >
            <tr>
              <th className="py-2 px-2 w-7"></th>
              {sessionId === 'UNIFIED' && <th className="py-2 px-2">채널</th>}
              <th className="py-2 px-2">주소 / 그룹</th>
              <th className="py-2 px-2">이름 (Name)</th>
              <th className="py-2 px-2">타입</th>
              <th className="py-2 px-2 text-right">공학값 (Scaled)</th>
              <th className="py-2 px-2 text-right">Raw / Hex</th>
              <th className="py-2 px-2 text-right">Min / Max</th>
              <th className="py-2 px-2 text-right">갱신</th>
              <th className="py-2 px-2 text-center">동작</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && (
              <tr>
                <td colSpan={10} className="py-14 text-center" style={{ color: 'var(--text-muted)' }}>
                  수신 또는 폴링된 레지스터나 프로토콜 필드가 아직 없습니다.
                </td>
              </tr>
            )}
            {items.map((w) => {
              const compKey = `${w.sessionId}::${w.key}`;
              const expanded = expandedKeys.has(compKey);
              const pinned = ui.pinnedChartKeys.includes(compKey);
              const addrLabel =
                w.address !== undefined
                  ? formatRegisterAddress(w.address, w.registerType, ui.addressMode)
                  : w.sourceGroup;
              const valueChanged = w.previousValue !== undefined && w.previousValue !== w.scaledValue;

              return (
                <React.Fragment key={compKey}>
                  <tr
                    className="snx-row-hover"
                    style={{ borderBottom: '1px solid var(--border-subtle)' }}
                  >
                    <td className="py-1.5 px-2">
                      {w.bitBreakdown && w.bitBreakdown.length > 0 && (
                        <button
                          type="button"
                          onClick={() => toggleExpand(compKey)}
                          className="p-0.5 rounded snx-press"
                          style={{ color: 'var(--text-secondary)' }}
                          title="16비트 개별 플래그 펼치기"
                        >
                          {expanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </td>
                    {sessionId === 'UNIFIED' && (
                      <td className="py-1.5 px-2 whitespace-nowrap">
                        <span
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10.5px] font-medium"
                          style={{
                            background: 'var(--bg-subtle)',
                            border: '1px solid var(--border-subtle)',
                          }}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full"
                            style={{ backgroundColor: w.portColor }}
                          />
                          {w.portLabel}
                        </span>
                      </td>
                    )}
                    <td className="py-1.5 px-2 mono whitespace-nowrap">
                      <span className="font-semibold" style={{ color: 'var(--accent-signal)' }}>
                        {addrLabel}
                      </span>
                      {w.slaveId !== undefined && (
                        <span className="ml-1.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          #{w.slaveId}
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 px-2 font-medium">
                      <div>{w.name}</div>
                      {w.description && (
                        <div
                          className="text-[10.5px] truncate max-w-[240px]"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {w.description}
                        </div>
                      )}
                    </td>
                    <td className="py-1.5 px-2 mono text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      {w.dataType}
                    </td>
                    <td className="py-1.5 px-2 text-right mono font-semibold text-[13px]">
                      {w.enumLabel ? (
                        <span
                          className="px-2 py-0.5 rounded-md text-[11px]"
                          style={{
                            background: 'var(--bg-subtle)',
                            border: '1px solid var(--border-subtle)',
                          }}
                        >
                          {w.enumLabel} ({String(w.rawValue)})
                        </span>
                      ) : (
                        <span
                          className="inline-flex items-baseline gap-1 px-1.5 py-0.5 rounded"
                          style={{
                            background: valueChanged ? 'rgba(59, 130, 246, 0.12)' : 'transparent',
                            transition: 'background-color 220ms ease',
                          }}
                        >
                          <span>{String(w.scaledValue)}</span>
                          {w.unit && (
                            <span className="text-[11px] font-normal" style={{ color: 'var(--text-muted)' }}>
                              {w.unit}
                            </span>
                          )}
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 px-2 text-right mono" style={{ color: 'var(--text-secondary)' }}>
                      {String(w.rawValue)}{' '}
                      <span style={{ color: 'var(--text-muted)' }}>({w.hexDisplay})</span>
                    </td>
                    <td
                      className="py-1.5 px-2 text-right mono text-[11px]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {w.min !== undefined && w.max !== undefined ? `${w.min} / ${w.max}` : '·'}
                    </td>
                    <td
                      className="py-1.5 px-2 text-right mono text-[11px]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {w.updateCount}
                    </td>
                    <td className="py-1.5 px-2 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => togglePinChartKey(compKey)}
                          className="snx-btn p-1"
                          style={
                            pinned
                              ? {
                                  background: 'rgba(16, 185, 129, 0.14)',
                                  borderColor: 'rgba(16, 185, 129, 0.4)',
                                  color: '#10b981',
                                }
                              : { color: 'var(--text-secondary)' }
                          }
                          title={pinned ? '트렌드 차트에서 제거' : '트렌드 차트에 고정(Pin)'}
                        >
                          <LineChart className="w-3.5 h-3.5" />
                        </button>
                        {w.writable && w.address !== undefined && (
                          <button
                            type="button"
                            onClick={() => {
                              setWriteTarget(w);
                              setWriteValue(String(w.scaledValue));
                            }}
                            className="snx-btn p-1 text-amber-400"
                            title="레지스터 값 쓰기 (Write)"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>

                  {expanded && w.bitBreakdown && (
                    <tr style={{ background: 'var(--bg-subtle)' }}>
                      <td colSpan={10} className="px-6 py-2.5">
                        <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                          {[...w.bitBreakdown].reverse().map((b) => (
                            <div
                              key={b.bit}
                              className="flex items-center justify-between px-2 py-1 rounded-md text-[11px] mono"
                              style={{
                                background:
                                  b.value === 1 ? 'rgba(16, 185, 129, 0.14)' : 'var(--bg-panel)',
                                border:
                                  b.value === 1
                                    ? '1px solid rgba(16, 185, 129, 0.4)'
                                    : '1px solid var(--border-subtle)',
                                color: b.value === 1 ? '#10b981' : 'var(--text-muted)',
                              }}
                            >
                              <span className="flex items-center gap-1.5 truncate mr-1">
                                <span
                                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                    b.value === 1 ? 'bg-emerald-500' : 'bg-zinc-600/50'
                                  }`}
                                />
                                <span className="truncate">
                                  B{b.bit} {b.label}
                                </span>
                              </span>
                              <span className="font-semibold">{b.value}</span>
                            </div>
                          ))}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Inline Write Modal */}
      {writeTarget && (
        <div
          className="snx-modal-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={() => setWriteTarget(null)}
        >
          <form
            onSubmit={handleWriteSubmit}
            onClick={(e) => e.stopPropagation()}
            className="snx-modal-card w-full max-w-sm rounded-2xl p-5 space-y-3.5"
          >
            <div>
              <h3 className="text-sm snx-heading">레지스터 값 쓰기 (Modbus Write)</h3>
              <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                {writeTarget.portLabel} · {writeTarget.name} (0x
                {(writeTarget.address ?? 0).toString(16).toUpperCase().padStart(4, '0')})
              </p>
            </div>
            <div>
              <label className="block text-xs mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                입력 값 (
                {writeTarget.unit
                  ? `공학 단위: ${writeTarget.unit}, scale=${writeTarget.scale}`
                  : 'Raw 값'}
                )
              </label>
              <input
                type="text"
                autoFocus
                value={writeValue}
                onChange={(e) => setWriteValue(e.target.value)}
                className="snx-input w-full px-3 py-2 text-sm mono rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setWriteTarget(null)}
                className="snx-btn px-3 py-1.5 text-xs"
              >
                취소
              </button>
              <button type="submit" className="snx-btn-primary px-3.5 py-1.5 text-xs">
                즉시 전송 (Write)
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
