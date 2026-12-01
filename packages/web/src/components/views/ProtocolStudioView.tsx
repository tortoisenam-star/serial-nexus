import React, { useEffect, useState } from 'react';
import {
  Code2,
  Database,
  Download,
  FlaskConical,
  Pause,
  Play,
  RefreshCw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import type { DecodedPacket, PacketRecord, RecordingInfo } from '@serial-nexus/shared';
import { api } from '../../api/client';
import { useNexusStore } from '../../store/useNexusStore';
import { PacketInspectorView } from './PacketInspectorView';

const DEFAULT_YAML_TEMPLATE = `id: custom-sensor-v1
name: Custom Sensor Protocol
version: 1.0.0
description: Custom binary protocol with XOR8 checksum
framing:
  mode: delimiter
  startBytes: [2]
  endBytes: [3]
  includeDelimiters: true
minLength: 10
checksum:
  algo: xor8
  startOffset: 1
  endOffsetFromEnd: 2
  checksumOffsetFromEnd: 2
summaryTemplate: "Addr={addr} Temp={temp}°C"
fields:
  - key: addr
    label: Device Address
    offset: 1
    type: uint8
    colorRole: address
    watchable: false
  - key: temp
    label: Temperature
    offset: 4
    type: int16
    endian: AB_CD
    scale: 0.1
    unit: "°C"
    colorRole: payload
    watchable: true
`;

interface ProtocolStudioViewProps {
  sessionId: string;
}

export const ProtocolStudioView: React.FC<ProtocolStudioViewProps> = ({ sessionId }) => {
  const protocols = useNexusStore((s) => s.protocols);
  const packets = useNexusStore((s) => s.packets);
  const darkTheme = useNexusStore((s) => s.darkTheme);

  const [modeTab, setModeTab] = useState<'studio' | 'recordings'>('studio');

  // Studio Editor State
  const [selectedProtoId, setSelectedProtoId] = useState<string>('stx-sensor-yaml');
  const [fileName, setFileName] = useState('custom-sensor-v1.yaml');
  const [format, setFormat] = useState<'yaml' | 'json' | 'ts'>('yaml');
  const [sourceCode, setSourceCode] = useState(DEFAULT_YAML_TEMPLATE);
  const [sampleHex, setSampleHex] = useState('02 10 81 06 02 FC 00 D6 01 01 BF 03');
  const [dryRunError, setDryRunError] = useState<string | null>(null);
  const [dryRunResults, setDryRunResults] = useState<Array<{ hex: string; decoded: DecodedPacket }>>([]);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  // Recordings & Replay State
  const [recordings, setRecordings] = useState<RecordingInfo[]>([]);
  const [selectedRecId, setSelectedRecId] = useState<string | null>(null);
  const [reparseProtoId, setReparseProtoId] = useState<string>('modbus-rtu');
  const [replayPackets, setReplayPackets] = useState<PacketRecord[]>([]);
  const [replayIndex, setReplayIndex] = useState<number>(0);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState(1);
  const [recStatus, setRecStatus] = useState<string | null>(null);

  const loadPlugin = async (protoId: string) => {
    setSelectedProtoId(protoId);
    try {
      const res = await api.getProtocolSource(protoId);
      if (res.sourceCode) {
        setSourceCode(res.sourceCode);
        if (res.summary.filePath) {
          const base = res.summary.filePath.split(/[/\\]/).pop() || `${protoId}.yaml`;
          setFileName(base);
        }
        setFormat(
          res.summary.sourceType === 'script-ts'
            ? 'ts'
            : res.summary.sourceType === 'declarative-json'
              ? 'json'
              : 'yaml'
        );
      }
    } catch {
      // Built-in without editable source
    }
  };

  useEffect(() => {
    void loadPlugin('stx-sensor-yaml');
  }, []);

  const refreshRecordings = async () => {
    const res = await api.listRecordings();
    setRecordings(res.recordings);
  };

  useEffect(() => {
    if (modeTab === 'recordings') {
      void refreshRecordings();
    }
  }, [modeTab]);

  useEffect(() => {
    if (!replayPlaying || replayPackets.length === 0) return;
    const timer = window.setInterval(() => {
      setReplayIndex((idx) => {
        if (idx >= replayPackets.length) {
          setReplayPlaying(false);
          return idx;
        }
        return idx + 1;
      });
    }, Math.max(40, Math.round(250 / replaySpeed)));
    return () => clearInterval(timer);
  }, [replayPlaying, replayPackets.length, replaySpeed]);

  const handleDryRun = async () => {
    setDryRunError(null);
    const lines = sampleHex
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const res = await api.testProtocol({
      sourceCode,
      format,
      sampleHexFrames: lines,
    });
    if (!res.ok) {
      setDryRunError(res.error || 'Compile error');
      setDryRunResults([]);
    } else {
      setDryRunResults(res.results as Array<{ hex: string; decoded: DecodedPacket }>);
    }
  };

  const handleSaveHotReload = async () => {
    try {
      const res = await api.saveProtocol({ fileName, sourceCode });
      setSaveMsg(`저장 및 전 세션 핫리로드 완료 (${res.filePath.split(/[/\\]/).pop()})`);
      setTimeout(() => setSaveMsg(null), 3000);
    } catch (err) {
      setDryRunError(err instanceof Error ? err.message : String(err));
    }
  };

  const loadLiveSamples = () => {
    const relevant = packets
      .filter((p) => sessionId === 'UNIFIED' || p.sessionId === sessionId)
      .slice(-5);
    if (relevant.length > 0) {
      setSampleHex(relevant.map((p) => p.rawHex).join('\n'));
    }
  };

  const loadRecording = async (recId: string) => {
    setSelectedRecId(recId);
    setReplayPlaying(false);
    const pkts = await api.getRecordingPackets(recId);
    setReplayPackets(pkts);
    setReplayIndex(pkts.length);
  };

  const handleReparse = async () => {
    if (!selectedRecId) return;
    const res = await api.reparseRecording(selectedRecId, reparseProtoId);
    setReplayPackets(res.packets);
    setReplayIndex(res.packets.length);
    setRecStatus(
      `재파싱 완료: 총 ${res.total}건 (유효 ${res.validCount}건 / 오류 ${res.invalidCount}건)`
    );
  };

  const handleImportHexFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const rec = await api.importHexLog({
      name: file.name,
      hexText: text,
      protocolId: reparseProtoId,
    });
    await refreshRecordings();
    await loadRecording(rec.id);
    ev.target.value = '';
  };

  const surface = darkTheme ? 'bg-slate-900/80 border-slate-800' : 'bg-white border-slate-200';
  const inputCls = darkTheme
    ? 'bg-slate-950 border-slate-700 text-slate-200'
    : 'bg-slate-50 border-slate-300 text-slate-900';

  return (
    <div className="flex flex-col h-full min-h-0 gap-2">
      {/* Header Switcher */}
      <div className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border ${surface}`}>
        <div className="flex items-center gap-2 text-xs">
          <button
            onClick={() => setModeTab('studio')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded font-medium ${
              modeTab === 'studio' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:bg-slate-800'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" /> 프로토콜 파서 스튜디오 (YAML / TS 핫리로드)
          </button>
          <button
            onClick={() => setModeTab('recordings')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded font-medium ${
              modeTab === 'recordings' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:bg-slate-800'
            }`}
          >
            <Database className="w-3.5 h-3.5" /> SQLite 녹화 보관함 & 사후 재파싱 · 리플레이
          </button>
        </div>

        {saveMsg && (
          <span className="text-xs px-2.5 py-1 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
            {saveMsg}
          </span>
        )}
      </div>

      {modeTab === 'studio' ? (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-2">
          {/* Editor (7 cols) */}
          <div className={`lg:col-span-7 flex flex-col min-h-0 rounded-lg border p-3 gap-2 text-xs ${surface}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={selectedProtoId}
                  onChange={(e) => void loadPlugin(e.target.value)}
                  className={`px-2 py-1 rounded border ${inputCls}`}
                >
                  {protocols
                    .filter((p) => p.editable)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.sourceType})
                      </option>
                    ))}
                </select>
                <input
                  value={fileName}
                  onChange={(e) => setFileName(e.target.value)}
                  className={`w-48 px-2 py-1 mono rounded border ${inputCls}`}
                  placeholder="my-proto.yaml"
                />
                <select
                  value={format}
                  onChange={(e) => setFormat(e.target.value as 'yaml' | 'json' | 'ts')}
                  className={`px-2 py-1 rounded border ${inputCls}`}
                >
                  <option value="yaml">YAML</option>
                  <option value="json">JSON</option>
                  <option value="ts">TypeScript</option>
                </select>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => void handleDryRun()}
                  className="flex items-center gap-1 px-2.5 py-1 rounded bg-violet-600 hover:bg-violet-500 text-white font-medium"
                >
                  <FlaskConical className="w-3.5 h-3.5" /> 테스트 파싱
                </button>
                <button
                  onClick={() => void handleSaveHotReload()}
                  className="flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium"
                >
                  <Save className="w-3.5 h-3.5" /> 저장 & 핫리로드
                </button>
              </div>
            </div>

            <textarea
              value={sourceCode}
              onChange={(e) => setSourceCode(e.target.value)}
              spellCheck={false}
              className={`flex-1 min-h-[260px] p-2.5 mono text-xs rounded border outline-none resize-none ${inputCls}`}
            />
          </div>

          {/* Live Dry-Run Preview (5 cols) */}
          <div className={`lg:col-span-5 flex flex-col min-h-0 rounded-lg border p-3 gap-2 text-xs overflow-auto ${surface}`}>
            <div className="flex items-center justify-between">
              <span className="font-semibold uppercase tracking-wider text-slate-400">
                샘플 Hex 테스트 벤치
              </span>
              <button
                onClick={loadLiveSamples}
                className="px-2 py-1 rounded border border-slate-700 hover:border-sky-500 text-slate-300"
              >
                실시간 캡처 패킷 불러오기
              </button>
            </div>
            <textarea
              value={sampleHex}
              onChange={(e) => setSampleHex(e.target.value)}
              rows={3}
              className={`w-full p-2 mono text-xs rounded border outline-none ${inputCls}`}
              placeholder="테스트할 Hex 프레임들을 줄바꿈으로 입력..."
            />

            {dryRunError && (
              <div className="p-2 rounded bg-rose-500/20 border border-rose-500/50 text-rose-300 mono">
                {dryRunError}
              </div>
            )}

            <div className="space-y-2 overflow-auto">
              {dryRunResults.map((r, i) => (
                <div
                  key={i}
                  className="p-2.5 rounded border border-slate-800 bg-slate-950/60 space-y-1.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-sky-400">{r.decoded.summary}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] ${
                        r.decoded.valid
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      {r.decoded.valid ? 'VALID' : 'INVALID'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {r.decoded.spans.map((sp, si) => (
                      <span
                        key={si}
                        className="mono text-[10px] px-1.5 py-0.5 rounded border border-slate-700 bg-slate-900"
                      >
                        <strong className="text-sky-300">{sp.label}</strong>: {sp.displayValue}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-2">
          {/* Recordings List (4 cols) */}
          <div className={`lg:col-span-4 flex flex-col min-h-0 rounded-lg border p-3 gap-2 text-xs ${surface}`}>
            <div className="flex items-center justify-between">
              <span className="font-semibold uppercase tracking-wider text-slate-400">
                녹화 세션 ({recordings.length})
              </span>
              <div className="flex items-center gap-1.5">
                <label className="flex items-center gap-1 px-2 py-1 rounded border border-slate-700 hover:border-sky-500 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" /> Hex 가져오기
                  <input type="file" accept=".txt,.log,.hex" onChange={handleImportHexFile} className="hidden" />
                </label>
                <button
                  onClick={() => void refreshRecordings()}
                  className="p-1 rounded border border-slate-700 hover:border-sky-500"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto space-y-1.5">
              {recordings.map((rec) => (
                <div
                  key={rec.id}
                  onClick={() => void loadRecording(rec.id)}
                  className={`p-2 rounded border cursor-pointer transition ${
                    selectedRecId === rec.id
                      ? 'bg-sky-500/20 border-sky-500'
                      : 'bg-slate-950/50 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium truncate">{rec.name}</span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void api.deleteRecording(rec.id).then(refreshRecordings);
                      }}
                      className="text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-400 mt-1">
                    <span>
                      {rec.isGroup ? '그룹 녹화' : '단일'} · {rec.packetCount} pkts
                    </span>
                    <div className="flex gap-1.5">
                      <a
                        href={`/api/recordings/${encodeURIComponent(rec.id)}/export?format=csv`}
                        onClick={(e) => e.stopPropagation()}
                        className="text-sky-400 hover:underline flex items-center gap-0.5"
                      >
                        <Download className="w-3 h-3" /> CSV
                      </a>
                      <a
                        href={`/api/recordings/${encodeURIComponent(rec.id)}/export?format=jsonl`}
                        onClick={(e) => e.stopPropagation()}
                        className="text-sky-400 hover:underline"
                      >
                        JSONL
                      </a>
                    </div>
                  </div>
                </div>
              ))}
              {recordings.length === 0 && (
                <div className="text-slate-500 text-center py-8">
                  저장된 녹화가 없습니다. 상단 '그룹 녹화' 또는 포트별 녹화 버튼을 눌러 저장하세요.
                </div>
              )}
            </div>
          </div>

          {/* Reparse & Replay Viewer (8 cols) */}
          <div className={`lg:col-span-8 flex flex-col min-h-0 rounded-lg border p-3 gap-2 text-xs ${surface}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={reparseProtoId}
                  onChange={(e) => setReparseProtoId(e.target.value)}
                  className={`px-2 py-1 rounded border ${inputCls}`}
                >
                  {protocols.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => void handleReparse()}
                  disabled={!selectedRecId}
                  className="px-2.5 py-1 rounded bg-violet-600 hover:bg-violet-500 text-white disabled:opacity-40"
                >
                  선택 프로토콜로 사후 재파싱
                </button>
                {recStatus && <span className="text-emerald-300">{recStatus}</span>}
              </div>

              {replayPackets.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      if (!replayPlaying && replayIndex >= replayPackets.length) {
                        setReplayIndex(1);
                      }
                      setReplayPlaying((v) => !v);
                    }}
                    className="flex items-center gap-1 px-2.5 py-1 rounded bg-sky-600 text-white"
                  >
                    {replayPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    {replayPlaying ? '일시정지' : '타임라인 리플레이'}
                  </button>
                  <select
                    value={replaySpeed}
                    onChange={(e) => setReplaySpeed(Number(e.target.value))}
                    className={`px-2 py-1 rounded border ${inputCls}`}
                  >
                    <option value={1}>1x</option>
                    <option value={2}>2x</option>
                    <option value={5}>5x</option>
                    <option value={10}>10x</option>
                  </select>
                  <span className="mono text-slate-400">
                    {replayIndex} / {replayPackets.length}
                  </span>
                </div>
              )}
            </div>

            <div className="flex-1 min-h-0">
              <PacketInspectorView
                sessionId="UNIFIED"
                externalPackets={replayPackets.slice(0, replayIndex)}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
