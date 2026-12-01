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
  type RegisterMapEntry,
  type WatchItemState,
} from '@serial-nexus/shared';
import { api } from '../../api/client';
import { useNexusStore } from '../../store/useNexusStore';

interface WatchTableViewProps {
  sessionId: string; // 'UNIFIED' or specific sessionId
}

export const WatchTableView: React.FC<WatchTableViewProps> = ({ sessionId }) => {
  const watches = useNexusStore((s) => s.watches);
  const sessions = useNexusStore((s) => s.sessions);
  const ui = useNexusStore((s) => s.ui);
  const darkTheme = useNexusStore((s) => s.darkTheme);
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
    const header = 'slaveId,registerType,address,name,dataType,wordOrder,scale,offset,unit,writable,description';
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

  const surface = darkTheme ? 'bg-slate-900/80 border-slate-800' : 'bg-white border-slate-200';
  const rowBorder = darkTheme ? 'border-slate-800/80 hover:bg-slate-800/40' : 'border-slate-200 hover:bg-slate-50';

  return (
    <div className="flex flex-col h-full min-h-0 gap-2">
      {/* Toolbar */}
      <div className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border ${surface}`}>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-slate-400" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="레지스터 / 필드 / 포트 검색..."
              className={`pl-8 pr-3 py-1 text-xs rounded border outline-none ${
                darkTheme
                  ? 'bg-slate-950 border-slate-700 text-slate-200 focus:border-sky-500'
                  : 'bg-slate-50 border-slate-300 text-slate-900 focus:border-sky-500'
              }`}
            />
          </div>

          <div className="flex items-center rounded border border-slate-700 overflow-hidden text-xs">
            {(['hex0', 'dec0', 'plc1'] as const).map((m) => (
              <button
                key={m}
                onClick={() => setUiPatch({ addressMode: m })}
                className={`px-2.5 py-1 font-medium transition ${
                  ui.addressMode === m
                    ? 'bg-sky-600 text-white'
                    : darkTheme
                      ? 'bg-slate-900 text-slate-400 hover:text-slate-200'
                      : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                }`}
              >
                {m === 'hex0' ? '0x0000' : m === 'dec0' ? '0 Dec' : '40001 PLC'}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs">
          {writeMsg && (
            <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
              {writeMsg}
            </span>
          )}
          <span className="text-slate-400">{items.length} 항목</span>
          {sessionId !== 'UNIFIED' && (
            <>
              <button
                onClick={exportCsvMap}
                className="flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 hover:border-sky-500 text-slate-300 hover:text-white transition"
                title="레지스터 맵 CSV 내보내기"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
              <label className="flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 hover:border-sky-500 text-slate-300 hover:text-white cursor-pointer transition">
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
      <div className={`flex-1 min-h-0 overflow-auto rounded-lg border ${surface}`}>
        <table className="w-full text-left border-collapse text-xs">
          <thead
            className={`sticky top-0 z-10 uppercase tracking-wider text-[11px] ${
              darkTheme ? 'bg-slate-950 text-slate-400' : 'bg-slate-100 text-slate-600'
            }`}
          >
            <tr>
              <th className="py-2 px-2 w-7"></th>
              {sessionId === 'UNIFIED' && <th className="py-2 px-2">포트</th>}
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
                <td colSpan={10} className="py-12 text-center text-slate-500">
                  수신/폴링된 레지스터 또는 프로토콜 필드가 아직 없습니다. 포트를 열어 통신을 시작하세요.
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

              return (
                <React.Fragment key={compKey}>
                  <tr className={`border-b ${rowBorder}`}>
                    <td className="py-1.5 px-2">
                      {w.bitBreakdown && w.bitBreakdown.length > 0 && (
                        <button
                          onClick={() => toggleExpand(compKey)}
                          className="p-0.5 rounded hover:bg-slate-700/60 text-slate-400"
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
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium border"
                          style={{
                            borderColor: `${w.portColor}55`,
                            backgroundColor: `${w.portColor}18`,
                            color: w.portColor,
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
                      <span className="font-semibold text-sky-400">{addrLabel}</span>
                      {w.slaveId !== undefined && (
                        <span className="ml-1.5 text-[10px] text-slate-500">#{w.slaveId}</span>
                      )}
                    </td>
                    <td className="py-1.5 px-2 font-medium">
                      <div>{w.name}</div>
                      {w.description && (
                        <div className="text-[10px] text-slate-500 truncate max-w-[240px]">
                          {w.description}
                        </div>
                      )}
                    </td>
                    <td className="py-1.5 px-2 mono text-[11px] text-slate-400">
                      {w.dataType}
                    </td>
                    <td
                      key={`${compKey}:${w.updateCount}`}
                      className="py-1.5 px-2 text-right mono font-bold text-sm flash-update"
                    >
                      {w.enumLabel ? (
                        <span className="px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 text-xs">
                          {w.enumLabel} ({String(w.rawValue)})
                        </span>
                      ) : (
                        <>
                          <span>{String(w.scaledValue)}</span>
                          {w.unit && (
                            <span className="ml-1 text-[11px] font-normal text-slate-400">
                              {w.unit}
                            </span>
                          )}
                        </>
                      )}
                    </td>
                    <td className="py-1.5 px-2 text-right mono text-slate-400">
                      {String(w.rawValue)} <span className="text-slate-500">({w.hexDisplay})</span>
                    </td>
                    <td className="py-1.5 px-2 text-right mono text-[11px] text-slate-400">
                      {w.min !== undefined && w.max !== undefined
                        ? `${w.min} / ${w.max}`
                        : '-'}
                    </td>
                    <td className="py-1.5 px-2 text-right mono text-slate-500">{w.updateCount}</td>
                    <td className="py-1.5 px-2 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          onClick={() => togglePinChartKey(compKey)}
                          className={`p-1 rounded transition ${
                            pinned
                              ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                              : 'text-slate-400 hover:text-sky-400 hover:bg-slate-800'
                          }`}
                          title={pinned ? '트렌드 차트에서 제거' : '트렌드 차트에 고정(Pin)'}
                        >
                          <LineChart className="w-3.5 h-3.5" />
                        </button>
                        {w.writable && w.address !== undefined && (
                          <button
                            onClick={() => {
                              setWriteTarget(w);
                              setWriteValue(String(w.scaledValue));
                            }}
                            className="p-1 rounded text-amber-400 hover:bg-amber-500/20 transition"
                            title="레지스터 값 쓰기 (Write)"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>

                  {expanded && w.bitBreakdown && (
                    <tr className={darkTheme ? 'bg-slate-950/70' : 'bg-slate-50'}>
                      <td colSpan={10} className="px-6 py-2">
                        <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                          {[...w.bitBreakdown].reverse().map((b) => (
                            <div
                              key={b.bit}
                              className={`flex items-center justify-between px-2 py-1 rounded border text-[11px] mono ${
                                b.value === 1
                                  ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300 font-semibold'
                                  : darkTheme
                                    ? 'bg-slate-900 border-slate-800 text-slate-500'
                                    : 'bg-white border-slate-200 text-slate-400'
                              }`}
                            >
                              <span className="truncate mr-1">
                                B{b.bit}: {b.label}
                              </span>
                              <span>{b.value}</span>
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
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleWriteSubmit}
            className={`w-full max-w-sm rounded-xl border p-4 shadow-2xl ${
              darkTheme ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-300'
            }`}
          >
            <h3 className="text-sm font-semibold mb-1">레지스터 값 쓰기 (Modbus Write)</h3>
            <p className="text-xs text-slate-400 mb-3">
              {writeTarget.portLabel} · {writeTarget.name} (0x
              {(writeTarget.address ?? 0).toString(16).toUpperCase().padStart(4, '0')})
            </p>
            <label className="block text-xs mb-1 text-slate-400">
              입력 값 ({writeTarget.unit ? `공학 단위: ${writeTarget.unit}, scale=${writeTarget.scale}` : 'Raw 값'})
            </label>
            <input
              type="text"
              autoFocus
              value={writeValue}
              onChange={(e) => setWriteValue(e.target.value)}
              className={`w-full px-3 py-2 text-sm mono rounded border mb-4 outline-none ${
                darkTheme
                  ? 'bg-slate-950 border-slate-700 text-white focus:border-sky-500'
                  : 'bg-slate-50 border-slate-300 text-slate-900'
              }`}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setWriteTarget(null)}
                className="px-3 py-1.5 text-xs rounded border border-slate-700 text-slate-300 hover:bg-slate-800"
              >
                취소
              </button>
              <button
                type="submit"
                className="px-3 py-1.5 text-xs rounded bg-sky-600 hover:bg-sky-500 text-white font-medium"
              >
                즉시 전송 (Write)
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
