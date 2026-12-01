import {
  bytesToHex,
  defineProtocol,
  lrc8,
  type ByteSpan,
  type DecodedPacket,
} from '@serial-nexus/shared';
import { modbusRtuProtocol } from './modbus-rtu.js';

function encodeAsciiFrame(pduNoCrc: Uint8Array): Uint8Array {
  const lrc = lrc8(pduNoCrc);
  let hex = '';
  for (let i = 0; i < pduNoCrc.length; i++) {
    hex += pduNoCrc[i].toString(16).toUpperCase().padStart(2, '0');
  }
  hex += lrc.toString(16).toUpperCase().padStart(2, '0');
  return Buffer.from(`:${hex}\r\n`, 'ascii');
}

export const modbusAsciiProtocol = defineProtocol({
  id: 'modbus-ascii',
  name: 'Modbus ASCII',
  version: '1.0.0',
  description: 'Modbus ASCII (:HEX...LRC\\r\\n) encoder, decoder, and slave responder.',
  framing: {
    mode: 'delimiter',
    startBytes: [0x3a], // ':'
    endBytes: [0x0d, 0x0a], // CRLF
    includeDelimiters: true,
  },

  decode(raw, ctx): DecodedPacket {
    const txt = Buffer.from(raw).toString('ascii').trim();
    if (!txt.startsWith(':') || txt.length < 7 || (txt.length - 1) % 2 !== 0) {
      return {
        protocolId: 'modbus-ascii',
        protocolName: 'Modbus ASCII',
        valid: false,
        checksumValid: false,
        role: 'raw',
        summary: `Invalid Modbus ASCII frame: ${txt}`,
        spans: [
          {
            fieldKey: 'raw',
            label: 'Malformed ASCII',
            startByte: 0,
            endByte: raw.length,
            colorRole: 'error',
            rawHex: bytesToHex(raw),
            displayValue: txt,
          },
        ],
        fields: [],
        errorReason: 'Must start with ":" and contain even number of hex digits + LRC',
      };
    }

    const bodyHex = txt.slice(1);
    const bin = new Uint8Array(bodyHex.length / 2);
    for (let i = 0; i < bin.length; i++) {
      const byteVal = parseInt(bodyHex.slice(i * 2, i * 2 + 2), 16);
      if (Number.isNaN(byteVal)) {
        return {
          protocolId: 'modbus-ascii',
          protocolName: 'Modbus ASCII',
          valid: false,
          checksumValid: false,
          role: 'raw',
          summary: `Non-hex characters in Modbus ASCII: ${txt}`,
          spans: [],
          fields: [],
          errorReason: 'Invalid hex digit',
        };
      }
      bin[i] = byteVal;
    }

    const pdu = bin.subarray(0, bin.length - 1);
    const actualLrc = bin[bin.length - 1];
    const expectedLrc = lrc8(pdu);
    const lrcOk = actualLrc === expectedLrc;

    // Delegate PDU field extraction to Modbus RTU by wrapping with valid RTU CRC
    const rtuWrapped = new Uint8Array(pdu.length + 2);
    rtuWrapped.set(pdu, 0);
    // Use modbusRtuProtocol with fake CRC then override checksum flags
    const rtuDecoded = modbusRtuProtocol.decode(rtuWrapped, ctx);

    const spans: ByteSpan[] = [
      {
        fieldKey: 'start',
        label: 'Start (:)',
        startByte: 0,
        endByte: 1,
        colorRole: 'header',
        rawHex: '3A',
        displayValue: ':',
      },
      {
        fieldKey: 'slaveId',
        label: 'Slave ID (ASCII)',
        startByte: 1,
        endByte: 3,
        colorRole: 'address',
        rawHex: bytesToHex(raw.subarray(1, 3)),
        displayValue: `${pdu[0]}`,
      },
      {
        fieldKey: 'pdu',
        label: 'PDU Hex',
        startByte: 3,
        endByte: Math.max(3, raw.length - 4),
        colorRole: 'payload',
        rawHex: bytesToHex(raw.subarray(3, Math.max(3, raw.length - 4))),
        displayValue: txt.slice(3, -2),
      },
      {
        fieldKey: 'lrc',
        label: 'LRC',
        startByte: Math.max(0, raw.length - 4),
        endByte: Math.max(0, raw.length - 2),
        colorRole: lrcOk ? 'checksum' : 'error',
        rawHex: bytesToHex(raw.subarray(Math.max(0, raw.length - 4), Math.max(0, raw.length - 2))),
        displayValue: `${actualLrc.toString(16).toUpperCase().padStart(2, '0')} (${lrcOk ? 'OK' : `exp ${expectedLrc.toString(16).toUpperCase().padStart(2, '0')}`})`,
      },
    ];

    return {
      ...rtuDecoded,
      protocolId: 'modbus-ascii',
      protocolName: 'Modbus ASCII',
      valid: lrcOk,
      checksumValid: lrcOk,
      expectedChecksumHex: expectedLrc.toString(16).toUpperCase().padStart(2, '0'),
      actualChecksumHex: actualLrc.toString(16).toUpperCase().padStart(2, '0'),
      spans,
      errorReason: lrcOk ? undefined : `LRC mismatch (actual ${actualLrc.toString(16)}, expected ${expectedLrc.toString(16)})`,
    };
  },

  encode(cmd, ctx): Uint8Array {
    const rtu = modbusRtuProtocol.encode!(cmd, ctx);
    return encodeAsciiFrame(rtu.subarray(0, rtu.length - 2));
  },

  autoRespond(req, decoded, slaveState, targetSlaveId): Uint8Array | null {
    if (!decoded.valid) return null;
    const txt = Buffer.from(req).toString('ascii').trim();
    if (!txt.startsWith(':') || txt.length < 7) return null;
    const body = txt.slice(1, -2); // strip : and LRC
    const pdu = new Uint8Array(body.length / 2);
    for (let i = 0; i < pdu.length; i++) {
      pdu[i] = parseInt(body.slice(i * 2, i * 2 + 2), 16);
    }
    const fakeRtuReq = new Uint8Array(pdu.length + 2);
    fakeRtuReq.set(pdu, 0);
    const fakeDecoded = { ...decoded, valid: true, role: 'master_req' as const };
    const rtuRes = modbusRtuProtocol.autoRespond?.(fakeRtuReq, fakeDecoded, slaveState, targetSlaveId);
    if (!rtuRes) return null;
    return encodeAsciiFrame(rtuRes.subarray(0, rtuRes.length - 2));
  },
});
