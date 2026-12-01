import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Pause, Play, Plus, X } from 'lucide-react';
import { useNexusStore } from '../../store/useNexusStore';

interface TrendChartViewProps {
  sessionId: string;
}

const SERIES_COLORS = [
  '#38bdf8',
  '#34d399',
  '#f59e0b',
  '#a78bfa',
  '#fb7185',
  '#22d3ee',
  '#f97316',
];

export const TrendChartView: React.FC<TrendChartViewProps> = ({ sessionId }) => {
  const watches = useNexusStore((s) => s.watches);
  const chartSeries = useNexusStore((s) => s.chartSeries);
  const packets = useNexusStore((s) => s.packets);
  const ui = useNexusStore((s) => s.ui);
  const darkTheme = useNexusStore((s) => s.darkTheme);
  const togglePinChartKey = useNexusStore((s) => s.togglePinChartKey);

  const [windowSec, setWindowSec] = useState(60);
  const [paused, setPaused] = useState(false);
  const [hoverX, setHoverX] = useState<number | null>(null);
  const [frozenNow, setFrozenNow] = useState<number>(Date.now());
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const availableNumericWatches = useMemo(() => {
    return Object.values(watches).filter((w) => {
      if (sessionId !== 'UNIFIED' && w.sessionId !== sessionId) return false;
      return typeof w.scaledValue === 'number';
    });
  }, [watches, sessionId]);

  const activeKeys = useMemo(() => {
    const pinned = ui.pinnedChartKeys.filter((k) => {
      if (sessionId === 'UNIFIED') return true;
      return k.startsWith(`${sessionId}::`);
    });
    if (pinned.length > 0) return pinned;
    return availableNumericWatches.slice(0, 3).map((w) => `${w.sessionId}::${w.key}`);
  }, [ui.pinnedChartKeys, sessionId, availableNumericWatches]);

  useEffect(() => {
    if (!paused) {
      setFrozenNow(Date.now());
    }
  }, [chartSeries, paused]);

  const nowTs = paused ? frozenNow : Date.now();
  const minTs = nowTs - windowSec * 1000;

  const bookmarkMarkers = useMemo(() => {
    return packets
      .filter(
        (p) =>
          p.bookmarked &&
          p.timestampMs >= minTs &&
          p.timestampMs <= nowTs &&
          (sessionId === 'UNIFIED' || p.sessionId === sessionId)
      )
      .slice(-20);
  }, [packets, minTs, nowTs, sessionId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(rect.width * dpr);
    canvas.height = Math.floor(rect.height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    const w = rect.width;
    const h = rect.height;
    const padL = 52;
    const padR = 16;
    const padT = 16;
    const padB = 26;
    const plotW = Math.max(10, w - padL - padR);
    const plotH = Math.max(10, h - padT - padB);

    ctx.clearRect(0, 0, w, h);

    // Collect Y min/max across active series
    let yMin = Infinity;
    let yMax = -Infinity;
    for (const k of activeKeys) {
      const pts = (chartSeries[k] || []).filter((p) => p.ts >= minTs && p.ts <= nowTs);
      for (const p of pts) {
        if (p.value < yMin) yMin = p.value;
        if (p.value > yMax) yMax = p.value;
      }
    }
    if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) {
      yMin = 0;
      yMax = 100;
    } else if (yMin === yMax) {
      yMin -= 5;
      yMax += 5;
    } else {
      const span = yMax - yMin;
      yMin -= span * 0.1;
      yMax += span * 0.1;
    }

    // Gridlines
    ctx.strokeStyle = darkTheme ? 'rgba(148,163,184,0.14)' : 'rgba(100,116,139,0.2)';
    ctx.fillStyle = darkTheme ? '#94a3b8' : '#475569';
    ctx.font = '11px monospace';
    ctx.lineWidth = 1;

    for (let i = 0; i <= 4; i++) {
      const y = padT + (plotH * i) / 4;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();

      const val = yMax - ((yMax - yMin) * i) / 4;
      ctx.fillText(val.toFixed(1), 6, y + 4);
    }

    for (let i = 0; i <= 5; i++) {
      const x = padL + (plotW * i) / 5;
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();
      const ts = minTs + ((nowTs - minTs) * i) / 5;
      const d = new Date(ts);
      const label = `${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
      ctx.fillText(label, x - 16, h - 7);
    }

    // Bookmark vertical markers
    for (const bm of bookmarkMarkers) {
      const x = padL + ((bm.timestampMs - minTs) / (nowTs - minTs)) * plotW;
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.65)';
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Plot series
    activeKeys.forEach((k, idx) => {
      const pts = (chartSeries[k] || []).filter((p) => p.ts >= minTs && p.ts <= nowTs);
      if (pts.length === 0) return;
      ctx.strokeStyle = SERIES_COLORS[idx % SERIES_COLORS.length];
      ctx.lineWidth = 2;
      ctx.beginPath();
      pts.forEach((p, i) => {
        const x = padL + ((p.ts - minTs) / (nowTs - minTs)) * plotW;
        const y = padT + plotH - ((p.value - yMin) / (yMax - yMin)) * plotH;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    });

    // Crosshair
    if (hoverX !== null && hoverX >= padL && hoverX <= padL + plotW) {
      ctx.strokeStyle = darkTheme ? 'rgba(255,255,255,0.4)' : 'rgba(15,23,42,0.4)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hoverX, padT);
      ctx.lineTo(hoverX, padT + plotH);
      ctx.stroke();
    }
  }, [activeKeys, chartSeries, minTs, nowTs, darkTheme, hoverX, bookmarkMarkers]);

  const exportCsv = () => {
    const rows: string[] = ['series_key,timestamp_ms,iso_time,value'];
    for (const k of activeKeys) {
      for (const pt of chartSeries[k] || []) {
        rows.push(`${k},${pt.ts},${new Date(pt.ts).toISOString()},${pt.value}`);
      }
    }
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `serial-nexus-trend-${Date.now()}.csv`;
    a.click();
  };

  const surface = darkTheme ? 'bg-slate-900/80 border-slate-800' : 'bg-white border-slate-200';

  return (
    <div className="flex flex-col h-full min-h-0 gap-2">
      {/* Controls & Series Pills */}
      <div className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border ${surface}`}>
        <div className="flex flex-wrap items-center gap-1.5">
          {activeKeys.map((k, idx) => {
            const w = watches[k];
            const color = SERIES_COLORS[idx % SERIES_COLORS.length];
            const pts = chartSeries[k] || [];
            const latest = pts[pts.length - 1]?.value;
            return (
              <span
                key={k}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs border"
                style={{
                  borderColor: `${color}66`,
                  backgroundColor: `${color}18`,
                  color,
                }}
              >
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: color }} />
                <span>{w ? `${w.portLabel}: ${w.name}` : k}</span>
                {latest !== undefined && (
                  <span className="mono font-bold">
                    {latest}
                    {w?.unit ? w.unit : ''}
                  </span>
                )}
                <button
                  onClick={() => togglePinChartKey(k)}
                  className="hover:opacity-75"
                  title="시리즈 제거"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            );
          })}

          <select
            value=""
            onChange={(e) => {
              if (e.target.value) togglePinChartKey(e.target.value);
            }}
            className={`text-xs px-2 py-1 rounded border outline-none ${
              darkTheme
                ? 'bg-slate-950 border-slate-700 text-slate-300'
                : 'bg-slate-50 border-slate-300 text-slate-800'
            }`}
          >
            <option value="">+ 차트 시리즈 추가...</option>
            {availableNumericWatches.map((w) => {
              const ck = `${w.sessionId}::${w.key}`;
              return (
                <option key={ck} value={ck}>
                  {w.portLabel} · {w.name} ({String(w.scaledValue)}
                  {w.unit})
                </option>
              );
            })}
          </select>
        </div>

        <div className="flex items-center gap-1.5 text-xs">
          {[15, 60, 300, 900].map((sec) => (
            <button
              key={sec}
              onClick={() => setWindowSec(sec)}
              className={`px-2 py-1 rounded border ${
                windowSec === sec
                  ? 'bg-sky-600 border-sky-500 text-white'
                  : 'border-slate-700 text-slate-400 hover:text-slate-200'
              }`}
            >
              {sec < 60 ? `${sec}s` : `${sec / 60}m`}
            </button>
          ))}
          <button
            onClick={() => setPaused((v) => !v)}
            className={`flex items-center gap-1 px-2.5 py-1 rounded border ${
              paused
                ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                : 'border-slate-700 text-slate-300'
            }`}
          >
            {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            {paused ? '재개' : '일시정지'}
          </button>
          <button
            onClick={exportCsv}
            className="flex items-center gap-1 px-2 py-1 rounded border border-slate-700 text-slate-300 hover:border-sky-500"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
        </div>
      </div>

      {/* Canvas Plot */}
      <div className={`flex-1 min-h-[240px] relative rounded-lg border p-2 ${surface}`}>
        {activeKeys.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-xs text-slate-500 gap-2">
            <Plus className="w-6 h-6 text-slate-600" />
            <span>워치 테이블에서 차트 아이콘을 클릭하거나 위 드롭다운에서 변수를 추가하세요.</span>
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            onMouseMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setHoverX(e.clientX - r.left);
            }}
            onMouseLeave={() => setHoverX(null)}
            className="w-full h-full block"
          />
        )}
      </div>
    </div>
  );
};
