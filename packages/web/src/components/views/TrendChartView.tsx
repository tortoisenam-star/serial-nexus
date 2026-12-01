import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Pause, Play, Plus, X } from 'lucide-react';
import { useNexusStore } from '../../store/useNexusStore';
import { SegmentedControl } from '../ui/Primitives';

interface TrendChartViewProps {
  sessionId: string;
}

const SERIES_COLORS = [
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#8b5cf6',
  '#f43f5e',
  '#06b6d4',
  '#f97316',
];

const WINDOW_OPTIONS = [
  { id: '15', label: '15s' },
  { id: '60', label: '1m' },
  { id: '300', label: '5m' },
  { id: '900', label: '15m' },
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
    const padL = 54;
    const padR = 16;
    const padT = 18;
    const padB = 28;
    const plotW = Math.max(10, w - padL - padR);
    const plotH = Math.max(10, h - padT - padB);

    ctx.clearRect(0, 0, w, h);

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

    // Crisp hairline dashed grid
    ctx.strokeStyle = darkTheme ? 'rgba(255,255,255,0.065)' : 'rgba(0,0,0,0.07)';
    ctx.fillStyle = darkTheme ? '#71717a' : '#8e8e93';
    ctx.font = '10.5px "SF Mono", "JetBrains Mono", Consolas, monospace';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 4]);

    for (let i = 0; i <= 4; i++) {
      const y = padT + (plotH * i) / 4;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();

      const val = yMax - ((yMax - yMin) * i) / 4;
      ctx.fillText(val.toFixed(1), 6, y + 3.5);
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
      ctx.fillText(label, x - 16, h - 8);
    }
    ctx.setLineDash([]);

    // Bookmark markers
    for (const bm of bookmarkMarkers) {
      const x = padL + ((bm.timestampMs - minTs) / (nowTs - minTs)) * plotW;
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Signal traces + subtle gradient fill
    activeKeys.forEach((k, idx) => {
      const pts = (chartSeries[k] || []).filter((p) => p.ts >= minTs && p.ts <= nowTs);
      if (pts.length === 0) return;
      const color = SERIES_COLORS[idx % SERIES_COLORS.length];

      if (activeKeys.length <= 3 && pts.length > 1) {
        ctx.beginPath();
        pts.forEach((p, i) => {
          const x = padL + ((p.ts - minTs) / (nowTs - minTs)) * plotW;
          const y = padT + plotH - ((p.value - yMin) / (yMax - yMin)) * plotH;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        const lastX = padL + ((pts[pts.length - 1].ts - minTs) / (nowTs - minTs)) * plotW;
        const firstX = padL + ((pts[0].ts - minTs) / (nowTs - minTs)) * plotW;
        ctx.lineTo(lastX, padT + plotH);
        ctx.lineTo(firstX, padT + plotH);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
        grad.addColorStop(0, `${color}22`);
        grad.addColorStop(1, `${color}00`);
        ctx.fillStyle = grad;
        ctx.fill();
      }

      ctx.strokeStyle = color;
      ctx.lineWidth = 1.85;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      pts.forEach((p, i) => {
        const x = padL + ((p.ts - minTs) / (nowTs - minTs)) * plotW;
        const y = padT + plotH - ((p.value - yMin) / (yMax - yMin)) * plotH;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    });

    // Crosshair + live readout
    if (hoverX !== null && hoverX >= padL && hoverX <= padL + plotW) {
      const hoverTs = minTs + ((hoverX - padL) / plotW) * (nowTs - minTs);
      ctx.strokeStyle = darkTheme ? 'rgba(255,255,255,0.28)' : 'rgba(0,0,0,0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hoverX, padT);
      ctx.lineTo(hoverX, padT + plotH);
      ctx.stroke();

      // Highlight nearest points
      activeKeys.forEach((k, idx) => {
        const pts = (chartSeries[k] || []).filter((p) => p.ts >= minTs && p.ts <= nowTs);
        if (pts.length === 0) return;
        let nearest = pts[0];
        let bestDist = Math.abs(pts[0].ts - hoverTs);
        for (const p of pts) {
          const d = Math.abs(p.ts - hoverTs);
          if (d < bestDist) {
            bestDist = d;
            nearest = p;
          }
        }
        const px = padL + ((nearest.ts - minTs) / (nowTs - minTs)) * plotW;
        const py = padT + plotH - ((nearest.value - yMin) / (yMax - yMin)) * plotH;
        ctx.fillStyle = SERIES_COLORS[idx % SERIES_COLORS.length];
        ctx.beginPath();
        ctx.arc(px, py, 3.5, 0, Math.PI * 2);
        ctx.fill();
      });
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

  return (
    <div className="flex flex-col h-full min-h-0 gap-2">
      {/* Controls & Series Chips */}
      <div className="snx-panel rounded-xl px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {activeKeys.map((k, idx) => {
            const w = watches[k];
            const color = SERIES_COLORS[idx % SERIES_COLORS.length];
            const pts = chartSeries[k] || [];
            const latest = pts[pts.length - 1]?.value;
            return (
              <span
                key={k}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs"
                style={{
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                <span className="font-medium">{w ? `${w.portLabel} · ${w.name}` : k}</span>
                {latest !== undefined && (
                  <span className="mono font-semibold" style={{ color }}>
                    {latest}
                    {w?.unit ? w.unit : ''}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => togglePinChartKey(k)}
                  className="snx-press opacity-60 hover:opacity-100"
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
            className="snx-input text-xs px-2 py-1 rounded-md"
          >
            <option value="">+ 시리즈 추가...</option>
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

        <div className="flex items-center gap-2 text-xs">
          <SegmentedControl
            options={WINDOW_OPTIONS}
            value={String(windowSec)}
            onChange={(v) => setWindowSec(Number(v))}
            size="xs"
          />
          <button
            type="button"
            onClick={() => setPaused((v) => !v)}
            className="snx-btn px-2.5 py-1 text-xs"
            style={
              paused
                ? {
                    background: 'rgba(245, 158, 11, 0.16)',
                    borderColor: 'rgba(245, 158, 11, 0.45)',
                    color: '#fbbf24',
                  }
                : undefined
            }
          >
            {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            <span>{paused ? '재개' : '일시정지'}</span>
          </button>
          <button type="button" onClick={exportCsv} className="snx-btn px-2.5 py-1 text-xs">
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
        </div>
      </div>

      {/* Canvas Plot */}
      <div className="snx-panel flex-1 min-h-[240px] relative rounded-xl p-2">
        {activeKeys.length === 0 ? (
          <div
            className="h-full flex flex-col items-center justify-center text-xs gap-2"
            style={{ color: 'var(--text-muted)' }}
          >
            <Plus className="w-6 h-6 opacity-50" />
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
