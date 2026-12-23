/**
 * Board 4972accf (API Builder, Stage 1) — lib/outbound/payload.ts: the body, the batches, the delivery and record ids.
 */
import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { apiBatches, apiCellValue, apiDeliveryId, apiRecord, apiRecordId, type ApiRecord } from '../lib/outbound/payload';

const salt = 'a'.repeat(64), otherSalt = 'b'.repeat(64);
const run = '7d1f0b0e-1111-4c2a-9a55-000000000001';
const base = { runId: run, dataset: 'employees' as const, test: false, mode: 'all' as const, sentAt: new Date('2026-12-23T08:00:00Z'), shape: 'envelope' as const };
const records = (n: number, pad = 0): ApiRecord[] => Array.from({ length: n }, (_, i) => ({ recordId: `r${i}`, employeeId: `E${i}`, note: 'x'.repeat(pad) }));

describe('ids', () => {
  it('a record id is stable for the same action and employment, different across actions, and not the employment id', () => {
    const employment = '0d6b8a52-2f0e-4c1b-8d1e-5a1f00000001';
    expect(apiRecordId(salt, employment)).toBe(apiRecordId(salt, employment));
    expect(apiRecordId(salt, employment)).not.toBe(apiRecordId(otherSalt, employment));
    expect(apiRecordId(salt, employment)).toMatch(/^[a-z2-7]{26}$/);
    expect(apiRecordId(salt, employment)).not.toContain('0d6b8a52');
  });
  it('refuses a salt that is not 32 bytes of hex', () => {
    expect(() => apiRecordId('short', 'e')).toThrow();
  });
  it('a delivery id is the same for the same run and batch (a retry), different otherwise, and uuid-shaped', () => {
    expect(apiDeliveryId(run, 1)).toBe(apiDeliveryId(run, 1));
    expect(apiDeliveryId(run, 1)).not.toBe(apiDeliveryId(run, 2));
    expect(apiDeliveryId(run, 1)).not.toBe(apiDeliveryId(randomBytes(16).toString('hex'), 1));
    expect(apiDeliveryId(run, 1)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('records', () => {
  it('puts each chosen field under its receiver name in order; unavailable and missing values are null', () => {
    const record = apiRecord('rid', [{ id: 'f.code', key: 'employee_no' }, { id: 'f.join', key: 'joined' }, { id: 'f.gone', key: 'gone' }, { id: 'f.none', key: 'none' }],
      new Map([['f.code', { value: 'E001', display: 'E001' }], ['f.join', { value: '2026-01-31' }], ['f.gone', { value: 'x', unavailable: 'not-recorded' as const }]]));
    expect(JSON.stringify(record)).toBe('{"recordId":"rid","employee_no":"E001","joined":"2026-01-31","gone":null,"none":null}');
  });
  it('sends the stable value, never the display label, and no non-finite number', () => {
    expect(apiCellValue({ value: 'active', display: 'Active' })).toBe('active');
    expect(apiCellValue({ value: Number.NaN })).toBeNull();
    expect(apiCellValue({ value: false })).toBe(false);
  });
});

describe('batches', () => {
  it('the envelope carries the delivery id, run, dataset, test flag, mode, time and batch position', () => {
    const [only] = apiBatches({ ...base, records: records(2) });
    expect(JSON.parse(only.body)).toEqual({ deliveryId: apiDeliveryId(run, 1), runId: run, dataset: 'employees', test: false, mode: 'all', sentAt: '2026-12-23T08:00:00.000Z', batch: 1, batches: 1, records: records(2) });
    expect(only).toMatchObject({ batch: 1, batches: 1, records: 2, deliveryId: apiDeliveryId(run, 1) });
  });
  it('a plain list sends the records array only', () => {
    expect(JSON.parse(apiBatches({ ...base, shape: 'list', records: records(3) })[0].body)).toEqual(records(3));
  });
  it('splits by count: 1,201 records in batches of 500 → 500, 500, 201, numbered 1..3 of 3', () => {
    const out = apiBatches({ ...base, records: records(1201) });
    expect(out.map(b => [b.batch, b.batches, b.records])).toEqual([[1, 3, 500], [2, 3, 500], [3, 3, 201]]);
    expect(out.flatMap(b => JSON.parse(b.body).records.map((r: ApiRecord) => r.recordId))).toEqual(records(1201).map(r => r.recordId));
  });
  it('splits by size so no body is over the byte limit', () => {
    const out = apiBatches({ ...base, records: records(50, 900), maxBytes: 10_000 });
    expect(out.length).toBeGreaterThan(1);
    for (const batch of out) expect(Buffer.byteLength(batch.body)).toBeLessThanOrEqual(10_000);
    expect(out.reduce((n, b) => n + b.records, 0)).toBe(50);
  });
  it('a single record larger than a batch refuses', () => {
    expect(() => apiBatches({ ...base, records: records(1, 20_000), maxBytes: 10_000 })).toThrow('larger than a batch');
  });
  it('refuses a batch size outside 1..1000, and no records give no batch', () => {
    expect(() => apiBatches({ ...base, batchSize: 0, records: records(1) })).toThrow();
    expect(() => apiBatches({ ...base, batchSize: 1001, records: records(1) })).toThrow();
    expect(apiBatches({ ...base, records: [] })).toEqual([]);
  });
});
