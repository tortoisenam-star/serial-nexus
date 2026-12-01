import {
  bytesToAsciiPrintable,
  bytesToHex,
  defineProtocol,
  type DecodedPacket,
} from '@serial-nexus/shared';

export const rawGapProtocol = defineProtocol({
  id: 'raw-gap',
  name: 'Raw Silence-Gap Sniffer',
  version: '1.0.0',
  description: 'Universal silence-gap frame capture showing raw Hex and printable ASCII.',
  framing: { mode: 'silence-gap', gapMs: 12 },

  decode(raw, ctx): DecodedPacket {
    const hex = bytesToHex(raw);
    const ascii = bytesToAsciiPrintable(raw);
    return {
      protocolId: 'raw-gap',
      protocolName: 'Raw Silence-Gap',
      valid: true,
      role: ctx.origin === 'LOCAL_TX' ? 'master_req' : 'raw',
      summary: `${raw.length}B: ${hex.slice(0, 48)}${hex.length > 48 ? '…' : ''}`,
      spans: [
        {
          fieldKey: 'raw',
          label: 'Raw Payload',
          startByte: 0,
          endByte: raw.length,
          colorRole: 'payload',
          rawHex: hex,
          displayValue: ascii,
        },
      ],
      fields: [
        {
          key: 'raw_len',
          label: 'Byte Length',
          rawValue: raw.length,
          scaledValue: raw.length,
          unit: 'B',
          dataType: 'uint16',
          byteSpan: [0, raw.length],
          watchable: false,
        },
      ],
    };
  },
});
