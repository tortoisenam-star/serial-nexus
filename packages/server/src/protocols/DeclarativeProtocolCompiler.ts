import YAML from 'yaml';
import { z } from 'zod';
import {
  bytesToHex,
  computeModifiedChecksum,
  extendedChecksumByteLength,
  readNumericValue,
  type ByteSpan,
  type ChecksumModifiers,
  type DeclarativeProtocolSpec as SharedDeclarativeProtocolSpec,
  type DecodedField,
  type DecodedPacket,
  type ExtendedChecksumAlgo,
  type FramingConfig,
  type NumericDataType,
  type PacketRole,
  type ProtocolPlugin,
  type WordOrder,
} from '@serial-nexus/shared';

const ChecksumModifiersSchema = z
  .object({
    invert: z.boolean().optional(),
    xorOut: z.number().int().min(0).max(0xffff).optional(),
    addOffset: z.number().int().min(-65535).max(65535).optional(),
    littleEndian: z.boolean().optional(),
    customPoly: z.number().int().min(0).max(0xffff).optional(),
    customInit: z.number().int().min(0).max(0xffff).optional(),
  })
  .optional();

const ChecksumSchema = z.object({
  algo: z.enum([
    'none',
    'crc16_modbus',
    'crc16_ccitt',
    'crc16_xmodem',
    'crc16_custom',
    'crc8',
    'lrc',
    'xor8',
    'sum8',
    'twos_complement_8',
    'sum16_be',
    'sum16_le',
  ]),
  startOffset: z.number().int().min(0).optional().default(0),
  endOffsetFromEnd: z.number().int().min(1).optional(),
  checksumOffsetFromEnd: z.number().int().min(1).optional(),
  modifiers: ChecksumModifiersSchema,
});

const FieldSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  offset: z.number().int().min(0),
  type: z.enum([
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
  ]),
  length: z.number().int().min(1).optional(),
  endian: z.enum(['AB_CD', 'CD_AB', 'BA_DC', 'DC_BA']).optional().default('AB_CD'),
  bitOffset: z.number().int().min(0).max(31).optional(),
  bitLength: z.number().int().min(1).max(32).optional(),
  scale: z.number().optional().default(1),
  offsetValue: z.number().optional().default(0),
  unit: z.string().optional(),
  enumMap: z.record(z.string()).optional(),
  colorRole: z
    .enum(['header', 'address', 'command', 'length', 'payload', 'checksum', 'trailer', 'error'])
    .optional()
    .default('payload'),
  watchable: z.boolean().optional().default(true),
});

const VariantMatchSchema = z.object({
  offset: z.number().int().min(0).optional(),
  equals: z.union([z.number().int(), z.array(z.number().int())]).optional(),
  mask: z.number().int().optional(),
  minLength: z.number().int().min(1).optional(),
  maxLength: z.number().int().min(1).optional(),
  exactLength: z.number().int().min(1).optional(),
});

const VariantSchema = z.object({
  id: z.string().min(1),
  label: z.string().optional(),
  role: z.enum(['master_req', 'slave_res', 'async_event', 'raw']).optional(),
  minLength: z.number().int().min(1).optional(),
  match: VariantMatchSchema,
  checksum: ChecksumSchema.optional(),
  fields: z.array(FieldSchema).min(1),
  summaryTemplate: z.string().optional(),
});

const DeclarativeSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    version: z.string().optional().default('1.0.0'),
    description: z.string().optional(),
    framing: z.discriminatedUnion('mode', [
      z.object({ mode: z.literal('silence-gap'), gapMs: z.number().optional() }),
      z.object({ mode: z.literal('modbus-rtu'), gapMs: z.number().optional() }),
      z.object({
        mode: z.literal('delimiter'),
        startBytes: z.array(z.number().int()).optional(),
        endBytes: z.array(z.number().int()),
        includeDelimiters: z.boolean().optional(),
      }),
      z.object({
        mode: z.literal('header-length'),
        headerBytes: z.array(z.number().int()),
        lengthOffset: z.number().int(),
        lengthBytes: z.union([z.literal(1), z.literal(2)]),
        lengthEndian: z.enum(['be', 'le']).optional(),
        totalLengthOffset: z.number().int(),
        maxFrameSize: z.number().int().optional(),
      }),
    ]),
    minLength: z.number().int().min(1).optional().default(1),
    headerHex: z.string().optional(),
    checksum: ChecksumSchema.optional(),
    roleMatch: z
      .object({
        offset: z.number().int().min(0),
        mask: z.number().int().optional(),
        masterValues: z.array(z.number().int()).optional(),
        slaveValues: z.array(z.number().int()).optional(),
      })
      .optional(),
    fields: z.array(FieldSchema).optional(),
    variants: z.array(VariantSchema).optional(),
    summaryTemplate: z.string().optional(),
  })
  .refine(
    (s) => (s.fields && s.fields.length > 0) || (s.variants && s.variants.length > 0),
    { message: 'Declarative protocol requires either top-level `fields` or at least one entry in `variants`.' }
  );

export type DeclarativeProtocolSpec = z.infer<typeof DeclarativeSchema>;

function byteSizeForType(type: z.infer<typeof FieldSchema>['type'], length?: number): number {
  if (length) return length;
  switch (type) {
    case 'uint8':
    case 'int8':
      return 1;
    case 'uint16':
    case 'int16':
    case 'bitfield':
      return 2;
    case 'uint32':
    case 'int32':
    case 'float32':
      return 4;
    case 'hex':
    case 'ascii':
      return 1;
  }
}

function matchesVariant(raw: Uint8Array, variant: z.infer<typeof VariantSchema>): boolean {
  const m = variant.match;
  if (m.exactLength !== undefined && raw.length !== m.exactLength) return false;
  if (m.minLength !== undefined && raw.length < m.minLength) return false;
  if (m.maxLength !== undefined && raw.length > m.maxLength) return false;
  if (m.offset !== undefined) {
    if (m.offset >= raw.length) return false;
    const masked = raw[m.offset] & (m.mask ?? 0xff);
    if (m.equals !== undefined) {
      const targets = Array.isArray(m.equals) ? m.equals : [m.equals];
      if (!targets.includes(masked)) return false;
    }
  }
  return true;
}

export function parseDeclarativeYamlOrJson(
  sourceText: string,
  format: 'yaml' | 'json'
): SharedDeclarativeProtocolSpec {
  const rawObj = format === 'yaml' ? YAML.parse(sourceText) : JSON.parse(sourceText);
  return DeclarativeSchema.parse(rawObj) as unknown as SharedDeclarativeProtocolSpec;
}

export function serializeDeclarativeToYaml(spec: SharedDeclarativeProtocolSpec): string {
  // Strip undefined properties cleanly before YAML serialization
  const cleaned = JSON.parse(JSON.stringify(spec));
  return YAML.stringify(cleaned, { lineWidth: 100 });
}

export function compileDeclarativeProtocol(
  sourceText: string,
  format: 'yaml' | 'json'
): ProtocolPlugin {
  const rawObj = format === 'yaml' ? YAML.parse(sourceText) : JSON.parse(sourceText);
  const spec = DeclarativeSchema.parse(rawObj);

  const framing: FramingConfig = spec.framing;

  return {
    id: spec.id,
    name: spec.name,
    version: spec.version,
    description: spec.description,
    framing,

    decode(raw): DecodedPacket {
      const matchedVariant = spec.variants?.find((v) => matchesVariant(raw, v));
      const effectiveMinLen = matchedVariant?.minLength ?? spec.minLength;

      if (raw.length < effectiveMinLen) {
        return {
          protocolId: spec.id,
          protocolName: spec.name,
          valid: false,
          role: 'raw',
          summary: `${spec.name}: frame too short (${raw.length} < ${effectiveMinLen})`,
          spans: [
            {
              fieldKey: 'raw',
              label: 'Short Frame',
              startByte: 0,
              endByte: raw.length,
              colorRole: 'error',
              rawHex: bytesToHex(raw),
              displayValue: bytesToHex(raw),
            },
          ],
          fields: [],
          errorReason: `Expected >= ${effectiveMinLen} bytes`,
        };
      }

      const activeFields = matchedVariant?.fields ?? spec.fields ?? [];
      if (activeFields.length === 0) {
        return {
          protocolId: spec.id,
          protocolName: spec.name,
          valid: false,
          role: 'raw',
          summary: `${spec.name}: unmatched frame variant (${raw.length} B)`,
          spans: [
            {
              fieldKey: 'unmatched',
              label: 'Unmatched Variant',
              startByte: 0,
              endByte: raw.length,
              colorRole: 'error',
              rawHex: bytesToHex(raw),
              displayValue: bytesToHex(raw),
            },
          ],
          fields: [],
          errorReason: 'No variant condition matched this frame',
        };
      }

      let checksumValid: boolean | undefined;
      let expectedHex: string | undefined;
      let actualHex: string | undefined;

      const spans: ByteSpan[] = [];
      const fields: DecodedField[] = [];

      const activeChecksum = matchedVariant?.checksum ?? spec.checksum;
      if (activeChecksum && activeChecksum.algo !== 'none') {
        const algo = activeChecksum.algo as ExtendedChecksumAlgo;
        const csLen = extendedChecksumByteLength(algo);
        const csOffsetFromEnd = activeChecksum.checksumOffsetFromEnd ?? csLen;
        const endOffsetFromEnd = activeChecksum.endOffsetFromEnd ?? csOffsetFromEnd;
        const csStart = raw.length - csOffsetFromEnd;
        const csEnd = csStart + csLen;
        const dataEnd = raw.length - endOffsetFromEnd;

        if (
          csStart >= activeChecksum.startOffset &&
          csEnd <= raw.length &&
          dataEnd >= activeChecksum.startOffset
        ) {
          const expected = computeModifiedChecksum(
            algo,
            raw.subarray(activeChecksum.startOffset, dataEnd),
            activeChecksum.modifiers as ChecksumModifiers | undefined
          );
          const actual = raw.subarray(csStart, csEnd);
          expectedHex = bytesToHex(expected);
          actualHex = bytesToHex(actual);
          checksumValid = expectedHex === actualHex;

          const modSuffix = activeChecksum.modifiers?.invert
            ? ' ~inv'
            : activeChecksum.modifiers?.xorOut
              ? ` ^0x${activeChecksum.modifiers.xorOut.toString(16).toUpperCase()}`
              : '';
          spans.push({
            fieldKey: '__checksum',
            label: `Checksum (${algo}${modSuffix})`,
            startByte: csStart,
            endByte: csEnd,
            colorRole: checksumValid ? 'checksum' : 'error',
            rawHex: actualHex,
            displayValue: checksumValid
              ? `${actualHex} (OK)`
              : `${actualHex} (ERR exp ${expectedHex})`,
          });
        }
      }

      const valueMap: Record<string, string | number> = {};

      for (const f of activeFields) {
        const len = byteSizeForType(f.type, f.length);
        if (f.offset + len > raw.length) continue;

        let rawVal: number | string = 0;
        let scaledVal: number | string = 0;
        let enumLabel: string | undefined;

        if (f.type === 'hex') {
          rawVal = bytesToHex(raw.subarray(f.offset, f.offset + len));
          scaledVal = rawVal;
        } else if (f.type === 'ascii') {
          rawVal = Buffer.from(raw.subarray(f.offset, f.offset + len)).toString('ascii');
          scaledVal = rawVal;
        } else if (f.type === 'bitfield') {
          const numType: NumericDataType = len === 1 ? 'uint8' : len === 4 ? 'uint32' : 'uint16';
          const container = readNumericValue(raw, f.offset, numType, f.endian as WordOrder);
          const bitOffset = f.bitOffset ?? 0;
          const bitLen = f.bitLength ?? 1;
          const mask = bitLen >= 32 ? 0xffffffff : (1 << bitLen) - 1;
          rawVal = (container >>> bitOffset) & mask;
          scaledVal = Number((rawVal * f.scale + f.offsetValue).toFixed(4));
        } else {
          rawVal = readNumericValue(
            raw,
            f.offset,
            f.type as NumericDataType,
            f.endian as WordOrder
          );
          scaledVal =
            f.scale === 1 && f.offsetValue === 0
              ? rawVal
              : Number((rawVal * f.scale + f.offsetValue).toFixed(4));
        }

        if (f.enumMap) {
          enumLabel = f.enumMap[String(rawVal)];
        }

        valueMap[f.key] = enumLabel ?? scaledVal;

        const display =
          enumLabel !== undefined
            ? `${enumLabel} (${rawVal})`
            : f.unit
              ? `${scaledVal} ${f.unit}`
              : `${scaledVal}`;

        spans.push({
          fieldKey: f.key,
          label: f.label,
          startByte: f.offset,
          endByte: f.offset + len,
          colorRole: f.colorRole,
          rawHex: bytesToHex(raw.subarray(f.offset, f.offset + len)),
          displayValue: display,
        });

        fields.push({
          key: `proto:${spec.id}:${f.key}`,
          label: f.label,
          rawValue: rawVal,
          scaledValue: scaledVal,
          unit: f.unit,
          dataType: f.type,
          byteSpan: [f.offset, f.offset + len],
          enumLabel,
          watchable: f.watchable,
        });
      }

      spans.sort((a, b) => a.startByte - b.startByte);

      let role: PacketRole = matchedVariant?.role ?? 'async_event';
      if (!matchedVariant?.role && spec.roleMatch && spec.roleMatch.offset < raw.length) {
        const b = raw[spec.roleMatch.offset] & (spec.roleMatch.mask ?? 0xff);
        if (spec.roleMatch.masterValues?.includes(b)) role = 'master_req';
        else if (spec.roleMatch.slaveValues?.includes(b)) role = 'slave_res';
      }

      const variantTag = matchedVariant?.label ?? matchedVariant?.id;
      const summaryTemplate = matchedVariant?.summaryTemplate ?? spec.summaryTemplate;
      let summary = variantTag ? `${spec.name} [${variantTag}]` : `${spec.name}`;
      if (summaryTemplate) {
        summary = summaryTemplate.replace(/\{([A-Za-z0-9_.-]+)\}/g, (_, k) =>
          valueMap[k] !== undefined ? String(valueMap[k]) : '?'
        );
      } else {
        const preview = fields
          .filter((fld) => fld.watchable)
          .slice(0, 4)
          .map((fld) => `${fld.label}=${fld.enumLabel ?? fld.scaledValue}${fld.unit ? fld.unit : ''}`)
          .join(', ');
        if (preview) summary = `${summary}: ${preview}`;
      }

      const valid = checksumValid !== false;
      return {
        protocolId: spec.id,
        protocolName: spec.name,
        valid,
        checksumValid,
        expectedChecksumHex: expectedHex,
        actualChecksumHex: actualHex,
        role,
        summary,
        spans,
        fields,
        errorReason: valid
          ? undefined
          : `Checksum mismatch (actual ${actualHex}, expected ${expectedHex})`,
      };
    },
  };
}
