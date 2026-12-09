import { createHash } from 'node:crypto';
import type { CaptarEvent } from '@captar/types';

export interface OTelSpanRecord {
  traceId: string;
  spanId: string;
  name: string;
  attributes: Record<string, string | number | boolean>;
}

// Preserve valid external IDs and map legacy/prefixed IDs consistently across events.
function otelId(value: string, length: 16 | 32): string {
  if (value.length === length && /^[0-9a-f]+$/i.test(value) && !/^0+$/.test(value)) {
    return value.toLowerCase();
  }
  const hex = createHash('sha256').update(value).digest('hex').slice(0, length);
  return /^0+$/.test(hex) ? '1'.padStart(length, '0') : hex;
}

export function eventToSpanRecord(event: CaptarEvent): OTelSpanRecord {
  return {
    traceId: otelId(event.trace.traceId, 32),
    spanId: otelId(event.trace.spanId, 16),
    name: event.span?.name ?? event.type,
    attributes: {
      'captar.trace_id': event.trace.traceId,
      'captar.span_id': event.trace.spanId,
      sessionId: event.sessionId,
      project: event.project ?? 'unknown',
      eventType: event.type,
      ...(event.span
        ? {
            spanKind: event.span.kind,
            spanStatus: event.span.status,
          }
        : {}),
    },
  };
}
