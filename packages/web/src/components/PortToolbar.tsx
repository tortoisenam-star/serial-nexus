import React, { useState } from 'react';
import { CircleDot, Plug, PlugZap, Trash2 } from 'lucide-react';
import type { SerialSessionSnapshot } from '@serial-nexus/shared';
import { api } from '../api/client';
import { useNexusStore } from '../store/useNexusStore';

interface PortToolbarProps {
  session: SerialSessionSnapshot;
}

const STANDARD_BAUDS = [9600, 19200, 38400, 57600, 115200, 250000, 500000, 921600, 1000000];

export const PortToolbar: React.FC<PortToolbarProps> = ({ session }) => {
  const protocols = useNexusStore((s) => s.protocols);
  const darkTheme = useNexusStore((s) => s.darkTheme);
  const [customBaud, setCustomBaud] = useState(String(session.serialConfig.baudRate));

  const toggleOpen = async () => {
    if (session.connected) await api.closePort(session.id);
    else await api.openPort(session.id);
  };

  const toggleRecording = async () => {
    if (session.recordingId) await api.stopSessionRecording(session.id);
    else await api.startSessionRecording(session.id);
  };

  const applyBaud = (val: number) => {
    if (!Number.isFinite(val) || val < 300) return;
    setCustomBaud(String(val));
    void api.updateSession(session.id, {
      serialConfig: { ...session.serialConfig, baudRate: val },
    });
  };

  const surface = darkTheme ? 'bg-slate-900/90 border-slate-800' : 'bg-white border-slate-200';
  const selectCls = darkTheme
    ? 'bg-slate-950 border-slate-700 text-slate-200'
    : 'bg-slate-50 border-slate-300 text-slate-900';

  return (
    <div className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs ${surface}`}>
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() => void toggleOpen()}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded font-semibold transition ${
            session.connected
              ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
              : 'bg-slate-700 hover:bg-sky-600 text-slate-100'
          }`}
        >
          {session.connected ? <PlugZap className="w-3.5 h-3.5" /> : <Plug className="w-3.5 h-3.5" />}
          {session.connected ? '연결됨' : session.reconnecting ? '재연결 중...' : '연결 열기'}
        </button>

        <span className="mono px-2 py-1 rounded bg-slate-950/60 border border-slate-800 text-sky-400">
          {session.serialConfig.portPath}
        </span>

        {/* Baudrate preset + custom */}
        <div className="flex items-center gap-1">
          <select
            value={STANDARD_BAUDS.includes(session.serialConfig.baudRate) ? session.serialConfig.baudRate : 'custom'}
            onChange={(e) => {
              if (e.target.value !== 'custom') applyBaud(Number(e.target.value));
            }}
            className={`px-1.5 py-1 mono rounded border ${selectCls}`}
          >
            {STANDARD_BAUDS.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
            <option value="custom">Custom</option>
          </select>
          <input
            type="number"
            value={customBaud}
            onChange={(e) => setCustomBaud(e.target.value)}
            onBlur={() => applyBaud(Number(customBaud))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applyBaud(Number(customBaud));
            }}
            className={`w-20 px-1.5 py-1 mono rounded border ${selectCls}`}
            title="커스텀 보드레이트 입력 후 Enter"
          />
        </div>

        {/* Mode */}
        <select
          value={session.mode}
          onChange={(e) =>
            void api.updateSession(session.id, {
              mode: e.target.value as SerialSessionSnapshot['mode'],
            })
          }
          className={`px-2 py-1 rounded border ${selectCls}`}
        >
          <option value="poller">Active Poller</option>
          <option value="sniffer">Passive Sniffer</option>
          <option value="slave">Slave HIL</option>
        </select>

        {/* Protocol */}
        <select
          value={session.protocolId}
          onChange={(e) =>
            void api.updateSession(session.id, { protocolId: e.target.value })
          }
          className={`px-2 py-1 rounded border ${selectCls}`}
        >
          {protocols.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        {/* RTS / DTR & Auto-Reconnect */}
        <div className="flex items-center gap-1">
          <button
            onClick={() => void api.setSignals(session.id, { rts: !session.serialConfig.rts })}
            className={`px-2 py-1 rounded border mono text-[11px] ${
              session.serialConfig.rts
                ? 'bg-sky-500/20 border-sky-500/50 text-sky-300'
                : 'border-slate-700 text-slate-500'
            }`}
          >
            RTS
          </button>
          <button
            onClick={() => void api.setSignals(session.id, { dtr: !session.serialConfig.dtr })}
            className={`px-2 py-1 rounded border mono text-[11px] ${
              session.serialConfig.dtr
                ? 'bg-sky-500/20 border-sky-500/50 text-sky-300'
                : 'border-slate-700 text-slate-500'
            }`}
          >
            DTR
          </button>
          <span className="mono text-[10px] text-slate-400 ml-1">
            CTS:{session.modemSignals.cts ? '1' : '0'} DSR:{session.modemSignals.dsr ? '1' : '0'}
          </span>
        </div>
      </div>

      {/* Metrics + Record + Delete */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="mono text-[11px] text-slate-400 flex items-center gap-2">
          <span>TX:{session.metrics.txPackets}</span>
          <span>RX:{session.metrics.rxPackets}</span>
          <span>RTT:{session.metrics.avgRttMs}ms</span>
          <span className={session.metrics.crcErrors > 0 ? 'text-rose-400 font-semibold' : ''}>
            CRC:{session.metrics.crcErrors}
          </span>
          <span className={session.metrics.timeouts > 0 ? 'text-amber-400 font-semibold' : ''}>
            TO:{session.metrics.timeouts}
          </span>
        </div>

        <button
          onClick={() => void toggleRecording()}
          className={`flex items-center gap-1 px-2.5 py-1 rounded border font-medium transition ${
            session.recordingId
              ? 'bg-rose-600 border-rose-500 text-white animate-pulse'
              : 'border-slate-700 text-slate-300 hover:border-rose-500'
          }`}
        >
          <CircleDot className="w-3.5 h-3.5" />
          {session.recordingId ? '녹화 중지' : '녹화'}
        </button>

        <button
          onClick={() => void api.deleteSession(session.id)}
          className="p-1 rounded border border-slate-700 text-slate-400 hover:text-rose-400"
          title="포트 세션 삭제"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
