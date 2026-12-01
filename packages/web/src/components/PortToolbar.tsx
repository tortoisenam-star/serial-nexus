import React, { useEffect, useState } from 'react';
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
  const [customBaud, setCustomBaud] = useState(String(session.serialConfig.baudRate));

  useEffect(() => {
    setCustomBaud(String(session.serialConfig.baudRate));
  }, [session.id, session.serialConfig.baudRate]);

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

  return (
    <div className="snx-panel rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void toggleOpen()}
          className={`px-2.5 py-1 text-xs ${
            session.connected ? 'snx-btn' : 'snx-btn-primary'
          }`}
        >
          {session.connected ? (
            <PlugZap className="w-3.5 h-3.5 text-emerald-500" />
          ) : (
            <Plug className="w-3.5 h-3.5" />
          )}
          <span>
            {session.connected ? '연결됨' : session.reconnecting ? '재연결 중...' : '연결 열기'}
          </span>
        </button>

        <span
          className="mono px-2 py-1 rounded-md text-[11px]"
          style={{
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
        >
          {session.serialConfig.portPath}
        </span>

        {/* Baudrate preset + custom */}
        <div className="flex items-center gap-1">
          <select
            value={
              STANDARD_BAUDS.includes(session.serialConfig.baudRate)
                ? session.serialConfig.baudRate
                : 'custom'
            }
            onChange={(e) => {
              if (e.target.value !== 'custom') applyBaud(Number(e.target.value));
            }}
            className="snx-input px-2 py-1 mono rounded-md text-xs"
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
            className="snx-input w-20 px-2 py-1 mono rounded-md text-xs"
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
          className="snx-input px-2 py-1 rounded-md text-xs"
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
          className="snx-input px-2 py-1 rounded-md text-xs"
        >
          {protocols.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        {/* RTS / DTR Hardware Pins */}
        <div className="flex items-center gap-1 pl-1" style={{ borderLeft: '1px solid var(--border-subtle)' }}>
          <button
            type="button"
            onClick={() => void api.setSignals(session.id, { rts: !session.serialConfig.rts })}
            className="snx-btn px-2 py-1 mono text-[10.5px]"
            style={
              session.serialConfig.rts
                ? { borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }
                : { color: 'var(--text-muted)', opacity: 0.6 }
            }
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                session.serialConfig.rts ? 'bg-emerald-500' : 'bg-zinc-500'
              }`}
            />
            RTS
          </button>
          <button
            type="button"
            onClick={() => void api.setSignals(session.id, { dtr: !session.serialConfig.dtr })}
            className="snx-btn px-2 py-1 mono text-[10.5px]"
            style={
              session.serialConfig.dtr
                ? { borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }
                : { color: 'var(--text-muted)', opacity: 0.6 }
            }
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                session.serialConfig.dtr ? 'bg-emerald-500' : 'bg-zinc-500'
              }`}
            />
            DTR
          </button>
          <span className="mono text-[10.5px] ml-1" style={{ color: 'var(--text-muted)' }}>
            CTS:{session.modemSignals.cts ? '1' : '0'} DSR:{session.modemSignals.dsr ? '1' : '0'}
          </span>
        </div>
      </div>

      {/* Metrics + Record + Delete */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="mono text-[11px] flex items-center gap-2.5" style={{ color: 'var(--text-secondary)' }}>
          <span>TX {session.metrics.txPackets}</span>
          <span>RX {session.metrics.rxPackets}</span>
          <span>RTT {session.metrics.avgRttMs}ms</span>
          <span className={session.metrics.crcErrors > 0 ? 'text-rose-400 font-semibold' : ''}>
            CRC {session.metrics.crcErrors}
          </span>
          <span className={session.metrics.timeouts > 0 ? 'text-amber-400 font-semibold' : ''}>
            TO {session.metrics.timeouts}
          </span>
        </div>

        <button
          type="button"
          onClick={() => void toggleRecording()}
          className={`px-2.5 py-1 text-xs ${
            session.recordingId
              ? 'snx-btn !bg-rose-600 !border-rose-500 !text-white'
              : 'snx-btn'
          }`}
        >
          <CircleDot className={`w-3.5 h-3.5 ${session.recordingId ? 'animate-pulse' : 'text-rose-400'}`} />
          <span>{session.recordingId ? '녹화 중지' : '녹화'}</span>
        </button>

        <button
          type="button"
          onClick={() => void api.deleteSession(session.id)}
          className="snx-btn p-1.5 hover:!text-rose-400"
          title="포트 세션 삭제"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
