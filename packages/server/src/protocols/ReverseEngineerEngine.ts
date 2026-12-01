import {
  bytesToHex,
  computeModifiedChecksum,
  extendedChecksumByteLength,
  hexToBytes,
  type ChecksumModifiers,
  type CStructExtractResult,
  type DeclarativeChecksumSpec,
  type DeclarativeFieldSpec,
  type DeclarativeProtocolSpec,
  type DeclarativeVariantSpec,
  type ExtendedChecksumAlgo,
  type FramingConfig,
  type ReverseEngineerByteStat,
  type ReverseEngineerChecksumMatch,
  type ReverseEngineerCluster,
  type ReverseEngineerDiffByte,
  type ReverseEngineerResponse,
} from '@serial-nexus/shared';
import { serializeDeclarativeToYaml } from './DeclarativeProtocolCompiler.js';

const BASE_ALGOS: ExtendedChecksumAlgo[] = [
  'crc16_modbus',
  'crc16_ccitt',
  'crc16_xmodem',
  'sum16_be',
  'sum16_le',
  'xor8',
  'sum8',
  'lrc',
  'crc8',
];

function computeBaselineDiff(
  baseline: Uint8Array,
  current: Uint8Array
): ReverseEngineerDiffByte[] {
  const maxLen = Math.max(baseline.length, current.length);
  const diff: ReverseEngineerDiffByte[] = [];
  for (let i = 0; i < maxLen; i++) {
    const b = i < baseline.length ? baseline[i] : 0;
    const c = i < current.length ? current[i] : 0;
    diff.push({
      offset: i,
      baseline: b,
      current: c,
      changed: i >= baseline.length || i >= current.length || b !== c,
      xorDelta: b ^ c,
      numericDelta: c - b,
    });
  }
  return diff;
}

function readNum(bytes: Uint8Array, littleEndian: boolean): number {
  if (bytes.length === 1) return bytes[0];
  return littleEndian ? bytes[0] | (bytes[1] << 8) : (bytes[0] << 8) | bytes[1];
}

function detectLengthByteOffset(samples: Uint8Array[]): number | undefined {
  if (samples.length < 2) return undefined;
  const minLen = Math.min(...samples.map((s) => s.length));
  const maxCheck = Math.min(minLen, 8);
  const uniqueLens = new Set(samples.map((s) => s.length));
  if (uniqueLens.size < 2) return undefined;

  for (let i = 0; i < maxCheck; i++) {
    const diff = samples[0].length - samples[0][i];
    if (diff >= 1 && diff <= 12 && samples.every((s) => s.length - s[i] === diff)) {
      return i;
    }
  }
  return undefined;
}

function solveChecksumsForCluster(samples: Uint8Array[]): ReverseEngineerChecksumMatch[] {
  if (samples.length === 0) return [];
  const minLen = Math.min(...samples.map((s) => s.length));
  if (minLen < 4) return [];

  const results: ReverseEngineerChecksumMatch[] = [];
  const seenKeys = new Set<string>();

  const maxStart = Math.min(3, minLen - 3);
  const csOffsets = [1, 2];

  const tryCandidate = (
    algo: ExtendedChecksumAlgo,
    startOffset: number,
    endOffsetFromEnd: number,
    checksumOffsetFromEnd: number,
    modifiers?: ChecksumModifiers,
    extraLabel = ''
  ) => {
    const csLen = extendedChecksumByteLength(algo);
    if (checksumOffsetFromEnd < csLen) return;
    if (minLen - endOffsetFromEnd <= startOffset) return;
    if (minLen - checksumOffsetFromEnd < startOffset) return;

    let matchCount = 0;
    for (const s of samples) {
      const dataEnd = s.length - endOffsetFromEnd;
      const csStart = s.length - checksumOffsetFromEnd;
      if (dataEnd <= startOffset || csStart < startOffset || csStart + csLen > s.length) {
        return;
      }
      const expected = computeModifiedChecksum(
        algo,
        s.subarray(startOffset, dataEnd),
        modifiers
      );
      const actual = s.subarray(csStart, csStart + csLen);
      let ok = true;
      for (let k = 0; k < csLen; k++) {
        if (expected[k] !== actual[k]) {
          ok = false;
          break;
        }
      }
      if (ok) matchCount++;
    }

    const confidence = matchCount / samples.length;
    if (confidence >= 0.8) {
      const modTag = modifiers ? JSON.stringify(modifiers) : '';
      const dedupeKey = `${algo}:${startOffset}:${endOffsetFromEnd}:${checksumOffsetFromEnd}:${modTag}`;
      if (seenKeys.has(dedupeKey)) return;
      seenKeys.add(dedupeKey);

      const labelParts = [
        `${algo.toUpperCase()}${extraLabel}`,
        `slice[${startOffset}..-` + `${endOffsetFromEnd}]`,
        `pos=-${checksumOffsetFromEnd}`,
      ];
      results.push({
        algo,
        startOffset,
        endOffsetFromEnd,
        checksumOffsetFromEnd,
        byteLength: csLen,
        matchCount,
        totalCount: samples.length,
        confidence,
        modifiers,
        label: labelParts.join(' · '),
      });
    }
  };

  for (const algo of BASE_ALGOS) {
    const csLen = extendedChecksumByteLength(algo);
    for (let startOffset = 0; startOffset <= maxStart; startOffset++) {
      for (const csOff of csOffsets) {
        if (csOff < csLen) continue;
        // Standard slice ending right where checksum starts
        const endOffs = [csOff];
        if (csOff === csLen + 1) endOffs.push(csLen + 1);

        for (const endOff of endOffs) {
          // 1. Standard unmodified
          tryCandidate(algo, startOffset, endOff, csOff, undefined);

          // 2. Inverted (~CS)
          tryCandidate(algo, startOffset, endOff, csOff, { invert: true }, ' (~invert)');

          // 3. Endianness flip for 2-byte algos
          if (csLen === 2) {
            const nativeLe = algo === 'crc16_modbus' || algo === 'sum16_le';
            tryCandidate(
              algo,
              startOffset,
              endOff,
              csOff,
              { littleEndian: !nativeLe },
              nativeLe ? ' (BE)' : ' (LE)'
            );
          }

          // 4. Algebraic recovery of constant xorOut or addOffset
          if (samples.length >= 2) {
            const mask = csLen === 1 ? 0xff : 0xffff;
            const nativeLe = algo === 'crc16_modbus' || algo === 'sum16_le';
            const xorDeltas = new Set<number>();
            const addDeltas = new Set<number>();
            let validSlice = true;

            for (const s of samples) {
              const dataEnd = s.length - endOff;
              const csStart = s.length - csOff;
              if (dataEnd <= startOffset || csStart < startOffset || csStart + csLen > s.length) {
                validSlice = false;
                break;
              }
              const base = readNum(
                computeModifiedChecksum(algo, s.subarray(startOffset, dataEnd)),
                nativeLe
              );
              const act = readNum(s.subarray(csStart, csStart + csLen), nativeLe);
              xorDeltas.add((base ^ act) & mask);
              addDeltas.add((act - base) & mask);
            }

            if (validSlice && xorDeltas.size === 1) {
              const xorOut = [...xorDeltas][0];
              if (xorOut !== 0 && xorOut !== mask) {
                tryCandidate(
                  algo,
                  startOffset,
                  endOff,
                  csOff,
                  { xorOut },
                  ` (^0x${xorOut.toString(16).toUpperCase()})`
                );
              }
            }
            if (validSlice && addDeltas.size === 1) {
              const addOffset = [...addDeltas][0];
              if (addOffset !== 0) {
                tryCandidate(
                  algo,
                  startOffset,
                  endOff,
                  csOff,
                  { addOffset },
                  ` (+${addOffset})`
                );
              }
            }
          }
        }
      }
    }
  }

  results.sort((a, b) => {
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    const aMod = a.modifiers ? 1 : 0;
    const bMod = b.modifiers ? 1 : 0;
    if (aMod !== bMod) return aMod - bMod;
    if (b.byteLength !== a.byteLength) return b.byteLength - a.byteLength;
    return a.startOffset - b.startOffset;
  });

  return results.slice(0, 8);
}

function buildByteStats(
  samples: Uint8Array[],
  bestCs: ReverseEngineerChecksumMatch | undefined,
  lenOffset: number | undefined,
  discOffset: number | undefined
): ReverseEngineerByteStat[] {
  const minLen = Math.min(...samples.map((s) => s.length));
  const stats: ReverseEngineerByteStat[] = [];

  const csStart = bestCs ? minLen - bestCs.checksumOffsetFromEnd : -1;
  const csEnd = bestCs ? csStart + bestCs.byteLength : -1;

  for (let i = 0; i < minLen; i++) {
    const counts = new Map<number, number>();
    let min = 255;
    let max = 0;
    for (const s of samples) {
      const b = s[i];
      counts.set(b, (counts.get(b) ?? 0) + 1);
      if (b < min) min = b;
      if (b > max) max = b;
    }

    let mostCommon = samples[0][i];
    let bestCount = 0;
    for (const [val, cnt] of counts) {
      if (cnt > bestCount) {
        bestCount = cnt;
        mostCommon = val;
      }
    }

    const changeRate =
      samples.length <= 1 ? 0 : Number(((counts.size - 1) / (samples.length - 1)).toFixed(2));

    let roleHint: ReverseEngineerByteStat['roleHint'] = 'payload';
    if (csStart >= 0 && i >= csStart && i < csEnd) {
      roleHint = 'checksum';
    } else if (lenOffset !== undefined && i === lenOffset) {
      roleHint = 'length';
    } else if (discOffset !== undefined && i === discOffset) {
      roleHint = 'cmd-or-id';
    } else if (counts.size === 1) {
      roleHint = 'const';
    }

    stats.push({
      offset: i,
      uniqueCount: counts.size,
      min,
      max,
      mostCommon,
      changeRate,
      roleHint,
    });
  }
  return stats;
}

function synthesizeFieldsFromCluster(
  samples: Uint8Array[],
  byteStats: ReverseEngineerByteStat[],
  bestCs: ReverseEngineerChecksumMatch | undefined
): DeclarativeFieldSpec[] {
  const minLen = Math.min(...samples.map((s) => s.length));
  const csStart = bestCs ? minLen - bestCs.checksumOffsetFromEnd : minLen;
  const fields: DeclarativeFieldSpec[] = [];

  let i = 0;
  let payloadIdx = 1;
  while (i < csStart) {
    const st = byteStats[i];
    if (!st) break;

    if (st.roleHint === 'const') {
      // Group consecutive leading constant bytes into one header field
      let end = i + 1;
      while (end < csStart && end < i + 4 && byteStats[end]?.roleHint === 'const') {
        end++;
      }
      const spanLen = end - i;
      fields.push({
        key: i === 0 ? 'header' : `const_${i}`,
        label: i === 0 ? 'Header' : `Const (${i})`,
        offset: i,
        type: 'hex',
        length: spanLen,
        colorRole: i === 0 ? 'header' : 'trailer',
        watchable: false,
      });
      i = end;
      continue;
    }

    if (st.roleHint === 'cmd-or-id') {
      fields.push({
        key: 'cmd',
        label: 'Command / Type',
        offset: i,
        type: 'uint8',
        colorRole: 'command',
        watchable: false,
      });
      i++;
      continue;
    }

    if (st.roleHint === 'length') {
      fields.push({
        key: 'length',
        label: 'Length',
        offset: i,
        type: 'uint8',
        colorRole: 'length',
        watchable: false,
      });
      i++;
      continue;
    }

    // Group pairs of payload bytes into uint16 by default when space allows
    if (i + 2 <= csStart && byteStats[i + 1]?.roleHint === 'payload') {
      fields.push({
        key: `payload_${payloadIdx}`,
        label: `Payload ${payloadIdx}`,
        offset: i,
        type: 'uint16',
        endian: 'AB_CD',
        colorRole: 'payload',
        watchable: true,
      });
      payloadIdx++;
      i += 2;
    } else {
      fields.push({
        key: `payload_${payloadIdx}`,
        label: `Payload ${payloadIdx}`,
        offset: i,
        type: 'uint8',
        colorRole: 'payload',
        watchable: true,
      });
      payloadIdx++;
      i++;
    }
  }

  return fields;
}

export function analyzePacketCorpus(input: {
  hexSamples: string[];
  baselineHex?: string;
  currentHex?: string;
  protocolId?: string;
  protocolName?: string;
}): ReverseEngineerResponse {
  const samples = input.hexSamples
    .map((h) => hexToBytes(h))
    .filter((b) => b.length > 0);

  const baselineDiff =
    input.baselineHex && input.currentHex
      ? computeBaselineDiff(hexToBytes(input.baselineHex), hexToBytes(input.currentHex))
      : undefined;

  if (samples.length === 0) {
    const emptySpec: DeclarativeProtocolSpec = {
      id: input.protocolId ?? 're-draft-protocol',
      name: input.protocolName ?? 'Reverse Engineered Protocol',
      version: '1.0.0',
      framing: { mode: 'silence-gap', gapMs: 50 },
      fields: [
        {
          key: 'raw_payload',
          label: 'Raw Payload',
          offset: 0,
          type: 'hex',
          length: 1,
          colorRole: 'payload',
          watchable: true,
        },
      ],
    };
    return {
      totalSamples: 0,
      clusters: [],
      draftProtocol: emptySpec,
      draftYaml: serializeDeclarativeToYaml(emptySpec),
      baselineDiff,
    };
  }

  const globalMinLen = Math.min(...samples.map((s) => s.length));
  const globalLenOffset = detectLengthByteOffset(samples);

  const uniqueGlobalLens = new Set(samples.map((s) => s.length));

  // Determine best discriminator offset across samples (e.g. CMD byte after SOF)
  let discOffset: number | undefined;
  const searchLimit = Math.min(globalMinLen - 1, 5);
  for (let i = 0; i < searchLimit; i++) {
    if (i === globalLenOffset) continue;
    const uniq = new Set(samples.map((s) => s[i]));
    const maxAllowed = Math.min(12, Math.max(2, Math.floor(samples.length * 0.75)));
    const hasRepeatsOrDiffLens = uniq.size < samples.length || uniqueGlobalLens.size >= 2;
    if (uniq.size >= 2 && uniq.size <= maxAllowed && hasRepeatsOrDiffLens) {
      discOffset = i;
      break;
    }
  }

  // Group into clusters
  const groupMap = new Map<string, Uint8Array[]>();
  for (const s of samples) {
    const key =
      discOffset !== undefined
        ? `cmd_0x${s[discOffset].toString(16).toUpperCase().padStart(2, '0')}_len_${s.length}`
        : `len_${s.length}`;
    const arr = groupMap.get(key) ?? [];
    arr.push(s);
    groupMap.set(key, arr);
  }

  const clusters: ReverseEngineerCluster[] = [];
  for (const [key, group] of groupMap) {
    const lengths = [...new Set(group.map((g) => g.length))].sort((a, b) => a - b);
    const checksumCandidates = solveChecksumsForCluster(group);
    const bestCs = checksumCandidates[0];
    const clusterLenOff = globalLenOffset ?? detectLengthByteOffset(group);
    const byteStats = buildByteStats(group, bestCs, clusterLenOff, discOffset);
    const fields = synthesizeFieldsFromCluster(group, byteStats, bestCs);

    const discValue = discOffset !== undefined ? group[0][discOffset] : undefined;
    const label =
      discValue !== undefined
        ? `CMD 0x${discValue.toString(16).toUpperCase().padStart(2, '0')} (${lengths[0]}B)`
        : `Frame ${lengths[0]}B`;

    const variant: DeclarativeVariantSpec = {
      id: key.toLowerCase(),
      label,
      role:
        discValue !== undefined && (discValue & 0x80) !== 0
          ? 'slave_res'
          : discValue !== undefined
            ? 'master_req'
            : 'async_event',
      match:
        discOffset !== undefined && discValue !== undefined
          ? { offset: discOffset, equals: discValue, exactLength: lengths.length === 1 ? lengths[0] : undefined }
          : { exactLength: lengths[0] },
      checksum: bestCs
        ? {
            algo: bestCs.algo,
            startOffset: bestCs.startOffset,
            endOffsetFromEnd: bestCs.endOffsetFromEnd,
            checksumOffsetFromEnd: bestCs.checksumOffsetFromEnd,
            modifiers: bestCs.modifiers,
          }
        : undefined,
      fields,
    };

    clusters.push({
      key,
      label,
      sampleCount: group.length,
      lengths,
      sampleHexes: group.slice(0, 6).map((g) => bytesToHex(g)),
      discriminators:
        discOffset !== undefined && discValue !== undefined
          ? [{ offset: discOffset, value: discValue }]
          : [],
      byteStats,
      checksumCandidates,
      suggestedVariant: variant,
    });
  }

  // Synthesize framing heuristic
  const leadingHeaderBytes: number[] = [];
  for (let i = 0; i < Math.min(3, globalMinLen); i++) {
    const first = samples[0][i];
    if (samples.every((s) => s[i] === first)) {
      leadingHeaderBytes.push(first);
    } else {
      break;
    }
  }

  let framing: FramingConfig = { mode: 'silence-gap', gapMs: 50 };
  if (leadingHeaderBytes.length > 0 && globalLenOffset !== undefined) {
    framing = {
      mode: 'header-length',
      headerBytes: leadingHeaderBytes,
      lengthOffset: globalLenOffset,
      lengthBytes: 1,
      totalLengthOffset: samples[0].length - samples[0][globalLenOffset],
      maxFrameSize: 256,
    };
  } else {
    const lastByte = samples[0][samples[0].length - 1];
    if ((lastByte === 0x03 || lastByte === 0x0a || lastByte === 0x0d) && samples.every((s) => s[s.length - 1] === lastByte)) {
      framing = {
        mode: 'delimiter',
        startBytes: leadingHeaderBytes.length > 0 ? leadingHeaderBytes : undefined,
        endBytes: [lastByte],
        includeDelimiters: true,
      };
    }
  }

  const primaryCs = clusters[0]?.suggestedVariant.checksum;
  const draftProtocol: DeclarativeProtocolSpec = {
    id: input.protocolId ?? 're-draft-protocol',
    name: input.protocolName ?? 'Reverse Engineered Protocol',
    version: '1.0.0',
    description: `Auto-synthesized from ${samples.length} packet sample(s) across ${clusters.length} cluster(s).`,
    framing,
    minLength: globalMinLen,
    checksum: primaryCs,
    ...(clusters.length > 1
      ? { variants: clusters.map((c) => c.suggestedVariant) }
      : { fields: clusters[0]?.suggestedVariant.fields ?? [] }),
  };

  return {
    totalSamples: samples.length,
    clusters,
    draftProtocol,
    draftYaml: serializeDeclarativeToYaml(draftProtocol),
    baselineDiff,
  };
}

function parseCNumberLiteral(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (/^0x[0-9a-fA-F]+$/i.test(trimmed)) return parseInt(trimmed, 16);
  if (/^\d+$/.test(trimmed)) return parseInt(trimmed, 10);
  return undefined;
}

function cTypeInfo(cType: string): {
  fieldType: DeclarativeFieldSpec['type'];
  byteSize: number;
} {
  const norm = cType.toLowerCase().replace(/\s+/g, ' ').trim();
  if (norm.includes('int8_t') || norm === 's8') return { fieldType: 'int8', byteSize: 1 };
  if (norm.includes('uint8_t') || norm === 'u8' || norm === 'unsigned char' || norm === 'byte')
    return { fieldType: 'uint8', byteSize: 1 };
  if (norm === 'char') return { fieldType: 'ascii', byteSize: 1 };
  if (norm.includes('int16_t') || norm === 's16' || norm === 'short')
    return { fieldType: 'int16', byteSize: 2 };
  if (norm.includes('uint16_t') || norm === 'u16' || norm === 'unsigned short')
    return { fieldType: 'uint16', byteSize: 2 };
  if (norm.includes('int32_t') || norm === 's32') return { fieldType: 'int32', byteSize: 4 };
  if (norm.includes('uint32_t') || norm === 'u32' || norm === 'unsigned int')
    return { fieldType: 'uint32', byteSize: 4 };
  if (norm === 'float') return { fieldType: 'float32', byteSize: 4 };
  return { fieldType: 'uint8', byteSize: 1 };
}

export function parseCFirmwareSnippet(
  code: string,
  protocolId = 'c-extracted-protocol',
  protocolName = 'C Firmware Extracted Protocol'
): CStructExtractResult {
  const notes: string[] = [];
  const defines = new Map<string, number>();

  // 1. Collect #define constants
  const defineRe = /^\s*#define\s+([A-Za-z_][A-Za-z0-9_]*)\s+((?:0x)?[0-9a-fA-F]+)\b/gm;
  for (const m of code.matchAll(defineRe)) {
    const val = parseCNumberLiteral(m[2]);
    if (val !== undefined) {
      defines.set(m[1], val);
    }
  }
  if (defines.size > 0) {
    notes.push(`Recognized ${defines.size} #define constant(s): ${[...defines.keys()].slice(0, 6).join(', ')}`);
  }

  // 2. Detect endianness & checksum hints from code body
  const endianHint: 'AB_CD' | 'BA_DC' =
    /<<\s*8|\(\s*\w+\s*>>\s*8\s*\).*\[.*\]|htons|ntohs/i.test(code) ? 'AB_CD' : 'BA_DC';
  let checksumHint: DeclarativeChecksumSpec | undefined;
  if (/~.*xor|xor.*~/i.test(code) || /\^\s*=.*~\s*/i.test(code)) {
    checksumHint = { algo: 'xor8', startOffset: 1, endOffsetFromEnd: 1, checksumOffsetFromEnd: 1, modifiers: { invert: true } };
    notes.push('Detected inverted XOR8 checksum hint (~xor8).');
  } else if (/crc16|0xA001/i.test(code)) {
    checksumHint = { algo: 'crc16_modbus', startOffset: 0, endOffsetFromEnd: 2, checksumOffsetFromEnd: 2 };
    notes.push('Detected CRC-16/Modbus (0xA001) checksum hint.');
  } else if (/0x1021|ccitt/i.test(code)) {
    checksumHint = { algo: 'crc16_ccitt', startOffset: 0, endOffsetFromEnd: 2, checksumOffsetFromEnd: 2 };
    notes.push('Detected CRC-16/CCITT (0x1021) checksum hint.');
  } else if (/xor|csum\s*\^=/i.test(code)) {
    checksumHint = { algo: 'xor8', startOffset: 0, endOffsetFromEnd: 1, checksumOffsetFromEnd: 1 };
    notes.push('Detected XOR8 checksum hint.');
  } else if (/lrc/i.test(code)) {
    checksumHint = { algo: 'lrc', startOffset: 0, endOffsetFromEnd: 1, checksumOffsetFromEnd: 1 };
  }

  // 3. Parse packed struct declarations
  const structRe = /(?:typedef\s+)?struct(?:\s+__attribute__\s*\(\([^)]*\)\))?(?:\s+[A-Za-z_][A-Za-z0-9_]*)?\s*\{([\s\S]*?)\}\s*(?:__attribute__\s*\(\([^)]*\)\))?\s*([A-Za-z_][A-Za-z0-9_]*)?\s*;/gm;
  const structFields: DeclarativeFieldSpec[] = [];
  let structFound = false;

  for (const sm of code.matchAll(structRe)) {
    structFound = true;
    const structName = sm[2];
    if (structName) notes.push(`Parsed C struct \`${structName}\`.`);

    const body = sm[1]
      .replace(/\/\/.*$/gm, '')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    const stmts = body.split(';').map((s) => s.trim()).filter(Boolean);

    let offset = 0;
    let bitCursor = 0;
    let activeBitContainerSize = 0;

    for (const stmt of stmts) {
      // e.g., uint8_t fault : 1
      const bitMatch = stmt.match(
        /^(uint8_t|uint16_t|uint32_t|int8_t|int16_t|int32_t|unsigned\s+char|unsigned\s+short|unsigned\s+int)\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(\d+)$/
      );
      if (bitMatch) {
        const { byteSize } = cTypeInfo(bitMatch[1]);
        const name = bitMatch[2];
        const bits = parseInt(bitMatch[3], 10);
        if (activeBitContainerSize === 0 || bitCursor + bits > activeBitContainerSize * 8) {
          if (activeBitContainerSize > 0) {
            offset += activeBitContainerSize;
          }
          activeBitContainerSize = byteSize;
          bitCursor = 0;
        }
        structFields.push({
          key: name.toLowerCase(),
          label: name.replace(/_/g, ' '),
          offset,
          type: 'bitfield',
          length: activeBitContainerSize,
          bitOffset: bitCursor,
          bitLength: bits,
          colorRole: 'payload',
          watchable: true,
        });
        bitCursor += bits;
        if (bitCursor >= activeBitContainerSize * 8) {
          offset += activeBitContainerSize;
          activeBitContainerSize = 0;
          bitCursor = 0;
        }
        continue;
      }

      if (activeBitContainerSize > 0) {
        offset += activeBitContainerSize;
        activeBitContainerSize = 0;
        bitCursor = 0;
      }

      // Standard member or array: uint16_t temp_x10 or char tag[4]
      const memMatch = stmt.match(
        /^([A-Za-z_][A-Za-z0-9_\s]*?)\s+([A-Za-z_][A-Za-z0-9_]*)(?:\[(\d+)\])?$/
      );
      if (!memMatch) continue;
      const [, rawType, name, arrLenRaw] = memMatch;
      const { fieldType, byteSize } = cTypeInfo(rawType);
      const count = arrLenRaw ? parseInt(arrLenRaw, 10) : 1;
      const totalBytes = byteSize * count;

      const lower = name.toLowerCase();
      const isHeader = /^(stx|sof|hdr|header|magic|sync)/.test(lower);
      const isCmd = /^(cmd|opcode|func|type|msg_id)/.test(lower);
      const isLen = /^(len|length|size|dlc)/.test(lower);
      const isAddr = /^(addr|id|node|slave|unit)/.test(lower);
      const isCs = /^(crc|csum|checksum|xor|lrc)/.test(lower);

      if (isCs) {
        notes.push(`Skipped trailing checksum struct member \`${name}\` at offset ${offset} (mapped to checksum validator).`);
        offset += totalBytes;
        continue;
      }

      const scaleMatch = name.match(/_x(10|100|1000)$/i);
      const scale = scaleMatch ? 1 / parseInt(scaleMatch[1], 10) : 1;

      structFields.push({
        key: lower,
        label: name.replace(/_/g, ' '),
        offset,
        type: count > 1 && fieldType === 'uint8' ? 'hex' : fieldType,
        length: count > 1 || fieldType === 'ascii' ? totalBytes : undefined,
        endian: byteSize >= 2 ? endianHint : undefined,
        scale,
        colorRole: isHeader
          ? 'header'
          : isCmd
            ? 'command'
            : isLen
              ? 'length'
              : isAddr
                ? 'address'
                : 'payload',
        watchable: !isHeader && !isCmd && !isLen && !isAddr,
      });
      offset += totalBytes;
    }

    if (activeBitContainerSize > 0) {
      offset += activeBitContainerSize;
    }
    break;
  }

  // 4. Fallback/Augment: imperative buffer writes e.g. tx_buf[0] = 0xAA;
  if (!structFound || structFields.length === 0) {
    const assignRe = /([A-Za-z_][A-Za-z0-9_]*)\s*\[\s*(\d+)\s*\]\s*=\s*([^;]+);/gm;
    const byOffset = new Map<number, { rhs: string }>();
    for (const m of code.matchAll(assignRe)) {
      const idx = parseInt(m[2], 10);
      if (!byOffset.has(idx)) {
        byOffset.set(idx, { rhs: m[3].trim() });
      }
    }
    const sortedOffsets = [...byOffset.keys()].sort((a, b) => a - b);
    for (const idx of sortedOffsets) {
      const rhs = byOffset.get(idx)!.rhs;
      const literalVal = parseCNumberLiteral(rhs) ?? defines.get(rhs);
      const cleanName = rhs
        .replace(/[^A-Za-z0-9_]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .toLowerCase();
      const key = cleanName && !/^\d+$/.test(cleanName) ? cleanName : `byte_${idx}`;
      const isCmd = /cmd|func|op/.test(key);
      const isLen = /len|size/.test(key);
      structFields.push({
        key: `${key}_${idx}`,
        label: literalVal !== undefined ? `Const 0x${literalVal.toString(16).toUpperCase()}` : rhs,
        offset: idx,
        type: 'uint8',
        colorRole: idx === 0 ? 'header' : isCmd ? 'command' : isLen ? 'length' : 'payload',
        watchable: literalVal === undefined && !isCmd && !isLen,
      });
    }
    if (sortedOffsets.length > 0) {
      notes.push(`Extracted ${sortedOffsets.length} buffer byte assignment(s) from C packing statements.`);
    }
  }

  if (structFields.length === 0) {
    notes.push('No explicit packed struct or buf[i] assignments detected; generated starter frame.');
    structFields.push({
      key: 'payload_0',
      label: 'Payload 0',
      offset: 0,
      type: 'hex',
      length: 4,
      colorRole: 'payload',
      watchable: true,
    });
  }

  const firstConst = [...defines.entries()].find(([k]) => /stx|sof|head/i.test(k));
  const framing: FramingConfig = firstConst
    ? {
        mode: 'header-length',
        headerBytes: [firstConst[1]],
        lengthOffset: Math.max(1, structFields.find((f) => f.colorRole === 'length')?.offset ?? 2),
        lengthBytes: 1,
        totalLengthOffset: 4,
        maxFrameSize: 256,
      }
    : { mode: 'silence-gap', gapMs: 50 };

  const draftProtocol: DeclarativeProtocolSpec = {
    id: protocolId,
    name: protocolName,
    version: '1.0.0',
    description: notes[0] ?? 'Extracted from C firmware source snippet.',
    framing,
    minLength: Math.max(1, structFields.reduce((acc, f) => Math.max(acc, f.offset + (f.length ?? 1)), 1)),
    checksum: checksumHint,
    fields: structFields,
  };

  return {
    protocolName,
    notes,
    draftProtocol,
    draftYaml: serializeDeclarativeToYaml(draftProtocol),
  };
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function generateProtocolSpecDocument(
  spec: DeclarativeProtocolSpec,
  format: 'markdown' | 'csv'
): { filename: string; mimeType: string; content: string } {
  const safeId = spec.id.replace(/[^a-zA-Z0-9_-]/g, '_');

  if (format === 'csv') {
    const headers = [
      'Variant ID',
      'Variant Label',
      'Offset',
      'Length (B)',
      'Field Key',
      'Label',
      'Type',
      'Endian',
      'Bit Offset',
      'Bit Length',
      'Scale',
      'Offset Value',
      'Unit',
      'Role',
      'Enum Map',
    ];
    const rows: string[][] = [headers];

    const pushFields = (
      variantId: string,
      variantLabel: string,
      fields: DeclarativeFieldSpec[]
    ) => {
      for (const f of fields) {
        const defaultLen =
          f.length ??
          (f.type === 'uint32' || f.type === 'int32' || f.type === 'float32'
            ? 4
            : f.type === 'uint16' || f.type === 'int16' || f.type === 'bitfield'
              ? 2
              : 1);
        rows.push([
          variantId,
          variantLabel,
          String(f.offset),
          String(defaultLen),
          f.key,
          f.label,
          f.type,
          f.endian ?? '',
          f.bitOffset !== undefined ? String(f.bitOffset) : '',
          f.bitLength !== undefined ? String(f.bitLength) : '',
          f.scale !== undefined ? String(f.scale) : '1',
          f.offsetValue !== undefined ? String(f.offsetValue) : '0',
          f.unit ?? '',
          f.colorRole ?? 'payload',
          f.enumMap ? JSON.stringify(f.enumMap) : '',
        ]);
      }
    };

    if (spec.variants && spec.variants.length > 0) {
      for (const v of spec.variants) {
        pushFields(v.id, v.label ?? v.id, v.fields);
      }
    } else if (spec.fields) {
      pushFields('default', 'Default Frame', spec.fields);
    }

    const csvBody = rows.map((r) => r.map(escapeCsvCell).join(',')).join('\r\n');
    return {
      filename: `${safeId}-protocol-spec.csv`,
      mimeType: 'text/csv; charset=utf-8',
      content: '\uFEFF' + csvBody,
    };
  }

  // Markdown format
  const lines: string[] = [];
  lines.push(`# ${spec.name} (\`${spec.id}\`) v${spec.version ?? '1.0.0'}`);
  lines.push('');
  if (spec.description) {
    lines.push(spec.description);
    lines.push('');
  }

  lines.push('## 1. Framing & Checksum');
  lines.push('');
  lines.push(`- **Framing Mode**: \`${spec.framing.mode}\``);
  if (spec.framing.mode === 'header-length') {
    lines.push(
      `- **Header Bytes**: \`${spec.framing.headerBytes.map((b) => '0x' + b.toString(16).toUpperCase().padStart(2, '0')).join(' ')}\``
    );
    lines.push(
      `- **Length Offset / Width**: offset \`${spec.framing.lengthOffset}\`, width \`${spec.framing.lengthBytes}B\`, totalLengthOffset \`${spec.framing.totalLengthOffset}\``
    );
  } else if (spec.framing.mode === 'delimiter') {
    lines.push(
      `- **End Delimiters**: \`${spec.framing.endBytes.map((b) => '0x' + b.toString(16).toUpperCase().padStart(2, '0')).join(' ')}\``
    );
  }
  lines.push(`- **Minimum Length**: ${spec.minLength ?? 1} bytes`);

  const formatChecksum = (cs?: DeclarativeChecksumSpec) => {
    if (!cs || cs.algo === 'none') return 'None';
    const modParts: string[] = [];
    if (cs.modifiers?.invert) modParts.push('invert (~)');
    if (cs.modifiers?.xorOut) modParts.push(`xorOut=0x${cs.modifiers.xorOut.toString(16).toUpperCase()}`);
    if (cs.modifiers?.addOffset) modParts.push(`addOffset=${cs.modifiers.addOffset}`);
    if (typeof cs.modifiers?.littleEndian === 'boolean')
      modParts.push(cs.modifiers.littleEndian ? 'LE' : 'BE');
    return `\`${cs.algo}\` (slice \`[${cs.startOffset ?? 0}..-${cs.endOffsetFromEnd ?? 1}]\`, pos \`-${cs.checksumOffsetFromEnd ?? 1}\`${modParts.length ? `, modifiers: ${modParts.join(', ')}` : ''})`;
  };

  lines.push(`- **Default Checksum**: ${formatChecksum(spec.checksum)}`);
  lines.push('');

  const renderFieldTable = (fields: DeclarativeFieldSpec[]) => {
    lines.push('| Offset | Len | Key | Label | Type | Scale / Bit / Enum | Unit | Role |');
    lines.push('|---:|---:|---|---|---|---|---|---|');
    for (const f of fields) {
      const len =
        f.length ??
        (f.type === 'uint32' || f.type === 'int32' || f.type === 'float32'
          ? 4
          : f.type === 'uint16' || f.type === 'int16' || f.type === 'bitfield'
            ? 2
            : 1);
      const extras: string[] = [];
      if (f.scale !== undefined && f.scale !== 1) extras.push(`x${f.scale}`);
      if (f.offsetValue !== undefined && f.offsetValue !== 0) extras.push(`+${f.offsetValue}`);
      if (f.type === 'bitfield') extras.push(`bits[${f.bitOffset ?? 0}..${(f.bitOffset ?? 0) + (f.bitLength ?? 1) - 1}]`);
      if (f.enumMap) extras.push(Object.entries(f.enumMap).map(([k, v]) => `${k}=${v}`).join(', '));
      lines.push(
        `| ${f.offset} | ${len} | \`${f.key}\` | ${f.label} | \`${f.type}\`${f.endian ? ` (${f.endian})` : ''} | ${extras.join(' · ') || '-'} | ${f.unit ?? '-'} | \`${f.colorRole ?? 'payload'}\` |`
      );
    }
    lines.push('');
  };

  if (spec.variants && spec.variants.length > 0) {
    lines.push('## 2. Frame Variants');
    lines.push('');
    for (const v of spec.variants) {
      lines.push(`### ${v.label ?? v.id} (\`${v.id}\`)`);
      lines.push('');
      lines.push(`- **Match Rule**: \`${JSON.stringify(v.match)}\``);
      if (v.role) lines.push(`- **Packet Role**: \`${v.role}\``);
      if (v.checksum) lines.push(`- **Variant Checksum**: ${formatChecksum(v.checksum)}`);
      lines.push('');
      renderFieldTable(v.fields);
    }
  } else if (spec.fields) {
    lines.push('## 2. Byte Field Layout');
    lines.push('');
    renderFieldTable(spec.fields);
  }

  return {
    filename: `${safeId}-protocol-spec.md`,
    mimeType: 'text/markdown; charset=utf-8',
    content: lines.join('\n'),
  };
}
