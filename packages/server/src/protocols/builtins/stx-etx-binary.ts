import {
  bytesToHex,
  defineProtocol,
  xor8,
  type ByteSpan,
  type DecodedField,
  type DecodedPacket,
} from '@serial-nexus/shared';

export const stxEtxBinaryProtocol = defineProtocol({
  id: 'stx-etx-binary',
  name: 'STX/ETX Binary (0x02 ... 0x03)',
  version: '1.0.0',
  description:
    'Generic 0x02 [ADDR][CMD][LEN][PAYLOAD...][XOR8] 0x03 binary protocol with sensor telemetry decoding for SIM://UART2-STX-SENSOR.',
  framing: {
    mode: 'header-length',
    headerBytes: [0x02],
    lengthOffset: 3,
    lengthBytes: 1,
    totalLengthOffset: 6,
    maxFrameSize: 256,
  },

  decode(raw): DecodedPacket {
    if (raw.length < 6 || raw[0] !== 0x02 || raw[raw.length - 1] !== 0x03) {
      return {
        protocolId: 'stx-etx-binary',
        protocolName: 'STX/ETX Binary',
        valid: false,
        checksumValid: false,
        role: 'raw',
        summary: `Malformed STX/ETX frame (${raw.length}B)`,
        spans: [
          {
            fieldKey: 'raw',
            label: 'Raw',
            startByte: 0,
            endByte: raw.length,
            colorRole: 'error',
            rawHex: bytesToHex(raw),
            displayValue: bytesToHex(raw),
          },
        ],
        fields: [],
        errorReason: 'Frame must start with 0x02, end with 0x03, and have length >= 6',
      };
    }

    const addr = raw[1];
    const cmd = raw[2];
    const len = raw[3];
    const expectedXor = xor8(raw.subarray(1, raw.length - 2));
    const actualXor = raw[raw.length - 2];
    const csOk = expectedXor === actualXor;

    const spans: ByteSpan[] = [
      { fieldKey: 'stx', label: 'STX', startByte: 0, endByte: 1, colorRole: 'header', rawHex: '02', displayValue: 'STX (0x02)' },
      { fieldKey: 'addr', label: 'Address', startByte: 1, endByte: 2, colorRole: 'address', rawHex: bytesToHex(raw.subarray(1, 2)), displayValue: `0x${addr.toString(16).toUpperCase().padStart(2, '0')}` },
      { fieldKey: 'cmd', label: 'Command', startByte: 2, endByte: 3, colorRole: 'command', rawHex: bytesToHex(raw.subarray(2, 3)), displayValue: `0x${cmd.toString(16).toUpperCase().padStart(2, '0')}` },
      { fieldKey: 'len', label: 'Length', startByte: 3, endByte: 4, colorRole: 'length', rawHex: bytesToHex(raw.subarray(3, 4)), displayValue: `${len} bytes` },
    ];

    const fields: DecodedField[] = [
      { key: 'addr', label: 'Device Addr', rawValue: addr, scaledValue: addr, dataType: 'uint8', byteSpan: [1, 2], watchable: false },
      { key: 'cmd', label: 'Command', rawValue: cmd, scaledValue: cmd, dataType: 'uint8', byteSpan: [2, 3], watchable: false },
    ];

    let summary = `STX Addr=0x${addr.toString(16).toUpperCase().padStart(2, '0')} Cmd=0x${cmd.toString(16).toUpperCase().padStart(2, '0')} (${len}B)`;
    const role = (cmd & 0x80) !== 0 ? 'slave_res' : 'master_req';

    // Special rich decoding for 6-byte Sensor Telemetry frame (CMD=0x81, LEN=6)
    if (cmd === 0x81 && len === 6 && raw.length === 12) {
      const dischRaw = (raw[4] << 8) | raw[5];
      const pressRaw = (raw[6] << 8) | raw[7];
      const flags = raw[8];
      const mode = raw[9];
      const dischTemp = Number((dischRaw * 0.1).toFixed(1));
      const highPress = Number((pressRaw * 0.1).toFixed(1));

      spans.push(
        { fieldKey: 'disch_temp', label: 'Discharge Temp', startByte: 4, endByte: 6, colorRole: 'payload', rawHex: bytesToHex(raw.subarray(4, 6)), displayValue: `${dischTemp} °C` },
        { fieldKey: 'high_press', label: 'High Pressure', startByte: 6, endByte: 8, colorRole: 'payload', rawHex: bytesToHex(raw.subarray(6, 8)), displayValue: `${highPress} bar` },
        { fieldKey: 'sensor_flags', label: 'Sensor Flags', startByte: 8, endByte: 9, colorRole: 'payload', rawHex: bytesToHex(raw.subarray(8, 9)), displayValue: `0x${flags.toString(16).toUpperCase().padStart(2, '0')}` },
        { fieldKey: 'sensor_mode', label: 'Sensor Mode', startByte: 9, endByte: 10, colorRole: 'payload', rawHex: bytesToHex(raw.subarray(9, 10)), displayValue: mode === 2 ? 'OVERHEAT' : 'NORMAL' }
      );

      fields.push(
        { key: 'disch_temp', label: 'Discharge Temp', rawValue: dischRaw, scaledValue: dischTemp, unit: '°C', dataType: 'uint16', byteSpan: [4, 6], watchable: true },
        { key: 'high_press', label: 'High Pressure', rawValue: pressRaw, scaledValue: highPress, unit: 'bar', dataType: 'uint16', byteSpan: [6, 8], watchable: true },
        {
          key: 'sensor_flags',
          label: 'Sensor Flags',
          rawValue: flags,
          scaledValue: flags,
          dataType: 'binary16',
          byteSpan: [8, 9],
          bitBreakdown: [
            { bit: 0, label: 'SENSOR_OK', value: (flags & 1) as 0 | 1 },
            { bit: 1, label: 'OVERHEAT_WARN', value: ((flags >>> 1) & 1) as 0 | 1 },
          ],
          watchable: true,
        },
        {
          key: 'sensor_mode',
          label: 'Sensor Mode',
          rawValue: mode,
          scaledValue: mode,
          enumLabel: mode === 2 ? 'OVERHEAT' : 'NORMAL',
          dataType: 'enum',
          byteSpan: [9, 10],
          watchable: true,
        }
      );

      summary = `← Sensor #0x${addr.toString(16).toUpperCase()} Temp=${dischTemp}°C Press=${highPress}bar Mode=${mode === 2 ? 'OVERHEAT' : 'NORMAL'}`;
    } else if (raw.length > 6) {
      spans.push({
        fieldKey: 'payload',
        label: 'Payload',
        startByte: 4,
        endByte: raw.length - 2,
        colorRole: 'payload',
        rawHex: bytesToHex(raw.subarray(4, raw.length - 2)),
        displayValue: bytesToHex(raw.subarray(4, raw.length - 2)),
      });
    }

    spans.push(
      {
        fieldKey: 'xor8',
        label: 'XOR8 Checksum',
        startByte: raw.length - 2,
        endByte: raw.length - 1,
        colorRole: csOk ? 'checksum' : 'error',
        rawHex: bytesToHex(raw.subarray(raw.length - 2, raw.length - 1)),
        displayValue: csOk ? 'OK' : `ERR exp ${expectedXor.toString(16).toUpperCase().padStart(2, '0')}`,
      },
      { fieldKey: 'etx', label: 'ETX', startByte: raw.length - 1, endByte: raw.length, colorRole: 'trailer', rawHex: '03', displayValue: 'ETX (0x03)' }
    );

    return {
      protocolId: 'stx-etx-binary',
      protocolName: 'STX/ETX Binary',
      valid: csOk,
      checksumValid: csOk,
      expectedChecksumHex: expectedXor.toString(16).toUpperCase().padStart(2, '0'),
      actualChecksumHex: actualXor.toString(16).toUpperCase().padStart(2, '0'),
      role,
      deviceAddress: addr,
      commandCode: cmd,
      summary,
      spans,
      fields,
      errorReason: csOk ? undefined : 'XOR8 checksum mismatch',
    };
  },
});
