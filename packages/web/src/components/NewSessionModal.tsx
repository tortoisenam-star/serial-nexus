import React, { useEffect, useState } from 'react';
import { Plus, RefreshCw, X } from 'lucide-react';
import type { SerialPortInfo } from '@serial-nexus/shared';
import { api } from '../api/client';
import { useNexusStore } from '../store/useNexusStore';

interface NewSessionModalProps {
  onClose: () => void;
}

export const NewSessionModal: React.FC<NewSessionModalProps> = ({ onClose }) => {
  const protocols = useNexusStore((s) => s.protocols);
  const darkTheme = useNexusStore((s) => s.darkTheme);
  const setUiPatch = useNexusStore((s) => s.setUiPatch);

  const [ports, setPorts] = useState<SerialPortInfo[]>([]);
  const [portPath, setPortPath] = useState('SIM://LOOPBACK-A');
  const [label, setLabel] = useState('');
  const [baudRate, setBaudRate] = useState(115200);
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
      const created = await api.createSession({
        label: label.trim() || portPath.replace('SIM://', ''),
        portPath,
        baudRate,
        parity,
        mode,
        protocolId,
        autoOpen: true,
      });
      setUiPatch({ layoutMode: 'single', activeTab: created.id });
      onClose();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  };

  const inputCls = darkTheme
    ? 'bg-slate-950 border-slate-700 text-slate-200'
    : 'bg-slate-50 border-slate-300 text-slate-900';

  return (
    <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className={`w-full max-w-md rounded-xl border p-5 shadow-2xl space-y-3 text-xs ${
          darkTheme ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-slate-300 text-slate-900'
        }`}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Plus className="w-4 h-4 text-sky-400" /> 새 시리얼(COM) 포트 세션 추가
          </h2>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-slate-800 text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-slate-400">포트 선택 (물리 COM & 내장 SIM://)</label>
            <button
              type="button"
              onClick={() => void loadPorts()}
              className="flex items-center gap-1 text-sky-400 hover:underline"
            >
              <RefreshCw className="w-3 h-3" /> 새로고침
            </button>
          </div>
          <select
            value={portPath}
            onChange={(e) => setPortPath(e.target.value)}
            className={`w-full px-2.5 py-2 rounded border ${inputCls}`}
          >
            {ports.map((p) => (
              <option key={p.path} value={p.path}>
                {p.path} — {p.friendlyName || p.manufacturer || (p.isVirtual ? 'Virtual' : 'COM')}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-slate-400 mb-1">탭 표시 이름</label>
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="예: COM3 · Main UART"
              className={`w-full px-2.5 py-1.5 rounded border ${inputCls}`}
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Baudrate (직접 입력 가능)</label>
            <input
              type="number"
              value={baudRate}
              onChange={(e) => setBaudRate(Number(e.target.value) || 115200)}
              className={`w-full px-2.5 py-1.5 mono rounded border ${inputCls}`}
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="block text-slate-400 mb-1">동작 모드</label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as 'poller' | 'sniffer' | 'slave')}
              className={`w-full px-2 py-1.5 rounded border ${inputCls}`}
            >
              <option value="poller">Active Poller</option>
              <option value="sniffer">Passive Sniffer</option>
              <option value="slave">Slave HIL</option>
            </select>
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Parity</label>
            <select
              value={parity}
              onChange={(e) => setParity(e.target.value as typeof parity)}
              className={`w-full px-2 py-1.5 rounded border ${inputCls}`}
            >
              <option value="none">None</option>
              <option value="even">Even</option>
              <option value="odd">Odd</option>
              <option value="mark">Mark</option>
              <option value="space">Space</option>
            </select>
          </div>
          <div>
            <label className="block text-slate-400 mb-1">프로토콜 파서</label>
            <select
              value={protocolId}
              onChange={(e) => setProtocolId(e.target.value)}
              className={`w-full px-2 py-1.5 rounded border ${inputCls}`}
            >
              {protocols.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {err && <div className="p-2 rounded bg-rose-500/20 text-rose-300">{err}</div>}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded border border-slate-700 text-slate-300"
          >
            취소
          </button>
          <button
            type="submit"
            className="px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white font-medium"
          >
            생성 및 연결
          </button>
        </div>
      </form>
    </div>
  );
};
