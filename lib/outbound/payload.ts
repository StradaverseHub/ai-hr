/**
 * Board 4972accf (API Builder, Stage 1) — what a receiver gets.
 *
 *  Envelope (default):  {deliveryId, runId, dataset, test, mode, sentAt, batch, batches, records:[{recordId, ...fields}]}
 *  Plain list:          [{recordId, ...fields}, ...]   (for receivers that take an array only)
 *
 * The delivery id is also sent as the X-Delivery-Id header. It is derived from the run and the batch number, so a
 * retry of the same batch carries the same id (a receiver that honours it never stores a batch twice). The record id
 * is stable per ACTION for an employment (keyed hash with the action's own salt): a receiver can update a record
 * instead of adding it twice, and it is not an internal database id.
 *
 * Batches: at most `batchSize` records (default 500) and at most 5 MB of JSON each. Values are the reader's stable
 * values (codes and ISO dates, never a translated label); an unavailable value is null.
 */
import { createHash, createHmac } from 'node:crypto';
import type { MasterCell } from '../employee-master-report';
import { EGRESS_MAX_BODY_BYTES } from './egress';

export const DEFAULT_BATCH_SIZE = 500;
export const MAX_BATCH_SIZE = 1000;
export const BATCH_MAX_BYTES = EGRESS_MAX_BODY_BYTES;

export type ApiDataset = 'employees';
export type ApiSendMode = 'all';
export type ApiBodyShape = 'envelope' | 'list';
export type ApiRecord = { recordId: string } & Record<string, string | number | boolean | null>;

/** A stable id for (action, employment): HMAC-SHA256 under the action's salt, 26 base32 characters. */
export function apiRecordId(actionSalt: string, employmentId: string): string {
  if (!/^[0-9a-f]{64}$/.test(actionSalt)) throw new Error('apiRecordId: the action salt must be 32 random bytes in hex');
  const digest = createHmac('sha256', Buffer.from(actionSalt, 'hex')).update(`employment:${employmentId}`).digest();
  return base32(digest.subarray(0, 16));
}

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
function base32(bytes: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** A UUID-shaped id derived from the run and the batch number (version nibble 8: name-based, application-defined). */
export function apiDeliveryId(runId: string, batch: number): string {
  const hex = createHash('sha256').update(`api-delivery:${runId}:${batch}`).digest('hex').slice(0, 32).split('');
  hex[12] = '8';
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const h = hex.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** A cell's stable value for the receiver. */
export function apiCellValue(cell: MasterCell | undefined): string | number | boolean | null {
  if (!cell || cell.unavailable) return null;
  const value = cell.value;
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  return value ?? null;
}

/** One record: the record id, then each chosen field under the receiver's name, in the chosen order. */
export function apiRecord(recordId: string, fields: readonly { id: string; key: string }[], cells: ReadonlyMap<string, MasterCell> | Record<string, MasterCell>): ApiRecord {
  const get = (id: string) => cells instanceof Map ? cells.get(id) : (cells as Record<string, MasterCell>)[id];
  const record: ApiRecord = { recordId };
  for (const field of fields) record[field.key] = apiCellValue(get(field.id));
  return record;
}

export type ApiBatchBody = { deliveryId: string; batch: number; batches: number; records: number; body: string };

/**
 * Split records into batches of at most `batchSize` records and BATCH_MAX_BYTES of JSON, then render each body.
 * A single record larger than the byte limit refuses (it could never be sent).
 */
export function apiBatches(input: {
  runId: string; dataset: ApiDataset; test: boolean; mode: ApiSendMode; sentAt: Date; shape: ApiBodyShape;
  batchSize?: number; records: readonly ApiRecord[]; maxBytes?: number;
}): ApiBatchBody[] {
  const size = input.batchSize ?? DEFAULT_BATCH_SIZE;
  if (!Number.isInteger(size) || size < 1 || size > MAX_BATCH_SIZE) throw new Error('apiBatches: batch size out of range');
  const maxBytes = input.maxBytes ?? BATCH_MAX_BYTES;
  // The envelope's own bytes with placeholders as long as the real values (batch numbers up to 6 digits).
  const overhead = Buffer.byteLength(JSON.stringify({ deliveryId: apiDeliveryId(input.runId, 0), runId: input.runId, dataset: input.dataset, test: input.test, mode: input.mode, sentAt: input.sentAt.toISOString(), batch: 999999, batches: 999999, records: [] }));
  const groups: ApiRecord[][] = [];
  let current: ApiRecord[] = [], bytes = overhead;
  for (const record of input.records) {
    const length = Buffer.byteLength(JSON.stringify(record)) + 1;
    if (overhead + length > maxBytes) throw new Error('apiBatches: one record is larger than a batch may be');
    if (current.length && (current.length >= size || bytes + length > maxBytes)) { groups.push(current); current = []; bytes = overhead; }
    current.push(record); bytes += length;
  }
  if (current.length) groups.push(current);
  return groups.map((records, index) => {
    const batch = index + 1, deliveryId = apiDeliveryId(input.runId, batch);
    const body = input.shape === 'list'
      ? JSON.stringify(records)
      : JSON.stringify({ deliveryId, runId: input.runId, dataset: input.dataset, test: input.test, mode: input.mode, sentAt: input.sentAt.toISOString(), batch, batches: groups.length, records });
    return { deliveryId, batch, batches: groups.length, records: records.length, body };
  });
}
