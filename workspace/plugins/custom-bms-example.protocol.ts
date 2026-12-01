import {
  bytesToHex,
  crc16Xmodem,
  defineProtocol,
  readNumericValue,
} from '@serial-nexus/shared';

export default defineProtocol({
  id: 'custom-bms-example',
  name: 'Custom BMS Packet (TS Script)',
  version: '1.0.0',
  description:
    'Example TypeScript hot-reload protocol plugin: 0xAA 0x55 [LEN] [PACK_V*100 u16] [CURR*10 i16] [SOC u8] [CRC16-XMODEM]',
  framing: {
    mode: 'header-length',
    headerBytes: [0xaa, 0x55],
    lengthOffset: 2,
    lengthBytes: 1,
    totalLengthOffset: 5, // header(2) + len(1) + payload(len) + crc16(2)
    maxFrameSize: 128,
  },

  decode(raw) {
    if (raw.length < 10 || raw[0] !== 0xaa || raw[1] !== 0x55) {
      return {
        protocolId: 'custom-bms-example',
        protocolName: 'Custom BMS Packet',
        valid: false,
        role: 'raw',
        summary: `Invalid BMS frame (${raw.length}B)`,
        spans: [],
        fields: [],
        errorReason: 'Invalid header or length',
      };
    }

    const expectedCrc = crc16Xmodem(raw.subarray(0, raw.length - 2));
    const actualCrc = (raw[raw.length - 2] << 8) | raw[raw.length - 1];
    const crcOk = expectedCrc === actualCrc;

    const packVolt = Number((readNumericValue(raw, 3, 'uint16', 'AB_CD') * 0.01).toFixed(2));
    const packCurr = Number((readNumericValue(raw, 5, 'int16', 'AB_CD') * 0.1).toFixed(1));
    const soc = raw[7];

    return {
      protocolId: 'custom-bms-example',
      protocolName: 'Custom BMS Packet',
      valid: crcOk,
      checksumValid: crcOk,
      expectedChecksumHex: expectedCrc.toString(16).toUpperCase().padStart(4, '0'),
      actualChecksumHex: actualCrc.toString(16).toUpperCase().padStart(4, '0'),
      role: 'slave_res',
      summary: `BMS Pack=${packVolt}V Curr=${packCurr}A SOC=${soc}%`,
      spans: [
        { fieldKey: 'hdr', label: 'Header', startByte: 0, endByte: 2, colorRole: 'header', rawHex: 'AA 55', displayValue: '0xAA55' },
        { fieldKey: 'len', label: 'Length', startByte: 2, endByte: 3, colorRole: 'length', rawHex: bytesToHex(raw.subarray(2, 3)), displayValue: `${raw[2]}B` },
        { fieldKey: 'pack_v', label: 'Pack Voltage', startByte: 3, endByte: 5, colorRole: 'payload', rawHex: bytesToHex(raw.subarray(3, 5)), displayValue: `${packVolt} V` },
        { fieldKey: 'pack_i', label: 'Pack Current', startByte: 5, endByte: 7, colorRole: 'payload', rawHex: bytesToHex(raw.subarray(5, 7)), displayValue: `${packCurr} A` },
        { fieldKey: 'soc', label: 'State of Charge', startByte: 7, endByte: 8, colorRole: 'payload', rawHex: bytesToHex(raw.subarray(7, 8)), displayValue: `${soc}%` },
        { fieldKey: 'crc', label: 'CRC-16 XMODEM', startByte: raw.length - 2, endByte: raw.length, colorRole: crcOk ? 'checksum' : 'error', rawHex: bytesToHex(raw.subarray(raw.length - 2)), displayValue: crcOk ? 'OK' : 'ERR' },
      ],
      fields: [
        { key: 'bms:pack_v', label: 'Pack Voltage', rawValue: packVolt, scaledValue: packVolt, unit: 'V', dataType: 'uint16', byteSpan: [3, 5], watchable: true },
        { key: 'bms:pack_i', label: 'Pack Current', rawValue: packCurr, scaledValue: packCurr, unit: 'A', dataType: 'int16', byteSpan: [5, 7], watchable: true },
        { key: 'bms:soc', label: 'SOC', rawValue: soc, scaledValue: soc, unit: '%', dataType: 'uint8', byteSpan: [7, 8], watchable: true },
      ],
    };
  },
});
