/**
 * Performance Core slice E — the super admin's KPI record correction (the writer behind the admin KPI list's form).
 *
 * Mirrors OneHR's `admin_person_kpi` (POST /admin/users/<uid>/kpi, app.py:141998 at cc994df2):
 *  - only the super admin edits another person's KPI record (`_kpi_mod_edit_ok`, app.py:141956; ai-hr: slice A's
 *    `performance.kpi_record.correct`, tenant, through slice B's `correctionRefusal`); BG and BU admins are view only;
 *  - the person is picked from the list, never a typed ID (`_admin_list_choice`, app.py:142503): the request names
 *    the picked employment and the line or plan, and the server checks the line belongs to that person and that
 *    person is in the admin's reach;
 *  - a weight stays 0-100 (the weight gate, app.py:134174 / 134217); a reason is required for a method or unit change,
 *    as OneHR asks it (`reasonRequired`); any reason given is at most 300 words and screened by
 *    `storedTextRefusal`, and each correction writes ONE `onehr_kpi_correction` audit row in the same transaction.
 * The value before is read from the database, never taken from the form. Nothing here computes a Total KPI score.
 */
import { and, eq, ne } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { onehrKpiCorrection, onehrKpiLine, onehrKpiPlan } from '@/db/onehr-core-schema';
import type { CoreRole } from './core-permissions';
import { adminKpiList, type CoreReadOptions, type CoreReadStore, type CoreViewer } from './core-read-service';
import {
  BU_LINE_FIELDS, LINE_FIELDS, PLAN_FIELDS, REQUIRED_FIELDS, canCorrectKpiRecord, correctionAudit, correctionRefusal,
  type CorrectionAudit, type CorrectionField,
} from './core-kpi-record';

/** What the form posts. `before` is never posted: the writer reads it. */
export interface CorrectionInput {
  employmentId: string; target: 'line' | 'plan'; targetId: string; field: string; after: string; reason: string;
}
export interface CorrectionActor { userId: string | null; roles: readonly CoreRole[] }
export interface CorrectionTarget {
  employmentId: string; year: number; value: string | number | null;
  /** True for a line that holds a unit's KPI. */
  buOwned?: boolean;
}

/** The store the writer needs, one row at a time (a correction is one person, one field). */
export interface CorrectionStore {
  /** The line or plan of `year`, with the field's current value; null when there is none. */
  readTarget(target: 'line' | 'plan', targetId: string, field: CorrectionField, year: number): Promise<CorrectionTarget | null>;
  /** True when another line of the person's year already holds this position (the unique order). */
  positionTaken(targetId: string, position: number): Promise<boolean>;
  apply(target: 'line' | 'plan', targetId: string, field: CorrectionField, after: string | number | null): Promise<void>;
  insertAudit(row: CorrectionAudit & { employmentId: string; year: number }): Promise<void>;
}

export type CorrectionResult = { ok: true; audit: CorrectionAudit } | { refused: string };

const NUMERIC: ReadonlySet<CorrectionField> = new Set(['weight', 'midYearTarget', 'yearEndTarget', 'position']);

export const CORRECTION_REFUSALS = {
  notFound: 'That KPI record is not found.',
  notInReach: 'That person is not in your list.',
  buLine: 'This KPI belongs to the unit: only its weight can be changed here.',
  noActor: 'Sign in again to correct a record.',
  required: 'This field cannot be left empty.',
  number: 'Enter a number.',
  position: 'The order is a whole number from 1 to 999, not used by another line.',
  weightDecimals: 'A weight has at most 2 decimals.',
  targetDecimals: 'A target has at most 4 decimals.',
  targetSize: 'That target is too large.',
} as const;

/** A plain decimal: no exponent, hex or separators (`Number` would take '1e3', '0x10'). */
const PLAIN_NUMBER = /^-?(\d+(\.\d*)?|\.\d+)$/;
const POSITION_MAX = 999;
/** Eleven digits and four decimals stay exact in a JavaScript number, well inside numeric(20,4). */
const TARGET_MAX = 99_999_999_999;

/** The form's value as stored: numbers for numeric fields, null for an empty optional field. */
export function parseAfter(field: CorrectionField, raw: string): { value: string | number | null } | { refused: string } {
  const text = raw.trim();
  if (!text) return REQUIRED_FIELDS.has(field) ? { refused: CORRECTION_REFUSALS.required } : { value: null };
  if (!NUMERIC.has(field)) return { value: text };
  // Only what the column keeps exactly, so the stored value and its audit line are always the same number.
  const n = PLAIN_NUMBER.test(text) ? Number(text) : NaN;
  if (!Number.isFinite(n)) return { refused: CORRECTION_REFUSALS.number };
  if (field === 'position') return Number.isInteger(n) && n >= 1 && n <= POSITION_MAX ? { value: n } : { refused: CORRECTION_REFUSALS.position };
  const decimals = (text.split('.')[1] ?? '').replace(/0+$/, '').length;
  if (field === 'weight') return decimals <= 2 ? { value: n } : { refused: CORRECTION_REFUSALS.weightDecimals };
  if (decimals > 4) return { refused: CORRECTION_REFUSALS.targetDecimals };
  return Math.abs(n) <= TARGET_MAX ? { value: n } : { refused: CORRECTION_REFUSALS.targetSize };
}

function isField(target: 'line' | 'plan', field: string): field is CorrectionField {
  return (target === 'line' ? (LINE_FIELDS as readonly string[]) : (PLAN_FIELDS as readonly string[])).includes(field);
}

/**
 * The correction, refusals first and nothing written on any refusal. `inReach` holds the employment ids the actor's
 * admin list shows (slice C's `adminKpiList`); `year` is the record year (2027).
 */
export async function correctKpiRecord(
  store: CorrectionStore, actor: CorrectionActor, input: CorrectionInput, inReach: ReadonlySet<string>, year: number,
): Promise<CorrectionResult> {
  // The ability first, before any read (OneHR `_kpi_mod_edit_ok`, app.py:141956).
  if (!canCorrectKpiRecord(actor.roles)) return { refused: 'Only the super admin corrects a KPI record.' };
  if (!actor.userId) return { refused: CORRECTION_REFUSALS.noActor };
  if (input.target !== 'line' && input.target !== 'plan') return { refused: CORRECTION_REFUSALS.notFound };
  if (!isField(input.target, input.field)) return { refused: 'That field cannot be corrected here.' };
  if (!inReach.has(input.employmentId)) return { refused: CORRECTION_REFUSALS.notInReach };
  const current = await store.readTarget(input.target, input.targetId, input.field, year);
  if (!current || current.employmentId !== input.employmentId) return { refused: CORRECTION_REFUSALS.notFound };
  if (current.buOwned && !BU_LINE_FIELDS.has(input.field)) return { refused: CORRECTION_REFUSALS.buLine };
  const after = parseAfter(input.field, input.after);
  if ('refused' in after) return after;
  const req = { target: input.target, targetId: input.targetId, field: input.field, before: current.value, after: after.value, reason: input.reason };
  const refused = correctionRefusal(actor.roles, req);
  if (refused) return { refused };
  if (input.field === 'position' && typeof after.value === 'number' && (await store.positionTaken(input.targetId, after.value))) {
    return { refused: CORRECTION_REFUSALS.position };
  }
  const audit = correctionAudit(actor.userId, req);
  await store.apply(input.target, input.targetId, input.field, after.value);
  await store.insertAudit({ ...audit, employmentId: current.employmentId, year: current.year });
  return { ok: true, audit };
}

/** The form's fields, read as text; anything missing is an empty string (the writer refuses it). */
export function correctionInputOf(form: FormData): CorrectionInput {
  const t = (k: string) => { const v = form.get(k); return typeof v === 'string' ? v : ''; };
  const [target, targetId] = t('target').split(':', 2) as [string, string | undefined];
  return {
    employmentId: t('employmentId'), target: target === 'plan' ? 'plan' : target === 'line' ? 'line' : ('' as 'line'),
    targetId: targetId ?? '', field: t('field'), after: t('after'), reason: t('reason'),
  };
}

/**
 * The server action's whole body, for a signed-in viewer: the ability first (no read without it), then the admin's own
 * list (slice C `adminKpiList`) as the people in reach, then the writer. Every refusal is returned, never thrown.
 */
export async function correctForViewer(
  rt: { store: CoreReadStore; viewer: CoreViewer | null; options: CoreReadOptions }, actorUserId: string | null,
  store: CorrectionStore, input: CorrectionInput,
): Promise<CorrectionResult> {
  const roles = rt.viewer?.roles ?? [];
  if (!rt.viewer || !canCorrectKpiRecord(roles)) return { refused: 'Only the super admin corrects a KPI record.' };
  const people = await adminKpiList(rt.store, rt.viewer, rt.options);
  const inReach = new Set(people.filter((p) => p.hasRecord).map((p) => p.employmentId));
  return correctKpiRecord(store, { userId: actorUserId, roles }, input, inReach, rt.options.year);
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** A numeric column comes back from Postgres as text ("40.00"): compare and audit it as a number. */
const fromDb = (field: CorrectionField, v: unknown): string | number | null =>
  v === null || v === undefined ? null : NUMERIC.has(field) ? Number(v) : String(v);
const toDb = (field: CorrectionField, v: string | number | null): string | number | null =>
  v === null ? null : field === 'position' ? Number(v) : NUMERIC.has(field) ? String(v) : v;

/** The Drizzle store inside the caller's tenant transaction (RLS keeps it to the tenant). */
export function createDrizzleCorrectionStore(tx: Tx, tenantId: string): CorrectionStore {
  return {
    // FOR UPDATE: a second correction of the same record waits, so its audit's 'before' is what the first one wrote.
    async readTarget(target, targetId, field, year) {
      if (!UUID.test(targetId)) return null; // a posted id that is no uuid is not found, never a database error
      if (target === 'line') {
        const rows = await tx.select().from(onehrKpiLine)
          .where(and(eq(onehrKpiLine.id, targetId), eq(onehrKpiLine.year, year))).limit(1).for('update');
        const r = rows[0];
        return r ? {
          employmentId: r.employmentId, year: r.year, value: fromDb(field, (r as Record<string, unknown>)[field]), buOwned: r.buKpiRef !== null,
        } : null;
      }
      const rows = await tx.select().from(onehrKpiPlan)
        .where(and(eq(onehrKpiPlan.id, targetId), eq(onehrKpiPlan.year, year))).limit(1).for('update');
      const r = rows[0];
      return r ? { employmentId: r.employmentId, year: r.year, value: fromDb(field, (r as Record<string, unknown>)[field]) } : null;
    },
    async positionTaken(targetId, position) {
      const line = (await tx.select().from(onehrKpiLine).where(eq(onehrKpiLine.id, targetId)).limit(1))[0];
      if (!line) return false;
      const clash = await tx.select({ id: onehrKpiLine.id }).from(onehrKpiLine).where(and(
        eq(onehrKpiLine.employmentId, line.employmentId), eq(onehrKpiLine.year, line.year),
        eq(onehrKpiLine.position, position), ne(onehrKpiLine.id, targetId),
      )).limit(1);
      return clash.length > 0;
    },
    async apply(target, targetId, field, after) {
      const set = { [field]: toDb(field, after), updatedAt: new Date() };
      if (target === 'line') await tx.update(onehrKpiLine).set(set).where(eq(onehrKpiLine.id, targetId));
      else await tx.update(onehrKpiPlan).set(set).where(eq(onehrKpiPlan.id, targetId));
    },
    async insertAudit(row) {
      await tx.insert(onehrKpiCorrection).values({
        tenantId, employmentId: row.employmentId, year: row.year, target: row.target, targetId: row.targetId,
        field: row.field, beforeValue: row.beforeValue, afterValue: row.afterValue, reason: row.reason,
        actorUserId: row.actorUserId,
      });
    },
  };
}
