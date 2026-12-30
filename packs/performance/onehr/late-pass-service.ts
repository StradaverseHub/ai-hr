// Group People's two tools for a closed step: give or end a late pass, and reopen a submission.
// Neither one edits what was submitted; the steps read the opening through `late-pass-store.ts`.
import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import type { Access } from './access';
import { loadAccess } from './access-store';
import type { AdminItem } from './access-admin-items';
import { storedCell } from './late-pass-store';
import type { WindowCell } from './model';
import { audit } from './review-access';

export type ReopenPart = 'pm_results' | 'pm_approve' | 'tc_self' | 'tc_approve' | 'f360' | 'idp_self' | 'idp_review';
export type LatePart = ReopenPart | 'pm_hod' | 'pm_buceo' | 'tb_bgceo' | 'gradeh_lm' | 'gradeh_hod_pot' | 'gradeh_hod_perf' | 'gradeh_buceo';
export type OpeningResult = { ok: true; ids: string[] } | { ok: false; refusal: string };

export const PART_NAME: Record<LatePart, string> = {
  pm_results: 'KPI results', pm_approve: 'KPI review', tc_self: 'competency self-assessment', tc_approve: 'competency review',
  f360: '360 feedback', idp_self: 'career plan', idp_review: 'career plan review', pm_hod: 'department review', pm_buceo: 'calibration',
  tb_bgceo: 'Talent Box', gradeh_lm: 'Grade H rating', gradeh_hod_pot: 'Grade H potential', gradeh_hod_perf: 'Grade H performance',
  gradeh_buceo: 'Grade H calibration',
};
export const REOPEN_TICK: Record<ReopenPart, AdminItem> = {
  pm_results: 'pm.reopen', pm_approve: 'pm.reopen', tc_self: 'competency.reopen', tc_approve: 'competency.reopen',
  f360: 'f360.reopen', idp_self: 'idp.reopen', idp_review: 'idp.reopen',
};
/** The line manager's step that waits on the person's own. */
const FOLLOW_ON: Partial<Record<LatePart, ReopenPart>> = { pm_results: 'pm_approve', tc_self: 'tc_approve', idp_self: 'idp_review' };
const MANAGER_PARTS: readonly LatePart[] = ['pm_approve', 'tc_approve', 'idp_review'];
/** Parts that are about the holder, not about somebody else's record. */
const OWN_PARTS: readonly LatePart[] = ['pm_results', 'tc_self', 'idp_self'];
const REASON_MAX = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class Refused extends Error {}
const refuse = (why: string): never => { throw new Refused(why); };

interface Cycle { name: string; closed(cell: WindowCell): boolean }
interface Person { name: string }

async function activeCycle(tx: Tx, ctx: SessionContext, cycleId: string, none: string, now: Date): Promise<Cycle> {
  const [row] = UUID.test(cycleId) ? await tx.execute<{ name: string; policy: { windows?: Partial<Record<WindowCell, { closesAt?: string | null }>> } | null }>(sql`
    select c.name, o.policy from review_cycle c join performance_onehr_cycle o on o.cycle_id = c.id and o.tenant_id = c.tenant_id
    where c.id = ${cycleId}::uuid and c.tenant_id = ${ctx.tenantId}::uuid and c.status in ('open', 'calibration')`) : [];
  if (!row) return refuse(none);
  return { name: row.name, closed: cell => { const at = row.policy?.windows?.[cell]?.closesAt; return !!at && now.getTime() >= Date.parse(at); } };
}

/** Is that step submitted? null where this file cannot tell (leader and Grade H steps). */
async function submitted(tx: Tx, ctx: SessionContext, cycleId: string, part: LatePart, subjectId: string, holderId: string, requestId?: string): Promise<boolean | null> {
  if (!['pm_results', 'pm_approve', 'tc_self', 'tc_approve', 'idp_self', 'idp_review', 'f360'].includes(part)) return null;
  const [row] = await tx.execute<{ done: boolean | null }>(sql`select app.onehr_step_submitted(${cycleId}::uuid, ${part}, ${subjectId}::uuid,
    ${holderId}::uuid, ${requestId ?? null}::uuid) as done`);
  return row?.done === true;
}

async function released(tx: Tx, cycleId: string, subjectId: string): Promise<boolean> {
  const [row] = await tx.execute<{ out: boolean }>(sql`select app.onehr_subject_released(${cycleId}::uuid, ${subjectId}::uuid) as out`);
  return row?.out === true;
}

function reasonOf(raw: string, missing: string): string {
  const reason = raw.replace(/\s+/g, ' ').trim();
  if (!reason) refuse(missing);
  if (reason.length > REASON_MAX) refuse(`Keep the reason under ${REASON_MAX} characters.`);
  return reason;
}

/** The super admin may always act, their own record included. */
export const openingDenied = (access: Access, tick: string, id: string): string | null =>
  access.isSuper ? null : access.adminRefusal(tick as Parameters<Access['adminRefusal']>[0], id);

function nameOf(access: Access, id: string): Person {
  return { name: (UUID.test(id) && access.link.person(id)?.name) || refuse('That person is not on record.') };
}

async function run(ctx: SessionContext, work: (tx: Tx, access: Access) => Promise<string[]>): Promise<OpeningResult> {
  try {
    return { ok: true, ids: await withPerformanceTenant(ctx, async tx => work(tx, await loadAccess(tx, ctx))) };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, refusal: error.message };
    throw error;
  }
}

export interface LatePassInput {
  cycleId: string;
  /** Whose record; for f360 and the leader and Grade H steps, the person who does the step. */
  personId: string;
  parts: readonly LatePart[];
  until: Date;
  /** Also give the line manager until this time for the step that follows. */
  managerUntil?: Date | null;
  reason: string;
}

async function give(tx: Tx, access: Access, ctx: SessionContext, input: LatePassInput, now: Date): Promise<string[]> {
  const notAllowed = "Giving a late pass is for the super admin, or an admin ticked for it, for people in their own group or units.";
    const person = nameOf(access, input.personId);
    if (openingDenied(access, 'cycle.late_pass', input.personId)) refuse(notAllowed);
    const cycle = await activeCycle(tx, ctx, input.cycleId, 'There is no active cycle, so nothing can be opened.', now);
    const reason = reasonOf(input.reason, 'Give a reason for the late pass.');
    const parts = [...new Set(input.parts.map(p => storedCell(p) as LatePart))];
    if (!parts.length) refuse('Tick at least one part.');
    const { until, managerUntil } = input;
    if (Number.isNaN(until.getTime())) refuse('Pick the time it stays open until.');
    if (until <= now) refuse('That time has passed: pick one ahead.');
    if (managerUntil && !(managerUntil > until)) refuse(`Their line manager's time has to end after ${person.name}'s own.`);
    if (await released(tx, input.cycleId, input.personId)) refuse('Their results are released, so nothing in this cycle can be opened for them.');

    const manager = (): string => {
      const found = access.link.managerOf(input.personId)?.employmentId;
      if (!found) return refuse(`${person.name} has no line manager on record.`);
      if (openingDenied(access, 'cycle.late_pass', found)) return refuse(notAllowed);
      return found;
    };
    const ids: string[] = [];
    const insert = async (part: LatePart, holder: string, subject: string | null, end: Date, parent: string | null): Promise<string> => {
      const [open] = await tx.execute(sql`select 1 from performance_onehr_late_pass where tenant_id = ${ctx.tenantId}::uuid and cycle_id = ${input.cycleId}::uuid
        and part = ${part} and holder_employment_id = ${holder}::uuid and subject_employment_id is not distinct from ${subject}::uuid
        and closed_at is null and until_at > ${now.toISOString()}::timestamptz limit 1`);
      if (open) refuse(`A late pass for the ${PART_NAME[part]} is already open: end it first.`);
      const [row] = await tx.execute<{ id: string }>(sql`insert into performance_onehr_late_pass
        (tenant_id, cycle_id, part, holder_employment_id, subject_employment_id, until_at, reason, given_by, parent_id)
        values (${ctx.tenantId}::uuid, ${input.cycleId}::uuid, ${part}, ${holder}::uuid, ${subject}::uuid, ${end.toISOString()}::timestamptz, ${reason}, ${ctx.userId}::uuid, ${parent}::uuid)
        returning id`);
      const id = row!.id;
      ids.push(id);
      await audit(tx, ctx, id, 'late-pass-given', { cycleId: input.cycleId, part, holderEmploymentId: holder, subjectEmploymentId: subject, until: end.toISOString(), reason });
      return id;
    };
    for (const part of parts) {
      const holder = MANAGER_PARTS.includes(part) ? manager() : input.personId;
      const subject = OWN_PARTS.includes(part) || MANAGER_PARTS.includes(part) ? input.personId : null;
      if (!cycle.closed(part as WindowCell)) refuse(`The ${PART_NAME[part]} isn't closed for everyone yet, so there is nothing to open.`);
      // 360 is one pass for all the rater's forms, so there is no single "already submitted".
      if (part !== 'f360' && await submitted(tx, ctx, input.cycleId, part, input.personId, holder))
        refuse(holder !== input.personId ? 'It is already submitted: to send it back to them, Reopen it.' : 'It is already submitted.');
      const id = await insert(part, holder, subject, until, null);
      const next = FOLLOW_ON[part];
      if (next && managerUntil) await insert(next, manager(), input.personId, managerUntil, id);
    }
    return ids;
}

export function giveLatePass(ctx: SessionContext, input: LatePassInput, now = new Date()): Promise<OpeningResult> {
  return run(ctx, (tx, access) => give(tx, access, ctx, input, now));
}

/** Ends the pass and the line manager's one that was given with it. */
export function endLatePass(ctx: SessionContext, passId: string): Promise<OpeningResult> {
  return run(ctx, async (tx, access) => {
    const [pass] = UUID.test(passId) ? await tx.execute<{ holder: string; subject: string | null }>(sql`
      select holder_employment_id as holder, subject_employment_id as subject from performance_onehr_late_pass
      where tenant_id = ${ctx.tenantId}::uuid and id = ${passId}::uuid and closed_at is null for update`) : [];
    if (!pass) return refuse('That late pass is not open.');
    if (openingDenied(access, 'cycle.late_pass', pass.subject ?? pass.holder))
      refuse("Giving a late pass is for the super admin, or an admin ticked for it, for people in their own group or units.");
    const rows = await tx.execute<{ id: string }>(sql`update performance_onehr_late_pass set closed_at = now(), closed_by = ${ctx.userId}::uuid, close_kind = 'ended'
      where tenant_id = ${ctx.tenantId}::uuid and (id = ${passId}::uuid or parent_id = ${passId}::uuid) and closed_at is null returning id`);
    const ids = [...rows].map(r => r.id);
    for (const id of ids) await audit(tx, ctx, id, 'late-pass-ended', {});
    return ids;
  });
}

export interface ReopenInput {
  cycleId: string;
  /** Whose record. */
  personId: string;
  part: ReopenPart;
  /** 360 only: the one rating form. */
  requestId?: string;
  reason: string;
  /** 1 to 14, needed once the step's window has closed. */
  days?: number | null;
}

/** 23:59 in Kuala Lumpur on today plus `days`. */
export function daysUntil(days: number, now: Date): Date {
  const myt = new Date(now.getTime() + 8 * 3_600_000);
  return new Date(Date.UTC(myt.getUTCFullYear(), myt.getUTCMonth(), myt.getUTCDate() + days, 23 - 8, 59));
}

async function reopen(tx: Tx, access: Access, ctx: SessionContext, input: ReopenInput, now: Date): Promise<string[]> {
    const person = nameOf(access, input.personId);
    const tick = REOPEN_TICK[input.part];
    if (!tick) refuse('That part cannot be reopened.');
    const denied = openingDenied(access, tick, input.personId);
    if (denied) refuse(denied);
    const cycle = await activeCycle(tx, ctx, input.cycleId, 'There is no active cycle, so nothing can be reopened.', now);
    const reason = reasonOf(input.reason, 'Give a reason to reopen it: the person it goes back to sees it.');

    let holder = input.personId;
    let requestId: string | null = null;
    if (input.part === 'f360') {
      requestId = input.requestId && UUID.test(input.requestId) ? input.requestId : refuse('That form is not on record.');
      const [form] = await tx.execute<{ rater: string | null }>(sql`select app.onehr_feedback_rater(${requestId}::uuid, ${input.personId}::uuid) as rater`);
      holder = form?.rater ?? refuse('That form is not on record.');
    } else if (MANAGER_PARTS.includes(input.part)) {
      holder = access.link.managerOf(input.personId)?.employmentId ?? refuse(`${person.name} has no line manager on record.`);
    }
    if (await released(tx, input.cycleId, input.personId)) refuse(`${person.name}'s ${cycle.name} results are out, so nothing in this cycle can be reopened.`);
    if (!await submitted(tx, ctx, input.cycleId, input.part, input.personId, holder, requestId ?? undefined))
      refuse(input.part === 'f360'
        ? `${nameOf(access, holder).name}'s feedback on ${person.name} isn't submitted, so there is nothing to reopen.`
        : `Nothing of ${person.name}'s to reopen there: it isn't submitted.`);

    let days: number | null = null;
    if (cycle.closed(input.part)) {
      days = input.days ?? 2;
      if (!Number.isInteger(days) || days < 1 || days > 14) refuse('Give 1 to 14 days.');
    }
    const ids: string[] = [];
    const insert = async (part: ReopenPart, doer: string, follows: boolean, end: Date | null) => {
      // A second reopen of the same step replaces the first.
      await tx.execute(sql`update performance_onehr_reopen set closed_at = now() where tenant_id = ${ctx.tenantId}::uuid and cycle_id = ${input.cycleId}::uuid
        and part = ${part} and holder_employment_id = ${doer}::uuid and subject_employment_id = ${input.personId}::uuid and closed_at is null`);
      const [row] = await tx.execute<{ id: string }>(sql`insert into performance_onehr_reopen
        (tenant_id, cycle_id, part, subject_employment_id, holder_employment_id, reason, follows, days, until_at, reopened_by)
        values (${ctx.tenantId}::uuid, ${input.cycleId}::uuid, ${part}, ${input.personId}::uuid, ${doer}::uuid, ${reason}, ${follows}, ${days}, ${end?.toISOString() ?? null}::timestamptz, ${ctx.userId}::uuid)
        returning id`);
      ids.push(row!.id);
      await audit(tx, ctx, row!.id, 'submission-reopened', { cycleId: input.cycleId, part, holderEmploymentId: doer, subjectEmploymentId: input.personId, follows, days, reason });
    };
    await insert(input.part, holder, false, days === null ? null : daysUntil(days, now));
    const next = FOLLOW_ON[input.part];
    const manager = access.link.managerOf(input.personId)?.employmentId;
    // What the line manager had already done on it comes back to them, once the person has resubmitted.
    if (next && manager && await submitted(tx, ctx, input.cycleId, next, input.personId, manager)) await insert(next, manager, true, null);
    return ids;
}

export function reopenSubmission(ctx: SessionContext, input: ReopenInput, now = new Date()): Promise<OpeningResult> {
  return run(ctx, (tx, access) => reopen(tx, access, ctx, input, now));
}

export interface OpenAgainInput {
  cycleId: string;
  personId: string;
  parts: readonly LatePart[];
  /** 1 to 14: how long a closed step stays open. */
  days?: number | null;
  managerUntil?: Date | null;
  reason: string;
}

/** The one box: a submitted part is reopened, any other gets more time. All or nothing. */
export function openAgain(ctx: SessionContext, input: OpenAgainInput, now = new Date()): Promise<OpeningResult> {
  return run(ctx, async (tx, access) => {
    nameOf(access, input.personId);
    const parts = [...new Set(input.parts.map(p => storedCell(p) as LatePart))];
    if (!parts.length) refuse('Tick at least one part.');
    const days = input.days ?? 2;
    if (!Number.isInteger(days) || days < 1 || days > 14) refuse('Give 1 to 14 days.');
    const manager = access.link.managerOf(input.personId)?.employmentId;
    const back: ReopenPart[] = [], more: LatePart[] = [];
    for (const part of parts) {
      const holder = MANAGER_PARTS.includes(part) ? manager : input.personId;
      const done = part !== 'f360' && part in REOPEN_TICK && holder
        && await submitted(tx, ctx, input.cycleId, part, input.personId, holder);
      if (done) back.push(part as ReopenPart); else more.push(part);
    }
    const ids: string[] = [];
    for (const part of back) ids.push(...await reopen(tx, access, ctx, { ...input, part, days }, now));
    if (more.length) ids.push(...await give(tx, access, ctx, { ...input, parts: more, until: daysUntil(days, now) }, now));
    return ids;
  });
}
