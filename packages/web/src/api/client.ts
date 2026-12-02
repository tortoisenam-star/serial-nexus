import type {
  ChecksumAlgo,
  CStructExtractResult,
  DeclarativeProtocolSpec,
  PacketRecord,
  ProtocolPluginSummary,
  RecordingInfo,
  ReverseEngineerResponse,
  SequenceRunResult,
  SequenceStep,
  SerialPortInfo,
  SerialSessionSnapshot,
  WorkspaceProfile,
  WorkspaceUiState,
} from '@serial-nexus/shared';

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.text();
    let msg = body;
    try {
      const parsed = JSON.parse(body);
      if (parsed?.error) msg = parsed.error;
    } catch {
      // keep raw
    }
    throw new Error(msg || `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export const api = {
  health: () =>
    req<{
      ok: boolean;
      port: number;
      lanUrls: Array<{ iface: string; address: string; url: string }>;
    }>('/api/health'),

  listPorts: () => req<SerialPortInfo[]>('/api/ports'),
  listSessions: () => req<SerialSessionSnapshot[]>('/api/sessions'),

  createSession: (body: {
    label?: string;
    portPath: string;
    baudRate: number;
    parity?: string;
    dataBits?: number;
    stopBits?: number;
    mode?: 'poller' | 'sniffer' | 'slave';
    protocolId?: string;
    packetTimeoutMs?: number | null;
    autoOpen?: boolean;
  }) => req<SerialSessionSnapshot>('/api/sessions', { method: 'POST', body: JSON.stringify(body) }),

  updateSession: (id: string, patch: Partial<SerialSessionSnapshot>) =>
    req<SerialSessionSnapshot>(`/api/sessions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteSession: (id: string) =>
    req<{ deleted: boolean }>(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  openPort: (id: string) =>
    req<SerialSessionSnapshot>(`/api/sessions/${encodeURIComponent(id)}/open`, { method: 'POST' }),

  closePort: (id: string) =>
    req<SerialSessionSnapshot>(`/api/sessions/${encodeURIComponent(id)}/close`, { method: 'POST' }),

  setSignals: (id: string, signals: { rts?: boolean; dtr?: boolean }) =>
    req(`/api/sessions/${encodeURIComponent(id)}/signals`, {
      method: 'POST',
      body: JSON.stringify(signals),
    }),

  sendPacket: (
    id: string,
    body: {
      mode: 'hex' | 'ascii';
      payload: string;
      appendChecksum?: ChecksumAlgo;
      appendCrlf?: boolean;
      expectResponse?: boolean;
    }
  ) =>
    req<{ rawHex: string; timedOut: boolean; responsePacket?: PacketRecord }>(
      `/api/sessions/${encodeURIComponent(id)}/send`,
      { method: 'POST', body: JSON.stringify(body) }
    ),

  modbusWrite: (
    id: string,
    body: { slaveId: number; address: number; values: number[]; isCoil?: boolean }
  ) =>
    req(`/api/sessions/${encodeURIComponent(id)}/modbus-write`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  clearSessionPackets: (id: string) =>
    req(`/api/sessions/${encodeURIComponent(id)}/clear`, { method: 'POST' }),

  listProtocols: () => req<ProtocolPluginSummary[]>('/api/protocols'),
  getProtocolSource: (id: string) =>
    req<{ summary: ProtocolPluginSummary; sourceCode?: string }>(
      `/api/protocols/${encodeURIComponent(id)}`
    ),

  testProtocol: (body: {
    sourceCode: string;
    format: 'yaml' | 'json' | 'ts';
    sampleHexFrames: string[];
  }) =>
    req<{
      ok: boolean;
      error?: string;
      results: Array<{ hex: string; decoded: unknown }>;
    }>('/api/protocols/test', { method: 'POST', body: JSON.stringify(body) }),

  saveProtocol: (body: { fileName: string; sourceCode: string }) =>
    req<{ filePath: string; summaries: ProtocolPluginSummary[] }>('/api/protocols/save', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  reverseEngineer: (body: {
    hexSamples?: string[];
    sessionId?: string;
    limit?: number;
    baselineHex?: string;
    currentHex?: string;
    protocolId?: string;
    protocolName?: string;
  }) =>
    req<ReverseEngineerResponse>('/api/protocols/reverse-engineer', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  parseC: (body: { code: string; protocolId?: string; protocolName?: string }) =>
    req<CStructExtractResult>('/api/protocols/parse-c', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  exportSpec: (body: {
    sourceCode?: string;
    format?: 'yaml' | 'json';
    spec?: DeclarativeProtocolSpec;
    protocolId?: string;
    docFormat: 'markdown' | 'csv';
  }) =>
    req<{ filename: string; mimeType: string; content: string }>('/api/protocols/export-spec', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  convertSpec: (body: {
    sourceCode?: string;
    format?: 'yaml' | 'json';
    spec?: DeclarativeProtocolSpec;
  }) =>
    req<{ spec?: DeclarativeProtocolSpec; yaml?: string; json?: string }>(
      '/api/protocols/spec-convert',
      { method: 'POST', body: JSON.stringify(body) }
    ),

  listRecordings: () =>
    req<{ recordings: RecordingInfo[]; activeGroupRecording: RecordingInfo | null }>(
      '/api/recordings'
    ),

  startSessionRecording: (id: string, name?: string) =>
    req<RecordingInfo>(`/api/recordings/session/${encodeURIComponent(id)}/start`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),

  stopSessionRecording: (id: string) =>
    req<RecordingInfo | null>(`/api/recordings/session/${encodeURIComponent(id)}/stop`, {
      method: 'POST',
    }),

  startGroupRecording: (sessionIds?: string[], name?: string) =>
    req<RecordingInfo>('/api/recordings/group/start', {
      method: 'POST',
      body: JSON.stringify({ sessionIds, name }),
    }),

  stopGroupRecording: () =>
    req<RecordingInfo | null>('/api/recordings/group/stop', { method: 'POST' }),

  getRecordingPackets: (recId: string) =>
    req<PacketRecord[]>(`/api/recordings/${encodeURIComponent(recId)}/packets?limit=1500`),

  reparseRecording: (recId: string, protocolIdOverride?: string) =>
    req<{ total: number; validCount: number; invalidCount: number; packets: PacketRecord[] }>(
      `/api/recordings/${encodeURIComponent(recId)}/reparse`,
      { method: 'POST', body: JSON.stringify({ protocolIdOverride }) }
    ),

  importHexLog: (body: { name: string; hexText: string; protocolId: string }) =>
    req<RecordingInfo>('/api/recordings/import-hex', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  deleteRecording: (recId: string) =>
    req(`/api/recordings/${encodeURIComponent(recId)}`, { method: 'DELETE' }),

  updateUiState: (patch: Partial<WorkspaceUiState>) =>
    req<WorkspaceUiState>('/api/workspace/ui', { method: 'PATCH', body: JSON.stringify(patch) }),

  getWorkspace: () => req<WorkspaceProfile>('/api/workspace'),
  applyWorkspace: (profile: WorkspaceProfile) =>
    req<WorkspaceProfile>('/api/workspace/apply', { method: 'POST', body: JSON.stringify(profile) }),

  listProfiles: () =>
    req<Array<{ fileName: string; name: string; updatedAtMs: number; sessionCount: number }>>(
      '/api/profiles'
    ),
  saveProfile: (name: string) =>
    req('/api/profiles/save', { method: 'POST', body: JSON.stringify({ name }) }),
  loadProfile: (fileName: string) =>
    req<WorkspaceProfile>('/api/profiles/load', {
      method: 'POST',
      body: JSON.stringify({ fileName }),
    }),

  runSequence: (steps: SequenceStep[]) =>
    req<SequenceRunResult>('/api/sequences/run', {
      method: 'POST',
      body: JSON.stringify({ steps }),
    }),
};
