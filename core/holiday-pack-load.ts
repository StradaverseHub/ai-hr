/**
 * Board 0c726f32 — System Configuration > Holiday: load a country pack's published public holiday calendar
 * (Malaysia 2027 first) into the tenant's Holiday master, on the shared bulk-job kernel (migration 10220,
 * bulk_job_kind 'holiday_pack_load', default lane).
 *
 * WHO. An HR administrator (lib/authz-model isAdmin) whose ROLE covers at least one company of the pack's country
 * (core/read.ts allowedCompaniesTx filtered by core/admin-company-scope.ts isRoleCovered; working at a company never
 * counts). Holidays are tenant-wide rows (no company column), so the company check decides only whether the person may
 * load this country's calendar at all: an administrator of a Singapore company alone is refused a Malaysia load. The
 * check runs at preview, at admission (same transaction) and again in every step, under the creator's current grants.
 *
 * WHAT. Three answers per published row, by the holiday_uq key (tenant, country, date, state or national, no company,
 * no holiday group):
 *  - add:     nothing on that key: created through core/admin.ts createHolidayTx (the Holidays dialog's own writer:
 *             the Access and leave-dependency write locks, the state check, holiday.created), so a loaded holiday has
 *             the same checks and audit trail as a hand-added one;
 *  - already: a row on that key with the same name (case and spacing ignored): skipped, never duplicated;
 *  - clash:   a row on that key with a different name: listed for HR, never overwritten.
 * 2f9fa1de: the state rows this load creates for a holiday published for several states share one holiday_set_id
 * (packHolidaySetId), so the Holidays list shows the holiday once. Running the load twice adds nothing the second time. A state row only ever creates a holiday for the state the
 * published table names (the pack's own state list, checked again by createHolidayTx).
 *
 * HOW. prepare cuts the rows into steps of HOLIDAY_PACK_STEP_SIZE (about ten), each its own short chunk transaction
 * (endChunk), so the replacement-holiday re-queue every holiday row fires (migration 0547, one upsert per employment of
 * the tenant per row) is spread over short transactions instead of one long one. The optional group ticks follow as
 * steps of the same size: each ticks the load's holidays (added or already there, never a clash) into one chosen
 * Holiday Group through core/admin.ts addGroupHolidaysTx (setGroupHolidaysTx semantics, adding without removing):
 * national rows always, state rows only for a state the group lists, so a Selangor group never gains a Sabah holiday.
 * finalize writes one holiday.pack-loaded summary event {country, year, added, skipped, clashes, ticked} (once per job)
 * and the job's result: the clashes, and the leave applications the added holidays fall on.
 *
 * AFFECTED APPLICATIONS. Pending and approved leave applications made before the load, in the creator's role-covered
 * companies, whose dates contain one of the holidays this load added, as each employee's own calendar resolves it
 * (core/holidays.ts holidayDatesByEmployment, one set-based read). There is no index on leave dates across employees,
 * so this is computed once, in finalize (background), bounded to AFFECTED_LIMIT applications, and stored on the job;
 * the Holidays page reads it from the creator's latest load job. Holidays edited by hand are not in it.
 */
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { isAdmin } from '../lib/authz-model';
import { packFor } from '../localization/registry';
import { createHolidayTx, addGroupHolidaysTx } from './admin';
import { isRoleCovered } from './admin-company-scope';
import { enqueueBulkJobTx, listBulkJobsTx, type BulkJobRow } from './bulk-job';
import type { BulkJobHandler, BulkJobPrepared, BulkJobRefused, BulkJobStep, BulkJobStepOutcome } from './bulk-job-worker';
import { holidayDatesByEmployment } from './holidays';
import { packHolidayValues, type PackHolidayValues } from './holiday-pack-rows';
import { allowedCompaniesTx } from './read';

export const HOLIDAY_PACK_LOAD_JOB = 'holiday_pack_load';
/** Holidays (or group ticks) per step; each step is its own chunk transaction (owner, 19 Dec 2026: about ten). */
export const HOLIDAY_PACK_STEP_SIZE = 10;
/** Holiday Groups one load may tick into. */
export const HOLIDAY_PACK_GROUP_LIMIT = 50;
/** Leave applications kept on the job as affected by the load. */
export const AFFECTED_LIMIT = 200;
/** Holiday Groups offered on the screen (the group list is a tenant catalogue, normally a handful). */
const GROUP_CHOICE_LIMIT = 200;

export type HolidayPackRefusal = 'notAdmin' | 'noCompany' | 'noCalendar' | 'tooManyGroups' | 'unknownGroup';
/** A refusal the screen translates (admin.holidays.packLoad.refused.<code>). */
export class HolidayPackLoadRefused extends Error {
  constructor(readonly code: HolidayPackRefusal) {
    super(`holiday-pack-load-refused:${code}`);
    this.name = 'HolidayPackLoadRefused';
  }
}

export type PackRow = PackHolidayValues;
export type PackClash = PackRow & { existingName: string };
export type HolidayPackPreview = {
  country: string;
  year: number;
  add: PackRow[];
  already: PackRow[];
  clashes: PackClash[];
  groups: { id: string; name: string }[];
};
export type AffectedApplication = {
  leaveRequestId: string;
  employeeName: string;
  employeeCode: string | null;
  leaveType: string;
  startDate: string;
  endDate: string;
  status: string;
  holidayDate: string;
  holidayName: string;
};
export type HolidayPackLoadResult = {
  country: string;
  year: number;
  added: number;
  skipped: number;
  ticked: number;
  failed: number;
  clashes: PackClash[];
  affected: AffectedApplication[];
  affectedTruncated: boolean;
};

/** The years a country's pack publishes, newest first (none for a country without a published calendar). */
export function packHolidayYears(country: string): number[] {
  return Object.keys(packFor(country)?.holidayCalendars ?? {})
    .map(Number)
    .filter(Number.isInteger)
    .sort((a, b) => b - a);
}

/** The published rows of one country and year as holiday values: national first, then the state rows. */
export function packHolidayRows(country: string, year: number): PackRow[] | null {
  const calendar = packFor(country)?.holidayCalendars?.[year];
  if (!calendar) return null;
  return [...calendar.national, ...calendar.state].map((h) => packHolidayValues(h, country));
}

const keyOf = (r: { holidayDate: string; state: string | null }) => `${r.holidayDate}|${r.state ?? ''}`;
const sameName = (a: string, b: string) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The authority check: an administrator whose role covers a company of `country`. Both reads (the companies, then
 * their country) run in the caller's transaction: the worker calls this inside a job transaction, and its background
 * lane is one connection, so a transaction of its own here would wait for itself. Returns the role-covered
 * company ids of every country (the affected-applications read is bounded to them).
 */
export async function holidayPackAuthorityTx(tx: Tx, ctx: SessionContext, country: string): Promise<string[]> {
  if (!isAdmin(ctx)) throw new HolidayPackLoadRefused('notAdmin');
  const covered = (await allowedCompaniesTx(tx, ctx)).filter(isRoleCovered).map((c) => c.id);
  if (!covered.length) throw new HolidayPackLoadRefused('noCompany');
  const [row] = await tx.execute<{ ok: boolean }>(sql`select exists(select 1 from company
    where tenant_id=${ctx.tenantId}::uuid and country=${country}
      and id = any(${`{${covered.join(',')}}`}::uuid[])) as ok`);
  if (!row?.ok) throw new HolidayPackLoadRefused('noCompany');
  return covered;
}

/** The tenant's national and state holidays of `country` on the given dates (no company or group scope): the rows a
 *  published row's holiday_uq key can meet. One statement, bounded by the dates asked (one year at most). */
async function existingOnDatesTx(tx: Tx, ctx: SessionContext, country: string, dates: readonly string[]) {
  if (!dates.length) return new Map<string, { id: string; name: string }>();
  const rows = await tx.execute<{ id: string; holiday_date: string; state: string | null; name: string }>(sql`
    select id, holiday_date::text as holiday_date, state, name from holiday
    where tenant_id=${ctx.tenantId}::uuid and country=${country} and company_id is null and holiday_group_id is null
      and holiday_date = any(${`{${[...new Set(dates)].join(',')}}`}::date[])`);
  return new Map<string, { id: string; name: string }>(
    rows.map((r) => [keyOf({ holidayDate: r.holiday_date, state: r.state }), { id: r.id, name: r.name }] as const),
  );
}

/** Sort published rows into add / already there / clash against what the tenant holds now. */
export async function classifyPackRowsTx(tx: Tx, ctx: SessionContext, country: string, rows: readonly PackRow[]) {
  const existing = await existingOnDatesTx(tx, ctx, country, rows.map((r) => r.holidayDate));
  const add: PackRow[] = [], already: (PackRow & { id: string })[] = [], clashes: PackClash[] = [];
  for (const r of rows) {
    const hit = existing.get(keyOf(r));
    if (!hit) add.push(r);
    else if (sameName(hit.name, r.name)) already.push({ ...r, id: hit.id });
    else clashes.push({ ...r, existingName: hit.name });
  }
  return { add, already, clashes };
}

/** The tenant's Holiday Groups, by name (the screen's tick choices). */
async function groupChoicesTx(tx: Tx, ctx: SessionContext) {
  const rows = await tx.execute<{ id: string; name: string }>(sql`select id, name from holiday_group
    where tenant_id=${ctx.tenantId}::uuid order by lower(name), id limit ${GROUP_CHOICE_LIMIT}`);
  return rows.map((r) => ({ id: r.id, name: r.name }));
}

/** Preview: what a load of `country`/`year` would add, skip and list as clashes now, and the groups it may tick. */
export async function previewHolidayPackLoad(ctx: SessionContext, p: { country: string; year: number }): Promise<HolidayPackPreview> {
  const rows = packHolidayRows(p.country, p.year);
  if (!rows) throw new HolidayPackLoadRefused('noCalendar');
  return withTenant(ctx, async (tx) => {
    await holidayPackAuthorityTx(tx, ctx, p.country);
    const { add, already, clashes } = await classifyPackRowsTx(tx, ctx, p.country, rows);
    return { country: p.country, year: p.year, add, already: already.map(({ id: _id, ...r }) => r), clashes, groups: await groupChoicesTx(tx, ctx) };
  });
}

function cleanGroupIds(ids: readonly string[] | undefined): string[] {
  const out = [...new Set((ids ?? []).map((s) => String(s).trim()).filter(Boolean))];
  if (out.length > HOLIDAY_PACK_GROUP_LIMIT) throw new HolidayPackLoadRefused('tooManyGroups');
  if (out.some((id) => !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))) throw new HolidayPackLoadRefused('unknownGroup');
  return out;
}

async function assertGroupsTx(tx: Tx, ctx: SessionContext, groupIds: readonly string[]) {
  if (!groupIds.length) return;
  const [row] = await tx.execute<{ n: number }>(sql`select count(*)::int as n from holiday_group
    where tenant_id=${ctx.tenantId}::uuid and id = any(${`{${groupIds.join(',')}}`}::uuid[])`);
  if ((row?.n ?? 0) !== groupIds.length) throw new HolidayPackLoadRefused('unknownGroup');
}

/** Apply: queue the load (one per tenant at a time). The authority check and the admission share one transaction. */
export async function startHolidayPackLoad(
  ctx: SessionContext,
  p: { country: string; year: number; alsoTickGroupIds?: readonly string[] },
): Promise<{ jobId: string; existing: boolean }> {
  if (!packHolidayRows(p.country, p.year)) throw new HolidayPackLoadRefused('noCalendar');
  const groupIds = cleanGroupIds(p.alsoTickGroupIds);
  return withTenant(ctx, async (tx) => {
    await holidayPackAuthorityTx(tx, ctx, p.country);
    await assertGroupsTx(tx, ctx, groupIds);
    const { row, existing } = await enqueueBulkJobTx(tx, ctx, {
      kind: HOLIDAY_PACK_LOAD_JOB,
      input: { country: p.country, year: p.year, alsoTickGroupIds: groupIds },
    });
    return { jobId: row.id, existing };
  });
}

/** The signed-in person's latest load job (the Holidays page shows its progress, result and affected applications). */
export async function latestHolidayPackLoadJob(ctx: SessionContext): Promise<BulkJobRow | null> {
  if (!isAdmin(ctx)) return null;
  return withTenant(ctx, async (tx) => (await listBulkJobsTx(tx, ctx, HOLIDAY_PACK_LOAD_JOB, 1))[0] ?? null);
}

export function isHolidayPackLoadResult(v: unknown): v is HolidayPackLoadResult {
  const r = v as HolidayPackLoadResult | null;
  return !!r && typeof r === 'object' && typeof r.year === 'number' && Array.isArray(r.clashes) && Array.isArray(r.affected);
}

// ───────────────────────── The background job ─────────────────────────

type Input = { country: string; year: number; alsoTickGroupIds: string[] };
type AddStep = { rows: PackRow[] };
type TickStep = { groupId: string; keys: { holidayDate: string; state: string | null; name: string }[] };
type Step = AddStep | TickStep;

function inputOf(job: { input: unknown }): Input {
  const raw = job.input as { country?: unknown; year?: unknown; alsoTickGroupIds?: unknown } | null;
  if (typeof raw?.country !== 'string' || typeof raw.year !== 'number')
    throw new Error('This holiday load is not valid. Start it again.');
  return { country: raw.country, year: raw.year, alsoTickGroupIds: cleanGroupIds(Array.isArray(raw.alsoTickGroupIds) ? raw.alsoTickGroupIds.map(String) : []) };
}

const chunks = <T>(items: readonly T[], size: number) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

/**
 * 2f9fa1de — the set id the rows of one published holiday share when it is published for more than one state (the
 * Holidays list shows it as one line, and an edit or delete there changes all of its states). Derived from the tenant,
 * country, date and name (a name-based UUID in the version 5 layout, SHA-1 under this load's own prefix), so every
 * step of a load, and a load run again, gives the same holiday the same id without carrying anything between steps.
 * Only rows this load creates are written with it: a row someone entered by hand keeps its own set (or none), so a
 * loaded state row is never tied to it. National rows and a holiday published for one state are a set of their own
 * row (NULL).
 */
export function packHolidaySetId(tenantId: string, country: string, holidayDate: string, name: string): string {
  const h = createHash('sha1').update(`aihr:holiday-pack-set:${tenantId.toLowerCase()}:${country}:${holidayDate}:${name}`).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const hex = h.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** The published (date, name) pairs of `country`/`year` that the table lists for more than one state. Pure. */
export function multiStatePackHolidays(country: string, year: number): Set<string> {
  const counts = new Map<string, number>();
  for (const r of packHolidayRows(country, year) ?? []) {
    if (r.state === null) continue;
    const key = `${r.holidayDate}|${r.name}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return new Set([...counts].filter(([, n]) => n > 1).map(([key]) => key));
}

async function addStepTx(tx: Tx, ctx: SessionContext, input: Input, rows: readonly PackRow[]): Promise<BulkJobStepOutcome> {
  const { add, already, clashes } = await classifyPackRowsTx(tx, ctx, input.country, rows);
  const multiState = multiStatePackHolidays(input.country, input.year);
  const setIdOf = (r: PackRow) =>
    r.state !== null && multiState.has(`${r.holidayDate}|${r.name}`) ? packHolidaySetId(ctx.tenantId, input.country, r.holidayDate, r.name) : null;
  const wanted = [...new Set(add.map(setIdOf).filter((v): v is string => v !== null))];
  // A set an administrator has since renamed or moved keeps its id; a state loaded again for the published holiday
  // must not join it under the old name and date (the list would show one line with two names). One statement.
  const moved = new Set<string>();
  if (wanted.length) {
    const rows = await tx.execute<{ holiday_set_id: string; holiday_date: string; name: string }>(sql`select distinct holiday_set_id, holiday_date::text as holiday_date, name
      from holiday where tenant_id=${ctx.tenantId}::uuid and holiday_set_id = any(${`{${wanted.join(',')}}`}::uuid[])`);
    for (const r of add) {
      const id = setIdOf(r);
      if (id && rows.some((x) => x.holiday_set_id === id && (x.holiday_date !== r.holidayDate || x.name !== r.name))) moved.add(id);
    }
  }
  for (const r of add) {
    const id = setIdOf(r);
    await createHolidayTx(tx, ctx, { ...r, holidayType: 'public', active: true, holidaySetId: id && !moved.has(id) ? id : null });
  }
  return { result: { clashes }, counters: { added: add.length, skipped: already.length, clashes: clashes.length }, endChunk: true };
}

async function tickStepTx(tx: Tx, ctx: SessionContext, input: Input, step: TickStep): Promise<BulkJobStepOutcome> {
  const [group] = await tx.execute<{ states: unknown }>(sql`select states from holiday_group
    where tenant_id=${ctx.tenantId}::uuid and id=${step.groupId}::uuid`);
  if (!group) throw new Error('Holiday group not found');
  const states = new Set(Array.isArray(group.states) ? group.states.map(String) : []);
  const wanted = step.keys.filter((k) => k.state === null || states.has(k.state));
  const existing = await existingOnDatesTx(tx, ctx, input.country, wanted.map((k) => k.holidayDate));
  // The load's own holidays only: a row on the key under another name is a clash HR resolves, never ticked.
  const ids = wanted.flatMap((k) => {
    const hit = existing.get(keyOf(k));
    return hit && sameName(hit.name, k.name) ? [hit.id] : [];
  });
  const added = ids.length ? await addGroupHolidaysTx(tx, ctx, { groupId: step.groupId, holidayIds: ids }) : [];
  return { counters: { ticked: added.length }, endChunk: true };
}

/** One statement per concern, in finalize: the applications the added holidays fall on, in the creator's companies. */
async function affectedApplicationsTx(
  tx: Tx,
  ctx: SessionContext,
  companyIds: readonly string[],
  added: readonly { holidayDate: string; name: string }[],
  loadStartedAt: Date,
): Promise<{ affected: AffectedApplication[]; truncated: boolean }> {
  if (!added.length || !companyIds.length) return { affected: [], truncated: false };
  const dates = [...new Set(added.map((h) => h.holidayDate))].sort();
  const candidates = await tx.execute<{
    id: string; employment_id: string; full_name: string; employee_code: string | null; leave_type: string;
    start_date: string; end_date: string; status: string;
  }>(sql`
    select lr.id, lr.employment_id, p.full_name, e.employee_code, lt.name as leave_type,
           lr.start_date::text as start_date, lr.end_date::text as end_date, lr.status::text as status
    from leave_request lr
    join employment e on e.id=lr.employment_id
    join person p on p.id=e.person_id
    join leave_type lt on lt.id=lr.leave_type_id
    where lr.tenant_id=${ctx.tenantId}::uuid and lr.status in ('pending','approved') and lr.created_at < ${loadStartedAt.toISOString()}::timestamptz
      and e.company_id = any(${`{${companyIds.join(',')}}`}::uuid[])
      and lr.start_date <= ${dates[dates.length - 1]}::date and lr.end_date >= ${dates[0]}::date
      and exists(select 1 from unnest(${`{${dates.join(',')}}`}::date[]) d(day) where d.day between lr.start_date and lr.end_date)
    order by lr.start_date, lr.id
    limit ${AFFECTED_LIMIT + 1}`);
  const truncated = candidates.length > AFFECTED_LIMIT;
  const rows = candidates.slice(0, AFFECTED_LIMIT);
  if (!rows.length) return { affected: [], truncated: false };
  const resolved = await holidayDatesByEmployment(tx, {
    employmentIds: [...new Set(rows.map((r) => r.employment_id))],
    startDate: dates[0],
    endDate: dates[dates.length - 1],
  });
  const nameOf = new Map<string, string>(added.map((h) => [h.holidayDate, h.name] as const));
  const affected = rows.flatMap((r) => {
    const own = resolved.get(r.employment_id) ?? new Set<string>();
    const day = dates.find((d) => d >= r.start_date && d <= r.end_date && own.has(d));
    return day
      ? [{ leaveRequestId: r.id, employeeName: r.full_name, employeeCode: r.employee_code, leaveType: r.leave_type, startDate: r.start_date,
          endDate: r.end_date, status: r.status, holidayDate: day, holidayName: nameOf.get(day) ?? '' }]
      : [];
  });
  return { affected, truncated };
}

export const holidayPackLoadJobHandler: BulkJobHandler<Step> = {
  kind: HOLIDAY_PACK_LOAD_JOB,
  mode: 'per-step',
  phaseOf: (kind) => (kind === 'tick' ? 'groups' : 'holidays'),
  stepRef: (step) => ('rows' in step.payload ? step.payload.rows.map((r) => r.holidayDate).join(' ') : step.payload.groupId),
  async prepare(ctx, job): Promise<BulkJobPrepared | BulkJobRefused> {
    let input: Input;
    try { input = inputOf(job); } catch (e) { return { refused: (e as Error).message }; }
    const rows = packHolidayRows(input.country, input.year);
    if (!rows) return { refused: 'There is no published holiday calendar for this year.' };
    try {
      await withTenant(ctx, async (tx) => {
        await holidayPackAuthorityTx(tx, ctx, input.country);
        await assertGroupsTx(tx, ctx, input.alsoTickGroupIds);
      });
    } catch (e) {
      if (e instanceof HolidayPackLoadRefused) return { refused: 'You can no longer load these holidays.' };
      throw e;
    }
    const keys = rows.map((r) => ({ holidayDate: r.holidayDate, state: r.state, name: r.name }));
    const addSteps = chunks(rows, HOLIDAY_PACK_STEP_SIZE).map((part, i) => ({ kind: 'add', rowNum: i + 1, payload: { rows: part } }));
    const tickSteps = input.alsoTickGroupIds.flatMap((groupId) =>
      chunks(keys, HOLIDAY_PACK_STEP_SIZE).map((part) => ({ kind: 'tick', payload: { groupId, keys: part } })));
    return {
      steps: [...addSteps, ...tickSteps.map((s, i) => ({ ...s, rowNum: addSteps.length + i + 1 }))],
      plan: { country: input.country, year: input.year, groups: input.alsoTickGroupIds.length },
      counters: { total: rows.length },
    };
  },
  async applyStepTx(tx, ctx, job, step: BulkJobStep<Step>) {
    const input = inputOf(job);
    await holidayPackAuthorityTx(tx, ctx, input.country);
    if (step.kind === 'add' && 'rows' in step.payload) return addStepTx(tx, ctx, input, step.payload.rows);
    if (step.kind === 'tick' && 'groupId' in step.payload) return tickStepTx(tx, ctx, input, step.payload);
    throw new Error('This holiday load is not valid. Start it again.');
  },
  async finalize(ctx, job) {
    const input = inputOf(job);
    const counters = job.counters ?? {};
    return withTenant(ctx, async (tx) => {
      const companyIds = await holidayPackAuthorityTx(tx, ctx, input.country);
      const steps = await tx.execute<{ result: { clashes?: PackClash[] } | null }>(sql`
        select result from bulk_job_step where job_id=${job.id}::uuid and kind='add' and state='applied' order by seq`);
      const clashes = steps.flatMap((s) => s.result?.clashes ?? []);
      // The holidays this load ADDED: its published rows on a holiday created since the job was queued, read once.
      const created = await tx.execute<{ holiday_date: string; state: string | null; name: string }>(sql`
        select h.holiday_date::text as holiday_date, h.state, h.name from holiday h
        where h.tenant_id=${ctx.tenantId}::uuid and h.country=${input.country} and h.company_id is null and h.holiday_group_id is null
          and h.holiday_date between ${`${input.year}-01-01`}::date and ${`${input.year}-12-31`}::date
          and h.created_at >= ${new Date(job.created_at).toISOString()}::timestamptz`);
      const published = new Map<string, string>((packHolidayRows(input.country, input.year) ?? []).map((r) => [keyOf(r), r.name] as const));
      const added = created
        .filter((h) => { const name = published.get(keyOf({ holidayDate: h.holiday_date, state: h.state })); return name !== undefined && sameName(name, h.name); })
        .map((h) => ({ holidayDate: h.holiday_date, name: h.name }));
      const { affected, truncated } = await affectedApplicationsTx(tx, ctx, companyIds, added, new Date(job.created_at));
      const result: HolidayPackLoadResult = {
        country: input.country, year: input.year,
        added: counters.added ?? 0, skipped: counters.skipped ?? 0, ticked: counters.ticked ?? 0, failed: counters.failed ?? 0,
        clashes, affected, affectedTruncated: truncated,
      };
      // One summary event per job: a finalize repeated after a lost lease finds it and does not write a second.
      const [already] = await tx.execute<{ ok: boolean }>(sql`select exists(select 1 from domain_event
        where tenant_id=${ctx.tenantId}::uuid and aggregate_id=${job.id}::uuid and event_type='holiday.pack-loaded') as ok`);
      if (!already?.ok) {
        await appendEvent(tx, {
          tenantId: ctx.tenantId,
          aggregateType: 'holiday-pack-load',
          aggregateId: job.id,
          eventType: 'holiday.pack-loaded',
          actor: actorOf(ctx),
          payload: { country: input.country, year: input.year, added: result.added, skipped: result.skipped, clashes: clashes.length,
            ticked: result.ticked, groups: input.alsoTickGroupIds, failed: result.failed },
        });
      }
      return { result, counters: { added: result.added, skipped: result.skipped, clashes: clashes.length, ticked: result.ticked } };
    });
  },
};
