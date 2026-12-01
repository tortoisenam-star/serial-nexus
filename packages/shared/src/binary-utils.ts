import type {
  ChecksumAlgo,
  ChecksumModifiers,
  ExtendedChecksumAlgo,
  NumericDataType,
  WordOrder,
} from './types.js';

export function bytesToHex(bytes: Uint8Array, separator = ' '): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i++) {
    parts.push(bytes[i].toString(16).toUpperCase().padStart(2, '0'));
  }
  return parts.join(separator);
}

export function hexToBytes(hex: string): Uint8Array {
  const cleaned = hex
    .replace(/0x/gi, ' ')
    .replace(/[^0-9a-fA-F]/g, ' ')
    .trim();
  if (!cleaned) return new Uint8Array(0);

  const tokens = cleaned.split(/\s+/);
  const out: number[] = [];
  for (const tok of tokens) {
    if (tok.length <= 2) {
      out.push(parseInt(tok, 16) & 0xff);
    } else {
      for (let i = 0; i < tok.length; i += 2) {
        const pair = tok.slice(i, i + 2);
        out.push(parseInt(pair.padEnd(2, '0'), 16) & 0xff);
      }
    }
  }
  return new Uint8Array(out);
}

export function bytesToAsciiPrintable(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b >= 0x20 && b <= 0x7e) {
      out += String.fromCharCode(b);
    } else if (b === 0x0d) {
      out += '\\r';
    } else if (b === 0x0a) {
      out += '\\n';
    } else if (b === 0x09) {
      out += '\\t';
    } else {
      out += '.';
    }
  }
  return out;
}

export function crc16Modbus(data: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i];
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x0001) !== 0) {
        crc = (crc >>> 1) ^ 0xa001;
      } else {
        crc = crc >>> 1;
      }
    }
  }
  return crc & 0xffff;
}

export function crc16Ccitt(data: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc & 0xffff;
}

export function crc16Xmodem(data: Uint8Array): number {
  let crc = 0x0000;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc & 0xffff;
}

export function crc8(data: Uint8Array, poly = 0x07, init = 0x00): number {
  let crc = init & 0xff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i];
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x80) !== 0) {
        crc = ((crc << 1) ^ poly) & 0xff;
      } else {
        crc = (crc << 1) & 0xff;
      }
    }
  }
  return crc;
}

export function lrc8(data: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    sum = (sum + data[i]) & 0xff;
  }
  return ((~sum + 1) & 0xff) >>> 0;
}

export function xor8(data: Uint8Array): number {
  let x = 0;
  for (let i = 0; i < data.length; i++) {
    x ^= data[i];
  }
  return x & 0xff;
}

export function sum8(data: Uint8Array): number {
  let s = 0;
  for (let i = 0; i < data.length; i++) {
    s = (s + data[i]) & 0xff;
  }
  return s;
}

export function sum16(data: Uint8Array): number {
  let s = 0;
  for (let i = 0; i < data.length; i++) {
    s = (s + data[i]) & 0xffff;
  }
  return s;
}

export function computeChecksum(algo: ChecksumAlgo, data: Uint8Array): Uint8Array {
  switch (algo) {
    case 'none':
      return new Uint8Array(0);
    case 'crc16_modbus': {
      const c = crc16Modbus(data);
      return new Uint8Array([c & 0xff, (c >>> 8) & 0xff]); // Little-endian wire order
    }
    case 'crc16_ccitt': {
      const c = crc16Ccitt(data);
      return new Uint8Array([(c >>> 8) & 0xff, c & 0xff]); // Big-endian
    }
    case 'crc16_xmodem': {
      const c = crc16Xmodem(data);
      return new Uint8Array([(c >>> 8) & 0xff, c & 0xff]);
    }
    case 'crc8':
      return new Uint8Array([crc8(data)]);
    case 'lrc':
    case 'twos_complement_8':
      return new Uint8Array([lrc8(data)]);
    case 'xor8':
      return new Uint8Array([xor8(data)]);
    case 'sum8':
      return new Uint8Array([sum8(data)]);
    case 'sum16_be': {
      const s = sum16(data);
      return new Uint8Array([(s >>> 8) & 0xff, s & 0xff]);
    }
    case 'sum16_le': {
      const s = sum16(data);
      return new Uint8Array([s & 0xff, (s >>> 8) & 0xff]);
    }
  }
}

export function appendChecksum(algo: ChecksumAlgo, data: Uint8Array): Uint8Array {
  const cs = computeChecksum(algo, data);
  if (cs.length === 0) return data;
  const out = new Uint8Array(data.length + cs.length);
  out.set(data, 0);
  out.set(cs, data.length);
  return out;
}

export function crc16Custom(
  data: Uint8Array,
  poly = 0xa001,
  init = 0xffff,
  xorOut = 0x0000,
  reflected = true
): number {
  let crc = init & 0xffff;
  for (let i = 0; i < data.length; i++) {
    if (reflected) {
      crc ^= data[i];
      for (let bit = 0; bit < 8; bit++) {
        if ((crc & 1) !== 0) {
          crc = (crc >>> 1) ^ (poly & 0xffff);
        } else {
          crc >>>= 1;
        }
      }
    } else {
      crc ^= (data[i] << 8) & 0xffff;
      for (let bit = 0; bit < 8; bit++) {
        if ((crc & 0x8000) !== 0) {
          crc = ((crc << 1) ^ (poly & 0xffff)) & 0xffff;
        } else {
          crc = (crc << 1) & 0xffff;
        }
      }
    }
  }
  return (crc ^ (xorOut & 0xffff)) & 0xffff;
}

export function computeModifiedChecksum(
  algo: ExtendedChecksumAlgo,
  data: Uint8Array,
  modifiers?: ChecksumModifiers
): Uint8Array {
  if (algo === 'crc16_custom') {
    const c = crc16Custom(
      data,
      modifiers?.customPoly ?? 0xa001,
      modifiers?.customInit ?? 0xffff,
      modifiers?.xorOut ?? 0x0000
    );
    const inverted = modifiers?.invert ? ~c & 0xffff : c;
    const adjusted =
      typeof modifiers?.addOffset === 'number'
        ? (inverted + modifiers.addOffset) & 0xffff
        : inverted;
    return modifiers?.littleEndian !== false
      ? new Uint8Array([adjusted & 0xff, (adjusted >>> 8) & 0xff])
      : new Uint8Array([(adjusted >>> 8) & 0xff, adjusted & 0xff]);
  }

  const base = computeChecksum(algo, data);
  if (base.length === 0 || !modifiers) return base;

  const hasValueTransform =
    Boolean(modifiers.invert) ||
    (typeof modifiers.xorOut === 'number' && modifiers.xorOut !== 0) ||
    (typeof modifiers.addOffset === 'number' && modifiers.addOffset !== 0) ||
    typeof modifiers.littleEndian === 'boolean';

  if (!hasValueTransform) return base;

  const mask = base.length === 1 ? 0xff : 0xffff;
  const nativeLittleEndian =
    algo === 'crc16_modbus' || algo === 'sum16_le';

  let numericValue =
    base.length === 1
      ? base[0]
      : nativeLittleEndian
        ? base[0] | (base[1] << 8)
        : (base[0] << 8) | base[1];

  if (modifiers.invert) numericValue = ~numericValue & mask;
  if (typeof modifiers.xorOut === 'number') {
    numericValue = (numericValue ^ modifiers.xorOut) & mask;
  }
  if (typeof modifiers.addOffset === 'number') {
    numericValue = (numericValue + modifiers.addOffset) & mask;
  }

  if (base.length === 1) {
    return new Uint8Array([numericValue & 0xff]);
  }

  const outputLe =
    typeof modifiers.littleEndian === 'boolean'
      ? modifiers.littleEndian
      : nativeLittleEndian;
  return outputLe
    ? new Uint8Array([numericValue & 0xff, (numericValue >>> 8) & 0xff])
    : new Uint8Array([(numericValue >>> 8) & 0xff, numericValue & 0xff]);
}

export function extendedChecksumByteLength(algo: ExtendedChecksumAlgo): number {
  if (algo === 'crc16_custom') return 2;
  return checksumByteLength(algo);
}

export function checksumByteLength(algo: ChecksumAlgo): number {
  switch (algo) {
    case 'none':
      return 0;
    case 'crc8':
    case 'lrc':
    case 'xor8':
    case 'sum8':
    case 'twos_complement_8':
      return 1;
    case 'crc16_modbus':
    case 'crc16_ccitt':
    case 'crc16_xmodem':
    case 'sum16_be':
    case 'sum16_le':
      return 2;
  }
}

function reorder4Bytes(
  b0: number,
  b1: number,
  b2: number,
  b3: number,
  order: WordOrder
): [number, number, number, number] {
  switch (order) {
    case 'AB_CD':
      return [b0, b1, b2, b3];
    case 'CD_AB':
      return [b2, b3, b0, b1];
    case 'BA_DC':
      return [b1, b0, b3, b2];
    case 'DC_BA':
      return [b3, b2, b1, b0];
  }
}

export function readNumericValue(
  bytes: Uint8Array,
  byteOffset: number,
  dataType: NumericDataType,
  wordOrder: WordOrder = 'AB_CD'
): number {
  if (byteOffset < 0 || byteOffset >= bytes.length) return 0;

  if (dataType === 'uint8') {
    return bytes[byteOffset];
  }
  if (dataType === 'int8') {
    const v = bytes[byteOffset];
    return v > 0x7f ? v - 0x100 : v;
  }

  if (dataType === 'uint16' || dataType === 'int16') {
    if (byteOffset + 1 >= bytes.length) return 0;
    const isLe = wordOrder === 'DC_BA' || wordOrder === 'BA_DC';
    const raw = isLe
      ? bytes[byteOffset] | (bytes[byteOffset + 1] << 8)
      : (bytes[byteOffset] << 8) | bytes[byteOffset + 1];
    if (dataType === 'uint16') return raw >>> 0;
    return raw > 0x7fff ? raw - 0x10000 : raw;
  }

  if (byteOffset + 3 >= bytes.length) return 0;
  const [a, b, c, d] = reorder4Bytes(
    bytes[byteOffset],
    bytes[byteOffset + 1],
    bytes[byteOffset + 2],
    bytes[byteOffset + 3],
    wordOrder
  );
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  view.setUint8(0, a);
  view.setUint8(1, b);
  view.setUint8(2, c);
  view.setUint8(3, d);

  if (dataType === 'uint32') return view.getUint32(0, false);
  if (dataType === 'int32') return view.getInt32(0, false);
  return Number(view.getFloat32(0, false).toPrecision(6));
}

export function writeNumericValue(
  value: number,
  dataType: NumericDataType,
  wordOrder: WordOrder = 'AB_CD'
): Uint8Array {
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  if (dataType === 'uint8') return new Uint8Array([value & 0xff]);
  if (dataType === 'int8') {
    view.setInt8(0, value);
    return new Uint8Array([view.getUint8(0)]);
  }
  if (dataType === 'uint16' || dataType === 'int16') {
    if (dataType === 'uint16') view.setUint16(0, value, false);
    else view.setInt16(0, value, false);
    const b0 = view.getUint8(0);
    const b1 = view.getUint8(1);
    const isLe = wordOrder === 'DC_BA' || wordOrder === 'BA_DC';
    return isLe ? new Uint8Array([b1, b0]) : new Uint8Array([b0, b1]);
  }
  if (dataType === 'uint32') view.setUint32(0, value, false);
  else if (dataType === 'int32') view.setInt32(0, value, false);
  else view.setFloat32(0, value, false);

  const [a, b, c, d] = reorder4Bytes(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3),
    wordOrder
  );
  return new Uint8Array([a, b, c, d]);
}

export function extractBits16(value: number, bitLabels?: Record<number, string>) {
  const bits: Array<{ bit: number; label: string; value: 0 | 1 }> = [];
  const u16 = value & 0xffff;
  for (let bit = 0; bit < 16; bit++) {
    bits.push({
      bit,
      label: bitLabels?.[bit] ?? `Bit ${bit}`,
      value: ((u16 >>> bit) & 1) as 0 | 1,
    });
  }
  return bits;
}

export function formatRegisterAddress(
  address: number,
  registerType: 'coil' | 'discrete' | 'holding' | 'input' | 'field' | undefined,
  mode: 'hex0' | 'dec0' | 'plc1'
): string {
  if (registerType === 'field' || registerType === undefined) {
    return `${address}`;
  }
  if (mode === 'hex0') {
    return `0x${address.toString(16).toUpperCase().padStart(4, '0')}`;
  }
  if (mode === 'dec0') {
    return `${address}`;
  }
  const base =
    registerType === 'coil'
      ? 1
      : registerType === 'discrete'
        ? 10001
        : registerType === 'input'
          ? 30001
          : 40001;
  return `${base + address}`;
}
