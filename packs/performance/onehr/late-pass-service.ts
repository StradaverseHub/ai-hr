// Group People's two tools for a closed step: give or end a late pass, and reopen a submission.
// Neither one edits what was submitted; the steps read the opening through `late-pass-store.ts`.
import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import type { Access } from './access';
import { loadAccess } from './access-store';
import type { AdminItem } from './access-admin-items';
import { partTimes, type CycleDates } from './cycle-window-model';
import { storedCell } from './late-pass-store';
import { assessmentParticipantsTx } from './participation-service';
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
  const [row] = UUID.test(cycleId) ? await tx.execute<{ name: string; policy: Partial<CycleDates> | null }>(sql`
    select c.name, o.policy from review_cycle c join performance_onehr_cycle o on o.cycle_id = c.id and o.tenant_id = c.tenant_id
    where c.id = ${cycleId}::uuid and c.tenant_id = ${ctx.tenantId}::uuid and c.status in ('open', 'calibration')`) : [];
  if (!row) return refuse(none);
  return { name: row.name, closed: cell => partTimes({ windows: row.policy?.windows ?? {}, opensByDate: row.policy?.opensByDate }, cell, now).state === 'closed' };
}

/** Is that step submitted? null where this file cannot tell (leader and Grade H steps). */
async function submitted(tx: Tx, ctx: SessionContext, cycleId: string, part: LatePart, subjectId: string, holderId: string, requestId?: string): Promise<boolean | null> {
  if (!['pm_results', 'pm_approve', 'tc_self', 'tc_approve', 'idp_self', 'idp_review', 'f360'].includes(part)) return null;
  const [row] = await tx.execute<{ done: boolean | null }>(sql`select app.onehr_step_submitted(${cycleId}::uuid, ${part}, ${subjectId}::uuid,
    ${holderId}::uuid, ${requestId ?? null}::uuid) as done`);
  return row?.done === true;
}

/** No answer counts as released, so nothing opens on it. */
async function released(tx: Tx, cycleId: string, subjectId: string): Promise<boolean> {
  const [row] = await tx.execute<{ out: boolean | null }>(sql`select app.onehr_subject_released(${cycleId}::uuid, ${subjectId}::uuid) as out`);
  return row?.out !== false;
}

function reasonOf(raw: string, missing: string): string {
  const reason = raw.replace(/\s+/g, ' ').trim();
  if (!reason) refuse(missing);
  if (reason.length > REASON_MAX) refuse(`Keep the reason under ${REASON_MAX} characters.`);
  return reason;
}

/** Who refuses one person for one tick: the person page's own rule, or the team panel's. */
type Denied = (tick: AdminItem, id: string) => string | null;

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

/** The one insert of a late pass, with its audit row. The caller has checked who may give it. `unitId`: for one unit only. */
export async function insertLatePass(tx: Tx, ctx: SessionContext, pass: {
  cycleId: string; part: LatePart; holder: string; subject: string | null; until: Date; reason: string; parent?: string | null; unitId?: string;
}, now = new Date()): Promise<string> {
  const { cycleId, part, holder, subject, reason, unitId = null, parent = null } = pass, until = pass.until.toISOString();
  const [open] = await tx.execute(sql`select 1 from performance_onehr_late_pass where tenant_id = ${ctx.tenantId}::uuid and cycle_id = ${cycleId}::uuid
    and part = ${part} and holder_employment_id = ${holder}::uuid and subject_employment_id is not distinct from ${subject}::uuid
    and (scope_key is null or ${unitId}::text is null or scope_key = ${unitId}::text)
    and closed_at is null and until_at > ${now.toISOString()}::timestamptz limit 1`);
  if (open) refuse(`A late pass for the ${PART_NAME[part]} is already open: end it first.`);
  const [row] = await tx.execute<{ id: string }>(sql`insert into performance_onehr_late_pass
    (tenant_id, cycle_id, part, holder_employment_id, subject_employment_id, scope_key, until_at, reason, given_by, parent_id)
    values (${ctx.tenantId}::uuid, ${cycleId}::uuid, ${part}, ${holder}::uuid, ${subject}::uuid, ${unitId}, ${until}::timestamptz, ${reason}, ${ctx.userId}::uuid, ${parent}::uuid)
    returning id`);
  await audit(tx, ctx, row!.id, 'late-pass-given', { cycleId, part, holderEmploymentId: holder, subjectEmploymentId: subject, until, reason, ...(unitId ? { companyId: unitId } : {}) });
  return row!.id;
}

async function give(tx: Tx, access: Access, ctx: SessionContext, input: LatePassInput, now: Date,
  denied: Denied = (tick, id) => openingDenied(access, tick, id)): Promise<string[]> {
  const notAllowed = "Giving a late pass is for the super admin, or an admin ticked for it, for people in their own group or units.";
    const person = nameOf(access, input.personId);
    if (denied('cycle.late_pass', input.personId)) refuse(notAllowed);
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
      if (denied('cycle.late_pass', found)) return refuse(notAllowed);
      return found;
    };
    const ids: string[] = [];
    const insert = async (part: LatePart, holder: string, subject: string | null, end: Date, parent: string | null): Promise<string> => {
      const id = await insertLatePass(tx, ctx, { cycleId: input.cycleId, part, holder, subject, until: end, reason, parent }, now);
      ids.push(id);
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
  requestId?: string | null;
  reason: string;
  /** 1 to 14, needed once the step's window has closed. */
  days?: number | null;
}

/** 23:59 in Kuala Lumpur on today plus `days`. */
export function daysUntil(days: number, now: Date): Date {
  const myt = new Date(now.getTime() + 8 * 3_600_000);
  return new Date(Date.UTC(myt.getUTCFullYear(), myt.getUTCMonth(), myt.getUTCDate() + days, 23 - 8, 59));
}

async function reopen(tx: Tx, access: Access, ctx: SessionContext, input: ReopenInput, now: Date,
  denied: Denied = (tick, id) => openingDenied(access, tick, id)): Promise<string[]> {
    const person = nameOf(access, input.personId);
    const tick = REOPEN_TICK[input.part];
    if (!tick) refuse('That part cannot be reopened.');
    const why = denied(tick, input.personId);
    if (why) refuse(why);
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
  /** The one submitted 360 form of theirs to reopen. */
  requestId?: string | null;
  reason: string;
}

/** The submitted 360 forms of one rater that the caller may reopen. */
export async function sentForms(tx: Tx, access: Awaited<ReturnType<typeof loadAccess>>, cycleId: string, raterId: string) {
  const rows = await tx.execute<{ request_id: string; subject: string; submitted: boolean }>(sql`
    select request_id, subject_employment_id as subject, submitted from app.onehr_rater_forms(${cycleId}::uuid, ${raterId}::uuid)`);
  return [...rows].filter((f) => f.submitted && !openingDenied(access, 'f360.reopen', f.subject))
    .map((f) => ({ requestId: f.request_id, subjectId: f.subject }));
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
    const ids: string[] = [];
    for (const part of parts) {
      if (part === 'f360') continue;
      const holder = MANAGER_PARTS.includes(part) ? manager : input.personId;
      const done = part in REOPEN_TICK && holder
        && await submitted(tx, ctx, input.cycleId, part, input.personId, holder);
      if (done) back.push(part as ReopenPart); else more.push(part);
    }
    // For 360 the person picked is the rater. One submitted form reopens at a time, the one named; with none named, it is more time.
    if (parts.includes('f360')) {
      if (!input.requestId) more.push('f360');
      else {
        const form = (await sentForms(tx, access, input.cycleId, input.personId)).find((f) => f.requestId === input.requestId)
          ?? refuse('That form is not on record.');
        ids.push(...await reopen(tx, access, ctx, { ...input, part: 'f360', personId: form.subjectId, days }, now));
      }
    }
    for (const part of back) ids.push(...await reopen(tx, access, ctx, { ...input, part, days }, now));
    if (more.length) ids.push(...await give(tx, access, ctx, { ...input, parts: more, until: daysUntil(days, now) }, now));
    return ids;
  });
}

// The line manager's team: the same two tools on several of their direct reports at once. Production's 360 part and
// Grade H appraisal are left out, and so is the note in the manager's chat.

export type TeamPart = 'pm_approve' | 'tc_approve' | 'idp_review';
export const TEAM_PARTS = MANAGER_PARTS as readonly TeamPart[];
/** reopen: they submitted it. time: not done and closed for everyone. none: open to them already. */
export type TeamOutcome = 'reopen' | 'time' | 'none';
export interface TeamMember { id: string; name: string; employeeNo: string; released: boolean; takingPart: boolean; parts: Record<TeamPart, TeamOutcome> }
export interface TeamPlan { manager: { id: string; name: string }; cycleName: string; people: TeamMember[] }

const TEAM_ONLY = "Only the super admin, or an admin whose role may reopen a line manager's team in their own group or units, does this.";
const NO_RUNNING = 'There is no running cycle, so nothing can be reopened or given more time.';

const teamMay = (access: Access, id: string): boolean => access.isSuper || access.adminFor(id, 'cycle.team_reopen');
const reportsTo = (access: Access, id: string, managerId: string): boolean => access.link.managerOf(id)?.employmentId === managerId;

/** The direct reports of that line manager the caller's tick reaches; empty without the tick over the manager. */
export async function teamIds(tx: Tx, ctx: SessionContext, access: Access, managerId: string): Promise<string[]> {
  if (!UUID.test(managerId) || !access.link.person(managerId) || !teamMay(access, managerId)) return [];
  const rows = await tx.execute<{ id: string }>(sql`select id from employment where tenant_id = ${ctx.tenantId}::uuid`);
  return [...rows].map(r => r.id).filter(id => teamMay(access, id) && reportsTo(access, id, managerId));
}

/** Each person's three parts, in one read. */
async function teamMembers(tx: Tx, ctx: SessionContext, access: Access, cycle: Cycle, cycleId: string, managerId: string, ids: string[], now: Date): Promise<TeamMember[]> {
  if (!ids.length) return [];
  const rows = await tx.execute<{ id: string; part: TeamPart; done: boolean | null; released: boolean | null; open: boolean }>(sql`
    select s.id, p.part,
      app.onehr_step_submitted(${cycleId}::uuid, p.part, s.id, ${managerId}::uuid, null::uuid) as done,
      app.onehr_subject_released(${cycleId}::uuid, s.id) as released,
      (exists(select 1 from performance_onehr_late_pass l where l.tenant_id = ${ctx.tenantId}::uuid and l.cycle_id = ${cycleId}::uuid and l.part = p.part
         and l.holder_employment_id = ${managerId}::uuid and l.subject_employment_id = s.id and l.closed_at is null and l.until_at > ${now.toISOString()}::timestamptz)
       or exists(select 1 from performance_onehr_reopen r where r.tenant_id = ${ctx.tenantId}::uuid and r.cycle_id = ${cycleId}::uuid and r.part = p.part
         and r.holder_employment_id = ${managerId}::uuid and r.subject_employment_id = s.id and r.closed_at is null and r.until_at > ${now.toISOString()}::timestamptz)) as open
    from (values ${sql.join(ids.map(id => sql`(${id}::uuid)`), sql`, `)}) as s(id)
    cross join (values ('pm_approve'), ('tc_approve'), ('idp_review')) as p(part)`);
  // Only a person the caller can read as left out is refused for it.
  const out = new Set((await assessmentParticipantsTx(tx, cycleId)).filter(p => !p.takingPart).map(p => p.employmentId));
  return ids.map(id => {
    const person = access.link.person(id)!;
    const mine = [...rows].filter(r => r.id === id);
    const parts = Object.fromEntries(TEAM_PARTS.map(part => {
      const row = mine.find(r => r.part === part);
      return [part, row?.done ? 'reopen' : !row?.open && cycle.closed(part as WindowCell) ? 'time' : 'none'];
    })) as Record<TeamPart, TeamOutcome>;
    return { id, name: person.name, employeeNo: person.employeeNo, released: mine.some(r => r.released !== false), takingPart: !out.has(id), parts };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/** What the panel lists. null: not theirs to open, nobody to list, or no running cycle. */
export function teamPlan(ctx: SessionContext, cycleId: string, managerId: string, now = new Date()): Promise<TeamPlan | null> {
  return withPerformanceTenant(ctx, async tx => {
    const access = await loadAccess(tx, ctx);
    const ids = await teamIds(tx, ctx, access, managerId);
    if (!ids.length) return null;
    let cycle: Cycle;
    try { cycle = await activeCycle(tx, ctx, cycleId, NO_RUNNING, now); }
    catch (error) { if (error instanceof Refused) return null; throw error; }
    return { manager: { id: managerId, name: access.link.person(managerId)!.name }, cycleName: cycle.name,
      people: await teamMembers(tx, ctx, access, cycle, cycleId, managerId, ids, now) };
  });
}

export interface TeamInput {
  cycleId: string;
  managerId: string;
  personIds: readonly string[];
  parts: readonly string[];
  /** 1 to 14: how long a closed step stays open. */
  days?: number | null;
  reason: string;
}

/** All or nothing: one refusal anywhere writes nothing. */
export function teamOpenAgain(ctx: SessionContext, input: TeamInput, now = new Date()): Promise<OpeningResult> {
  return run(ctx, async (tx, access) => {
    const lm = input.managerId;
    if (!UUID.test(lm) || !teamMay(access, lm)) refuse(TEAM_ONLY);
    const manager = nameOf(access, lm);
    const cycle = await activeCycle(tx, ctx, input.cycleId, NO_RUNNING, now);
    const parts = TEAM_PARTS.filter(p => input.parts.includes(p));
    if (!parts.length) refuse(`Pick at least one part: ${TEAM_PARTS.map(p => PART_NAME[p]).join(', ')}.`);
    const ids = [...new Set(input.personIds)];
    if (!ids.length) refuse('Tick at least one person.');
    if (ids.some(id => !UUID.test(id) || !reportsTo(access, id, lm))) refuse(`That isn't one of ${manager.name}'s direct reports.`);
    const outside = ids.filter(id => !teamMay(access, id));
    if (outside.length) refuse(outside.map(id => `${nameOf(access, id).name} isn't in your own group or units, so you can't reopen their parts or give them more time.`).join(' '));
    const people = await teamMembers(tx, ctx, access, cycle, input.cycleId, lm, ids, now);
    const refused = people.flatMap(p => !p.takingPart ? [`${p.name} isn't taking part in ${cycle.name}, so nothing can be reopened or given more time.`]
      : p.released ? [`${p.name}'s ${cycle.name} results are out, so nothing in this cycle can be reopened or given more time.`] : []);
    if (refused.length) refuse(refused.join(' '));
    const reason = reasonOf(input.reason, 'Give a reason to reopen it: the person it goes back to sees it.');
    const days = input.days ?? 2;
    if (!Number.isInteger(days) || days < 1 || days > 14) refuse('Give 1 to 14 days.');

    const denied: Denied = (_tick, id) => openingDenied(access, 'cycle.team_reopen', id);
    const made: string[] = [];
    for (const person of people) {
      try {
        for (const part of parts) {
          if (person.parts[part] === 'reopen')
            made.push(...await reopen(tx, access, ctx, { cycleId: input.cycleId, personId: person.id, part, reason, days }, now, denied));
          else if (person.parts[part] === 'time')
            made.push(...await give(tx, access, ctx, { cycleId: input.cycleId, personId: person.id, parts: [part], until: daysUntil(days, now), reason }, now, denied));
        }
      } catch (error) {
        if (error instanceof Refused) refuse(`Nothing changed. ${person.name}: ${error.message}`);
        throw error;
      }
    }
    if (!made.length) refuse("Nothing would change: every part chosen is open for them already, or isn't theirs to do.");
    return made;
  });
}
