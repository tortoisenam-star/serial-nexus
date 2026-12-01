import React, { useEffect, useState } from 'react';
import {
  Activity,
  CircleDot,
  Code2,
  Columns2,
  Cpu,
  Download,
  Globe,
  Grid2x2,
  Layers,
  LineChart,
  Moon,
  Plus,
  Save,
  Sliders,
  Sun,
  Table2,
  Upload,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { ViewTabId, WorkspaceProfile } from '@serial-nexus/shared';
import { api } from './api/client';
import { NewSessionModal } from './components/NewSessionModal';
import { PortToolbar } from './components/PortToolbar';
import { RemoteConnectModal } from './components/RemoteConnectModal';
import { ControlAutomationView } from './components/views/ControlAutomationView';
import { PacketInspectorView } from './components/views/PacketInspectorView';
import { ProtocolStudioView } from './components/views/ProtocolStudioView';
import { TrendChartView } from './components/views/TrendChartView';
import { WatchTableView } from './components/views/WatchTableView';
import { useNexusStore } from './store/useNexusStore';

const VIEW_TABS: Array<{ id: ViewTabId; label: string; icon: React.ReactNode }> = [
  { id: 'packets', label: '패킷 인스펙터', icon: <Activity className="w-3.5 h-3.5" /> },
  { id: 'watch', label: '워치 테이블', icon: <Table2 className="w-3.5 h-3.5" /> },
  { id: 'chart', label: '트렌드 차트', icon: <LineChart className="w-3.5 h-3.5" /> },
  { id: 'control', label: '폴러 · HIL · 시퀀스', icon: <Sliders className="w-3.5 h-3.5" /> },
  { id: 'studio', label: '프로토콜 스튜디오 · 녹화', icon: <Code2 className="w-3.5 h-3.5" /> },
];

export const App: React.FC = () => {
  const initWs = useNexusStore((s) => s.initWs);
  const wsConnected = useNexusStore((s) => s.wsConnected);
  const darkTheme = useNexusStore((s) => s.darkTheme);
  const toggleTheme = useNexusStore((s) => s.toggleTheme);
  const sessions = useNexusStore((s) => s.sessions);
  const ui = useNexusStore((s) => s.ui);
  const alerts = useNexusStore((s) => s.alerts);
  const activeGroupRecording = useNexusStore((s) => s.activeGroupRecording);
  const setUiPatch = useNexusStore((s) => s.setUiPatch);
  const dismissAlert = useNexusStore((s) => s.dismissAlert);
  const setActiveGroupRecording = useNexusStore((s) => s.setActiveGroupRecording);
  const applyWorkspaceSnapshot = useNexusStore((s) => s.applyWorkspaceSnapshot);

  const [showRemoteModal, setShowRemoteModal] = useState(false);
  const [showNewSession, setShowNewSession] = useState(false);
  const [profiles, setProfiles] = useState<
    Array<{ fileName: string; name: string; updatedAtMs: number; sessionCount: number }>
  >([]);

  useEffect(() => {
    const cleanup = initWs();
    void api.listProfiles().then(setProfiles).catch(() => {});
    return cleanup;
  }, [initWs]);

  const activeSession = sessions.find((s) => s.id === ui.activeTab) ?? null;

  const toggleGroupRecording = async () => {
    if (activeGroupRecording) {
      await api.stopGroupRecording();
      setActiveGroupRecording(null);
    } else {
      const rec = await api.startGroupRecording(
        ui.unifiedPortIds.length > 0 ? ui.unifiedPortIds : sessions.map((s) => s.id)
      );
      setActiveGroupRecording(rec);
    }
  };

  const toggleUnifiedPort = (id: string) => {
    const cur = ui.unifiedPortIds;
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    setUiPatch({ unifiedPortIds: next });
  };

  const handleSaveProfile = async () => {
    const name = window.prompt('저장할 워크스페이스 프로필 이름을 입력하세요:', 'My Embedded Bench');
    if (!name) return;
    await api.saveProfile(name);
    setProfiles(await api.listProfiles());
  };

  const handleExportWorkspace = async () => {
    const wp = await api.getWorkspace();
    const blob = new Blob([JSON.stringify(wp, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${wp.name.replace(/\s+/g, '-').toLowerCase()}.snx.json`;
    a.click();
  };

  const handleImportWorkspace = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const f = ev.target.files?.[0];
    if (!f) return;
    const parsed = JSON.parse(await f.text()) as WorkspaceProfile;
    const applied = await api.applyWorkspace(parsed);
    applyWorkspaceSnapshot(applied);
    ev.target.value = '';
  };

  const renderView = (targetSessionId: string, view: ViewTabId) => {
    switch (view) {
      case 'watch':
        return <WatchTableView sessionId={targetSessionId} />;
      case 'packets':
        return <PacketInspectorView sessionId={targetSessionId} />;
      case 'chart':
        return <TrendChartView sessionId={targetSessionId} />;
      case 'control':
        return <ControlAutomationView sessionId={targetSessionId} />;
      case 'studio':
        return <ProtocolStudioView sessionId={targetSessionId} />;
    }
  };

  const updateSplitPane = (paneIdx: number, patch: { sessionId?: string; view?: ViewTabId }) => {
    const next = [...ui.splitPanes];
    while (next.length <= paneIdx) {
      next.push({
        paneId: `pane-${next.length + 1}`,
        sessionId: sessions[0]?.id || 'UNIFIED',
        view: 'packets',
      });
    }
    next[paneIdx] = { ...next[paneIdx], ...patch };
    setUiPatch({ splitPanes: next });
  };

  const bgMain = darkTheme ? 'bg-[#0b111b] text-slate-100' : 'bg-slate-100 text-slate-900';
  const topBarBg = darkTheme ? 'bg-slate-950 border-slate-800' : 'bg-white border-slate-200';

  return (
    <div className={`h-screen w-screen flex flex-col overflow-hidden ${bgMain}`}>
      {/* Top Application Bar */}
      <header className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b ${topBarBg}`}>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-sky-500 to-emerald-500 flex items-center justify-center text-white shadow">
              <Cpu className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight leading-none">Serial Nexus</div>
              <div className="text-[10px] text-slate-400">Multi-UART Embedded Workbench</div>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${
              wsConnected
                ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
            }`}
          >
            {wsConnected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            {wsConnected ? 'LIVE' : 'OFFLINE'}
          </span>

          {/* Layout Mode Switcher */}
          <div className="flex items-center rounded-lg border border-slate-800 overflow-hidden text-xs">
            <button
              onClick={() =>
                setUiPatch({
                  layoutMode: 'unified',
                  activeTab: 'UNIFIED',
                })
              }
              className={`flex items-center gap-1 px-2.5 py-1 ${
                ui.layoutMode === 'unified'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="모든 COM 포트 시간 동기화 통합 뷰"
            >
              <Layers className="w-3.5 h-3.5" /> 통합 뷰
            </button>
            <button
              onClick={() =>
                setUiPatch({
                  layoutMode: 'single',
                  activeTab: ui.activeTab === 'UNIFIED' ? sessions[0]?.id || 'UNIFIED' : ui.activeTab,
                })
              }
              className={`flex items-center gap-1 px-2.5 py-1 ${
                ui.layoutMode === 'single'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="선택한 COM 포트 단일 집중 뷰"
            >
              단일 포트
            </button>
            <button
              onClick={() => setUiPatch({ layoutMode: 'split-2' })}
              className={`flex items-center gap-1 px-2.5 py-1 ${
                ui.layoutMode === 'split-2'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="2분할 비교 화면"
            >
              <Columns2 className="w-3.5 h-3.5" /> 2분할
            </button>
            <button
              onClick={() => setUiPatch({ layoutMode: 'split-4' })}
              className={`flex items-center gap-1 px-2.5 py-1 ${
                ui.layoutMode === 'split-4'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="4분할 멀티 타일 화면"
            >
              <Grid2x2 className="w-3.5 h-3.5" /> 4분할
            </button>
          </div>
        </div>

        {/* Global Controls */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            onClick={() => void toggleGroupRecording()}
            className={`flex items-center gap-1 px-2.5 py-1 rounded border font-medium transition ${
              activeGroupRecording
                ? 'bg-rose-600 border-rose-500 text-white animate-pulse'
                : 'border-slate-700 text-slate-300 hover:border-rose-500'
            }`}
            title="선택된 모든 COM 포트를 단일 시간축 SQLite DB에 동기 녹화"
          >
            <CircleDot className="w-3.5 h-3.5" />
            {activeGroupRecording ? '그룹 녹화 중지' : '그룹 동기화 녹화'}
          </button>

          {/* Profiles */}
          {profiles.length > 0 && (
            <select
              value=""
              onChange={(e) => {
                if (e.target.value) void api.loadProfile(e.target.value).then(applyWorkspaceSnapshot);
              }}
              className="px-2 py-1 rounded border border-slate-700 bg-slate-900 text-slate-300"
            >
              <option value="">프로필 불러오기...</option>
              {profiles.map((p) => (
                <option key={p.fileName} value={p.fileName}>
                  {p.name} ({p.sessionCount} ports)
                </option>
              ))}
            </select>
          )}
          <button
            onClick={() => void handleSaveProfile()}
            className="p-1.5 rounded border border-slate-700 text-slate-300 hover:border-sky-500"
            title="현재 멀티포트 작업상태 프로필로 저장"
          >
            <Save className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => void handleExportWorkspace()}
            className="p-1.5 rounded border border-slate-700 text-slate-300 hover:border-sky-500"
            title=".snx.json 내보내기"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
          <label
            className="p-1.5 rounded border border-slate-700 text-slate-300 hover:border-sky-500 cursor-pointer"
            title=".snx.json 불러오기"
          >
            <Upload className="w-3.5 h-3.5" />
            <input type="file" accept=".json" onChange={handleImportWorkspace} className="hidden" />
          </label>

          <button
            onClick={() => setShowRemoteModal(true)}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-sky-600/20 border border-sky-500/50 text-sky-300 hover:bg-sky-600/30 font-medium"
          >
            <Globe className="w-3.5 h-3.5" /> 원격 웹 / AI MCP
          </button>

          <button
            onClick={toggleTheme}
            className="p-1.5 rounded border border-slate-700 text-slate-300 hover:border-sky-500"
            title="다크 / 라이트 테마 전환"
          >
            {darkTheme ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>
      </header>

      {/* Multi-COM Port Tabs Strip */}
      <div className={`flex items-center gap-1.5 px-3 py-1.5 border-b overflow-x-auto text-xs ${topBarBg}`}>
        <button
          onClick={() => setUiPatch({ activeTab: 'UNIFIED', layoutMode: 'unified' })}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium whitespace-nowrap transition ${
            ui.activeTab === 'UNIFIED' && ui.layoutMode === 'unified'
              ? 'bg-sky-600 text-white shadow'
              : 'bg-slate-900/60 border border-slate-800 text-slate-300 hover:border-slate-600'
          }`}
        >
          <Layers className="w-3.5 h-3.5" /> 통합 모니터링 ({sessions.length})
        </button>

        {sessions.map((s) => {
          const isActive = ui.activeTab === s.id && ui.layoutMode === 'single';
          return (
            <button
              key={s.id}
              onClick={() => setUiPatch({ activeTab: s.id, layoutMode: 'single' })}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-md font-medium whitespace-nowrap border transition ${
                isActive
                  ? 'bg-slate-800 border-sky-500 text-white shadow'
                  : 'bg-slate-900/40 border-slate-800 text-slate-300 hover:border-slate-600'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${s.connected ? 'animate-pulse' : 'opacity-40'}`}
                style={{ backgroundColor: s.color }}
              />
              <span>{s.label}</span>
              <span className="mono text-[10px] text-slate-400">
                {s.serialConfig.baudRate}
              </span>
              {s.metrics.crcErrors > 0 && (
                <span className="px-1 rounded bg-rose-500/20 text-rose-400 text-[10px]">
                  {s.metrics.crcErrors}
                </span>
              )}
            </button>
          );
        })}

        <button
          onClick={() => setShowNewSession(true)}
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-dashed border-slate-700 text-slate-400 hover:text-sky-400 hover:border-sky-500 whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" /> 포트 추가
        </button>
      </div>

      {/* Trigger Alerts Banner */}
      {alerts.length > 0 && (
        <div className="px-3 pt-2 flex flex-wrap gap-1.5">
          {alerts.slice(0, 3).map((a) => (
            <div
              key={a.id}
              className="flex items-center gap-2 px-2.5 py-1 rounded-md bg-amber-500/15 border border-amber-500/50 text-amber-200 text-xs"
            >
              <span className="font-semibold">[{a.portLabel}]</span>
              <span>{a.message}</span>
              <button onClick={() => dismissAlert(a.id)} className="hover:text-white">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Main Workspace Area */}
      <main className="flex-1 min-h-0 flex flex-col p-2.5 gap-2">
        {(ui.layoutMode === 'single' || ui.layoutMode === 'unified') && (
          <>
            {/* Per-Port Toolbar OR Unified Port Filter Strip */}
            {ui.layoutMode === 'single' && activeSession ? (
              <PortToolbar session={activeSession} />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-slate-800 bg-slate-900/70 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-slate-400 font-medium">통합 포함 포트:</span>
                  {sessions.map((s) => {
                    const included =
                      ui.unifiedPortIds.length === 0 || ui.unifiedPortIds.includes(s.id);
                    return (
                      <button
                        key={s.id}
                        onClick={() => toggleUnifiedPort(s.id)}
                        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border transition ${
                          included
                            ? 'text-white'
                            : 'opacity-45 border-slate-700 text-slate-500'
                        }`}
                        style={
                          included
                            ? {
                                borderColor: `${s.color}88`,
                                backgroundColor: `${s.color}20`,
                              }
                            : undefined
                        }
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: s.color }}
                        />
                        {s.label} ({s.connected ? 'ON' : 'OFF'})
                      </button>
                    );
                  })}
                </div>
                <span className="text-[11px] text-slate-400">
                  팁: 패킷 좌측 📌 핀을 누르면 모든 UART 채널 간 기준점(T0) 시간차를 계산합니다
                </span>
              </div>
            )}

            {/* 5-View Switcher */}
            <div className="flex flex-wrap items-center gap-1.5">
              {VIEW_TABS.map((vt) => (
                <button
                  key={vt.id}
                  onClick={() => setUiPatch({ activeView: vt.id })}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
                    ui.activeView === vt.id
                      ? 'bg-sky-600 border-sky-500 text-white shadow'
                      : darkTheme
                        ? 'bg-slate-900/80 border-slate-800 text-slate-300 hover:border-slate-700'
                        : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                  }`}
                >
                  {vt.icon}
                  {vt.label}
                </button>
              ))}
            </div>

            {/* Active View Body */}
            <div className="flex-1 min-h-0">
              {renderView(
                ui.layoutMode === 'unified' || !activeSession ? 'UNIFIED' : activeSession.id,
                ui.activeView
              )}
            </div>
          </>
        )}

        {/* Split 2 or Split 4 Grid View */}
        {(ui.layoutMode === 'split-2' || ui.layoutMode === 'split-4') && (
          <div
            className={`flex-1 min-h-0 grid gap-2 ${
              ui.layoutMode === 'split-2'
                ? 'grid-cols-1 lg:grid-cols-2 grid-rows-1'
                : 'grid-cols-1 lg:grid-cols-2 grid-rows-2'
            }`}
          >
            {Array.from({ length: ui.layoutMode === 'split-2' ? 2 : 4 }).map((_, idx) => {
              const pane = ui.splitPanes[idx] ?? {
                paneId: `pane-${idx + 1}`,
                sessionId: sessions[idx]?.id || 'UNIFIED',
                view: idx === 0 ? 'watch' : 'packets',
              };
              return (
                <div
                  key={pane.paneId}
                  className={`flex flex-col min-h-0 rounded-xl border p-2 gap-2 ${
                    darkTheme ? 'bg-slate-900/40 border-slate-800' : 'bg-white border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 mono text-[10px]">
                        PANE {idx + 1}
                      </span>
                      <select
                        value={pane.sessionId}
                        onChange={(e) => updateSplitPane(idx, { sessionId: e.target.value })}
                        className="px-2 py-1 rounded border border-slate-700 bg-slate-950 text-slate-200"
                      >
                        <option value="UNIFIED">🌐 통합 뷰 (All Ports)</option>
                        {sessions.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                      <select
                        value={pane.view}
                        onChange={(e) => updateSplitPane(idx, { view: e.target.value as ViewTabId })}
                        className="px-2 py-1 rounded border border-slate-700 bg-slate-950 text-slate-200"
                      >
                        {VIEW_TABS.map((vt) => (
                          <option key={vt.id} value={vt.id}>
                            {vt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="flex-1 min-h-0">{renderView(pane.sessionId, pane.view)}</div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {showRemoteModal && <RemoteConnectModal onClose={() => setShowRemoteModal(false)} />}
      {showNewSession && <NewSessionModal onClose={() => setShowNewSession(false)} />}
    </div>
  );
};
