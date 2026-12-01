import React, { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Binary,
  CheckCircle2,
  Code2,
  Cpu,
  Download,
  Pin,
  Sparkles,
} from 'lucide-react';
import type {
  CStructExtractResult,
  DeclarativeProtocolSpec,
  PacketRecord,
  ReverseEngineerChecksumMatch,
  ReverseEngineerResponse,
} from '@serial-nexus/shared';
import { api } from '../../api/client';

interface ReverseEngineeringLabPanelProps {
  sessionId: string;
  packets: PacketRecord[];
  onPushDraftToBuilder: (
    yaml: string,
    spec: DeclarativeProtocolSpec,
    sampleLines: string[],
    targetMode: 'visual' | 'studio'
  ) => void;
  onExportSpec: (spec: DeclarativeProtocolSpec, docFormat: 'markdown' | 'csv') => Promise<void>;
}

const DEMO_HVAC_CORPUS = [
  'AA 55 10 02 01 FF 13',
  'AA 55 10 02 02 FF 10',
  'AA 55 90 05 00 FA 37 05 DC 7E',
  'AA 55 90 05 01 0E 3C 06 40 1F',
  'AA 55 90 05 01 22 41 06 A4 AA',
  'AA 55 91 02 03 04 6B',
  'AA 55 91 02 01 00 6D',
].join('\n');

const DEMO_C_STRUCT = `#define SOF_H 0xAA
#define SOF_L 0x55
#define CMD_TELEM 0x90

typedef struct __attribute__((packed)) {
  uint8_t header[2];
  uint8_t cmd;
  uint8_t len;
  int16_t supply_temp_x10;
  uint8_t humidity;
  uint16_t fan_rpm;
  uint8_t compressor_on : 1;
  uint8_t defrost_active : 1;
  uint8_t checksum;
} HvacTelemPacket;

// Checksum note: csum ^= byte; csum = ~csum;`;

function heatBg(changeRate: number, roleHint: string): string {
  if (roleHint === 'checksum') return 'rgba(16, 185, 129, 0.18)';
  if (roleHint === 'cmd-or-id') return 'rgba(245, 158, 11, 0.2)';
  if (roleHint === 'length') return 'rgba(20, 184, 166, 0.18)';
  if (roleHint === 'const') return 'rgba(148, 163, 184, 0.12)';
  const alpha = (0.14 + changeRate * 0.34).toFixed(2);
  return `rgba(59, 130, 246, ${alpha})`;
}

export const ReverseEngineeringLabPanel: React.FC<ReverseEngineeringLabPanelProps> = ({
  sessionId,
  packets,
  onPushDraftToBuilder,
  onExportSpec,
}) => {
  const [corpusText, setCorpusText] = useState(DEMO_HVAC_CORPUS);
  const [baselineHex, setBaselineHex] = useState('AA 55 90 05 00 FA 37 05 DC 7E');
  const [currentHex, setCurrentHex] = useState('AA 55 90 05 01 0E 3C 06 40 1F');

  const [analysis, setAnalysis] = useState<ReverseEngineerResponse | null>(null);
  const [activeClusterIdx, setActiveClusterIdx] = useState(0);
  const [analyzing, setAnalyzing] = useState(false);

  const [cCode, setCCode] = useState(DEMO_C_STRUCT);
  const [cResult, setCResult] = useState<CStructExtractResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const sampleLines = useMemo(
    () =>
      corpusText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean),
    [corpusText]
  );

  const runAnalysis = async () => {
    setErrorMsg(null);
    setAnalyzing(true);
    try {
      const res = await api.reverseEngineer({
        hexSamples: sampleLines,
        baselineHex: baselineHex.trim() || undefined,
        currentHex: currentHex.trim() || undefined,
        protocolId: 're-synthesized-v1',
        protocolName: 'Reverse Engineered Protocol',
      });
      setAnalysis(res);
      setActiveClusterIdx(0);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setAnalyzing(false);
    }
  };

  const runCExtraction = async () => {
    setErrorMsg(null);
    try {
      const res = await api.parseC({
        code: cCode,
        protocolId: 'c-firmware-proto',
        protocolName: 'Firmware C Extracted Protocol',
      });
      setCResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const loadSessionCorpus = () => {
    const relevant = packets
      .filter((p) => sessionId === 'UNIFIED' || p.sessionId === sessionId)
      .slice(-40);
    if (relevant.length === 0) return;
    setCorpusText(relevant.map((p) => p.rawHex).join('\n'));
    setBaselineHex(relevant[0].rawHex);
    setCurrentHex(relevant[relevant.length - 1].rawHex);
  };

  const applyChecksumToDraft = (cs: ReverseEngineerChecksumMatch) => {
    if (!analysis) return;
    const nextSpec: DeclarativeProtocolSpec = JSON.parse(JSON.stringify(analysis.draftProtocol));
    const csSpec = {
      algo: cs.algo,
      startOffset: cs.startOffset,
      endOffsetFromEnd: cs.endOffsetFromEnd,
      checksumOffsetFromEnd: cs.checksumOffsetFromEnd,
      modifiers: cs.modifiers,
    };
    if (nextSpec.variants && nextSpec.variants[activeClusterIdx]) {
      nextSpec.variants[activeClusterIdx].checksum = csSpec;
    } else {
      nextSpec.checksum = csSpec;
    }
    onPushDraftToBuilder(analysis.draftYaml, nextSpec, sampleLines, 'visual');
  };

  const activeCluster = analysis?.clusters[activeClusterIdx];

  return (
    <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-2.5 text-xs overflow-auto">
      {/* Left 7 Cols: Corpus Analyzer, Heatmap, Checksum Solver, Baseline Diff */}
      <div className="lg:col-span-7 flex flex-col gap-2.5 min-h-0">
        {/* Hex Corpus Input */}
        <div className="snx-panel rounded-xl p-3.5 space-y-2.5 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="snx-eyebrow flex items-center gap-1.5">
              <Binary className="w-3.5 h-3.5" style={{ color: 'var(--accent-signal)' }} />
              미확인 패킷 코퍼스 (Hex Samples)
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setCorpusText(DEMO_HVAC_CORPUS);
                  setBaselineHex('AA 55 90 05 00 FA 37 05 DC 7E');
                  setCurrentHex('AA 55 90 05 01 0E 3C 06 40 1F');
                }}
                className="snx-btn px-2 py-1 text-[11px]"
              >
                HVAC 다중 Variant 예제
              </button>
              <button
                type="button"
                onClick={loadSessionCorpus}
                className="snx-btn px-2 py-1 text-[11px]"
              >
                현재 세션 패킷 불러오기
              </button>
              <button
                type="button"
                onClick={() => void runAnalysis()}
                disabled={analyzing}
                className="snx-btn-primary px-3 py-1 text-xs"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {analyzing ? '분석 중...' : '클러스터 & 체크섬 자동 추론'}
              </button>
            </div>
          </div>

          <textarea
            value={corpusText}
            onChange={(e) => setCorpusText(e.target.value)}
            rows={4}
            spellCheck={false}
            className="snx-input w-full p-2.5 mono text-[11.5px] rounded-lg"
            placeholder="분석할 Hex 프레임들을 줄바꿈으로 붙여넣으세요..."
          />

          {errorMsg && (
            <div className="p-2 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-400 mono">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Clusters + Byte Role Heatmap */}
        {analysis && (
          <div className="snx-panel rounded-xl p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="snx-eyebrow mr-1">클러스터 ({analysis.clusters.length}종)</span>
                {analysis.clusters.map((c, idx) => (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => setActiveClusterIdx(idx)}
                    className={`snx-press px-2.5 py-1 rounded-lg text-[11px] font-medium border ${
                      activeClusterIdx === idx
                        ? 'bg-sky-500/20 border-sky-500/50 text-sky-300'
                        : 'border-white/10'
                    }`}
                    style={
                      activeClusterIdx !== idx
                        ? { background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }
                        : undefined
                    }
                  >
                    {c.label} · {c.sampleCount}건
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    void onExportSpec(analysis.draftProtocol, 'markdown')
                  }
                  className="snx-btn px-2 py-1 text-[11px]"
                >
                  <Download className="w-3 h-3" /> .md 명세
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void onExportSpec(analysis.draftProtocol, 'csv')
                  }
                  className="snx-btn px-2 py-1 text-[11px]"
                >
                  <Download className="w-3 h-3" /> .csv 명세
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onPushDraftToBuilder(
                      analysis.draftYaml,
                      analysis.draftProtocol,
                      sampleLines,
                      'visual'
                    )
                  }
                  className="snx-btn-primary px-2.5 py-1 text-[11px]"
                >
                  비주얼 빌더로 내보내기
                </button>
              </div>
            </div>

            {activeCluster && (
              <>
                {/* Byte Role & Entropy Heatmap */}
                <div className="space-y-1.5">
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    바이트 변화율(Entropy) & 역할 추정 히트맵
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {activeCluster.byteStats.map((st) => (
                      <div
                        key={st.offset}
                        className="flex flex-col items-center min-w-[54px] px-2 py-1.5 rounded-lg"
                        style={{
                          background: heatBg(st.changeRate, st.roleHint),
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        <span className="mono text-[9.5px]" style={{ color: 'var(--text-muted)' }}>
                          [{st.offset}] {st.roleHint.toUpperCase()}
                        </span>
                        <span className="mono font-bold text-[12px]">
                          0x{st.mostCommon.toString(16).toUpperCase().padStart(2, '0')}
                        </span>
                        <span className="mono text-[9.5px]" style={{ color: 'var(--text-secondary)' }}>
                          {st.uniqueCount === 1
                            ? '고정값'
                            : `Δ ${Math.round(st.changeRate * 100)}% (${st.uniqueCount})`}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Checksum Brute-Force + Algebraic Matches */}
                <div className="space-y-1.5">
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    체크섬 추론 후보 (표준 + ~Invert / ^xorOut / +Offset 변형 포함)
                  </div>
                  <div className="space-y-1">
                    {activeCluster.checksumCandidates.map((cs, idx) => (
                      <div
                        key={idx}
                        className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg"
                        style={{
                          background: 'var(--bg-subtle)',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        <div className="flex items-center gap-2">
                          <span className="mono px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-semibold text-[10.5px]">
                            {Math.round(cs.confidence * 100)}% ({cs.matchCount}/{cs.totalCount})
                          </span>
                          <span className="mono text-[11.5px]">{cs.label}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => applyChecksumToDraft(cs)}
                          className="snx-btn px-2 py-0.5 text-[10.5px]"
                        >
                          <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                          빌더에 적용
                        </button>
                      </div>
                    ))}
                    {activeCluster.checksumCandidates.length === 0 && (
                      <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        일치하는 체크섬 후보를 찾지 못했습니다 (CRC-16 Custom Poly를 비주얼 빌더에서 시도해 보세요).
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* Baseline Snapshot Diff */}
        <div className="snx-panel rounded-xl p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="snx-eyebrow flex items-center gap-1.5">
              <ArrowRightLeft className="w-3.5 h-3.5 text-amber-400" />
              Baseline 스냅샷 비교 (물리 조작 전/후 변화 바이트 포착)
            </span>
            <button
              type="button"
              onClick={() => {
                if (sampleLines.length >= 2) {
                  setBaselineHex(sampleLines[0]);
                  setCurrentHex(sampleLines[sampleLines.length - 1]);
                }
              }}
              className="snx-btn px-2 py-0.5 text-[11px]"
            >
              <Pin className="w-3 h-3" /> 첫/마지막 샘플 비교
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              value={baselineHex}
              onChange={(e) => setBaselineHex(e.target.value)}
              className="snx-input px-2 py-1 mono text-[11px] rounded"
              placeholder="Baseline Frame Hex"
            />
            <input
              value={currentHex}
              onChange={(e) => setCurrentHex(e.target.value)}
              className="snx-input px-2 py-1 mono text-[11px] rounded"
              placeholder="Current Frame Hex"
            />
          </div>

          {analysis?.baselineDiff && (
            <div className="flex flex-wrap gap-1.5">
              {analysis.baselineDiff.map((d) => (
                <div
                  key={d.offset}
                  className="px-2 py-1 rounded-md mono text-[10.5px] flex flex-col items-center min-w-[54px]"
                  style={{
                    background: d.changed ? 'rgba(245, 158, 11, 0.22)' : 'var(--bg-subtle)',
                    border: d.changed
                      ? '1px solid rgba(245, 158, 11, 0.6)'
                      : '1px solid var(--border-subtle)',
                  }}
                >
                  <span className="text-[9px]" style={{ color: 'var(--text-muted)' }}>
                    [{d.offset}]
                  </span>
                  <span>
                    {d.baseline.toString(16).toUpperCase().padStart(2, '0')} →{' '}
                    <strong>{d.current.toString(16).toUpperCase().padStart(2, '0')}</strong>
                  </span>
                  <span
                    className="text-[9px]"
                    style={{ color: d.changed ? '#fbbf24' : 'var(--text-muted)' }}
                  >
                    {d.changed ? `Δ${d.numericDelta >= 0 ? '+' : ''}${d.numericDelta}` : '='}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right 5 Cols: C Firmware Snippet -> YAML Draft */}
      <div className="lg:col-span-5 flex flex-col gap-2.5 min-h-0">
        <div className="snx-panel rounded-xl p-3.5 flex flex-col gap-2.5 flex-1 min-h-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="snx-eyebrow flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-emerald-400" />
              C 펌웨어 Struct / 패킹 코드 추출기
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCCode(DEMO_C_STRUCT)}
                className="snx-btn px-2 py-1 text-[11px]"
              >
                예제 C 코드
              </button>
              <button
                type="button"
                onClick={() => void runCExtraction()}
                className="snx-btn-primary px-2.5 py-1 text-[11px]"
              >
                <Code2 className="w-3.5 h-3.5" />C 코드 → YAML 초안
              </button>
            </div>
          </div>

          <textarea
            value={cCode}
            onChange={(e) => setCCode(e.target.value)}
            rows={11}
            spellCheck={false}
            className="snx-input w-full p-2.5 mono text-[11.5px] rounded-lg"
            placeholder="typedef struct __attribute__((packed)) { ... } 또는 tx_buf[i] = ... 코드를 붙여넣으세요"
          />

          {cResult && (
            <div className="flex-1 min-h-0 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1">
                  {cResult.notes.map((n, i) => (
                    <span
                      key={i}
                      className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10.5px]"
                    >
                      {n}
                    </span>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onPushDraftToBuilder(
                        cResult.draftYaml,
                        cResult.draftProtocol,
                        sampleLines,
                        'visual'
                      )
                    }
                    className="snx-btn-primary px-2.5 py-1 text-[11px]"
                  >
                    비주얼 빌더에 적용
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onPushDraftToBuilder(
                        cResult.draftYaml,
                        cResult.draftProtocol,
                        sampleLines,
                        'studio'
                      )
                    }
                    className="snx-btn px-2.5 py-1 text-[11px]"
                  >
                    YAML 에디터로
                  </button>
                </div>
              </div>

              <pre
                className="snx-input flex-1 min-h-[140px] p-2.5 mono text-[11px] rounded-lg overflow-auto"
              >
                {cResult.draftYaml}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
