import { create } from 'zustand';
import type {
  PacketRecord,
  ProtocolPluginSummary,
  RecordingInfo,
  SerialSessionSnapshot,
  TriggerAlertEvent,
  WatchItemState,
  WorkspaceProfile,
  WorkspaceUiState,
} from '@serial-nexus/shared';
import { api } from '../api/client';

export interface ChartSample {
  ts: number;
  value: number;
}

interface NexusStore {
  wsConnected: boolean;
  darkTheme: boolean;
  workspaceName: string;
  sessions: SerialSessionSnapshot[];
  protocols: ProtocolPluginSummary[];
  packets: PacketRecord[]; // Merged chronological ring up to 1500
  watches: Record<string, WatchItemState>; // key = `${sessionId}::${watch.key}`
  chartSeries: Record<string, ChartSample[]>; // key = `${sessionId}::${watch.key}`
  alerts: TriggerAlertEvent[];
  activeGroupRecording: RecordingInfo | null;
  ui: WorkspaceUiState;
  anchorPacketId: string | null;
  anchorTimestampMs: number | null;
  selectedPacketId: string | null;
  pausedStream: boolean;

  initWs: () => () => void;
  toggleTheme: () => void;
  setUiPatch: (patch: Partial<WorkspaceUiState>) => void;
  setAnchorPacket: (pkt: PacketRecord | null) => void;
  setSelectedPacketId: (id: string | null) => void;
  togglePausedStream: () => void;
  togglePinChartKey: (compositeKey: string) => void;
  clearPacketsLocal: (sessionId?: string) => void;
  setActiveGroupRecording: (rec: RecordingInfo | null) => void;
  dismissAlert: (id: string) => void;
  applyWorkspaceSnapshot: (wp: WorkspaceProfile) => void;
}

const DEFAULT_UI: WorkspaceUiState = {
  layoutMode: 'unified',
  activeTab: 'UNIFIED',
  activeView: 'packets',
  addressMode: 'hex0',
  unifiedPortIds: [],
  pinnedChartKeys: [],
  splitPanes: [
    { paneId: 'pane-1', sessionId: 'UNIFIED', view: 'packets' },
    { paneId: 'pane-2', sessionId: 'UNIFIED', view: 'watch' },
    { paneId: 'pane-3', sessionId: 'UNIFIED', view: 'chart' },
    { paneId: 'pane-4', sessionId: 'UNIFIED', view: 'control' },
  ],
};

const MAX_PACKETS = 1500;
const MAX_CHART_POINTS = 600;

export const useNexusStore = create<NexusStore>((set, get) => ({
  wsConnected: false,
  darkTheme: true,
  workspaceName: 'Serial Nexus',
  sessions: [],
  protocols: [],
  packets: [],
  watches: {},
  chartSeries: {},
  alerts: [],
  activeGroupRecording: null,
  ui: DEFAULT_UI,
  anchorPacketId: null,
  anchorTimestampMs: null,
  selectedPacketId: null,
  pausedStream: false,

  toggleTheme: () => {
    const next = !get().darkTheme;
    document.documentElement.classList.toggle('light', !next);
    set({ darkTheme: next });
  },

  setUiPatch: (patch) => {
    const nextUi = { ...get().ui, ...patch };
    set({ ui: nextUi });
    void api.updateUiState(patch).catch(() => {});
  },

  setAnchorPacket: (pkt) => {
    if (!pkt) {
      set({ anchorPacketId: null, anchorTimestampMs: null });
    } else {
      set({ anchorPacketId: pkt.id, anchorTimestampMs: pkt.timestampMs });
    }
  },

  setSelectedPacketId: (id) => set({ selectedPacketId: id }),

  togglePausedStream: () => set((s) => ({ pausedStream: !s.pausedStream })),

  togglePinChartKey: (compositeKey) => {
    const cur = get().ui.pinnedChartKeys;
    const next = cur.includes(compositeKey)
      ? cur.filter((k) => k !== compositeKey)
      : [...cur, compositeKey];
    get().setUiPatch({ pinnedChartKeys: next });
  },

  clearPacketsLocal: (sessionId) => {
    set((s) => ({
      packets: sessionId ? s.packets.filter((p) => p.sessionId !== sessionId) : [],
    }));
  },

  setActiveGroupRecording: (rec) => set({ activeGroupRecording: rec }),

  dismissAlert: (id) => set((s) => ({ alerts: s.alerts.filter((a) => a.id !== id) })),

  applyWorkspaceSnapshot: (wp) =>
    set({
      workspaceName: wp.name,
      sessions: wp.sessions,
      ui: wp.ui,
    }),

  initWs: () => {
    let closed = false;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws`);

      ws.onopen = () => set({ wsConnected: true });

      ws.onclose = () => {
        set({ wsConnected: false });
        if (!closed) {
          retryTimer = window.setTimeout(connect, 1200);
        }
      };

      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data as string);
        if (msg.type === 'hello') {
          const wp = msg.workspace as WorkspaceProfile;
          const watchMap: Record<string, WatchItemState> = {};
          const series: Record<string, ChartSample[]> = {};
          for (const w of (msg.watches || []) as WatchItemState[]) {
            const k = `${w.sessionId}::${w.key}`;
            watchMap[k] = w;
            if (typeof w.scaledValue === 'number') {
              series[k] = [{ ts: w.lastUpdatedMs, value: w.scaledValue }];
            }
          }
          set({
            workspaceName: wp.name,
            sessions: wp.sessions,
            ui: wp.ui,
            protocols: msg.protocols || [],
            watches: watchMap,
            chartSeries: series,
            packets: (msg.recentPackets || []) as PacketRecord[],
            activeGroupRecording: msg.activeGroupRecording ?? null,
          });
        } else if (msg.type === 'batch') {
          const state = get();
          const newPkts = (msg.packets || []) as PacketRecord[];
          const newWatches = (msg.watches || []) as WatchItemState[];
          const newAlerts = (msg.alerts || []) as TriggerAlertEvent[];

          const nextWatches = { ...state.watches };
          const nextSeries = { ...state.chartSeries };

          for (const w of newWatches) {
            const k = `${w.sessionId}::${w.key}`;
            nextWatches[k] = w;
            if (typeof w.scaledValue === 'number') {
              const arr = nextSeries[k] ? [...nextSeries[k]] : [];
              arr.push({ ts: w.lastUpdatedMs, value: w.scaledValue });
              if (arr.length > MAX_CHART_POINTS) {
                arr.splice(0, arr.length - MAX_CHART_POINTS);
              }
              nextSeries[k] = arr;
            }
          }

          let nextPackets = state.packets;
          if (!state.pausedStream && newPkts.length > 0) {
            nextPackets = [...state.packets, ...newPkts];
            if (nextPackets.length > MAX_PACKETS) {
              nextPackets = nextPackets.slice(nextPackets.length - MAX_PACKETS);
            }
          }

          let nextAlerts = state.alerts;
          if (newAlerts.length > 0) {
            nextAlerts = [...newAlerts, ...state.alerts].slice(0, 12);
          }

          set({
            watches: nextWatches,
            chartSeries: nextSeries,
            packets: nextPackets,
            alerts: nextAlerts,
          });
        } else if (msg.type === 'sessionUpdate') {
          const updated = msg.session as SerialSessionSnapshot;
          set((s) => ({
            sessions: s.sessions.map((item) => (item.id === updated.id ? updated : item)),
          }));
        } else if (msg.type === 'sessionCreated') {
          const created = msg.session as SerialSessionSnapshot;
          set((s) => ({
            sessions: [...s.sessions.filter((x) => x.id !== created.id), created],
            ui: {
              ...s.ui,
              unifiedPortIds: s.ui.unifiedPortIds.includes(created.id)
                ? s.ui.unifiedPortIds
                : [...s.ui.unifiedPortIds, created.id],
            },
          }));
        } else if (msg.type === 'sessionDeleted') {
          const delId = msg.sessionId as string;
          set((s) => ({
            sessions: s.sessions.filter((x) => x.id !== delId),
          }));
        } else if (msg.type === 'protocolsReloaded') {
          set({ protocols: msg.protocols || [] });
        } else if (msg.type === 'groupRecordingUpdate') {
          set({ activeGroupRecording: msg.recording ?? null });
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      ws?.close();
    };
  },
}));
