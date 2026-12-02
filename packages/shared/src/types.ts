export type ChecksumAlgo =
  | 'none'
  | 'crc16_modbus'
  | 'crc16_ccitt'
  | 'crc16_xmodem'
  | 'crc8'
  | 'lrc'
  | 'xor8'
  | 'sum8'
  | 'twos_complement_8'
  | 'sum16_be'
  | 'sum16_le';

export type WordOrder = 'AB_CD' | 'CD_AB' | 'BA_DC' | 'DC_BA';

export type NumericDataType =
  | 'uint8'
  | 'int8'
  | 'uint16'
  | 'int16'
  | 'uint32'
  | 'int32'
  | 'float32';

export type WatchDataType =
  | NumericDataType
  | 'hex'
  | 'binary16'
  | 'enum'
  | 'string'
  | 'boolean';

export interface SerialPortInfo {
  path: string;
  manufacturer?: string;
  serialNumber?: string;
  pnpId?: string;
  vendorId?: string;
  productId?: string;
  friendlyName?: string;
  isVirtual: boolean;
  description?: string;
}

export const STANDARD_BAUD_RATES = [
  1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 250000, 500000, 921600, 1000000,
] as const;

export interface SerialConfig {
  portPath: string;
  baudRate: number;
  dataBits: 5 | 6 | 7 | 8;
  stopBits: 1 | 1.5 | 2;
  parity: 'none' | 'even' | 'odd' | 'mark' | 'space';
  rtscts: boolean;
  autoReconnect: boolean;
  rts: boolean;
  dtr: boolean;
}

export interface ModemSignals {
  cts: boolean;
  dsr: boolean;
  dcd: boolean;
  ring: boolean;
}

export type SessionMode = 'poller' | 'sniffer' | 'slave';

export type FramingConfig =
  | { mode: 'silence-gap'; gapMs?: number }
  | { mode: 'modbus-rtu'; gapMs?: number }
  | {
      mode: 'delimiter';
      startBytes?: number[];
      endBytes: number[];
      includeDelimiters?: boolean;
    }
  | {
      mode: 'header-length';
      headerBytes: number[];
      lengthOffset: number;
      lengthBytes: 1 | 2;
      lengthEndian?: 'be' | 'le';
      totalLengthOffset: number;
      maxFrameSize?: number;
    }
  | { mode: 'custom' };

export type ByteSpanColorRole =
  | 'header'
  | 'address'
  | 'command'
  | 'length'
  | 'payload'
  | 'checksum'
  | 'trailer'
  | 'error';

export interface ByteSpan {
  fieldKey: string;
  label: string;
  startByte: number; // inclusive
  endByte: number; // exclusive
  colorRole: ByteSpanColorRole;
  rawHex: string;
  displayValue: string;
}

export interface BitFlagItem {
  bit: number;
  label: string;
  value: 0 | 1;
}

export interface DecodedField {
  key: string;
  label: string;
  rawValue: number | string | boolean;
  scaledValue: number | string | boolean;
  unit?: string;
  dataType: string;
  byteSpan?: [number, number];
  bitBreakdown?: BitFlagItem[];
  enumLabel?: string;
  watchable: boolean;
}

export type PacketOrigin = 'LOCAL_TX' | 'BUS_RX' | 'SIM_TX';
export type PacketRole =
  | 'master_req'
  | 'slave_res'
  | 'async_event'
  | 'debug_log'
  | 'exception'
  | 'raw';

export interface RegisterUpdateHint {
  slaveId: number;
  registerType: 'coil' | 'discrete' | 'holding' | 'input';
  address: number;
  rawValue: number;
}

export interface DecodedPacket {
  protocolId: string;
  protocolName: string;
  valid: boolean;
  checksumValid?: boolean;
  expectedChecksumHex?: string;
  actualChecksumHex?: string;
  role: PacketRole;
  deviceAddress?: number | string;
  commandCode?: number | string;
  summary: string;
  spans: ByteSpan[];
  fields: DecodedField[];
  registerUpdates?: RegisterUpdateHint[];
  errorReason?: string;
}

export interface PacketRecord {
  id: string;
  sessionId: string;
  portPath: string;
  portLabel: string;
  portColor: string;
  seq: number;
  timestampMs: number;
  deltaMs: number;
  origin: PacketOrigin;
  role: PacketRole;
  turnaroundMs?: number;
  rawHex: string;
  rawAscii: string;
  byteLength: number;
  protocolId: string;
  protocolName: string;
  valid: boolean;
  checksumValid?: boolean;
  expectedChecksumHex?: string;
  actualChecksumHex?: string;
  summary: string;
  spans: ByteSpan[];
  fields: DecodedField[];
  errorReason?: string;
  bookmarked?: boolean;
  bookmarkReason?: string;
}

export interface RegisterMapEntry {
  id: string;
  slaveId: number;
  registerType: 'coil' | 'discrete' | 'holding' | 'input' | 'field';
  address: number;
  fieldKey?: string;
  name: string;
  dataType: WatchDataType;
  wordOrder: WordOrder;
  scale: number;
  offset: number;
  unit: string;
  enumMap?: Record<string, string>;
  bitLabels?: Record<number, string>;
  description?: string;
  writable?: boolean;
}

export interface WatchItemState {
  key: string; // e.g. "modbus:1:holding:0" or "field:disch_temp"
  sessionId: string;
  portPath: string;
  portLabel: string;
  portColor: string;
  sourceGroup: string;
  slaveId?: number;
  registerType?: 'coil' | 'discrete' | 'holding' | 'input' | 'field';
  address?: number;
  name: string;
  dataType: WatchDataType;
  wordOrder: WordOrder;
  scale: number;
  offset: number;
  unit: string;
  rawValue: number | string | boolean;
  scaledValue: number | string | boolean;
  previousValue?: number | string | boolean;
  hexDisplay: string;
  binaryDisplay: string;
  enumLabel?: string;
  bitBreakdown?: BitFlagItem[];
  min?: number;
  max?: number;
  updateCount: number;
  lastUpdatedMs: number;
  writable: boolean;
  description?: string;
}

export interface PollBlock {
  id: string;
  name: string;
  enabled: boolean;
  intervalMs: number;
  protocolId: string;
  slaveId: number;
  functionCode: 1 | 2 | 3 | 4;
  startAddress: number;
  quantity: number;
  customHexPayload?: string;
  txCount: number;
  rxCount: number;
  timeoutCount: number;
  crcErrorCount: number;
  lastRttMs?: number;
  lastError?: string;
}

export interface MacroCommand {
  id: string;
  name: string;
  mode: 'hex' | 'ascii' | 'modbus';
  payload: string;
  appendChecksum?: ChecksumAlgo;
  appendCrlf?: boolean;
  description?: string;
}

export interface TriggerRule {
  id: string;
  name: string;
  enabled: boolean;
  conditionType:
    | 'crc_error'
    | 'timeout'
    | 'hex_contains'
    | 'watch_threshold'
    | 'state_change';
  targetKey?: string;
  operator?: '==' | '!=' | '>' | '>=' | '<' | '<=' | 'contains';
  thresholdValue?: string | number;
  actions: {
    bookmark: boolean;
    alertVisual: boolean;
    alertSound: boolean;
    startRecording: boolean;
    sendMacroId?: string;
  };
  hitCount: number;
  cooldownMs: number;
  lastTriggeredMs?: number;
}

export interface SlaveSignalGenerator {
  id: string;
  address: number;
  registerType?: 'holding' | 'input';
  mode: 'static' | 'ramp' | 'sine' | 'toggle';
  min: number;
  max: number;
  stepOrPeriodMs: number;
  enabled: boolean;
}

export interface SlaveFaultInjection {
  dropNextCount: number;
  dropRatePercent: number;
  corruptCrc: boolean;
}

export interface SlaveResponderConfig {
  enabled: boolean;
  slaveId: number;
  responseDelayMs: number;
  faultInjection: SlaveFaultInjection;
  registers: Record<number, number>;
  coils: Record<number, boolean>;
  generators: SlaveSignalGenerator[];
}

export interface SessionMetrics {
  txPackets: number;
  rxPackets: number;
  txBytes: number;
  rxBytes: number;
  crcErrors: number;
  timeouts: number;
  avgRttMs: number;
  maxRttMs: number;
  bytesPerSec: number;
}

export interface SerialSessionSnapshot {
  id: string;
  label: string;
  color: string;
  mode: SessionMode;
  protocolId: string;
  connected: boolean;
  reconnecting: boolean;
  recordingId?: string | null;
  serialConfig: SerialConfig;
  modemSignals: ModemSignals;
  framingOverride?: FramingConfig;
  packetTimeoutMs?: number | null;
  responseTimeoutMs: number;
  interPollDelayMs: number;
  pollBlocks: PollBlock[];
  registerMap: RegisterMapEntry[];
  macros: MacroCommand[];
  triggers: TriggerRule[];
  slaveConfig: SlaveResponderConfig;
  metrics: SessionMetrics;
  lastError?: string;
}

export interface ProtocolPluginSummary {
  id: string;
  name: string;
  version: string;
  description?: string;
  sourceType: 'builtin' | 'declarative-yaml' | 'declarative-json' | 'script-ts';
  filePath?: string;
  framing: FramingConfig;
  editable: boolean;
  loadError?: string;
}

export interface ProtocolCommandInput {
  action: 'modbus_read' | 'modbus_write' | 'raw_command' | string;
  slaveId?: number;
  functionCode?: number;
  startAddress?: number;
  quantity?: number;
  values?: number[] | boolean[];
  templateName?: string;
  params?: Record<string, number | string>;
}

export interface ObservedRequestContext {
  slaveId: number;
  functionCode: number;
  startAddress: number;
  quantity: number;
  timestampMs: number;
}

export interface DecodeContext {
  sessionId: string;
  origin: PacketOrigin;
  timestampMs: number;
  lastTxBytes?: Uint8Array;
  lastTxDecoded?: DecodedPacket;
  lastObservedRequestBySlave?: Map<number, ObservedRequestContext>;
  registerMap?: RegisterMapEntry[];
}

export interface EncodeContext {
  sessionId: string;
  registerMap?: RegisterMapEntry[];
}

export interface SlaveStateAccessor {
  getRegister(type: 'holding' | 'input', address: number): number;
  setRegister(type: 'holding' | 'input', address: number, value: number): void;
  getCoil(type: 'coil' | 'discrete', address: number): boolean;
  setCoil(type: 'coil' | 'discrete', address: number, value: boolean): void;
}

export interface ProtocolPlugin {
  id: string;
  name: string;
  version: string;
  description?: string;
  framing: FramingConfig;
  decode(raw: Uint8Array, ctx: DecodeContext): DecodedPacket;
  encode?(command: ProtocolCommandInput, ctx: EncodeContext): Uint8Array;
  autoRespond?(
    req: Uint8Array,
    decoded: DecodedPacket,
    slaveState: SlaveStateAccessor,
    targetSlaveId: number
  ): Uint8Array | null;
}

export type SequenceStep =
  | {
      id: string;
      type: 'tx_hex';
      sessionId: string;
      hex: string;
      appendChecksum?: ChecksumAlgo;
      note?: string;
    }
  | {
      id: string;
      type: 'modbus_write';
      sessionId: string;
      slaveId: number;
      address: number;
      value: number;
      isCoil?: boolean;
      note?: string;
    }
  | {
      id: string;
      type: 'modbus_read';
      sessionId: string;
      slaveId: number;
      functionCode?: 1 | 2 | 3 | 4;
      startAddress: number;
      quantity: number;
      note?: string;
    }
  | {
      id: string;
      type: 'set_slave_register';
      sessionId: string;
      address: number;
      value: number;
      note?: string;
    }
  | {
      id: string;
      type: 'wait_ms';
      ms: number;
      note?: string;
    }
  | {
      id: string;
      type: 'assert_watch';
      sessionId: string;
      watchKey: string;
      operator: '==' | '!=' | '>' | '>=' | '<' | '<=' | 'contains';
      expected: string | number;
      timeoutMs?: number;
      note?: string;
    }
  | {
      id: string;
      type: 'assert_packet';
      sessionId: string;
      containsHex?: string;
      summaryContains?: string;
      role?: PacketRole;
      withinMs?: number;
      note?: string;
    };

export interface SequenceStepResult {
  stepId: string;
  type: SequenceStep['type'];
  passed: boolean;
  elapsedMs: number;
  actual?: string | number | boolean | null;
  detail: string;
}

export interface SequenceRunResult {
  passed: boolean;
  totalElapsedMs: number;
  startedAtMs: number;
  steps: SequenceStepResult[];
}

export type LayoutMode = 'single' | 'unified' | 'split-2' | 'split-4';
export type ViewTabId =
  | 'watch'
  | 'packets'
  | 'chart'
  | 'control'
  | 'studio';
export type AddressDisplayMode = 'hex0' | 'dec0' | 'plc1';

export interface SplitPaneConfig {
  paneId: string;
  sessionId: string; // or 'UNIFIED'
  view: ViewTabId;
}

export interface WorkspaceUiState {
  layoutMode: LayoutMode;
  activeTab: string; // sessionId or 'UNIFIED'
  activeView: ViewTabId;
  addressMode: AddressDisplayMode;
  unifiedPortIds: string[];
  pinnedChartKeys: string[]; // "sessionId::watchKey"
  splitPanes: SplitPaneConfig[];
}

export interface WorkspaceProfile {
  name: string;
  updatedAtMs: number;
  sessions: SerialSessionSnapshot[];
  ui: WorkspaceUiState;
}

export interface RecordingInfo {
  id: string;
  name: string;
  sessionIds: string[];
  portPaths: string[];
  startedAtMs: number;
  endedAtMs?: number | null;
  packetCount: number;
  isGroup: boolean;
}

export interface TriggerAlertEvent {
  id: string;
  sessionId: string;
  portLabel: string;
  ruleId: string;
  ruleName: string;
  message: string;
  timestampMs: number;
  packetId?: string;
  alertSound: boolean;
}

export type ExtendedChecksumAlgo = ChecksumAlgo | 'crc16_custom';

export interface ChecksumModifiers {
  invert?: boolean;
  xorOut?: number;
  addOffset?: number;
  littleEndian?: boolean;
  customPoly?: number;
  customInit?: number;
}

export interface DeclarativeChecksumSpec {
  algo: ExtendedChecksumAlgo;
  startOffset?: number;
  endOffsetFromEnd?: number;
  checksumOffsetFromEnd?: number;
  modifiers?: ChecksumModifiers;
}

export interface DeclarativeFieldSpec {
  key: string;
  label: string;
  offset: number;
  type:
    | 'uint8'
    | 'int8'
    | 'uint16'
    | 'int16'
    | 'uint32'
    | 'int32'
    | 'float32'
    | 'bitfield'
    | 'hex'
    | 'ascii';
  length?: number;
  endian?: WordOrder;
  bitOffset?: number;
  bitLength?: number;
  scale?: number;
  offsetValue?: number;
  unit?: string;
  enumMap?: Record<string, string>;
  colorRole?: ByteSpanColorRole;
  watchable?: boolean;
}

export interface DeclarativeRoleMatch {
  offset: number;
  mask?: number;
  masterValues?: number[];
  slaveValues?: number[];
}

export interface DeclarativeVariantMatch {
  offset?: number;
  equals?: number | number[];
  mask?: number;
  minLength?: number;
  maxLength?: number;
  exactLength?: number;
}

export interface DeclarativeVariantSpec {
  id: string;
  label?: string;
  role?: PacketRole;
  minLength?: number;
  match: DeclarativeVariantMatch;
  checksum?: DeclarativeChecksumSpec;
  fields: DeclarativeFieldSpec[];
  summaryTemplate?: string;
}

export interface DeclarativeProtocolSpec {
  id: string;
  name: string;
  version?: string;
  description?: string;
  framing: FramingConfig;
  minLength?: number;
  headerHex?: string;
  checksum?: DeclarativeChecksumSpec;
  roleMatch?: DeclarativeRoleMatch;
  fields?: DeclarativeFieldSpec[];
  variants?: DeclarativeVariantSpec[];
  summaryTemplate?: string;
}

export interface ReverseEngineerByteStat {
  offset: number;
  uniqueCount: number;
  min: number;
  max: number;
  mostCommon: number;
  changeRate: number;
  roleHint: 'const' | 'cmd-or-id' | 'length' | 'payload' | 'checksum';
}

export interface ReverseEngineerChecksumMatch {
  algo: ExtendedChecksumAlgo;
  startOffset: number;
  endOffsetFromEnd: number;
  checksumOffsetFromEnd: number;
  byteLength: number;
  matchCount: number;
  totalCount: number;
  confidence: number;
  modifiers?: ChecksumModifiers;
  label: string;
}

export interface ReverseEngineerCluster {
  key: string;
  label: string;
  sampleCount: number;
  lengths: number[];
  sampleHexes: string[];
  discriminators: Array<{ offset: number; value: number }>;
  byteStats: ReverseEngineerByteStat[];
  checksumCandidates: ReverseEngineerChecksumMatch[];
  suggestedVariant: DeclarativeVariantSpec;
}

export interface ReverseEngineerDiffByte {
  offset: number;
  baseline: number;
  current: number;
  changed: boolean;
  xorDelta: number;
  numericDelta: number;
}

export interface ReverseEngineerResponse {
  totalSamples: number;
  clusters: ReverseEngineerCluster[];
  draftProtocol: DeclarativeProtocolSpec;
  draftYaml: string;
  baselineDiff?: ReverseEngineerDiffByte[];
}

export interface CStructExtractResult {
  protocolName: string;
  notes: string[];
  draftProtocol: DeclarativeProtocolSpec;
  draftYaml: string;
}

