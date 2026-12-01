import React, { useEffect, useState } from 'react';
import {
  Code2,
  Database,
  Download,
  FlaskConical,
  Layers,
  Pause,
  Play,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  DeclarativeProtocolSpec,
  DecodedPacket,
  PacketRecord,
  RecordingInfo,
} from '@serial-nexus/shared';
import { api } from '../../api/client';
import { useNexusStore } from '../../store/useNexusStore';
import { SegmentedControl } from '../ui/Primitives';
import { PacketInspectorView } from './PacketInspectorView';
import { ReverseEngineeringLabPanel } from './ReverseEngineeringLabPanel';
import { VisualBuilderPanel } from './VisualBuilderPanel';

const DEFAULT_YAML_TEMPLATE = `id: custom-sensor-v1
name: Custom Sensor Protocol
version: 1.0.0
description: Custom binary protocol with XOR8 checksum
framing:
  mode: header-length
  headerBytes: [2]
  lengthOffset: 3
  lengthBytes: 1
  totalLengthOffset: 6
  maxFrameSize: 256
minLength: 12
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

type StudioModeTab = 'visual' | 're-lab' | 'studio' | 'recordings';

const STUDIO_MODE_OPTIONS = [
  { id: 'visual', label: '비주얼 빌더 (Byte Slicer)', icon: <Layers className="w-3.5 h-3.5" /> },
  { id: 're-lab', label: '리버스 엔지니어링 랩', icon: <Sparkles className="w-3.5 h-3.5" /> },
  { id: 'studio', label: 'YAML / TS 코드', icon: <Code2 className="w-3.5 h-3.5" /> },
  { id: 'recordings', label: 'SQLite 녹화 · 리플레이', icon: <Database className="w-3.5 h-3.5" /> },
];

function triggerTextDownload(filename: string, mimeType: string, content: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const ProtocolStudioView: React.FC<ProtocolStudioViewProps> = ({ sessionId }) => {
  const protocols = useNexusStore((s) => s.protocols);
  const packets = useNexusStore((s) => s.packets);

  const [modeTab, setModeTab] = useState<StudioModeTab>('visual');

  const [selectedProtoId, setSelectedProtoId] = useState<string>('stx-sensor-yaml');
  const [fileName, setFileName] = useState('custom-sensor-v1.yaml');
  const [format, setFormat] = useState<'yaml' | 'json' | 'ts'>('yaml');
  const [sourceCode, setSourceCode] = useState(DEFAULT_YAML_TEMPLATE);
  const [visualSpec, setVisualSpec] = useState<DeclarativeProtocolSpec | null>(null);
  const [visualParseError, setVisualParseError] = useState<string | null>(null);
  const [sampleHex, setSampleHex] = useState('02 10 81 06 02 FC 00 D6 01 01 BF 03');
  const [dryRunError, setDryRunError] = useState<string | null>(null);
  const [dryRunResults, setDryRunResults] = useState<Array<{ hex: string; decoded: DecodedPacket }>>([]);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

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
        if (protoId === 'multi-variant-hvac') {
          setSampleHex(
            'AA 55 90 05 00 FA 37 05 DC 7E\nAA 55 10 02 01 FF 13\nAA 55 91 02 03 04 6B'
          );
        } else if (protoId === 'stx-sensor-yaml') {
          setSampleHex('02 10 81 06 02 FC 00 D6 01 01 BF 03');
        }
      }
    } catch {
      // Built-in without editable source
    }
  };

  useEffect(() => {
    void loadPlugin('stx-sensor-yaml');
  }, []);

  useEffect(() => {
    if (format === 'ts') {
      setVisualSpec(null);
      setVisualParseError('TypeScript (.protocol.ts) 플러그인은 코드 에디터 탭에서 편집하세요.');
      return;
    }
    const t = window.setTimeout(() => {
      void api
        .convertSpec({ sourceCode, format })
        .then((res) => {
          if (res.spec) {
            setVisualSpec(res.spec);
            setVisualParseError(null);
          }
        })
        .catch((err) => {
          setVisualParseError(err instanceof Error ? err.message : String(err));
        });
    }, 180);
    return () => clearTimeout(t);
  }, [sourceCode, format]);

  const handleApplyVisualSpec = async (
    nextSpec: DeclarativeProtocolSpec,
    syncMessage?: string
  ) => {
    setVisualSpec(nextSpec);
    setVisualParseError(null);
    try {
      const converted = await api.convertSpec({ spec: nextSpec });
      if (format === 'json' && converted.json) {
        setSourceCode(converted.json);
      } else if (converted.yaml) {
        setSourceCode(converted.yaml);
        setFormat('yaml');
      }
      if (syncMessage) {
        setSaveMsg(syncMessage);
        setTimeout(() => setSaveMsg(null), 2200);
      }
    } catch (err) {
      setDryRunError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExportDoc = async (
    docFormat: 'markdown' | 'csv',
    explicitSpec?: DeclarativeProtocolSpec
  ) => {
    try {
      const res = await api.exportSpec({
        spec: explicitSpec,
        sourceCode: explicitSpec ? undefined : sourceCode,
        format: format === 'json' ? 'json' : 'yaml',
        docFormat,
      });
      triggerTextDownload(res.filename, res.mimeType, res.content);
      setSaveMsg(`${res.filename} 다운로드 완료`);
      setTimeout(() => setSaveMsg(null), 2500);
    } catch (err) {
      setDryRunError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePushDraftToBuilder = (
    yaml: string,
    spec: DeclarativeProtocolSpec,
    samples: string[],
    targetMode: 'visual' | 'studio'
  ) => {
    setSourceCode(yaml);
    setVisualSpec(spec);
    setVisualParseError(null);
    setFormat('yaml');
    setFileName(`${spec.id || 're-draft'}.yaml`);
    if (samples.length > 0) {
      setSampleHex(samples.join('\n'));
    }
    setModeTab(targetMode);
    setSaveMsg('리버스 엔지니어링 초안을 빌더로 가져왔습니다.');
    setTimeout(() => setSaveMsg(null), 2500);
  };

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

  return (
    <div className="flex flex-col h-full min-h-0 gap-2.5">
      {/* Header Switcher */}
      <div className="snx-panel rounded-xl px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            options={STUDIO_MODE_OPTIONS}
            value={modeTab}
            onChange={(v) => setModeTab(v as StudioModeTab)}
            size="xs"
          />
          {modeTab === 'visual' && (
            <select
              value={selectedProtoId}
              onChange={(e) => void loadPlugin(e.target.value)}
              className="snx-input px-2 py-1 rounded-lg text-xs"
            >
              {protocols
                .filter((p) => p.editable && p.sourceType !== 'script-ts')
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          )}
        </div>

        {saveMsg && (
          <span className="text-xs px-2.5 py-1 rounded-md bg-emerald-500/15 text-emerald-400 border border-emerald-500/35">
            {saveMsg}
          </span>
        )}
      </div>

      {modeTab === 'visual' ? (
        <VisualBuilderPanel
          spec={visualSpec}
          parseError={visualParseError}
          sampleHex={sampleHex}
          onSampleHexChange={setSampleHex}
          onApplySpec={handleApplyVisualSpec}
          onDryRun={async () => {
            await handleDryRun();
            setModeTab('studio');
          }}
          onSaveHotReload={handleSaveHotReload}
          onExportDoc={(docFmt) => handleExportDoc(docFmt)}
          onLoadLiveSamples={loadLiveSamples}
        />
      ) : modeTab === 're-lab' ? (
        <ReverseEngineeringLabPanel
          sessionId={sessionId}
          packets={packets}
          onPushDraftToBuilder={handlePushDraftToBuilder}
          onExportSpec={(spec, docFmt) => handleExportDoc(docFmt, spec)}
        />
      ) : modeTab === 'studio' ? (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-2.5">
          {/* Editor (7 cols) */}
          <div className="snx-panel lg:col-span-7 flex flex-col min-h-0 rounded-xl p-3.5 gap-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  value={selectedProtoId}
                  onChange={(e) => void loadPlugin(e.target.value)}
                  className="snx-input px-2 py-1 rounded-lg"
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
                  className="snx-input w-44 px-2 py-1 mono rounded-lg"
                  placeholder="my-proto.yaml"
                />
                <select
                  value={format}
                  onChange={(e) => setFormat(e.target.value as 'yaml' | 'json' | 'ts')}
                  className="snx-input px-2 py-1 rounded-lg"
                >
                  <option value="yaml">YAML</option>
                  <option value="json">JSON</option>
                  <option value="ts">TypeScript</option>
                </select>
              </div>
              <div className="flex items-center gap-1.5">
                <button type="button" onClick={() => void handleDryRun()} className="snx-btn px-2.5 py-1 text-xs">
                  <FlaskConical className="w-3.5 h-3.5" style={{ color: 'var(--accent-signal)' }} />
                  <span>테스트 파싱</span>
                </button>
                <button type="button" onClick={() => void handleSaveHotReload()} className="snx-btn-primary px-3 py-1 text-xs">
                  <Save className="w-3.5 h-3.5" />
                  <span>저장 & 핫리로드</span>
                </button>
              </div>
            </div>

            <textarea
              value={sourceCode}
              onChange={(e) => setSourceCode(e.target.value)}
              spellCheck={false}
              className="snx-input flex-1 min-h-[260px] p-3 mono text-xs rounded-lg resize-none"
            />
          </div>

          {/* Live Dry-Run Preview (5 cols) */}
          <div className="snx-panel lg:col-span-5 flex flex-col min-h-0 rounded-xl p-3.5 gap-2.5 text-xs overflow-auto">
            <div className="flex items-center justify-between">
              <span className="snx-eyebrow">샘플 Hex 테스트 벤치</span>
              <button type="button" onClick={loadLiveSamples} className="snx-btn px-2.5 py-1 text-xs">
                실시간 캡처 패킷 불러오기
              </button>
            </div>
            <textarea
              value={sampleHex}
              onChange={(e) => setSampleHex(e.target.value)}
              rows={3}
              className="snx-input w-full p-2.5 mono text-xs rounded-lg"
              placeholder="테스트할 Hex 프레임들을 줄바꿈으로 입력..."
            />

            {dryRunError && (
              <div className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-400 mono">
                {dryRunError}
              </div>
            )}

            <div className="space-y-2 overflow-auto">
              {dryRunResults.map((r, i) => (
                <div
                  key={i}
                  className="p-3 rounded-lg space-y-2"
                  style={{
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold" style={{ color: 'var(--accent-signal)' }}>
                      {r.decoded.summary}
                    </span>
                    <span
                      className={`mono px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                        r.decoded.valid
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-rose-500/15 text-rose-400'
                      }`}
                    >
                      {r.decoded.valid ? 'VALID' : 'INVALID'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {r.decoded.spans.map((sp, si) => (
                      <span
                        key={si}
                        className="mono text-[10.5px] px-2 py-0.5 rounded"
                        style={{
                          background: 'var(--bg-panel)',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        <strong style={{ color: 'var(--text-secondary)' }}>{sp.label}</strong>:{' '}
                        {sp.displayValue}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-2.5">
          {/* Recordings List (4 cols) */}
          <div className="snx-panel lg:col-span-4 flex flex-col min-h-0 rounded-xl p-3.5 gap-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="snx-eyebrow">녹화 세션 ({recordings.length})</span>
              <div className="flex items-center gap-1.5">
                <label className="snx-btn px-2 py-1 text-xs cursor-pointer">
                  <Upload className="w-3.5 h-3.5" /> Hex 가져오기
                  <input type="file" accept=".txt,.log,.hex" onChange={handleImportHexFile} className="hidden" />
                </label>
                <button type="button" onClick={() => void refreshRecordings()} className="snx-btn p-1.5">
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto space-y-1.5">
              {recordings.map((rec) => (
                <div
                  key={rec.id}
                  onClick={() => void loadRecording(rec.id)}
                  className="p-2.5 rounded-lg cursor-pointer snx-press"
                  style={{
                    background:
                      selectedRecId === rec.id ? 'var(--bg-selected)' : 'var(--bg-subtle)',
                    border:
                      selectedRecId === rec.id
                        ? '1px solid var(--border-strong)'
                        : '1px solid var(--border-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium truncate">{rec.name}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void api.deleteRecording(rec.id).then(refreshRecordings);
                      }}
                      className="snx-press hover:text-rose-400"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
                    <span>
                      {rec.isGroup ? '그룹 녹화' : '단일'} · {rec.packetCount} pkts
                    </span>
                    <div className="flex gap-2">
                      <a
                        href={`/api/recordings/${encodeURIComponent(rec.id)}/export?format=csv`}
                        onClick={(e) => e.stopPropagation()}
                        className="hover:underline flex items-center gap-0.5"
                        style={{ color: 'var(--accent-signal)' }}
                      >
                        <Download className="w-3 h-3" /> CSV
                      </a>
                      <a
                        href={`/api/recordings/${encodeURIComponent(rec.id)}/export?format=jsonl`}
                        onClick={(e) => e.stopPropagation()}
                        className="hover:underline"
                        style={{ color: 'var(--accent-signal)' }}
                      >
                        JSONL
                      </a>
                    </div>
                  </div>
                </div>
              ))}
              {recordings.length === 0 && (
                <div className="text-center py-10" style={{ color: 'var(--text-muted)' }}>
                  저장된 녹화가 없습니다. 상단 '그룹 녹화' 또는 포트별 녹화 버튼을 눌러 저장하세요.
                </div>
              )}
            </div>
          </div>

          {/* Reparse & Replay Viewer (8 cols) */}
          <div className="snx-panel lg:col-span-8 flex flex-col min-h-0 rounded-xl p-3.5 gap-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={reparseProtoId}
                  onChange={(e) => setReparseProtoId(e.target.value)}
                  className="snx-input px-2 py-1 rounded-lg"
                >
                  {protocols.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void handleReparse()}
                  disabled={!selectedRecId}
                  className="snx-btn-primary px-3 py-1 text-xs"
                >
                  선택 프로토콜로 사후 재파싱
                </button>
                {recStatus && <span className="text-emerald-400">{recStatus}</span>}
              </div>

              {replayPackets.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (!replayPlaying && replayIndex >= replayPackets.length) {
                        setReplayIndex(1);
                      }
                      setReplayPlaying((v) => !v);
                    }}
                    className="snx-btn-primary px-3 py-1 text-xs"
                  >
                    {replayPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    {replayPlaying ? '일시정지' : '타임라인 리플레이'}
                  </button>
                  <select
                    value={replaySpeed}
                    onChange={(e) => setReplaySpeed(Number(e.target.value))}
                    className="snx-input px-2 py-1 rounded-lg"
                  >
                    <option value={1}>1x</option>
                    <option value={2}>2x</option>
                    <option value={5}>5x</option>
                    <option value={10}>10x</option>
                  </select>
                  <span className="mono" style={{ color: 'var(--text-muted)' }}>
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
