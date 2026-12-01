import {
  bytesToHex,
  defineProtocol,
  type DecodedField,
  type DecodedPacket,
  type PacketRole,
} from '@serial-nexus/shared';

const KV_REGEX = /([A-Za-z_][A-Za-z0-9_.-]*)=("[^"]*"|[^\s,;]+)/g;

export const lineAsciiProtocol = defineProtocol({
  id: 'line-ascii',
  name: 'Line ASCII & FW Debug Log',
  version: '1.0.0',
  description:
    'CRLF/LF ASCII protocol & firmware printf telemetry parser. Automatically detects [STATE]/[ERR] markers and extracts key=value variables into the Watch Table & Trend Chart.',
  framing: {
    mode: 'delimiter',
    endBytes: [0x0a], // '\n' (strips trailing \r cleanly inside decode)
    includeDelimiters: true,
  },

  decode(raw): DecodedPacket {
    const text = Buffer.from(raw).toString('utf8').replace(/\r?\n$/, '');
    const trimmed = text.trim();

    let role: PacketRole = 'async_event';
    if (/\[(STATE|ERR|ERROR|WARN|FAULT|CTRL|DBG)\]/i.test(trimmed)) {
      role = /\[(ERR|ERROR|FAULT)\]/i.test(trimmed) ? 'exception' : 'debug_log';
    } else if (/^(OK|PONG|\+)/i.test(trimmed)) {
      role = 'slave_res';
    } else if (/^(AT|SET|GET|PING)/i.test(trimmed)) {
      role = 'master_req';
    }

    const fields: DecodedField[] = [];
    let match: RegExpExecArray | null;
    KV_REGEX.lastIndex = 0;
    while ((match = KV_REGEX.exec(trimmed)) !== null) {
      const key = match[1];
      const rawStr = match[2].replace(/^"|"$/g, '');
      const num = Number(rawStr);
      const isNum = rawStr !== '' && !Number.isNaN(num);
      const byteStart = match.index;
      const byteEnd = Math.min(raw.length, byteStart + match[0].length);
      fields.push({
        key: `ascii:${key}`,
        label: key,
        rawValue: isNum ? num : rawStr,
        scaledValue: isNum ? num : rawStr,
        dataType: isNum ? 'number' : 'string',
        byteSpan: [byteStart, byteEnd],
        watchable: isNum || key.toLowerCase() === 'state',
      });
    }

    return {
      protocolId: 'line-ascii',
      protocolName: 'Line ASCII & FW Log',
      valid: true,
      role,
      summary: trimmed || '(empty line)',
      spans: [
        {
          fieldKey: 'line',
          label: 'ASCII Line',
          startByte: 0,
          endByte: raw.length,
          colorRole: role === 'exception' ? 'error' : role === 'debug_log' ? 'command' : 'payload',
          rawHex: bytesToHex(raw),
          displayValue: trimmed,
        },
      ],
      fields,
    };
  },
});
