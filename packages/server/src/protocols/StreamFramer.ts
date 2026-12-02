import { crc16Modbus, type FramingConfig } from '@serial-nexus/shared';

export class StreamFramer {
  private buffer: number[] = [];
  private silenceTimer: NodeJS.Timeout | null = null;

  constructor(
    private framing: FramingConfig,
    private baudRate: number,
    private onFrame: (frame: Uint8Array, timestampMs: number) => void,
    private packetTimeoutMs?: number
  ) {}

  updateConfig(framing: FramingConfig, baudRate: number, packetTimeoutMs?: number): void {
    this.flushSilence();
    this.framing = framing;
    this.baudRate = baudRate;
    this.packetTimeoutMs =
      packetTimeoutMs !== undefined && Number.isFinite(packetTimeoutMs) && packetTimeoutMs > 0
        ? Math.max(1, Math.round(packetTimeoutMs))
        : undefined;
  }

  push(chunk: Uint8Array, timestampMs = Date.now()): void {
    if (chunk.length === 0) return;
    for (let i = 0; i < chunk.length; i++) {
      this.buffer.push(chunk[i]);
    }

    const mode = this.framing.mode;
    if (mode === 'delimiter') {
      this.drainDelimiter(timestampMs);
      if (this.packetTimeoutMs) {
        if (this.buffer.length > 0) this.armSilenceTimer(this.packetTimeoutMs, timestampMs);
        else this.clearSilenceTimer();
      }
    } else if (mode === 'header-length') {
      this.drainHeaderLength(timestampMs);
      if (this.packetTimeoutMs) {
        if (this.buffer.length > 0) this.armSilenceTimer(this.packetTimeoutMs, timestampMs);
        else this.clearSilenceTimer();
      }
    } else if (mode === 'modbus-rtu') {
      this.drainModbusRtu(timestampMs);
      if (this.buffer.length > 0) {
        this.armSilenceTimer(this.packetTimeoutMs ?? this.getModbusGapMs(), timestampMs);
      } else {
        this.clearSilenceTimer();
      }
    } else {
      // silence-gap or custom fallback
      const gapMs =
        this.packetTimeoutMs ??
        (this.framing.mode === 'silence-gap' && this.framing.gapMs
          ? this.framing.gapMs
          : Math.max(8, this.getModbusGapMs()));
      this.armSilenceTimer(gapMs, timestampMs);
    }
  }

  flushSilence(timestampMs = Date.now()): void {
    this.clearSilenceTimer();
    if (this.buffer.length > 0) {
      const frame = new Uint8Array(this.buffer);
      this.buffer = [];
      this.onFrame(frame, timestampMs);
    }
  }

  dispose(): void {
    this.clearSilenceTimer();
    this.buffer = [];
  }

  private clearSilenceTimer(): void {
    if (this.silenceTimer) {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
    }
  }

  private getModbusGapMs(): number {
    if ('gapMs' in this.framing && this.framing.gapMs) {
      return this.framing.gapMs;
    }
    // 3.5 char times at 11 bits/char, clamped to >= 5ms for Windows OS timer granularity
    const charMs = (11 * 1000) / Math.max(1200, this.baudRate);
    return Math.max(5, Math.ceil(charMs * 3.5));
  }

  private armSilenceTimer(gapMs: number, _ts: number): void {
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => {
      this.silenceTimer = null;
      if (this.buffer.length > 0) {
        const frame = new Uint8Array(this.buffer);
        this.buffer = [];
        this.onFrame(frame, Date.now());
      }
    }, gapMs);
  }

  private drainDelimiter(timestampMs: number): void {
    if (this.framing.mode !== 'delimiter') return;
    const startBytes = this.framing.startBytes;
    const endBytes = this.framing.endBytes;
    const include = this.framing.includeDelimiters !== false;

    if (endBytes.length === 0) return;

    while (this.buffer.length >= endBytes.length) {
      let startIdx = 0;
      if (startBytes && startBytes.length > 0) {
        startIdx = findSequence(this.buffer, startBytes, 0);
        if (startIdx === -1) {
          // Keep at most startBytes.length - 1 tail bytes
          if (this.buffer.length >= startBytes.length) {
            this.buffer.splice(0, this.buffer.length - (startBytes.length - 1));
          }
          return;
        }
        if (startIdx > 0) {
          this.buffer.splice(0, startIdx);
        }
      }

      const searchFrom = startBytes && startBytes.length > 0 ? startBytes.length : 0;
      const endIdx = findSequence(this.buffer, endBytes, searchFrom);
      if (endIdx === -1) return;

      const frameEnd = endIdx + endBytes.length;
      const sliceStart = include ? 0 : startBytes?.length ?? 0;
      const sliceEnd = include ? frameEnd : endIdx;
      const frame = new Uint8Array(this.buffer.slice(sliceStart, sliceEnd));
      this.buffer.splice(0, frameEnd);
      if (frame.length > 0) {
        this.onFrame(frame, timestampMs);
      }
    }
  }

  private drainHeaderLength(timestampMs: number): void {
    if (this.framing.mode !== 'header-length') return;
    const {
      headerBytes,
      lengthOffset,
      lengthBytes,
      lengthEndian = 'be',
      totalLengthOffset,
      maxFrameSize = 4096,
    } = this.framing;

    while (this.buffer.length > 0) {
      if (headerBytes.length > 0) {
        const hdrIdx = findSequence(this.buffer, headerBytes, 0);
        if (hdrIdx === -1) {
          if (this.buffer.length >= headerBytes.length) {
            this.buffer.splice(0, this.buffer.length - (headerBytes.length - 1));
          }
          return;
        }
        if (hdrIdx > 0) {
          this.buffer.splice(0, hdrIdx);
        }
      }

      if (this.buffer.length < lengthOffset + lengthBytes) return;

      const rawLen =
        lengthBytes === 1
          ? this.buffer[lengthOffset]
          : lengthEndian === 'le'
            ? this.buffer[lengthOffset] | (this.buffer[lengthOffset + 1] << 8)
            : (this.buffer[lengthOffset] << 8) | this.buffer[lengthOffset + 1];

      const totalLen = rawLen + totalLengthOffset;
      if (totalLen <= 0 || totalLen > maxFrameSize) {
        // Resync by skipping 1 byte
        this.buffer.shift();
        continue;
      }

      if (this.buffer.length < totalLen) return;

      const frame = new Uint8Array(this.buffer.slice(0, totalLen));
      this.buffer.splice(0, totalLen);
      this.onFrame(frame, timestampMs);
    }
  }

  private drainModbusRtu(timestampMs: number): void {
    // Handles coalesced Modbus RTU frames in buffers while preserving silence-gap fallback
    // for partial/corrupt packets.
    while (this.buffer.length >= 5) {
      const candidateLen = this.guessValidModbusFrameLength();
      if (candidateLen === null || candidateLen > this.buffer.length) break;
      const frame = new Uint8Array(this.buffer.slice(0, candidateLen));
      this.buffer.splice(0, candidateLen);
      this.onFrame(frame, timestampMs);
    }
  }

  private guessValidModbusFrameLength(): number | null {
    const b = this.buffer;
    if (b.length < 5) return null;
    const fc = b[1];

    // Exception response: [addr][fc|0x80][excCode][crcLo][crcHi] = 5 bytes
    if ((fc & 0x80) !== 0 && b.length >= 5) {
      if (checkModbusCrc(b, 5)) return 5;
      return null;
    }

    const possibleLengths = new Set<number>();
    if (fc === 0x01 || fc === 0x02 || fc === 0x03 || fc === 0x04) {
      // Either 8-byte master request OR variable slave response [addr][fc][byteCount][data...][crc2]
      const byteCount = b[2];
      if (byteCount >= 1 && byteCount <= 250 && b.length >= 5 + byteCount) {
        possibleLengths.add(5 + byteCount);
      }
      if (b.length >= 8) {
        possibleLengths.add(8);
      }
    } else if (fc === 0x05 || fc === 0x06) {
      if (b.length >= 8) possibleLengths.add(8);
    } else if (fc === 0x0f || fc === 0x10) {
      // Master write multiple request: [addr][fc][start2][qty2][byteCount][data...][crc2]
      if (b.length >= 9) {
        const byteCount = b[6];
        if (b.length >= 9 + byteCount) possibleLengths.add(9 + byteCount);
      }
      // Slave write multiple response: 8 bytes
      if (b.length >= 8) possibleLengths.add(8);
    }

    const sorted = [...possibleLengths].sort((a, c) => a - c);
    for (const len of sorted) {
      if (checkModbusCrc(b, len)) return len;
    }
    return null;
  }
}

function checkModbusCrc(buf: number[], len: number): boolean {
  if (len < 4 || buf.length < len) return false;
  const slice = new Uint8Array(buf.slice(0, len - 2));
  const expected = crc16Modbus(slice);
  const actual = buf[len - 2] | (buf[len - 1] << 8);
  return expected === actual;
}

function findSequence(buf: number[], seq: number[], fromIdx: number): number {
  outer: for (let i = fromIdx; i <= buf.length - seq.length; i++) {
    for (let j = 0; j < seq.length; j++) {
      if (buf[i + j] !== seq[j]) continue outer;
    }
    return i;
  }
  return -1;
}
