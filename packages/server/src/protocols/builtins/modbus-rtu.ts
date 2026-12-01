import {
  appendChecksum,
  bytesToHex,
  crc16Modbus,
  defineProtocol,
  type ByteSpan,
  type DecodedField,
  type DecodedPacket,
  type PacketRole,
  type RegisterUpdateHint,
} from '@serial-nexus/shared';

const EXCEPTION_NAMES: Record<number, string> = {
  1: 'Illegal Function',
  2: 'Illegal Data Address',
  3: 'Illegal Data Value',
  4: 'Slave Device Failure',
  5: 'Acknowledge',
  6: 'Slave Device Busy',
};

const FC_NAMES: Record<number, string> = {
  1: 'Read Coils',
  2: 'Read Discrete Inputs',
  3: 'Read Holding Registers',
  4: 'Read Input Registers',
  5: 'Write Single Coil',
  6: 'Write Single Register',
  15: 'Write Multiple Coils',
  16: 'Write Multiple Registers',
};

function makeSpan(
  raw: Uint8Array,
  fieldKey: string,
  label: string,
  startByte: number,
  endByte: number,
  colorRole: ByteSpan['colorRole'],
  displayValue: string
): ByteSpan {
  return {
    fieldKey,
    label,
    startByte,
    endByte,
    colorRole,
    rawHex: bytesToHex(raw.subarray(startByte, endByte)),
    displayValue,
  };
}

export const modbusRtuProtocol = defineProtocol({
  id: 'modbus-rtu',
  name: 'Modbus RTU',
  version: '1.0.0',
  description:
    'Industrial Modbus RTU (CRC-16) with automatic Master Request / Slave Response disambiguation for both active polling and passive RS-485 bus sniffing.',
  framing: { mode: 'modbus-rtu' },

  decode(raw, ctx): DecodedPacket {
    if (raw.length < 4) {
      return {
        protocolId: 'modbus-rtu',
        protocolName: 'Modbus RTU',
        valid: false,
        checksumValid: false,
        role: 'raw',
        summary: `Truncated Modbus RTU frame (${raw.length}B)`,
        spans: [makeSpan(raw, 'raw', 'Truncated Frame', 0, raw.length, 'error', bytesToHex(raw))],
        fields: [],
        errorReason: 'Frame shorter than minimum 4 bytes',
      };
    }

    const payloadNoCrc = raw.subarray(0, raw.length - 2);
    const expectedCrc = crc16Modbus(payloadNoCrc);
    const actualCrc = raw[raw.length - 2] | (raw[raw.length - 1] << 8);
    const crcOk = expectedCrc === actualCrc;
    const expectedHex = `${(expectedCrc & 0xff).toString(16).padStart(2, '0').toUpperCase()} ${((expectedCrc >>> 8) & 0xff).toString(16).padStart(2, '0').toUpperCase()}`;
    const actualHex = bytesToHex(raw.subarray(raw.length - 2));

    const slaveId = raw[0];
    const fcByte = raw[1];
    const spans: ByteSpan[] = [
      makeSpan(raw, 'slaveId', 'Slave ID', 0, 1, 'address', `${slaveId} (0x${slaveId.toString(16).toUpperCase().padStart(2, '0')})`),
      makeSpan(raw, 'functionCode', 'Function Code', 1, 2, 'command', `FC ${fcByte & 0x7f}`),
    ];
    const fields: DecodedField[] = [
      { key: 'slaveId', label: 'Slave ID', rawValue: slaveId, scaledValue: slaveId, dataType: 'uint8', byteSpan: [0, 1], watchable: false },
      { key: 'functionCode', label: 'Function Code', rawValue: fcByte, scaledValue: fcByte, dataType: 'uint8', byteSpan: [1, 2], watchable: false },
    ];
    const registerUpdates: RegisterUpdateHint[] = [];

    // Exception response
    if ((fcByte & 0x80) !== 0 && raw.length >= 5) {
      const baseFc = fcByte & 0x7f;
      const excCode = raw[2];
      const excName = EXCEPTION_NAMES[excCode] ?? `Code ${excCode}`;
      spans.push(makeSpan(raw, 'exceptionCode', 'Exception Code', 2, 3, 'error', `${excCode} (${excName})`));
      spans.push(makeSpan(raw, 'crc', 'CRC-16', raw.length - 2, raw.length, crcOk ? 'checksum' : 'error', crcOk ? 'OK' : `ERR exp ${expectedHex}`));
      fields.push({
        key: 'exceptionCode',
        label: 'Exception Code',
        rawValue: excCode,
        scaledValue: `${excCode} (${excName})`,
        dataType: 'uint8',
        byteSpan: [2, 3],
        watchable: false,
      });
      return {
        protocolId: 'modbus-rtu',
        protocolName: 'Modbus RTU',
        valid: crcOk,
        checksumValid: crcOk,
        expectedChecksumHex: expectedHex,
        actualChecksumHex: actualHex,
        role: 'exception',
        deviceAddress: slaveId,
        commandCode: fcByte,
        summary: `Slave #${slaveId} Exception on FC${baseFc}: ${excName}`,
        spans,
        fields,
        errorReason: crcOk ? excName : `CRC mismatch (expected ${expectedHex})`,
      };
    }

    const fc = fcByte;
    let role: PacketRole = 'raw';
    let summary = `Slave #${slaveId} FC${fc} (${FC_NAMES[fc] ?? 'Custom'})`;

    if (fc === 1 || fc === 2 || fc === 3 || fc === 4) {
      const regType =
        fc === 1 ? 'coil' : fc === 2 ? 'discrete' : fc === 3 ? 'holding' : 'input';
      const isResponseByStructure =
        raw.length >= 5 && raw.length === 5 + raw[2] && raw.length !== 8
          ? true
          : raw.length === 8 && raw[2] === 3 && ctx.origin === 'BUS_RX' && ctx.lastObservedRequestBySlave?.get(slaveId)?.functionCode === fc
            ? true
            : raw.length === 8 && ctx.origin === 'LOCAL_TX'
              ? false
              : raw.length !== 8 && raw.length === 5 + raw[2];

      // Disambiguate 8-byte response (e.g. byteCount=3 -> 8 bytes total!) vs 8-byte request
      const lastObs = ctx.lastObservedRequestBySlave?.get(slaveId);
      const isSlaveResponse =
        ctx.origin !== 'LOCAL_TX' &&
        (raw.length !== 8 ||
          (raw[2] === 3 &&
            lastObs !== undefined &&
            lastObs.functionCode === fc &&
            ctx.timestampMs - lastObs.timestampMs < 2000 &&
            (lastObs.quantity === 1 || lastObs.quantity > 16)));

      if (isSlaveResponse && raw.length >= 5) {
        role = 'slave_res';
        const byteCount = raw[2];
        spans.push(makeSpan(raw, 'byteCount', 'Byte Count', 2, 3, 'length', `${byteCount} bytes`));
        const startAddr = lastObs?.functionCode === fc ? lastObs.startAddress : 0;

        if (fc === 3 || fc === 4) {
          const regCount = Math.floor(byteCount / 2);
          const previewVals: string[] = [];
          for (let i = 0; i < regCount; i++) {
            const off = 3 + i * 2;
            if (off + 1 >= raw.length - 2) break;
            const val = (raw[off] << 8) | raw[off + 1];
            const addr = startAddr + i;
            const addrHex = `0x${addr.toString(16).toUpperCase().padStart(4, '0')}`;
            spans.push(makeSpan(raw, `reg_${addr}`, `Reg ${addrHex}`, off, off + 2, 'payload', `${val}`));
            fields.push({
              key: `modbus:${slaveId}:${regType}:${addr}`,
              label: `Reg ${addrHex}`,
              rawValue: val,
              scaledValue: val,
              dataType: 'uint16',
              byteSpan: [off, off + 2],
              watchable: true,
            });
            if (crcOk) {
              registerUpdates.push({ slaveId, registerType: regType, address: addr, rawValue: val });
            }
            if (i < 4) previewVals.push(`${addrHex}=${val}`);
          }
          summary = `← Slave #${slaveId} ${FC_NAMES[fc]} [${regCount} regs @ 0x${startAddr.toString(16).toUpperCase().padStart(4, '0')}]: ${previewVals.join(', ')}${regCount > 4 ? '…' : ''}`;
        } else {
          // Coils / Discrete Inputs
          const qty = lastObs?.functionCode === fc ? lastObs.quantity : byteCount * 8;
          spans.push(makeSpan(raw, 'coilBytes', 'Bit Payload', 3, 3 + byteCount, 'payload', bytesToHex(raw.subarray(3, 3 + byteCount))));
          for (let i = 0; i < qty; i++) {
            const byteIdx = 3 + Math.floor(i / 8);
            if (byteIdx >= raw.length - 2) break;
            const bit = (raw[byteIdx] >>> (i % 8)) & 1;
            const addr = startAddr + i;
            fields.push({
              key: `modbus:${slaveId}:${regType}:${addr}`,
              label: `Bit 0x${addr.toString(16).toUpperCase().padStart(4, '0')}`,
              rawValue: bit,
              scaledValue: bit,
              dataType: 'boolean',
              byteSpan: [byteIdx, byteIdx + 1],
              watchable: true,
            });
            if (crcOk) {
              registerUpdates.push({ slaveId, registerType: regType, address: addr, rawValue: bit });
            }
          }
          summary = `← Slave #${slaveId} ${FC_NAMES[fc]} [${qty} bits @ 0x${startAddr.toString(16).toUpperCase().padStart(4, '0')}]`;
        }
      } else if (raw.length >= 8) {
        // Master Read Request
        role = 'master_req';
        const startAddr = (raw[2] << 8) | raw[3];
        const qty = (raw[4] << 8) | raw[5];
        spans.push(makeSpan(raw, 'startAddress', 'Start Address', 2, 4, 'payload', `0x${startAddr.toString(16).toUpperCase().padStart(4, '0')} (${startAddr})`));
        spans.push(makeSpan(raw, 'quantity', 'Quantity', 4, 6, 'length', `${qty}`));
        fields.push(
          { key: 'startAddress', label: 'Start Address', rawValue: startAddr, scaledValue: startAddr, dataType: 'uint16', byteSpan: [2, 4], watchable: false },
          { key: 'quantity', label: 'Quantity', rawValue: qty, scaledValue: qty, dataType: 'uint16', byteSpan: [4, 6], watchable: false }
        );
        if (crcOk && ctx.lastObservedRequestBySlave) {
          ctx.lastObservedRequestBySlave.set(slaveId, {
            slaveId,
            functionCode: fc,
            startAddress: startAddr,
            quantity: qty,
            timestampMs: ctx.timestampMs,
          });
        }
        summary = `→ Req Slave #${slaveId} ${FC_NAMES[fc]} @ 0x${startAddr.toString(16).toUpperCase().padStart(4, '0')} (qty ${qty})`;
      }
      void isResponseByStructure;
    } else if ((fc === 5 || fc === 6) && raw.length >= 8) {
      const addr = (raw[2] << 8) | raw[3];
      const val = (raw[4] << 8) | raw[5];
      const isEchoRes = ctx.origin !== 'LOCAL_TX' && ctx.lastObservedRequestBySlave?.get(slaveId)?.functionCode === fc;
      role = isEchoRes ? 'slave_res' : 'master_req';
      spans.push(makeSpan(raw, 'address', 'Address', 2, 4, 'payload', `0x${addr.toString(16).toUpperCase().padStart(4, '0')}`));
      spans.push(makeSpan(raw, 'value', 'Value', 4, 6, 'payload', fc === 5 ? (val === 0xff00 ? 'ON (0xFF00)' : 'OFF (0x0000)') : `${val} (0x${val.toString(16).toUpperCase().padStart(4, '0')})`));
      fields.push(
        { key: 'address', label: 'Address', rawValue: addr, scaledValue: addr, dataType: 'uint16', byteSpan: [2, 4], watchable: false },
        { key: 'value', label: 'Write Value', rawValue: val, scaledValue: val, dataType: 'uint16', byteSpan: [4, 6], watchable: false }
      );
      if (crcOk) {
        if (role === 'master_req' && ctx.lastObservedRequestBySlave) {
          ctx.lastObservedRequestBySlave.set(slaveId, { slaveId, functionCode: fc, startAddress: addr, quantity: 1, timestampMs: ctx.timestampMs });
        }
        registerUpdates.push({
          slaveId,
          registerType: fc === 5 ? 'coil' : 'holding',
          address: addr,
          rawValue: fc === 5 ? (val === 0xff00 ? 1 : 0) : val,
        });
      }
      summary = `${role === 'slave_res' ? '← Ack' : '→ Write'} Slave #${slaveId} ${FC_NAMES[fc]} [0x${addr.toString(16).toUpperCase().padStart(4, '0')}] = ${fc === 5 ? (val === 0xff00 ? 'ON' : 'OFF') : val}`;
    } else if ((fc === 15 || fc === 16) && raw.length >= 8) {
      const startAddr = (raw[2] << 8) | raw[3];
      const qty = (raw[4] << 8) | raw[5];
      if (raw.length === 8) {
        role = 'slave_res';
        spans.push(makeSpan(raw, 'startAddress', 'Start Address', 2, 4, 'payload', `0x${startAddr.toString(16).toUpperCase().padStart(4, '0')}`));
        spans.push(makeSpan(raw, 'quantity', 'Quantity Ack', 4, 6, 'length', `${qty}`));
        summary = `← Ack Slave #${slaveId} ${FC_NAMES[fc]} @ 0x${startAddr.toString(16).toUpperCase().padStart(4, '0')} (qty ${qty})`;
      } else {
        role = 'master_req';
        const byteCount = raw[6];
        spans.push(makeSpan(raw, 'startAddress', 'Start Address', 2, 4, 'payload', `0x${startAddr.toString(16).toUpperCase().padStart(4, '0')}`));
        spans.push(makeSpan(raw, 'quantity', 'Quantity', 4, 6, 'length', `${qty}`));
        spans.push(makeSpan(raw, 'byteCount', 'Byte Count', 6, 7, 'length', `${byteCount}`));
        spans.push(makeSpan(raw, 'data', 'Write Data', 7, raw.length - 2, 'payload', bytesToHex(raw.subarray(7, raw.length - 2))));
        if (crcOk && fc === 16) {
          for (let i = 0; i < qty; i++) {
            const off = 7 + i * 2;
            if (off + 1 >= raw.length - 2) break;
            registerUpdates.push({
              slaveId,
              registerType: 'holding',
              address: startAddr + i,
              rawValue: (raw[off] << 8) | raw[off + 1],
            });
          }
        }
        summary = `→ Write Slave #${slaveId} ${FC_NAMES[fc]} @ 0x${startAddr.toString(16).toUpperCase().padStart(4, '0')} (qty ${qty})`;
      }
    }

    spans.push(
      makeSpan(
        raw,
        'crc',
        'CRC-16 Modbus',
        raw.length - 2,
        raw.length,
        crcOk ? 'checksum' : 'error',
        crcOk ? `${actualHex} (OK)` : `${actualHex} (ERR exp ${expectedHex})`
      )
    );

    return {
      protocolId: 'modbus-rtu',
      protocolName: 'Modbus RTU',
      valid: crcOk,
      checksumValid: crcOk,
      expectedChecksumHex: expectedHex,
      actualChecksumHex: actualHex,
      role,
      deviceAddress: slaveId,
      commandCode: fc,
      summary,
      spans,
      fields,
      registerUpdates,
      errorReason: crcOk ? undefined : `CRC mismatch (actual ${actualHex}, expected ${expectedHex})`,
    };
  },

  encode(cmd): Uint8Array {
    const slaveId = (cmd.slaveId ?? 1) & 0xff;
    const fc = cmd.functionCode ?? (cmd.action === 'modbus_write' ? 6 : 3);
    const start = cmd.startAddress ?? 0;
    const qty = cmd.quantity ?? 1;

    if (fc === 1 || fc === 2 || fc === 3 || fc === 4) {
      const pdu = new Uint8Array([
        slaveId,
        fc,
        (start >>> 8) & 0xff,
        start & 0xff,
        (qty >>> 8) & 0xff,
        qty & 0xff,
      ]);
      return appendChecksum('crc16_modbus', pdu);
    }

    if (fc === 5) {
      const on = Boolean(cmd.values?.[0]);
      const v = on ? 0xff00 : 0x0000;
      const pdu = new Uint8Array([
        slaveId,
        5,
        (start >>> 8) & 0xff,
        start & 0xff,
        (v >>> 8) & 0xff,
        v & 0xff,
      ]);
      return appendChecksum('crc16_modbus', pdu);
    }

    if (fc === 6) {
      const val = Number(cmd.values?.[0] ?? 0) & 0xffff;
      const pdu = new Uint8Array([
        slaveId,
        6,
        (start >>> 8) & 0xff,
        start & 0xff,
        (val >>> 8) & 0xff,
        val & 0xff,
      ]);
      return appendChecksum('crc16_modbus', pdu);
    }

    if (fc === 16) {
      const vals = (cmd.values ?? [0]).map((v) => Number(v) & 0xffff);
      const byteCount = vals.length * 2;
      const pdu = new Uint8Array(7 + byteCount);
      pdu[0] = slaveId;
      pdu[1] = 16;
      pdu[2] = (start >>> 8) & 0xff;
      pdu[3] = start & 0xff;
      pdu[4] = (vals.length >>> 8) & 0xff;
      pdu[5] = vals.length & 0xff;
      pdu[6] = byteCount;
      for (let i = 0; i < vals.length; i++) {
        pdu[7 + i * 2] = (vals[i] >>> 8) & 0xff;
        pdu[8 + i * 2] = vals[i] & 0xff;
      }
      return appendChecksum('crc16_modbus', pdu);
    }

    throw new Error(`Unsupported Modbus RTU FC ${fc}`);
  },

  autoRespond(req, decoded, slaveState, targetSlaveId): Uint8Array | null {
    if (!decoded.valid || decoded.role !== 'master_req') return null;
    if (req.length < 6 || req[0] !== targetSlaveId) return null;
    const fc = req[1];
    const start = (req[2] << 8) | req[3];

    if (fc === 3 || fc === 4) {
      const qty = Math.min(125, (req[4] << 8) | req[5]);
      const pdu = new Uint8Array(3 + qty * 2);
      pdu[0] = targetSlaveId;
      pdu[1] = fc;
      pdu[2] = qty * 2;
      const regType = fc === 3 ? 'holding' : 'input';
      for (let i = 0; i < qty; i++) {
        const val = slaveState.getRegister(regType, start + i);
        pdu[3 + i * 2] = (val >>> 8) & 0xff;
        pdu[4 + i * 2] = val & 0xff;
      }
      return appendChecksum('crc16_modbus', pdu);
    }

    if (fc === 1 || fc === 2) {
      const qty = Math.min(2000, (req[4] << 8) | req[5]);
      const byteCount = Math.ceil(qty / 8);
      const pdu = new Uint8Array(3 + byteCount);
      pdu[0] = targetSlaveId;
      pdu[1] = fc;
      pdu[2] = byteCount;
      const cType = fc === 1 ? 'coil' : 'discrete';
      for (let i = 0; i < qty; i++) {
        if (slaveState.getCoil(cType, start + i)) {
          pdu[3 + Math.floor(i / 8)] |= 1 << (i % 8);
        }
      }
      return appendChecksum('crc16_modbus', pdu);
    }

    if (fc === 5) {
      const val = (req[4] << 8) | req[5];
      slaveState.setCoil('coil', start, val === 0xff00);
      return new Uint8Array(req.subarray(0, 8));
    }

    if (fc === 6) {
      const val = (req[4] << 8) | req[5];
      slaveState.setRegister('holding', start, val);
      return new Uint8Array(req.subarray(0, 8));
    }

    if (fc === 16 && req.length >= 9) {
      const qty = (req[4] << 8) | req[5];
      for (let i = 0; i < qty; i++) {
        const off = 7 + i * 2;
        if (off + 1 < req.length - 2) {
          slaveState.setRegister('holding', start + i, (req[off] << 8) | req[off + 1]);
        }
      }
      return appendChecksum('crc16_modbus', req.subarray(0, 6));
    }

    return appendChecksum('crc16_modbus', new Uint8Array([targetSlaveId, fc | 0x80, 0x01]));
  },
});
