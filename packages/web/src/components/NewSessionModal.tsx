import React, { useEffect, useState } from 'react';
import { Plus, RefreshCw, X } from 'lucide-react';
import { STANDARD_BAUD_RATES, type SerialPortInfo } from '@serial-nexus/shared';
import { api } from '../api/client';
import { useNexusStore } from '../store/useNexusStore';

interface NewSessionModalProps {
  onClose: () => void;
}

const STANDARD_BAUDS: readonly number[] = STANDARD_BAUD_RATES;

export const NewSessionModal: React.FC<NewSessionModalProps> = ({ onClose }) => {
  const protocols = useNexusStore((s) => s.protocols);
  const setUiPatch = useNexusStore((s) => s.setUiPatch);

  const [ports, setPorts] = useState<SerialPortInfo[]>([]);
  const [portPath, setPortPath] = useState('SIM://LOOPBACK-A');
  const [label, setLabel] = useState('');
  const [baudRate, setBaudRate] = useState(115200);
  const [packetTimeoutInput, setPacketTimeoutInput] = useState('');
  const [parity, setParity] = useState<'none' | 'even' | 'odd' | 'mark' | 'space'>('none');
  const [mode, setMode] = useState<'poller' | 'sniffer' | 'slave'>('poller');
  const [protocolId, setProtocolId] = useState('modbus-rtu');
  const [err, setErr] = useState<string | null>(null);

  const loadPorts = async () => {
    const list = await api.listPorts();
    setPorts(list);
    if (list.length > 0 && !list.some((p) => p.path === portPath)) {
      setPortPath(list[0].path);
    }
  };

  useEffect(() => {
    void loadPorts();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      const parsedTimeout = Number(packetTimeoutInput.trim());
      const packetTimeoutMs =
        packetTimeoutInput.trim() !== '' && Number.isFinite(parsedTimeout) && parsedTimeout > 0
          ? Math.max(1, Math.round(parsedTimeout))
          : undefined;
      const created = await api.createSession({
        label: label.trim() || portPath.replace('SIM://', ''),
        portPath,
        baudRate,
        parity,
        mode,
        protocolId,
        packetTimeoutMs,
        autoOpen: true,
      });
      setUiPatch({ layoutMode: 'single', activeTab: created.id });
      onClose();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  };

  return (
    <div
      className="snx-modal-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="snx-modal-card w-full max-w-md rounded-2xl p-5 space-y-3.5 text-xs"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm snx-heading flex items-center gap-2">
            <Plus className="w-4 h-4" style={{ color: 'var(--accent-signal)' }} />
            <span>새 시리얼(COM) 포트 세션 추가</span>
          </h2>
          <button type="button" onClick={onClose} className="snx-btn p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label style={{ color: 'var(--text-secondary)' }}>
              포트 선택 (물리 COM & 내장 SIM://)
            </label>
            <button
              type="button"
              onClick={() => void loadPorts()}
              className="flex items-center gap-1 text-[11px] font-medium snx-press"
              style={{ color: 'var(--accent-signal)' }}
            >
              <RefreshCw className="w-3 h-3" /> 새로고침
            </button>
          </div>
          <select
            value={portPath}
            onChange={(e) => setPortPath(e.target.value)}
            className="snx-input w-full px-2.5 py-2 rounded-lg text-xs"
          >
            {ports.map((p) => (
              <option key={p.path} value={p.path}>
                {p.path} — {p.friendlyName || p.manufacturer || (p.isVirtual ? 'Virtual' : 'COM')}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block mb-1" style={{ color: 'var(--text-secondary)' }}>
              채널 표시 이름
            </label>
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="예: COM3 · Main UART"
              className="snx-input w-full px-2.5 py-1.5 rounded-lg text-xs"
            />
          </div>
          <div>
            <label className="block mb-1" style={{ color: 'var(--text-secondary)' }}>
              Baudrate (프리셋 / 직접 입력)
            </label>
            <div className="flex items-center gap-1.5">
              <select
                value={STANDARD_BAUDS.includes(baudRate) ? baudRate : 'custom'}
                onChange={(e) => {
                  if (e.target.value !== 'custom') setBaudRate(Number(e.target.value));
                }}
                className="snx-input w-24 px-1.5 py-1.5 mono rounded-lg text-xs"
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
                min={300}
                value={baudRate}
                onChange={(e) => setBaudRate(Number(e.target.value) || 115200)}
                className="snx-input flex-1 min-w-0 px-2 py-1.5 mono rounded-lg text-xs"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label className="block mb-1" style={{ color: 'var(--text-secondary)' }}>
              동작 모드
            </label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as 'poller' | 'sniffer' | 'slave')}
              className="snx-input w-full px-2 py-1.5 rounded-lg text-xs"
            >
              <option value="poller">Active Poller</option>
              <option value="sniffer">Passive Sniffer</option>
              <option value="slave">Slave HIL</option>
            </select>
          </div>
          <div>
            <label className="block mb-1" style={{ color: 'var(--text-secondary)' }}>
              Parity
            </label>
            <select
              value={parity}
              onChange={(e) => setParity(e.target.value as typeof parity)}
              className="snx-input w-full px-2 py-1.5 rounded-lg text-xs"
            >
              <option value="none">None</option>
              <option value="even">Even</option>
              <option value="odd">Odd</option>
              <option value="mark">Mark</option>
              <option value="space">Space</option>
            </select>
          </div>
          <div>
            <label className="block mb-1" style={{ color: 'var(--text-secondary)' }}>
              프로토콜 파서
            </label>
            <select
              value={protocolId}
              onChange={(e) => setProtocolId(e.target.value)}
              className="snx-input w-full px-2 py-1.5 rounded-lg text-xs"
            >
              {protocols.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block mb-1" style={{ color: 'var(--text-secondary)' }}>
            패킷 구분 타임아웃 (Idle Gap, ms)
          </label>
          <input
            type="number"
            min={0}
            step={1}
            value={packetTimeoutInput}
            onChange={(e) => setPacketTimeoutInput(e.target.value)}
            placeholder="비워두면 프로토콜 자동 기본값 (예: 20, 50, 100)"
            className="snx-input w-full px-2.5 py-1.5 mono rounded-lg text-xs"
          />
        </div>

        {err && (
          <div className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-400">
            {err}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="snx-btn px-3 py-1.5 text-xs">
            취소
          </button>
          <button type="submit" className="snx-btn-primary px-3.5 py-1.5 text-xs">
            생성 및 연결
          </button>
        </div>
      </form>
    </div>
  );
};
