import type { SequenceRunResult, SequenceStep, SequenceStepResult } from '@serial-nexus/shared';
import { compareValues } from './SerialSession.js';
import type { SessionManager } from './SessionManager.js';

export class SequenceRunner {
  constructor(private readonly manager: SessionManager) {}

  async run(steps: SequenceStep[]): Promise<SequenceRunResult> {
    const startedAtMs = Date.now();
    const results: SequenceStepResult[] = [];
    let allPassed = true;

    for (const step of steps) {
      const stepStart = Date.now();
      try {
        const res = await this.executeStep(step, startedAtMs);
        const elapsedMs = Date.now() - stepStart;
        results.push({
          stepId: step.id,
          type: step.type,
          passed: res.passed,
          elapsedMs,
          actual: res.actual,
          detail: res.detail,
        });
        if (!res.passed) {
          allPassed = false;
          break;
        }
      } catch (err) {
        allPassed = false;
        results.push({
          stepId: step.id,
          type: step.type,
          passed: false,
          elapsedMs: Date.now() - stepStart,
          detail: err instanceof Error ? err.message : String(err),
        });
        break;
      }
    }

    return {
      passed: allPassed,
      totalElapsedMs: Date.now() - startedAtMs,
      startedAtMs,
      steps: results,
    };
  }

  private async executeStep(
    step: SequenceStep,
    sequenceStartedAtMs: number
  ): Promise<{ passed: boolean; actual?: string | number | boolean | null; detail: string }> {
    if (step.type === 'wait_ms') {
      await new Promise((r) => setTimeout(r, Math.max(0, step.ms)));
      return { passed: true, detail: `Waited ${step.ms} ms` };
    }

    const session = this.manager.getSession(step.sessionId);
    if (!session) {
      throw new Error(`Session "${step.sessionId}" not found`);
    }

    if (step.type === 'tx_hex') {
      const res = await session.sendFromInput({
        mode: 'hex',
        payload: step.hex,
        appendChecksum: step.appendChecksum,
        expectResponse: false,
      });
      return { passed: true, actual: res.rawHex, detail: `Sent ${res.rawHex}` };
    }

    if (step.type === 'modbus_write') {
      const plugin = this.manager.registry.getPlugin('modbus-rtu');
      const bytes = plugin.encode!(
        {
          action: 'modbus_write',
          slaveId: step.slaveId,
          functionCode: step.isCoil ? 5 : 6,
          startAddress: step.address,
          values: [step.isCoil ? (step.value ? 1 : 0) : step.value],
        },
        { sessionId: session.id }
      );
      const res = await session.sendRaw(bytes, { expectResponse: true, timeoutMs: session.responseTimeoutMs });
      return {
        passed: !res.timedOut && Boolean(res.responsePacket?.valid),
        actual: res.responsePacket?.summary ?? 'TIMEOUT',
        detail: res.timedOut
          ? 'Modbus write timed out'
          : `Modbus write ack: ${res.responsePacket?.summary}`,
      };
    }

    if (step.type === 'modbus_read') {
      const plugin = this.manager.registry.getPlugin('modbus-rtu');
      const bytes = plugin.encode!(
        {
          action: 'modbus_read',
          slaveId: step.slaveId,
          functionCode: step.functionCode ?? 3,
          startAddress: step.startAddress,
          quantity: step.quantity,
        },
        { sessionId: session.id }
      );
      const res = await session.sendRaw(bytes, { expectResponse: true, timeoutMs: session.responseTimeoutMs });
      return {
        passed: !res.timedOut && Boolean(res.responsePacket?.valid),
        actual: res.responsePacket?.summary ?? 'TIMEOUT',
        detail: res.timedOut
          ? 'Modbus read timed out'
          : `Read OK: ${res.responsePacket?.summary}`,
      };
    }

    if (step.type === 'set_slave_register') {
      await session.updateConfig({
        slaveConfig: {
          ...session.slaveConfig,
          registers: { ...session.slaveConfig.registers, [step.address]: step.value & 0xffff },
        },
      });
      return {
        passed: true,
        actual: step.value,
        detail: `Set slave reg 0x${step.address.toString(16)} = ${step.value}`,
      };
    }

    if (step.type === 'assert_watch') {
      const timeoutMs = step.timeoutMs ?? 2000;
      const deadline = Date.now() + timeoutMs;
      let latestActual: string | number | boolean | null = null;

      while (Date.now() <= deadline) {
        const watches = session.getWatchItems();
        const item = watches.find(
          (w) =>
            w.key === step.watchKey ||
            w.key.endsWith(`:${step.watchKey}`) ||
            w.name.toLowerCase() === step.watchKey.toLowerCase()
        );
        if (item) {
          latestActual = item.scaledValue;
          if (compareValues(item.scaledValue, step.operator, step.expected)) {
            return {
              passed: true,
              actual: item.scaledValue,
              detail: `Matched ${item.name} (${item.scaledValue}) ${step.operator} ${step.expected}`,
            };
          }
        }
        await new Promise((r) => setTimeout(r, 60));
      }

      return {
        passed: false,
        actual: latestActual,
        detail: `Watch assertion failed within ${timeoutMs}ms: ${step.watchKey} actual=${latestActual} expected ${step.operator} ${step.expected}`,
      };
    }

    if (step.type === 'assert_packet') {
      const withinMs = step.withinMs ?? 2000;
      const sinceTs = sequenceStartedAtMs - 100;
      const deadline = Date.now() + withinMs;

      while (Date.now() <= deadline) {
        const packets = session.getPackets({ limit: 150 });
        const hit = packets.find((p) => {
          if (p.timestampMs < sinceTs) return false;
          if (step.role && p.role !== step.role) return false;
          if (
            step.containsHex &&
            !p.rawHex.replace(/\s+/g, '').includes(step.containsHex.replace(/\s+/g, '').toUpperCase())
          ) {
            return false;
          }
          if (
            step.summaryContains &&
            !p.summary.toLowerCase().includes(step.summaryContains.toLowerCase())
          ) {
            return false;
          }
          return true;
        });
        if (hit) {
          return {
            passed: true,
            actual: hit.summary,
            detail: `Matched packet #${hit.seq}: ${hit.summary}`,
          };
        }
        await new Promise((r) => setTimeout(r, 60));
      }

      return {
        passed: false,
        actual: null,
        detail: `No matching packet observed within ${withinMs}ms`,
      };
    }

    throw new Error('Unknown sequence step');
  }
}
