import React, { useState } from 'react';
import {
  Activity,
  Bell,
  CheckCircle2,
  Cpu,
  Play,
  Plus,
  Send,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  ChecksumAlgo,
  PollBlock,
  SequenceRunResult,
  SequenceStep,
  SlaveSignalGenerator,
  TriggerRule,
} from '@serial-nexus/shared';
import { api } from '../../api/client';
import { useNexusStore } from '../../store/useNexusStore';

interface ControlAutomationViewProps {
  sessionId: string;
}

export const ControlAutomationView: React.FC<ControlAutomationViewProps> = ({ sessionId }) => {
  const sessions = useNexusStore((s) => s.sessions);
  const darkTheme = useNexusStore((s) => s.darkTheme);
  const targetSession =
    sessions.find((s) => s.id === sessionId) ?? sessions[0] ?? null;

  const [subTab, setSubTab] = useState<'poller' | 'slave' | 'triggers' | 'sequence'>('poller');
  const [txMode, setTxMode] = useState<'hex' | 'ascii'>('hex');
  const [txPayload, setTxPayload] = useState('01 03 00 00 00 08');
  const [txChecksum, setTxChecksum] = useState<ChecksumAlgo>('crc16_modbus');
  const [txAppendCrlf, setTxAppendCrlf] = useState(true);
  const [txStatus, setTxStatus] = useState<string | null>(null);

  // New Poll Block Form
  const [pollName, setPollName] = useState('New Poll Group');
  const [pollSlave, setPollSlave] = useState(1);
  const [pollFc, setPollFc] = useState<1 | 2 | 3 | 4>(3);
  const [pollStart, setPollStart] = useState(0);
  const [pollQty, setPollQty] = useState(8);
  const [pollInterval, setPollInterval] = useState(500);

  // Behavioral Sequence Test Runner
  const [seqJson, setSeqJson] = useState<string>(() =>
    JSON.stringify(
      [
        {
          id: 'step_1',
          type: 'tx_hex',
          sessionId: 'uart2-sensor',
          hex: '02 10 01 02 03 B6 00 03',
          note: 'Inject Overheat 95.0°C on UART2 Sensor',
        },
        { id: 'step_2', type: 'wait_ms', ms: 400 },
        {
          id: 'step_3',
          type: 'assert_watch',
          sessionId: 'uart1-modbus',
          watchKey: 'modbus:1:holding:0',
          operator: '<=',
          expected: 35,
          timeoutMs: 2000,
          note: 'Verify Inverter Target Freq derated <= 35.0 Hz',
        },
        {
          id: 'step_4',
          type: 'tx_hex',
          sessionId: 'uart2-sensor',
          hex: '02 10 02 00 00 00 00 03',
          note: 'Restore Normal Temp Simulation',
        },
      ],
      null,
      2
    )
  );
  const [seqResult, setSeqResult] = useState<SequenceRunResult | null>(null);
  const [seqRunning, setSeqRunning] = useState(false);

  const surface = darkTheme ? 'bg-slate-900/80 border-slate-800' : 'bg-white border-slate-200';
  const inputCls = darkTheme
    ? 'bg-slate-950 border-slate-700 text-slate-200'
    : 'bg-slate-50 border-slate-300 text-slate-900';

  if (!targetSession) {
    return <div className="p-8 text-center text-slate-500 text-xs">활성 시리얼 세션이 없습니다.</div>;
  }

  const handleManualSend = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.sendPacket(targetSession.id, {
        mode: txMode,
        payload: txPayload,
        appendChecksum: txChecksum,
        appendCrlf: txMode === 'ascii' ? txAppendCrlf : false,
        expectResponse: true,
      });
      setTxStatus(
        res.timedOut
          ? `TX ${res.rawHex} → Timeout`
          : `TX ${res.rawHex}${res.responsePacket ? ` → ${res.responsePacket.summary}` : ''}`
      );
    } catch (err) {
      setTxStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const addPollBlock = async () => {
    const next: PollBlock = {
      id: `poll_${Date.now().toString(36)}`,
      name: pollName,
      enabled: true,
      intervalMs: pollInterval,
      protocolId: targetSession.protocolId,
      slaveId: pollSlave,
      functionCode: pollFc,
      startAddress: pollStart,
      quantity: pollQty,
      txCount: 0,
      rxCount: 0,
      timeoutCount: 0,
      crcErrorCount: 0,
    };
    await api.updateSession(targetSession.id, {
      pollBlocks: [...targetSession.pollBlocks, next],
    });
  };

  const togglePollBlock = async (id: string) => {
    await api.updateSession(targetSession.id, {
      pollBlocks: targetSession.pollBlocks.map((b) =>
        b.id === id ? { ...b, enabled: !b.enabled } : b
      ),
    });
  };

  const deletePollBlock = async (id: string) => {
    await api.updateSession(targetSession.id, {
      pollBlocks: targetSession.pollBlocks.filter((b) => b.id !== id),
    });
  };

  const updateSlave = async (patch: Partial<typeof targetSession.slaveConfig>) => {
    await api.updateSession(targetSession.id, {
      slaveConfig: { ...targetSession.slaveConfig, ...patch },
    });
  };

  const addGenerator = async () => {
    const gen: SlaveSignalGenerator = {
      id: `gen_${Date.now().toString(36)}`,
      address: 0,
      mode: 'sine',
      min: 200,
      max: 800,
      stepOrPeriodMs: 4000,
      enabled: true,
    };
    await updateSlave({ generators: [...targetSession.slaveConfig.generators, gen] });
  };

  const addTrigger = async (conditionType: TriggerRule['conditionType']) => {
    const rule: TriggerRule = {
      id: `trig_${Date.now().toString(36)}`,
      name: `New ${conditionType} trigger`,
      enabled: true,
      conditionType,
      actions: { bookmark: true, alertVisual: true, alertSound: false, startRecording: false },
      hitCount: 0,
      cooldownMs: 1000,
    };
    await api.updateSession(targetSession.id, {
      triggers: [...targetSession.triggers, rule],
    });
  };

  const runSequenceTest = async () => {
    setSeqRunning(true);
    setSeqResult(null);
    try {
      const steps = JSON.parse(seqJson) as SequenceStep[];
      const res = await api.runSequence(steps);
      setSeqResult(res);
    } catch (err) {
      setSeqResult({
        passed: false,
        totalElapsedMs: 0,
        startedAtMs: Date.now(),
        steps: [
          {
            stepId: 'parse',
            type: 'wait_ms',
            passed: false,
            elapsedMs: 0,
            detail: err instanceof Error ? err.message : String(err),
          },
        ],
      });
    } finally {
      setSeqRunning(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 gap-2">
      {/* Sub-navigation */}
      <div className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border ${surface}`}>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            onClick={() => setSubTab('poller')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded font-medium ${
              subTab === 'poller' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:bg-slate-800'
            }`}
          >
            <Send className="w-3.5 h-3.5" /> 폴링 블록 & 수동/매크로 TX
          </button>
          <button
            onClick={() => setSubTab('slave')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded font-medium ${
              subTab === 'slave' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:bg-slate-800'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" /> Slave HIL 에뮬레이터 & 결함 주입
          </button>
          <button
            onClick={() => setSubTab('triggers')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded font-medium ${
              subTab === 'triggers' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:bg-slate-800'
            }`}
          >
            <Bell className="w-3.5 h-3.5" /> 스마트 트리거 ({targetSession.triggers.length})
          </button>
          <button
            onClick={() => setSubTab('sequence')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded font-medium ${
              subTab === 'sequence' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:bg-slate-800'
            }`}
          >
            <Activity className="w-3.5 h-3.5" /> 멀티포트 동작성 시퀀스 검증기
          </button>
        </div>

        <span className="text-xs text-slate-400">
          대상 포트: <strong className="text-slate-200">{targetSession.label}</strong>
        </span>
      </div>

      {/* Sub-tab content */}
      <div className="flex-1 min-h-0 overflow-auto space-y-3">
        {subTab === 'poller' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {/* Manual TX & Macros */}
            <div className={`rounded-lg border p-3 space-y-3 ${surface}`}>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                수동 패킷 송신기 (자동 체크섬 계산) & 매크로
              </h3>
              <form onSubmit={handleManualSend} className="space-y-2 text-xs">
                <div className="flex flex-wrap gap-2">
                  <select
                    value={txMode}
                    onChange={(e) => setTxMode(e.target.value as 'hex' | 'ascii')}
                    className={`px-2 py-1.5 rounded border ${inputCls}`}
                  >
                    <option value="hex">HEX</option>
                    <option value="ascii">ASCII</option>
                  </select>
                  <select
                    value={txChecksum}
                    onChange={(e) => setTxChecksum(e.target.value as ChecksumAlgo)}
                    className={`px-2 py-1.5 rounded border ${inputCls}`}
                  >
                    <option value="none">체크섬 없음</option>
                    <option value="crc16_modbus">+ CRC-16 Modbus</option>
                    <option value="crc16_ccitt">+ CRC-16 CCITT</option>
                    <option value="crc16_xmodem">+ CRC-16 XMODEM</option>
                    <option value="crc8">+ CRC-8</option>
                    <option value="xor8">+ XOR-8</option>
                    <option value="sum8">+ SUM-8</option>
                    <option value="twos_complement_8">+ 2의 보수 Sum8</option>
                    <option value="lrc">+ LRC</option>
                  </select>
                  {txMode === 'ascii' && (
                    <label className="flex items-center gap-1 text-slate-300">
                      <input
                        type="checkbox"
                        checked={txAppendCrlf}
                        onChange={(e) => setTxAppendCrlf(e.target.checked)}
                      />
                      \r\n 추가
                    </label>
                  )}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={txPayload}
                    onChange={(e) => setTxPayload(e.target.value)}
                    placeholder="01 03 00 00 00 08"
                    className={`flex-1 px-2.5 py-1.5 mono rounded border outline-none ${inputCls}`}
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white font-medium flex items-center gap-1"
                  >
                    <Send className="w-3.5 h-3.5" /> 전송
                  </button>
                </div>
                {txStatus && (
                  <div className="mono text-[11px] px-2 py-1 rounded bg-slate-950/60 border border-slate-800 text-emerald-300">
                    {txStatus}
                  </div>
                )}
              </form>

              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-400 mb-1.5">
                  원클릭 매크로 버튼
                </div>
                <div className="flex flex-wrap gap-2">
                  {targetSession.macros.map((m) => (
                    <button
                      key={m.id}
                      onClick={() =>
                        void api
                          .sendPacket(targetSession.id, {
                            mode: m.mode === 'ascii' ? 'ascii' : 'hex',
                            payload: m.payload,
                            appendChecksum: m.appendChecksum,
                            appendCrlf: m.appendCrlf,
                            expectResponse: false,
                          })
                          .then((r) => setTxStatus(`Macro "${m.name}": ${r.rawHex}`))
                          .catch((err) => setTxStatus(String(err)))
                      }
                      title={m.description || m.payload}
                      className="px-2.5 py-1.5 rounded border border-slate-700 hover:border-sky-500 bg-slate-950/60 text-xs text-slate-200 transition"
                    >
                      ▶ {m.name}
                    </button>
                  ))}
                  {targetSession.macros.length === 0 && (
                    <span className="text-xs text-slate-500">등록된 매크로가 없습니다.</span>
                  )}
                </div>
              </div>
            </div>

            {/* Multi-Poll Blocks */}
            <div className={`rounded-lg border p-3 space-y-3 ${surface}`}>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                다중 Poll 블록 스케줄러 (Active Poller 모드 시 순차 실행)
              </h3>
              <div className="grid grid-cols-6 gap-1.5 text-xs">
                <input
                  value={pollName}
                  onChange={(e) => setPollName(e.target.value)}
                  placeholder="이름"
                  className={`col-span-2 px-2 py-1 rounded border ${inputCls}`}
                />
                <input
                  type="number"
                  value={pollSlave}
                  onChange={(e) => setPollSlave(Number(e.target.value))}
                  title="Slave ID"
                  className={`px-2 py-1 rounded border ${inputCls}`}
                />
                <select
                  value={pollFc}
                  onChange={(e) => setPollFc(Number(e.target.value) as 1 | 2 | 3 | 4)}
                  className={`px-1 py-1 rounded border ${inputCls}`}
                >
                  <option value={3}>FC3 Hold</option>
                  <option value={4}>FC4 Input</option>
                  <option value={1}>FC1 Coil</option>
                  <option value={2}>FC2 Disc</option>
                </select>
                <input
                  type="number"
                  value={pollStart}
                  onChange={(e) => setPollStart(Number(e.target.value))}
                  title="Start Addr"
                  className={`px-2 py-1 rounded border ${inputCls}`}
                />
                <div className="flex gap-1">
                  <input
                    type="number"
                    value={pollQty}
                    onChange={(e) => setPollQty(Number(e.target.value))}
                    title="Qty"
                    className={`w-12 px-1 py-1 rounded border ${inputCls}`}
                  />
                  <button
                    onClick={addPollBlock}
                    className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white"
                    title="Poll 블록 추가"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <span>주기(ms):</span>
                <input
                  type="number"
                  value={pollInterval}
                  onChange={(e) => setPollInterval(Number(e.target.value))}
                  className={`w-20 px-2 py-0.5 rounded border ${inputCls}`}
                />
              </div>

              <div className="space-y-1.5">
                {targetSession.pollBlocks.map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-slate-800 bg-slate-950/50 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={b.enabled}
                        onChange={() => void togglePollBlock(b.id)}
                      />
                      <div>
                        <div className="font-medium">{b.name}</div>
                        <div className="mono text-[11px] text-slate-400">
                          Slave #{b.slaveId} · FC{b.functionCode} · @0x
                          {b.startAddress.toString(16).toUpperCase().padStart(4, '0')} × {b.quantity} ·{' '}
                          {b.intervalMs}ms
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 mono text-[11px] text-slate-400">
                      <span>
                        TX:{b.txCount} RX:{b.rxCount} TO:{b.timeoutCount}
                      </span>
                      <button
                        onClick={() => void deletePollBlock(b.id)}
                        className="text-slate-500 hover:text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {subTab === 'slave' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className={`rounded-lg border p-3 space-y-3 text-xs ${surface}`}>
              <div className="flex items-center justify-between">
                <h3 className="font-semibold uppercase tracking-wider text-slate-400">
                  Slave Auto-Responder (외부 장비 대역 모사)
                </h3>
                <label className="flex items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={targetSession.slaveConfig.enabled}
                    onChange={(e) => void updateSlave({ enabled: e.target.checked })}
                  />
                  자동 응답 활성화
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-400 mb-1">응답 Slave ID</label>
                  <input
                    type="number"
                    value={targetSession.slaveConfig.slaveId}
                    onChange={(e) => void updateSlave({ slaveId: Number(e.target.value) })}
                    className={`w-full px-2 py-1 rounded border ${inputCls}`}
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">인위적 응답 지연 (ms)</label>
                  <input
                    type="number"
                    value={targetSession.slaveConfig.responseDelayMs}
                    onChange={(e) => void updateSlave({ responseDelayMs: Number(e.target.value) })}
                    className={`w-full px-2 py-1 rounded border ${inputCls}`}
                  />
                </div>
              </div>

              {/* Fault Injection */}
              <div className="p-2.5 rounded border border-rose-500/30 bg-rose-500/10 space-y-2">
                <div className="flex items-center gap-1.5 font-semibold text-rose-300">
                  <ShieldAlert className="w-4 h-4" /> 결함 주입 (Fault Injection — MCU 페일세이프 검증)
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    onClick={() =>
                      void updateSlave({
                        faultInjection: {
                          ...targetSession.slaveConfig.faultInjection,
                          dropNextCount: 3,
                        },
                      })
                    }
                    className="px-2.5 py-1 rounded bg-rose-600/80 hover:bg-rose-600 text-white"
                  >
                    다음 3회 무응답(Timeout) 주입 (남음: {targetSession.slaveConfig.faultInjection.dropNextCount})
                  </button>
                  <label className="flex items-center gap-1.5 text-rose-200">
                    <input
                      type="checkbox"
                      checked={targetSession.slaveConfig.faultInjection.corruptCrc}
                      onChange={(e) =>
                        void updateSlave({
                          faultInjection: {
                            ...targetSession.slaveConfig.faultInjection,
                            corruptCrc: e.target.checked,
                          },
                        })
                      }
                    />
                    CRC 고의 오염
                  </label>
                </div>
              </div>
            </div>

            <div className={`rounded-lg border p-3 space-y-2 text-xs ${surface}`}>
              <div className="flex items-center justify-between">
                <h3 className="font-semibold uppercase tracking-wider text-slate-400">
                  동적 파형 생성기 (Ramp / Sine / Toggle)
                </h3>
                <button
                  onClick={() => void addGenerator()}
                  className="px-2 py-1 rounded bg-sky-600 text-white flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> 파형 추가
                </button>
              </div>
              {targetSession.slaveConfig.generators.map((g) => (
                <div
                  key={g.id}
                  className="flex flex-wrap items-center gap-2 p-2 rounded border border-slate-800 bg-slate-950/50"
                >
                  <span className="mono text-sky-400">Reg {g.address}</span>
                  <select
                    value={g.mode}
                    onChange={(e) =>
                      void updateSlave({
                        generators: targetSession.slaveConfig.generators.map((x) =>
                          x.id === g.id ? { ...x, mode: e.target.value as SlaveSignalGenerator['mode'] } : x
                        ),
                      })
                    }
                    className={`px-1.5 py-0.5 rounded border ${inputCls}`}
                  >
                    <option value="sine">Sine</option>
                    <option value="ramp">Ramp</option>
                    <option value="toggle">Toggle</option>
                  </select>
                  <span>Min:{g.min}</span>
                  <span>Max:{g.max}</span>
                  <span>{g.stepOrPeriodMs}ms</span>
                </div>
              ))}
              {targetSession.slaveConfig.generators.length === 0 && (
                <p className="text-slate-500">
                  파형을 추가하면 슬레이브 레지스터 값이 시간에 따라 자동으로 변합니다.
                </p>
              )}
            </div>
          </div>
        )}

        {subTab === 'triggers' && (
          <div className={`rounded-lg border p-3 space-y-3 text-xs ${surface}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold uppercase tracking-wider text-slate-400">
                자동 이벤트 북마크 & 조건부 액션 트리거
              </h3>
              <div className="flex gap-1.5">
                <button
                  onClick={() => void addTrigger('crc_error')}
                  className="px-2 py-1 rounded border border-slate-700 hover:border-sky-500"
                >
                  + CRC 오류 트리거
                </button>
                <button
                  onClick={() => void addTrigger('state_change')}
                  className="px-2 py-1 rounded border border-slate-700 hover:border-sky-500"
                >
                  + 상태 천이 트리거
                </button>
              </div>
            </div>
            <div className="space-y-1.5">
              {targetSession.triggers.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between px-3 py-2 rounded border border-slate-800 bg-slate-950/50"
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={t.enabled}
                      onChange={() =>
                        void api.updateSession(targetSession.id, {
                          triggers: targetSession.triggers.map((x) =>
                            x.id === t.id ? { ...x, enabled: !x.enabled } : x
                          ),
                        })
                      }
                    />
                    <div>
                      <div className="font-medium">{t.name}</div>
                      <div className="text-[11px] text-slate-400">
                        조건: {t.conditionType} {t.targetKey ? `(${t.targetKey} ${t.operator} ${t.thresholdValue})` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 mono text-slate-400">
                    <span>Hits: {t.hitCount}</span>
                    <button
                      onClick={() =>
                        void api.updateSession(targetSession.id, {
                          triggers: targetSession.triggers.filter((x) => x.id !== t.id),
                        })
                      }
                      className="text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {subTab === 'sequence' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className={`rounded-lg border p-3 flex flex-col gap-2 text-xs ${surface}`}>
              <div className="flex items-center justify-between">
                <h3 className="font-semibold uppercase tracking-wider text-slate-400">
                  크로스포트 동작성 시퀀스 시나리오 (JSON)
                </h3>
                <button
                  onClick={() => void runSequenceTest()}
                  disabled={seqRunning}
                  className="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium flex items-center gap-1 disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" /> {seqRunning ? '실행 중...' : '시퀀스 실행'}
                </button>
              </div>
              <textarea
                value={seqJson}
                onChange={(e) => setSeqJson(e.target.value)}
                rows={14}
                className={`w-full p-2.5 mono text-xs rounded border outline-none ${inputCls}`}
              />
            </div>

            <div className={`rounded-lg border p-3 space-y-2 text-xs ${surface}`}>
              <h3 className="font-semibold uppercase tracking-wider text-slate-400">
                검증 결과 (Pass / Fail & 타이밍)
              </h3>
              {!seqResult ? (
                <div className="text-slate-500 py-8 text-center">
                  시퀀스를 실행하면 UART 채널 간 반응 시간과 판정 결과가 표시됩니다.
                </div>
              ) : (
                <div className="space-y-2">
                  <div
                    className={`flex items-center justify-between p-2.5 rounded border font-semibold ${
                      seqResult.passed
                        ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                        : 'bg-rose-500/20 border-rose-500/50 text-rose-300'
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      {seqResult.passed ? (
                        <CheckCircle2 className="w-4 h-4" />
                      ) : (
                        <XCircle className="w-4 h-4" />
                      )}
                      {seqResult.passed ? 'ALL STEPS PASSED' : 'SEQUENCE FAILED'}
                    </span>
                    <span className="mono">{seqResult.totalElapsedMs} ms</span>
                  </div>
                  {seqResult.steps.map((st) => (
                    <div
                      key={st.stepId}
                      className="flex items-start justify-between gap-2 p-2 rounded border border-slate-800 bg-slate-950/50"
                    >
                      <div>
                        <div className="font-medium">
                          {st.passed ? '✅' : '❌'} {st.stepId} ({st.type})
                        </div>
                        <div className="text-[11px] text-slate-400">{st.detail}</div>
                      </div>
                      <span className="mono text-[11px] text-slate-400">{st.elapsedMs}ms</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
