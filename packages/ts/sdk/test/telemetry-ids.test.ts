import { expect, it } from 'vitest';
import type { CaptarEvent } from '@captar/types';
import { createId } from '@captar/utils';
import { eventToSpanRecord } from '../src/internal/telemetry.js';

function record(traceId: string, spanId: string) {
  const event: CaptarEvent = {
    id: 'e',
    type: 'session.started',
    timestamp: '',
    sessionId: 's',
    trace: { traceId, spanId },
    data: {},
  };
  return eventToSpanRecord(event);
}
it('keeps prefixed entity IDs and exports stable nonzero hex identifiers for old receipts', () => {
  expect(createId('session')).toMatch(/^session_[\da-f-]{36}$/);
  const mapped = record('trace_old', 'span_old');
  expect(mapped.traceId).toMatch(/^[a-f0-9]{32}$/);
  expect(mapped.spanId).toMatch(/^[a-f0-9]{16}$/);
  expect(mapped.attributes['captar.trace_id']).toBe('trace_old');
  expect(record('trace_old', 'another').traceId).toBe(mapped.traceId);
  expect(record('trace_old', 'span_old').spanId).toBe(mapped.spanId);
  expect(record('0'.repeat(32), '0'.repeat(16)).spanId).not.toBe('0'.repeat(16));
  expect(record('A'.repeat(32), 'B'.repeat(16))).toMatchObject({
    traceId: 'a'.repeat(32),
    spanId: 'b'.repeat(16),
  });
});
