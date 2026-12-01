import React, { useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  Download,
  FileCode2,
  FlaskConical,
  Layers,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import type {
  ByteSpanColorRole,
  ChecksumModifiers,
  DeclarativeFieldSpec,
  DeclarativeProtocolSpec,
  DeclarativeVariantSpec,
  ExtendedChecksumAlgo,
  PacketRole,
  WordOrder,
} from '@serial-nexus/shared';

interface VisualBuilderPanelProps {
  spec: DeclarativeProtocolSpec | null;
  parseError: string | null;
  sampleHex: string;
  onSampleHexChange: (v: string) => void;
  onApplySpec: (next: DeclarativeProtocolSpec, syncMessage?: string) => Promise<void>;
  onDryRun: () => Promise<void>;
  onSaveHotReload: () => Promise<void>;
  onExportDoc: (docFormat: 'markdown' | 'csv') => Promise<void>;
  onLoadLiveSamples: () => void;
}

const ROLE_COLORS: Record<ByteSpanColorRole, string> = {
  header: '#38bdf8',
  address: '#818cf8',
  command: '#f59e0b',
  length: '#14b8a6',
  payload: '#3b82f6',
  checksum: '#10b981',
  trailer: '#94a3b8',
  error: '#f43f5e',
};

const ALGO_OPTIONS: Array<{ value: ExtendedChecksumAlgo; label: string }> = [
  { value: 'none', label: 'None (없음)' },
  { value: 'crc16_modbus', label: 'CRC-16 / Modbus' },
  { value: 'crc16_ccitt', label: 'CRC-16 / CCITT' },
  { value: 'crc16_xmodem', label: 'CRC-16 / XMODEM' },
  { value: 'crc16_custom', label: 'CRC-16 Custom Poly' },
  { value: 'xor8', label: 'XOR8 (LRC-XOR)' },
  { value: 'sum8', label: 'SUM8 (8-bit Sum)' },
  { value: 'lrc', label: 'LRC (2s Complement)' },
  { value: 'crc8', label: 'CRC-8 (0x07)' },
  { value: 'sum16_be', label: 'SUM16 (Big Endian)' },
  { value: 'sum16_le', label: 'SUM16 (Little Endian)' },
];

const TYPE_OPTIONS: DeclarativeFieldSpec['type'][] = [
  'uint8',
  'int8',
  'uint16',
  'int16',
  'uint32',
  'int32',
  'float32',
  'bitfield',
  'hex',
  'ascii',
];

function parseHexLine(line: string): number[] {
  const cleaned = line
    .replace(/0x/gi, ' ')
    .replace(/[^0-9a-fA-F]/g, ' ')
    .trim();
  if (!cleaned) return [];
  return cleaned
    .split(/\s+/)
    .map((p) => parseInt(p, 16))
    .filter((n) => Number.isFinite(n));
}

function fieldByteLen(f: DeclarativeFieldSpec): number {
  if (f.length) return f.length;
  switch (f.type) {
    case 'uint8':
    case 'int8':
    case 'hex':
    case 'ascii':
      return 1;
    case 'uint16':
    case 'int16':
    case 'bitfield':
      return 2;
    case 'uint32':
    case 'int32':
    case 'float32':
      return 4;
  }
}

export const VisualBuilderPanel: React.FC<VisualBuilderPanelProps> = ({
  spec,
  parseError,
  sampleHex,
  onSampleHexChange,
  onApplySpec,
  onDryRun,
  onSaveHotReload,
  onExportDoc,
  onLoadLiveSamples,
}) => {
  const [activeVariantIdx, setActiveVariantIdx] = useState(0);
  const [selectedFieldIdx, setSelectedFieldIdx] = useState(0);
  const [activeSampleLineIdx, setActiveSampleLineIdx] = useState(0);

  // Pointer drag slice state (1:1 Apple setPointerCapture interaction)
  const ribbonRef = useRef<HTMLDivElement | null>(null);
  const [dragAnchor, setDragAnchor] = useState<number | null>(null);
  const [dragHover, setDragHover] = useState<number | null>(null);

  const sampleLines = useMemo(
    () =>
      sampleHex
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean),
    [sampleHex]
  );

  const activeBytes = useMemo(() => {
    const line = sampleLines[Math.min(activeSampleLineIdx, Math.max(0, sampleLines.length - 1))] ?? '';
    return parseHexLine(line);
  }, [sampleLines, activeSampleLineIdx]);

  if (!spec) {
    return (
      <div className="snx-panel rounded-xl p-6 text-xs space-y-2">
        <div className="font-semibold text-rose-400">YAML/JSON 파싱 오류로 비주얼 빌더를 열 수 없습니다</div>
        <div className="mono text-rose-300/90">{parseError || '유효한 YAML/JSON 프로토콜 정의를 먼저 입력하세요.'}</div>
      </div>
    );
  }

  const hasVariants = Boolean(spec.variants && spec.variants.length > 0);
  const safeVariantIdx = hasVariants
    ? Math.min(activeVariantIdx, (spec.variants?.length ?? 1) - 1)
    : 0;
  const activeVariant: DeclarativeVariantSpec | null = hasVariants
    ? spec.variants![safeVariantIdx]
    : null;
  const activeFields: DeclarativeFieldSpec[] = activeVariant
    ? activeVariant.fields
    : spec.fields ?? [];
  const safeFieldIdx = Math.min(selectedFieldIdx, Math.max(0, activeFields.length - 1));
  const selectedField: DeclarativeFieldSpec | undefined = activeFields[safeFieldIdx];

  const activeChecksum = activeVariant?.checksum ?? spec.checksum;

  const commitFields = async (nextFields: DeclarativeFieldSpec[], msg?: string) => {
    const clone: DeclarativeProtocolSpec = JSON.parse(JSON.stringify(spec));
    if (hasVariants && clone.variants) {
      clone.variants[safeVariantIdx].fields = nextFields;
    } else {
      clone.fields = nextFields;
    }
    await onApplySpec(clone, msg);
  };

  const commitVariantPatch = async (patch: Partial<DeclarativeVariantSpec>) => {
    if (!hasVariants || !spec.variants) return;
    const clone: DeclarativeProtocolSpec = JSON.parse(JSON.stringify(spec));
    clone.variants![safeVariantIdx] = {
      ...clone.variants![safeVariantIdx],
      ...patch,
    };
    await onApplySpec(clone);
  };

  const handleConvertToMultiVariant = async () => {
    const clone: DeclarativeProtocolSpec = JSON.parse(JSON.stringify(spec));
    const currentFields = clone.fields ?? [];
    clone.variants = [
      {
        id: 'variant-1',
        label: 'Primary Frame',
        role: 'async_event',
        match: { minLength: clone.minLength ?? 1 },
        fields: currentFields,
      },
    ];
    delete clone.fields;
    setActiveVariantIdx(0);
    await onApplySpec(clone, 'Multi-Variant 모드로 전환되었습니다.');
  };

  const handleAddVariant = async () => {
    const clone: DeclarativeProtocolSpec = JSON.parse(JSON.stringify(spec));
    if (!clone.variants) clone.variants = [];
    const nextNum = clone.variants.length + 1;
    clone.variants.push({
      id: `variant-${nextNum}`,
      label: `Variant ${nextNum}`,
      role: 'slave_res',
      match: { offset: 2, equals: nextNum },
      fields: [
        {
          key: 'header',
          label: 'Header',
          offset: 0,
          type: 'hex',
          length: 2,
          colorRole: 'header',
          watchable: false,
        },
        {
          key: `val_${nextNum}`,
          label: `Value ${nextNum}`,
          offset: 2,
          type: 'uint16',
          endian: 'AB_CD',
          colorRole: 'payload',
          watchable: true,
        },
      ],
    });
    setActiveVariantIdx(clone.variants.length - 1);
    setSelectedFieldIdx(0);
    await onApplySpec(clone, `Variant ${nextNum} 추가됨`);
  };

  const handleChecksumChange = async (
    patch: Partial<{
      algo: ExtendedChecksumAlgo;
      startOffset: number;
      endOffsetFromEnd: number;
      checksumOffsetFromEnd: number;
      modifiers: ChecksumModifiers;
    }>
  ) => {
    const clone: DeclarativeProtocolSpec = JSON.parse(JSON.stringify(spec));
    const currentCs = (hasVariants && clone.variants
      ? clone.variants[safeVariantIdx].checksum
      : undefined) ??
      clone.checksum ?? {
        algo: 'xor8' as ExtendedChecksumAlgo,
        startOffset: 0,
        endOffsetFromEnd: 1,
        checksumOffsetFromEnd: 1,
      };
    const nextCs = {
      ...currentCs,
      ...patch,
      modifiers: patch.modifiers !== undefined ? patch.modifiers : currentCs.modifiers,
    };
    if (hasVariants && clone.variants && clone.variants[safeVariantIdx].checksum) {
      clone.variants[safeVariantIdx].checksum = nextCs;
    } else {
      clone.checksum = nextCs;
    }
    await onApplySpec(clone);
  };

  const resolveByteIndexFromPointer = (clientX: number, clientY: number): number | null => {
    const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    const cell = el?.closest('[data-byte-idx]') as HTMLElement | null;
    if (cell?.dataset.byteIdx !== undefined) {
      return Number(cell.dataset.byteIdx);
    }
    if (!ribbonRef.current || activeBytes.length === 0) return null;
    const rect = ribbonRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(0.999, (clientX - rect.left) / Math.max(1, rect.width)));
    return Math.floor(ratio * activeBytes.length);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const idx = resolveByteIndexFromPointer(e.clientX, e.clientY);
    if (idx === null) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragAnchor(idx);
    setDragHover(idx);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragAnchor === null) return;
    const idx = resolveByteIndexFromPointer(e.clientX, e.clientY);
    if (idx !== null) setDragHover(idx);
  };

  const handlePointerUp = async (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragAnchor === null) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer already released
    }
    const endIdx = dragHover ?? dragAnchor;
    const start = Math.min(dragAnchor, endIdx);
    const len = Math.abs(endIdx - dragAnchor) + 1;
    setDragAnchor(null);
    setDragHover(null);

    // Select existing field if click matched a 1-byte existing span without drag, otherwise create a new sliced field
    if (len === 1) {
      const hitIdx = activeFields.findIndex(
        (f) => start >= f.offset && start < f.offset + fieldByteLen(f)
      );
      if (hitIdx >= 0) {
        setSelectedFieldIdx(hitIdx);
        return;
      }
    }

    const inferredType: DeclarativeFieldSpec['type'] =
      len === 1 ? 'uint8' : len === 2 ? 'uint16' : len === 4 ? 'uint32' : 'hex';
    const keyNum = activeFields.length + 1;
    const nextField: DeclarativeFieldSpec = {
      key: `field_${start}_${keyNum}`,
      label: `Field @${start} (${len}B)`,
      offset: start,
      type: inferredType,
      length: inferredType === 'hex' ? len : undefined,
      endian: len >= 2 && inferredType !== 'hex' ? 'AB_CD' : undefined,
      colorRole: 'payload',
      watchable: true,
    };
    const nextFields = [...activeFields, nextField].sort((a, b) => a.offset - b.offset);
    const newIndex = nextFields.findIndex((f) => f.key === nextField.key);
    setSelectedFieldIdx(Math.max(0, newIndex));
    await commitFields(nextFields, `Byte [${start}..${start + len - 1}] 필드 생성됨`);
  };

  const dragRange: [number, number] | null =
    dragAnchor !== null && dragHover !== null
      ? [Math.min(dragAnchor, dragHover), Math.max(dragAnchor, dragHover)]
      : null;

  const selectedRange: [number, number] | null = selectedField
    ? [selectedField.offset, selectedField.offset + fieldByteLen(selectedField) - 1]
    : null;

  const csLen =
    activeChecksum && activeChecksum.algo !== 'none'
      ? activeChecksum.algo.includes('16')
        ? 2
        : 1
      : 0;
  const csStart =
    csLen > 0 && activeChecksum
      ? activeBytes.length - (activeChecksum.checksumOffsetFromEnd ?? csLen)
      : -1;

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2.5 text-xs overflow-auto">
      {/* Top Action Bar */}
      <div className="snx-panel rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-[13px]">{spec.name}</span>
          <span className="mono px-2 py-0.5 rounded bg-sky-500/15 text-sky-400 text-[10.5px]">
            {spec.id}
          </span>
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            프레이밍: <strong className="mono">{spec.framing.mode}</strong>
          </span>
          {!hasVariants && (
            <button
              type="button"
              onClick={() => void handleConvertToMultiVariant()}
              className="snx-btn px-2 py-1 text-[11px]"
            >
              <Layers className="w-3.5 h-3.5" style={{ color: 'var(--accent-signal)' }} />
              Multi-Variant로 전환
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void onExportDoc('markdown')}
            className="snx-btn px-2.5 py-1 text-xs"
            title="Markdown 프로토콜 명세서 다운로드"
          >
            <Download className="w-3.5 h-3.5" />
            Markdown (.md)
          </button>
          <button
            type="button"
            onClick={() => void onExportDoc('csv')}
            className="snx-btn px-2.5 py-1 text-xs"
            title="Excel용 CSV 바이트 맵 다운로드"
          >
            <Download className="w-3.5 h-3.5" />
            Excel CSV
          </button>
          <button type="button" onClick={() => void onDryRun()} className="snx-btn px-2.5 py-1 text-xs">
            <FlaskConical className="w-3.5 h-3.5" style={{ color: 'var(--accent-signal)' }} />
            테스트 파싱
          </button>
          <button type="button" onClick={() => void onSaveHotReload()} className="snx-btn-primary px-3 py-1 text-xs">
            <Save className="w-3.5 h-3.5" />
            저장 & 핫리로드
          </button>
        </div>
      </div>

      {/* Multi-Variant Switcher */}
      {hasVariants && spec.variants && (
        <div className="snx-panel rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="snx-eyebrow mr-1">프레임 Variant</span>
            {spec.variants.map((v, idx) => (
              <button
                key={v.id}
                type="button"
                onClick={() => {
                  setActiveVariantIdx(idx);
                  setSelectedFieldIdx(0);
                }}
                className={`snx-press px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                  safeVariantIdx === idx
                    ? 'bg-sky-500/20 border-sky-500/50 text-sky-300'
                    : 'border-transparent hover:border-white/15'
                }`}
                style={
                  safeVariantIdx !== idx
                    ? { background: 'var(--bg-subtle)', color: 'var(--text-secondary)' }
                    : undefined
                }
              >
                {v.label || v.id}
              </button>
            ))}
            <button
              type="button"
              onClick={() => void handleAddVariant()}
              className="snx-btn px-2 py-1 text-[11px]"
            >
              <Plus className="w-3 h-3" /> Variant 추가
            </button>
          </div>

          {activeVariant && (
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <label className="flex items-center gap-1">
                <span style={{ color: 'var(--text-muted)' }}>매칭 Offset</span>
                <input
                  type="number"
                  min={0}
                  value={activeVariant.match.offset ?? 2}
                  onChange={(e) =>
                    void commitVariantPatch({
                      match: { ...activeVariant.match, offset: Number(e.target.value) },
                    })
                  }
                  className="snx-input w-14 px-1.5 py-0.5 mono rounded"
                />
              </label>
              <label className="flex items-center gap-1">
                <span style={{ color: 'var(--text-muted)' }}>값 (Hex/Dec)</span>
                <input
                  value={
                    Array.isArray(activeVariant.match.equals)
                      ? activeVariant.match.equals.join(',')
                      : activeVariant.match.equals !== undefined
                        ? `0x${activeVariant.match.equals.toString(16).toUpperCase().padStart(2, '0')}`
                        : ''
                  }
                  onChange={(e) => {
                    const txt = e.target.value.trim();
                    const parsed = txt.startsWith('0x') ? parseInt(txt, 16) : Number(txt);
                    if (Number.isFinite(parsed)) {
                      void commitVariantPatch({
                        match: { ...activeVariant.match, equals: parsed },
                      });
                    }
                  }}
                  className="snx-input w-16 px-1.5 py-0.5 mono rounded"
                />
              </label>
              <label className="flex items-center gap-1">
                <span style={{ color: 'var(--text-muted)' }}>역할</span>
                <select
                  value={activeVariant.role ?? 'async_event'}
                  onChange={(e) =>
                    void commitVariantPatch({ role: e.target.value as PacketRole })
                  }
                  className="snx-input px-1.5 py-0.5 rounded"
                >
                  <option value="master_req">master_req</option>
                  <option value="slave_res">slave_res</option>
                  <option value="async_event">async_event</option>
                </select>
              </label>
            </div>
          )}
        </div>
      )}

      {/* Interactive Hex Byte Slicer Ribbon */}
      <div className="snx-panel rounded-xl p-3.5 space-y-2.5 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="snx-eyebrow">마우스 드래그 Hex 바이트 슬라이서 (Drag to Slice Field)</span>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              바이트 위에서 마우스를 드래그하면 해당 범위가 즉시 새 필드로 지정됩니다.
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {sampleLines.length > 1 && (
              <select
                value={activeSampleLineIdx}
                onChange={(e) => setActiveSampleLineIdx(Number(e.target.value))}
                className="snx-input px-2 py-0.5 rounded text-[11px] mono"
              >
                {sampleLines.map((l, idx) => (
                  <option key={idx} value={idx}>
                    Sample #{idx + 1}: {l.slice(0, 26)}...
                  </option>
                ))}
              </select>
            )}
            <button type="button" onClick={onLoadLiveSamples} className="snx-btn px-2 py-1 text-[11px]">
              실시간 패킷 불러오기
            </button>
          </div>
        </div>

        <input
          value={sampleLines[activeSampleLineIdx] ?? sampleHex}
          onChange={(e) => {
            const lines = [...sampleLines];
            lines[activeSampleLineIdx] = e.target.value;
            onSampleHexChange(lines.join('\n'));
          }}
          className="snx-input w-full px-2.5 py-1.5 mono text-xs rounded-lg"
          placeholder="예: AA 55 90 05 00 FA 37 05 DC F6"
        />

        <div
          ref={ribbonRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(e) => void handlePointerUp(e)}
          className="flex flex-wrap gap-1.5 p-2.5 rounded-lg select-none cursor-crosshair touch-none"
          style={{
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          {activeBytes.map((b, idx) => {
            const ownerField = activeFields.find(
              (f) => idx >= f.offset && idx < f.offset + fieldByteLen(f)
            );
            const isCs = csStart >= 0 && idx >= csStart && idx < csStart + csLen;
            const inDrag = dragRange !== null && idx >= dragRange[0] && idx <= dragRange[1];
            const inSelected =
              selectedRange !== null && idx >= selectedRange[0] && idx <= selectedRange[1];
            const roleColor = isCs
              ? ROLE_COLORS.checksum
              : ownerField?.colorRole
                ? ROLE_COLORS[ownerField.colorRole]
                : undefined;
            const ascii = b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';

            return (
              <div
                key={idx}
                data-byte-idx={idx}
                className="flex flex-col items-center w-10 py-1 rounded-md transition-transform"
                style={{
                  background: inDrag
                    ? 'rgba(56, 189, 248, 0.32)'
                    : inSelected
                      ? 'rgba(59, 130, 246, 0.25)'
                      : 'var(--bg-panel)',
                  border: inDrag
                    ? '1px solid rgba(56, 189, 248, 0.9)'
                    : inSelected
                      ? '1px solid rgba(59, 130, 246, 0.8)'
                      : '1px solid var(--border-subtle)',
                  borderBottomWidth: '3px',
                  borderBottomColor: roleColor ?? 'transparent',
                }}
              >
                <span className="text-[9px] mono" style={{ color: 'var(--text-muted)' }}>
                  {idx}
                </span>
                <span className="mono font-bold text-[12px]">
                  {b.toString(16).toUpperCase().padStart(2, '0')}
                </span>
                <span className="mono text-[9px]" style={{ color: 'var(--text-muted)' }}>
                  {ascii}
                </span>
              </div>
            );
          })}
          {activeBytes.length === 0 && (
            <div className="text-[11px] py-2" style={{ color: 'var(--text-muted)' }}>
              위에 Hex 바이트 프레임을 입력하면 드래그 가능한 바이트 셀이 표시됩니다.
            </div>
          )}
        </div>
      </div>

      {/* Field Table (Left 5 cols) + Field & Checksum Inspector (Right 7 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 flex-1 min-h-0">
        {/* Field List */}
        <div className="snx-panel lg:col-span-5 rounded-xl p-3 flex flex-col gap-2 min-h-[220px]">
          <div className="flex items-center justify-between">
            <span className="snx-eyebrow">필드 맵 ({activeFields.length})</span>
            <button
              type="button"
              onClick={() => {
                const nextOffset =
                  activeFields.length > 0
                    ? Math.max(...activeFields.map((f) => f.offset + fieldByteLen(f)))
                    : 0;
                const next = [
                  ...activeFields,
                  {
                    key: `field_${nextOffset}`,
                    label: `Field @${nextOffset}`,
                    offset: nextOffset,
                    type: 'uint8' as const,
                    colorRole: 'payload' as const,
                    watchable: true,
                  },
                ];
                setSelectedFieldIdx(next.length - 1);
                void commitFields(next);
              }}
              className="snx-btn px-2 py-0.5 text-[11px]"
            >
              <Plus className="w-3 h-3" /> 추가
            </button>
          </div>

          <div className="flex-1 overflow-auto space-y-1">
            {activeFields.map((f, idx) => {
              const len = fieldByteLen(f);
              const roleColor = ROLE_COLORS[f.colorRole ?? 'payload'];
              return (
                <div
                  key={`${f.key}-${idx}`}
                  onClick={() => setSelectedFieldIdx(idx)}
                  className="px-2.5 py-1.5 rounded-lg cursor-pointer flex items-center justify-between gap-2"
                  style={{
                    background:
                      safeFieldIdx === idx ? 'var(--bg-selected)' : 'var(--bg-subtle)',
                    border:
                      safeFieldIdx === idx
                        ? '1px solid var(--border-strong)'
                        : '1px solid var(--border-subtle)',
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ background: roleColor }}
                    />
                    <span className="mono text-[10.5px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                      [{f.offset}..{f.offset + len - 1}]
                    </span>
                    <span className="font-medium truncate">{f.label}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="mono text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                      {f.type}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const filtered = activeFields.filter((_, fi) => fi !== idx);
                        if (filtered.length > 0) {
                          setSelectedFieldIdx(Math.max(0, idx - 1));
                          void commitFields(filtered);
                        }
                      }}
                      className="snx-press hover:text-rose-400"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Selected Field + Checksum Config */}
        <div className="snx-panel lg:col-span-7 rounded-xl p-3 flex flex-col gap-3 overflow-auto">
          {selectedField && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="snx-eyebrow">선택 필드 속성 ({selectedField.key})</span>
                <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedField.watchable !== false}
                    onChange={(e) => {
                      const next = activeFields.map((f, idx) =>
                        idx === safeFieldIdx ? { ...f, watchable: e.target.checked } : f
                      );
                      void commitFields(next);
                    }}
                  />
                  <span>Watch / Chart 등록 가능</span>
                </label>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <label className="space-y-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>Key (영문식별자)</span>
                  <input
                    value={selectedField.key}
                    onChange={(e) => {
                      const next = activeFields.map((f, idx) =>
                        idx === safeFieldIdx ? { ...f, key: e.target.value } : f
                      );
                      void commitFields(next);
                    }}
                    className="snx-input w-full px-2 py-1 mono rounded"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>표시 이름 (Label)</span>
                  <input
                    value={selectedField.label}
                    onChange={(e) => {
                      const next = activeFields.map((f, idx) =>
                        idx === safeFieldIdx ? { ...f, label: e.target.value } : f
                      );
                      void commitFields(next);
                    }}
                    className="snx-input w-full px-2 py-1 rounded"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>데이터 타입</span>
                  <select
                    value={selectedField.type}
                    onChange={(e) => {
                      const nextType = e.target.value as DeclarativeFieldSpec['type'];
                      const next = activeFields.map((f, idx) =>
                        idx === safeFieldIdx
                          ? {
                              ...f,
                              type: nextType,
                              endian:
                                nextType === 'uint16' ||
                                nextType === 'int16' ||
                                nextType === 'uint32' ||
                                nextType === 'int32' ||
                                nextType === 'float32'
                                  ? f.endian ?? 'AB_CD'
                                  : f.endian,
                              bitOffset: nextType === 'bitfield' ? f.bitOffset ?? 0 : undefined,
                              bitLength: nextType === 'bitfield' ? f.bitLength ?? 1 : undefined,
                            }
                          : f
                      );
                      void commitFields(next);
                    }}
                    className="snx-input w-full px-2 py-1 rounded"
                  >
                    {TYPE_OPTIONS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>Start Offset (Byte)</span>
                  <input
                    type="number"
                    min={0}
                    value={selectedField.offset}
                    onChange={(e) => {
                      const next = activeFields.map((f, idx) =>
                        idx === safeFieldIdx ? { ...f, offset: Number(e.target.value) } : f
                      );
                      void commitFields(next);
                    }}
                    className="snx-input w-full px-2 py-1 mono rounded"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>Endian / Byte Order</span>
                  <select
                    value={selectedField.endian ?? 'AB_CD'}
                    onChange={(e) => {
                      const next = activeFields.map((f, idx) =>
                        idx === safeFieldIdx
                          ? { ...f, endian: e.target.value as WordOrder }
                          : f
                      );
                      void commitFields(next);
                    }}
                    className="snx-input w-full px-2 py-1 mono rounded"
                  >
                    <option value="AB_CD">AB_CD (Big Endian)</option>
                    <option value="BA_DC">BA_DC (Byte Swap)</option>
                    <option value="DC_BA">DC_BA (Little Endian 32)</option>
                    <option value="CD_AB">CD_AB (Word Swap)</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>역할 (Color Role)</span>
                  <select
                    value={selectedField.colorRole ?? 'payload'}
                    onChange={(e) => {
                      const next = activeFields.map((f, idx) =>
                        idx === safeFieldIdx
                          ? { ...f, colorRole: e.target.value as ByteSpanColorRole }
                          : f
                      );
                      void commitFields(next);
                    }}
                    className="snx-input w-full px-2 py-1 rounded"
                  >
                    {Object.keys(ROLE_COLORS).map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>Scale (배율, 예: 0.1)</span>
                  <input
                    type="number"
                    step="any"
                    value={selectedField.scale ?? 1}
                    onChange={(e) => {
                      const next = activeFields.map((f, idx) =>
                        idx === safeFieldIdx ? { ...f, scale: Number(e.target.value) } : f
                      );
                      void commitFields(next);
                    }}
                    className="snx-input w-full px-2 py-1 mono rounded"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>단위 (Unit)</span>
                  <input
                    value={selectedField.unit ?? ''}
                    onChange={(e) => {
                      const next = activeFields.map((f, idx) =>
                        idx === safeFieldIdx
                          ? { ...f, unit: e.target.value || undefined }
                          : f
                      );
                      void commitFields(next);
                    }}
                    placeholder="°C / bar / rpm"
                    className="snx-input w-full px-2 py-1 rounded"
                  />
                </label>
                {(selectedField.type === 'hex' ||
                  selectedField.type === 'ascii' ||
                  selectedField.type === 'bitfield') && (
                  <label className="space-y-1">
                    <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>Length (Bytes)</span>
                    <input
                      type="number"
                      min={1}
                      value={selectedField.length ?? 1}
                      onChange={(e) => {
                        const next = activeFields.map((f, idx) =>
                          idx === safeFieldIdx
                            ? { ...f, length: Math.max(1, Number(e.target.value)) }
                            : f
                        );
                        void commitFields(next);
                      }}
                      className="snx-input w-full px-2 py-1 mono rounded"
                    />
                  </label>
                )}
              </div>

              {/* Bitfield 8-bit Visual Matrix */}
              {selectedField.type === 'bitfield' && (
                <div
                  className="p-2.5 rounded-lg space-y-1.5"
                  style={{
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium flex items-center gap-1.5">
                      <CheckSquare className="w-3.5 h-3.5 text-sky-400" />
                      비트플래그 마스크 (bitOffset: {selectedField.bitOffset ?? 0}, bitLength:{' '}
                      {selectedField.bitLength ?? 1})
                    </span>
                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-1 text-[10.5px]">
                        Width
                        <input
                          type="number"
                          min={1}
                          max={16}
                          value={selectedField.bitLength ?? 1}
                          onChange={(e) => {
                            const next = activeFields.map((f, idx) =>
                              idx === safeFieldIdx
                                ? { ...f, bitLength: Math.max(1, Number(e.target.value)) }
                                : f
                            );
                            void commitFields(next);
                          }}
                          className="snx-input w-12 px-1 py-0.5 mono rounded"
                        />
                      </label>
                    </div>
                  </div>
                  <div className="flex gap-1">
                    {[7, 6, 5, 4, 3, 2, 1, 0].map((bit) => {
                      const bOff = selectedField.bitOffset ?? 0;
                      const bLen = selectedField.bitLength ?? 1;
                      const active = bit >= bOff && bit < bOff + bLen;
                      return (
                        <button
                          key={bit}
                          type="button"
                          onClick={() => {
                            const next = activeFields.map((f, idx) =>
                              idx === safeFieldIdx ? { ...f, bitOffset: bit } : f
                            );
                            void commitFields(next);
                          }}
                          className={`flex-1 py-1 rounded mono text-[10.5px] border ${
                            active
                              ? 'bg-sky-500/25 border-sky-400 text-sky-300 font-semibold'
                              : 'border-white/10'
                          }`}
                          style={
                            !active
                              ? { background: 'var(--bg-panel)', color: 'var(--text-muted)' }
                              : undefined
                          }
                        >
                          b{bit}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Checksum & Modifiers Section */}
          <div
            className="p-2.5 rounded-lg space-y-2 mt-auto"
            style={{
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div className="flex items-center justify-between">
              <span className="snx-eyebrow flex items-center gap-1.5">
                <FileCode2 className="w-3.5 h-3.5 text-emerald-400" />
                체크섬 & 변형(Modified Checksum) 설정
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <label className="space-y-1">
                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>알고리즘</span>
                <select
                  value={activeChecksum?.algo ?? 'none'}
                  onChange={(e) =>
                    void handleChecksumChange({ algo: e.target.value as ExtendedChecksumAlgo })
                  }
                  className="snx-input w-full px-1.5 py-1 rounded"
                >
                  {ALGO_OPTIONS.map((a) => (
                    <option key={a.value} value={a.value}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>계산 시작 (startOffset)</span>
                <input
                  type="number"
                  min={0}
                  value={activeChecksum?.startOffset ?? 0}
                  onChange={(e) =>
                    void handleChecksumChange({ startOffset: Number(e.target.value) })
                  }
                  className="snx-input w-full px-1.5 py-1 mono rounded"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>끝 제외 (endFromEnd)</span>
                <input
                  type="number"
                  min={1}
                  value={activeChecksum?.endOffsetFromEnd ?? 1}
                  onChange={(e) =>
                    void handleChecksumChange({ endOffsetFromEnd: Number(e.target.value) })
                  }
                  className="snx-input w-full px-1.5 py-1 mono rounded"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>CS 위치 (csFromEnd)</span>
                <input
                  type="number"
                  min={1}
                  value={activeChecksum?.checksumOffsetFromEnd ?? 1}
                  onChange={(e) =>
                    void handleChecksumChange({
                      checksumOffsetFromEnd: Number(e.target.value),
                    })
                  }
                  className="snx-input w-full px-1.5 py-1 mono rounded"
                />
              </label>
            </div>

            {activeChecksum && activeChecksum.algo !== 'none' && (
              <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px]">
                <label className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(activeChecksum.modifiers?.invert)}
                    onChange={(e) =>
                      void handleChecksumChange({
                        modifiers: {
                          ...activeChecksum.modifiers,
                          invert: e.target.checked || undefined,
                        },
                      })
                    }
                  />
                  <span>Bitwise Invert (~CS)</span>
                </label>

                <label className="flex items-center gap-1">
                  <span style={{ color: 'var(--text-muted)' }}>XOR Out</span>
                  <input
                    value={
                      activeChecksum.modifiers?.xorOut !== undefined
                        ? `0x${activeChecksum.modifiers.xorOut.toString(16).toUpperCase()}`
                        : ''
                    }
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      const v = raw
                        ? raw.startsWith('0x')
                          ? parseInt(raw, 16)
                          : Number(raw)
                        : undefined;
                      void handleChecksumChange({
                        modifiers: {
                          ...activeChecksum.modifiers,
                          xorOut: Number.isFinite(v) ? v : undefined,
                        },
                      });
                    }}
                    placeholder="0xFFFF"
                    className="snx-input w-16 px-1.5 py-0.5 mono rounded"
                  />
                </label>

                <label className="flex items-center gap-1">
                  <span style={{ color: 'var(--text-muted)' }}>+Offset</span>
                  <input
                    type="number"
                    value={activeChecksum.modifiers?.addOffset ?? 0}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      void handleChecksumChange({
                        modifiers: {
                          ...activeChecksum.modifiers,
                          addOffset: v !== 0 ? v : undefined,
                        },
                      });
                    }}
                    className="snx-input w-14 px-1.5 py-0.5 mono rounded"
                  />
                </label>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
