import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  CircleDot,
  Code2,
  Columns2,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  Grid2x2,
  Layers,
  LineChart,
  Moon,
  PanelLeft,
  Pencil,
  Plus,
  Save,
  Sliders,
  Sun,
  Table2,
  Upload,
  X,
} from 'lucide-react';
import type { LayoutMode, ViewTabId, WorkspaceProfile } from '@serial-nexus/shared';
import { api } from './api/client';
import { NewSessionModal } from './components/NewSessionModal';
import { PortToolbar } from './components/PortToolbar';
import { RemoteConnectModal } from './components/RemoteConnectModal';
import { BrandMark, SegmentedControl } from './components/ui/Primitives';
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

const LAYOUT_OPTIONS: Array<{ id: LayoutMode; label: string; icon?: React.ReactNode }> = [
  { id: 'unified', label: '통합 뷰', icon: <Layers className="w-3.5 h-3.5" /> },
  { id: 'single', label: '단일 포트' },
  { id: 'split-2', label: '2분할', icon: <Columns2 className="w-3.5 h-3.5" /> },
  { id: 'split-4', label: '4분할', icon: <Grid2x2 className="w-3.5 h-3.5" /> },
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

  const [railOpen, setRailOpen] = useState(true);
  const [showRemoteModal, setShowRemoteModal] = useState(false);
  const [showNewSession, setShowNewSession] = useState(false);
  const [showWorkspaceMenu, setShowWorkspaceMenu] = useState(false);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');
  const [profiles, setProfiles] = useState<
    Array<{ fileName: string; name: string; updatedAtMs: number; sessionCount: number }>
  >([]);
  const workspaceMenuRef = useRef<HTMLDivElement | null>(null);

  const startRename = (sessionId: string, currentLabel: string) => {
    setEditingSessionId(sessionId);
    setEditingLabel(currentLabel);
  };

  const commitRename = (sessionId: string, originalLabel: string) => {
    const trimmed = editingLabel.trim();
    setEditingSessionId(null);
    if (trimmed && trimmed !== originalLabel) {
      void api.updateSession(sessionId, { label: trimmed });
    }
  };

  useEffect(() => {
    const cleanup = initWs();
    void api.listProfiles().then(setProfiles).catch(() => {});
    return cleanup;
  }, [initWs]);

  useEffect(() => {
    if (!showWorkspaceMenu) return;
    const onDown = (e: MouseEvent) => {
      if (workspaceMenuRef.current && !workspaceMenuRef.current.contains(e.target as Node)) {
        setShowWorkspaceMenu(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [showWorkspaceMenu]);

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
    const allIds = sessions.map((s) => s.id);
    const cur = ui.unifiedPortIds.length > 0 ? ui.unifiedPortIds : allIds;
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    setUiPatch({ unifiedPortIds: next });
  };

  const handleSaveProfile = async () => {
    setShowWorkspaceMenu(false);
    const name = window.prompt('저장할 워크스페이스 프로필 이름을 입력하세요:', 'My Embedded Bench');
    if (!name) return;
    await api.saveProfile(name);
    setProfiles(await api.listProfiles());
  };

  const handleExportWorkspace = async () => {
    setShowWorkspaceMenu(false);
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
    setShowWorkspaceMenu(false);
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

  const handleLayoutChange = (nextMode: LayoutMode) => {
    if (nextMode === 'unified') {
      setUiPatch({ layoutMode: 'unified', activeTab: 'UNIFIED' });
    } else if (nextMode === 'single') {
      setUiPatch({
        layoutMode: 'single',
        activeTab: ui.activeTab === 'UNIFIED' ? sessions[0]?.id || 'UNIFIED' : ui.activeTab,
      });
    } else {
      setUiPatch({ layoutMode: nextMode });
    }
  };

  const includedCount =
    ui.unifiedPortIds.length > 0
      ? sessions.filter((s) => ui.unifiedPortIds.includes(s.id)).length
      : sessions.length;

  return (
    <div
      className="h-screen w-screen flex flex-col overflow-hidden"
      style={{ background: 'var(--bg-app)', color: 'var(--text-primary)' }}
    >
      {/* 44px Translucent Instrument Top Bar */}
      <header
        className="h-11 shrink-0 px-3 flex items-center justify-between gap-3 snx-glass z-30"
        style={{ borderBottom: '1px solid var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setRailOpen((v) => !v)}
            className="snx-btn p-1.5"
            title={railOpen ? '채널 레일 숨기기' : '채널 레일 열기'}
          >
            <PanelLeft className="w-3.5 h-3.5" />
          </button>

          <div className="flex items-center gap-2">
            <BrandMark className="w-6 h-6 shrink-0" />
            <span className="text-[13.5px] snx-heading tracking-tight whitespace-nowrap">
              Serial Nexus
            </span>
          </div>

          <div
            className="hidden sm:flex items-center gap-1.5 pl-2 ml-0.5 text-[11px] mono"
            style={{
              borderLeft: '1px solid var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                wsConnected ? 'bg-emerald-500' : 'bg-rose-500'
              }`}
            />
            <span>{wsConnected ? 'Live' : 'Offline'}</span>
          </div>
        </div>

        {/* Center Segmented Layout Switcher */}
        <div className="hidden md:flex items-center">
          <SegmentedControl
            options={LAYOUT_OPTIONS}
            value={ui.layoutMode}
            onChange={handleLayoutChange}
            size="sm"
          />
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => void toggleGroupRecording()}
            className={`px-2.5 py-1.5 text-xs ${
              activeGroupRecording
                ? 'snx-btn !bg-rose-600 !border-rose-500 !text-white'
                : 'snx-btn'
            }`}
            title="선택된 모든 COM 포트를 단일 SQLite 타임라인으로 동기 녹화"
          >
            <CircleDot className={`w-3.5 h-3.5 ${activeGroupRecording ? 'animate-pulse' : 'text-rose-400'}`} />
            <span className="hidden sm:inline">
              {activeGroupRecording ? '그룹 녹화 중지' : '그룹 녹화'}
            </span>
          </button>

          {/* Origin-Aware Workspace Popover */}
          <div className="relative" ref={workspaceMenuRef}>
            <button
              type="button"
              onClick={() => setShowWorkspaceMenu((v) => !v)}
              className="snx-btn px-2.5 py-1.5 text-xs"
              title="프로필 및 워크스페이스 파일 관리"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">워크스페이스</span>
              <ChevronDown className="w-3 h-3 opacity-60" />
            </button>

            {showWorkspaceMenu && (
              <div
                className="snx-popover absolute right-0 mt-1.5 w-64 rounded-xl p-1.5 z-50 text-xs"
                style={{ '--popover-origin': 'top right' } as React.CSSProperties}
              >
                <div className="px-2.5 py-1.5 snx-eyebrow">작업 환경 프로필</div>
                {profiles.length > 0 && (
                  <div className="max-h-36 overflow-auto mb-1 space-y-0.5">
                    {profiles.map((p) => (
                      <button
                        key={p.fileName}
                        type="button"
                        onClick={() => {
                          setShowWorkspaceMenu(false);
                          void api.loadProfile(p.fileName).then(applyWorkspaceSnapshot);
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-md flex items-center justify-between snx-row-hover snx-press"
                      >
                        <span className="truncate font-medium">{p.name}</span>
                        <span className="mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          {p.sessionCount}ch
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                <div
                  className="pt-1 mt-1 space-y-0.5"
                  style={{ borderTop: '1px solid var(--border-subtle)' }}
                >
                  <button
                    type="button"
                    onClick={() => void handleSaveProfile()}
                    className="w-full text-left px-2.5 py-1.5 rounded-md flex items-center gap-2 snx-row-hover snx-press"
                  >
                    <Save className="w-3.5 h-3.5" style={{ color: 'var(--text-secondary)' }} />
                    <span>현재 상태를 프로필로 저장...</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportWorkspace()}
                    className="w-full text-left px-2.5 py-1.5 rounded-md flex items-center gap-2 snx-row-hover snx-press"
                  >
                    <Download className="w-3.5 h-3.5" style={{ color: 'var(--text-secondary)' }} />
                    <span>.snx.json 파일 내보내기</span>
                  </button>
                  <label className="w-full text-left px-2.5 py-1.5 rounded-md flex items-center gap-2 snx-row-hover snx-press cursor-pointer">
                    <Upload className="w-3.5 h-3.5" style={{ color: 'var(--text-secondary)' }} />
                    <span>.snx.json 파일 불러오기...</span>
                    <input
                      type="file"
                      accept=".json"
                      onChange={handleImportWorkspace}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowRemoteModal(true)}
            className="snx-btn px-2.5 py-1.5 text-xs"
          >
            <Globe className="w-3.5 h-3.5" style={{ color: 'var(--accent-signal)' }} />
            <span>원격 웹 / AI MCP</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            className="snx-btn p-1.5"
            title={darkTheme ? '라이트 모드로 전환' : '다크 모드로 전환'}
          >
            {darkTheme ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>
      </header>

      {/* Body: Left Channel Rail + Main Instrument Workspace */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Collapsible Channel Rail */}
        {railOpen && (
          <aside
            className="w-[232px] shrink-0 flex flex-col min-h-0"
            style={{
              background: 'var(--bg-rail)',
              borderRight: '1px solid var(--border-subtle)',
            }}
          >
            <div className="p-2.5 space-y-2.5 flex-1 min-h-0 overflow-y-auto">
              {/* Unified Master Entry */}
              <button
                type="button"
                onClick={() => setUiPatch({ activeTab: 'UNIFIED', layoutMode: 'unified' })}
                className="w-full text-left px-2.5 py-2 rounded-lg flex items-center justify-between snx-press"
                style={{
                  background:
                    ui.layoutMode === 'unified' && ui.activeTab === 'UNIFIED'
                      ? 'var(--bg-selected)'
                      : 'transparent',
                  border:
                    ui.layoutMode === 'unified' && ui.activeTab === 'UNIFIED'
                      ? '1px solid var(--border-strong)'
                      : '1px solid transparent',
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Layers className="w-4 h-4 shrink-0" style={{ color: 'var(--accent-signal)' }} />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">통합 모니터링</div>
                    <div className="text-[10.5px] mono" style={{ color: 'var(--text-muted)' }}>
                      {includedCount}/{sessions.length} channels active
                    </div>
                  </div>
                </div>
              </button>

              {/* Channel List */}
              <div className="space-y-1">
                <div className="px-2 py-1 flex items-center justify-between">
                  <span className="snx-eyebrow">Channels</span>
                  <span className="mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    {sessions.filter((s) => s.connected).length} open
                  </span>
                </div>

                {sessions.map((s) => {
                  const isFocused = ui.layoutMode === 'single' && ui.activeTab === s.id;
                  const includedInUnified =
                    ui.unifiedPortIds.length === 0 || ui.unifiedPortIds.includes(s.id);

                  return (
                    <div
                      key={s.id}
                      className="group relative flex items-center gap-2 px-2.5 py-2 rounded-lg cursor-pointer snx-press"
                      style={{
                        background: isFocused ? 'var(--bg-selected)' : 'transparent',
                        border: isFocused
                          ? '1px solid var(--border-strong)'
                          : '1px solid transparent',
                      }}
                      onClick={() => setUiPatch({ activeTab: s.id, layoutMode: 'single' })}
                    >
                      {/* Crisp left channel color strip */}
                      <span
                        className="w-[3px] self-stretch rounded-full shrink-0"
                        style={{
                          backgroundColor: s.color,
                          opacity: s.connected ? 1 : 0.35,
                        }}
                      />

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-1">
                          {editingSessionId === s.id ? (
                            <input
                              type="text"
                              autoFocus
                              value={editingLabel}
                              onClick={(e) => e.stopPropagation()}
                              onFocus={(e) => e.currentTarget.select()}
                              onChange={(e) => setEditingLabel(e.target.value)}
                              onBlur={() => commitRename(s.id, s.label)}
                              onKeyDown={(e) => {
                                e.stopPropagation();
                                if (e.key === 'Enter') commitRename(s.id, s.label);
                                if (e.key === 'Escape') setEditingSessionId(null);
                              }}
                              className="snx-input w-full px-1.5 py-0.5 rounded text-xs font-medium"
                            />
                          ) : (
                            <div className="flex items-center gap-1 min-w-0">
                              <span
                                className="text-xs font-medium truncate"
                                title="더블클릭하여 이름 변경"
                                onDoubleClick={(e) => {
                                  e.stopPropagation();
                                  startRename(s.id, s.label);
                                }}
                              >
                                {s.label}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  startRename(s.id, s.label);
                                }}
                                title="채널 이름 변경"
                                className="opacity-0 group-hover:opacity-100 p-0.5 rounded snx-press shrink-0 transition-opacity"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                <Pencil className="w-2.5 h-2.5" />
                              </button>
                            </div>
                          )}
                          {s.metrics.crcErrors > 0 && editingSessionId !== s.id && (
                            <span className="mono text-[10px] px-1 rounded bg-rose-500/15 text-rose-400 shrink-0">
                              {s.metrics.crcErrors}
                            </span>
                          )}
                        </div>
                        <div
                          className="flex items-center justify-between gap-1.5 text-[10.5px] mono mt-0.5"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          <span
                            className="truncate"
                            title={`${s.serialConfig.portPath} · ${s.serialConfig.baudRate} bps`}
                          >
                            {s.serialConfig.portPath.replace(/^SIM:\/\//, '')} ·{' '}
                            {s.serialConfig.baudRate}
                          </span>
                          <span className="shrink-0">
                            {s.metrics.txPackets}/{s.metrics.rxPackets}
                          </span>
                        </div>
                      </div>

                      {/* Unified Visibility Toggle */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleUnifiedPort(s.id);
                        }}
                        title={
                          includedInUnified
                            ? '통합 뷰에 포함됨 (클릭하여 제외)'
                            : '통합 뷰에서 제외됨 (클릭하여 포함)'
                        }
                        className="p-1 rounded snx-press shrink-0"
                        style={{
                          color: includedInUnified ? 'var(--text-secondary)' : 'var(--text-muted)',
                          opacity: includedInUnified ? 1 : 0.45,
                        }}
                      >
                        {includedInUnified ? (
                          <Eye className="w-3.5 h-3.5" />
                        ) : (
                          <EyeOff className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="p-2.5" style={{ borderTop: '1px solid var(--border-subtle)' }}>
              <button
                type="button"
                onClick={() => setShowNewSession(true)}
                className="snx-btn w-full py-1.5 text-xs"
              >
                <Plus className="w-3.5 h-3.5" /> 포트 추가
              </button>
            </div>
          </aside>
        )}

        {/* Main Workspace */}
        <main className="flex-1 min-w-0 min-h-0 flex flex-col p-3 gap-2.5 overflow-hidden">
          {(ui.layoutMode === 'single' || ui.layoutMode === 'unified') && (
            <>
              {ui.layoutMode === 'single' && activeSession && (
                <PortToolbar session={activeSession} />
              )}

              {/* Single Clean View Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
                <SegmentedControl
                  options={VIEW_TABS}
                  value={ui.activeView}
                  onChange={(v) => setUiPatch({ activeView: v })}
                  size="sm"
                />

                <div
                  className="hidden xl:flex items-center gap-2 text-[11px]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {ui.layoutMode === 'unified' ? (
                    <span>
                      패킷 좌측 <span className="mono">📌</span> 핀을 누르면 모든 UART 채널 간 기준점(T0) 시간차를 계산합니다
                    </span>
                  ) : activeSession ? (
                    <span className="mono">
                      {activeSession.serialConfig.portPath} · {activeSession.mode.toUpperCase()}
                    </span>
                  ) : null}
                </div>
              </div>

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
              className={`flex-1 min-h-0 grid gap-2.5 ${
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
                    className="snx-panel flex flex-col min-h-0 rounded-xl p-2.5 gap-2"
                  >
                    <div
                      className="flex items-center justify-between gap-2 pb-1.5 text-xs shrink-0"
                      style={{ borderBottom: '1px solid var(--border-subtle)' }}
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="snx-eyebrow px-1">Pane {idx + 1}</span>
                        <select
                          value={pane.sessionId}
                          onChange={(e) => updateSplitPane(idx, { sessionId: e.target.value })}
                          className="snx-input px-2 py-1 rounded-md text-xs"
                        >
                          <option value="UNIFIED">통합 뷰 (All Ports)</option>
                          {sessions.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.label}
                            </option>
                          ))}
                        </select>
                        <select
                          value={pane.view}
                          onChange={(e) => updateSplitPane(idx, { view: e.target.value as ViewTabId })}
                          className="snx-input px-2 py-1 rounded-md text-xs"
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
      </div>

      {/* Sonner-Style Floating Toast Alerts (no layout shift) */}
      {alerts.length > 0 && (
        <div className="fixed bottom-3 right-3 z-40 flex flex-col gap-1.5 max-w-sm pointer-events-none">
          {alerts.slice(0, 3).map((a) => (
            <div
              key={a.id}
              className="snx-toast pointer-events-auto flex items-start justify-between gap-3 px-3 py-2 rounded-xl text-xs"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
                  <span className="truncate">{a.portLabel}</span>
                </div>
                <div
                  className="text-[11px] mt-0.5 break-words"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {a.message}
                </div>
              </div>
              <button
                type="button"
                onClick={() => dismissAlert(a.id)}
                className="p-0.5 rounded snx-press shrink-0"
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {showRemoteModal && <RemoteConnectModal onClose={() => setShowRemoteModal(false)} />}
      {showNewSession && <NewSessionModal onClose={() => setShowNewSession(false)} />}
    </div>
  );
};
