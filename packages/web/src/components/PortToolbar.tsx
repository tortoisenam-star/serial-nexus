import React, { useEffect, useState } from 'react';
import { CircleDot, Plug, PlugZap, RefreshCw, Trash2 } from 'lucide-react';
import {
  STANDARD_BAUD_RATES,
  type SerialPortInfo,
  type SerialSessionSnapshot,
} from '@serial-nexus/shared';
import { api } from '../api/client';
import { useNexusStore } from '../store/useNexusStore';

interface PortToolbarProps {
  session: SerialSessionSnapshot;
}

const STANDARD_BAUDS: readonly number[] = STANDARD_BAUD_RATES;

export const PortToolbar: React.FC<PortToolbarProps> = ({ session }) => {
  const protocols = useNexusStore((s) => s.protocols);
  const [ports, setPorts] = useState<SerialPortInfo[]>([]);
  const [customBaud, setCustomBaud] = useState(String(session.serialConfig.baudRate));
  const [packetTimeoutInput, setPacketTimeoutInput] = useState(
    session.packetTimeoutMs ? String(session.packetTimeoutMs) : ''
  );

  const loadPorts = async () => {
    try {
      const list = await api.listPorts();
      setPorts(list);
    } catch {
      // ignore transient fetch errors
    }
  };

  useEffect(() => {
    void loadPorts();
  }, []);

  useEffect(() => {
    setCustomBaud(String(session.serialConfig.baudRate));
  }, [session.id, session.serialConfig.baudRate]);

  useEffect(() => {
    setPacketTimeoutInput(session.packetTimeoutMs ? String(session.packetTimeoutMs) : '');
  }, [session.id, session.packetTimeoutMs]);

  const toggleOpen = async () => {
    if (session.connected) await api.closePort(session.id);
    else await api.openPort(session.id);
  };

  const toggleRecording = async () => {
    if (session.recordingId) await api.stopSessionRecording(session.id);
    else await api.startSessionRecording(session.id);
  };

  const applyPortPath = (nextPath: string) => {
    if (!nextPath || nextPath === session.serialConfig.portPath) return;
    void api.updateSession(session.id, {
      serialConfig: { ...session.serialConfig, portPath: nextPath },
    });
  };

  const applyBaud = (val: number) => {
    if (!Number.isFinite(val) || val < 300) return;
    setCustomBaud(String(val));
    void api.updateSession(session.id, {
      serialConfig: { ...session.serialConfig, baudRate: val },
    });
  };

  const applyPacketTimeout = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === '' || Number(trimmed) <= 0) {
      setPacketTimeoutInput('');
      if (session.packetTimeoutMs) {
        void api.updateSession(session.id, { packetTimeoutMs: null });
      }
      return;
    }
    const parsed = Math.max(1, Math.round(Number(trimmed)));
    if (!Number.isFinite(parsed)) return;
    setPacketTimeoutInput(String(parsed));
    if (parsed !== session.packetTimeoutMs) {
      void api.updateSession(session.id, { packetTimeoutMs: parsed });
    }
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

        {/* Port selector (hot-swap COM / SIM port) */}
        <div className="flex items-center gap-1">
          <select
            value={session.serialConfig.portPath}
            onFocus={() => void loadPorts()}
            onChange={(e) => applyPortPath(e.target.value)}
            className="snx-input px-2 py-1 mono rounded-md text-xs max-w-[180px]"
            title="COM 포트 변경 (연결 중이면 기존 포트를 닫고 새 포트로 자동 전환)"
          >
            {!ports.some((p) => p.path === session.serialConfig.portPath) && (
              <option value={session.serialConfig.portPath}>
                {session.serialConfig.portPath}
              </option>
            )}
            {ports.map((p) => (
              <option key={p.path} value={p.path}>
                {p.path}
                {p.isVirtual ? '' : p.manufacturer ? ` (${p.manufacturer})` : ''}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void loadPorts()}
            className="snx-btn p-1"
            title="COM 포트 목록 새로고침"
          >
            <RefreshCw className="w-3 h-3" />
          </button>
        </div>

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

        {/* Packet Frame Timeout (Inter-byte Gap ms) */}
        <div
          className="flex items-center gap-1"
          title="한 패킷으로 묶는 무응답(Idle) 타임아웃 (ms). 비우거나 0이면 프로토콜 기본값 사용"
        >
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            PktGap
          </span>
          <input
            type="number"
            min={0}
            step={1}
            value={packetTimeoutInput}
            placeholder="Auto"
            onChange={(e) => setPacketTimeoutInput(e.target.value)}
            onBlur={() => applyPacketTimeout(packetTimeoutInput)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applyPacketTimeout(packetTimeoutInput);
            }}
            className="snx-input w-16 px-1.5 py-1 mono rounded-md text-xs"
          />
          <span className="text-[10.5px] mono" style={{ color: 'var(--text-muted)' }}>
            ms
          </span>
        </div>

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
