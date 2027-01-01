/**
 * WP-E (CF-08, APR-021 / APR-022) — the two-step result release and the leader read.
 *
 * The ONE writer of performance_assessment_release. Every release goes through releaseReviewTx: the
 * per-person panel (releaseOnehrResult, both steps at once, as the source's form without a step) and the bulk
 * page (releaseOnehrResults). Rules (release-model.ts decideRelease), decided from the row as locked:
 *   - a release needs a result that resolves; a re-release keeps the first timestamp;
 *   - release 2 (to the person) needs release 1 (to leaders) for that component, else "leaders first";
 *   - revoking release 1 is refused while release 2 stands, else "still with the person";
 *   - the 360 report is single-step to the person and needs the valid minimum of submissions.
 * The database copies the employee columns into a closed performance_onehr_result (12160); leader columns stay here.
 *
 * Authority stays AI-HR's (E-3): the cycle's OneHR administrator who administers the person's company and is
 * not the person (app.onehr_release_admin, the release row's own policy).
 *
 * Concurrency: one transaction; the per-review advisory lock freeze and calibration writes also take, in
 * sorted review order; then SELECT … FOR UPDATE on the release row. A concurrent revoke and release on the
 * same person serialise, and the second sees the first's result.
 *
 * Notices (after the writes, same transaction, so they follow commit through the event sweep): one
 * `onehr.results-to-leader` event per leader newly reached, with a count; one `onehr.results-to-person` event
 * per person newly told, naming the components. Never a band; nothing on revoke. The append-only ledger
 * (performance_assessment_release_notice, UNIQUE per review/component/step/recipient, ON CONFLICT DO
 * NOTHING) decides "newly" atomically and survives a revoke. Delivery stays under AI-HR's notification rules:
 * the bell always, email only by tenant category policy and the recipient's consent (E-6).
 *
 * Grade H is its own release on the same writer (end of this file): a unit at a time, one step, the super admin's alone. The database
 * functions app.onehr_gradeh_release / _revoke / _final_change hold its rules; its people hear of it by the same event sweep.
 */
import { createHash, randomUUID } from 'node:crypto';
import { eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { assessmentRelease, assessmentReleaseNotice, notificationEmailPolicy } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { isModuleEnabled } from '../../../core/entitlements';
import { minimumRaters, isEarlyYearCycle, policySchema, type PMBand, type Policy, type PotentialBand, type Talent } from './model';
import { cycleMembers } from './panel-membership';
import { remark } from './gradeh-appraisal-model';
import { onehrGradehSetting as onehrSetting } from '../../../db/onehr-gradeh-schema';
import { buFullWarning, pairsRatio, type BuStored } from './gradeh-buceo-model';
import { STAGE_BANDS } from './gradeh-hod-model';
import { GRADEH_PERF_BANDS } from './gradeh-model';
import { gradehSwitchedOn, open as openGradeh, yearEnd } from './gradeh-people-service';
import { NOT_RUNNING, dayWords } from './gradeh-reopen-model';
import {
  chainSteps, decideRelease, historyTabs, ledRelease, ledSummary, ledTabs, leaderComponents, matchesReleaseStatus, releaseResults, releaseRowState, releaseStatuses, releaseSteps,
  requestedComponents, seesAtOnce, type BoardCell, type HistoryState, type HistoryTab, type LedTab, type LeaderChain, type LeaderComponent, type ReleaseAction, type ReleaseComponent, type ReleaseOutcome,
  type ReleaseRow, type ReleaseStatus, type ReleaseStep,
} from './release-model';

const uuid = z.uuid();
const uuids = (values: readonly string[]): SQL => (values.length ? sql`array[${sql.join(values.map((v) => sql`${v}::uuid`), sql`, `)}]::uuid[]` : sql`'{}'::uuid[]`);
const EMPLOYEE = { performance: 'performanceReleasedAt', potential: 'potentialReleasedAt', talent: 'talentReleasedAt', feedback: 'feedbackReleasedAt' } as const;
const LEADER = { performance: 'performanceLeaderReleasedAt', potential: 'potentialLeaderReleasedAt', talent: 'talentLeaderReleasedAt' } as const;
const isLeaderComponent = (c: ReleaseComponent): c is LeaderComponent => (leaderComponents as readonly string[]).includes(c);

async function flag(tx: Tx, query: SQL): Promise<boolean> {
  const [row] = await tx.execute<{ ok: boolean | null }>(sql`select (${query}) as ok`);
  return !!row?.ok;
}
async function lockReview(tx: Tx, reviewId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${reviewId},0))`);
}
type Card = { frozen: boolean; result: { performance: string | null; potential: string | null; talent: string | null; performanceSource: string | null; potentialSource: string | null } } | null;
/** Whether each part has a result to release, and whether the result is frozen. Never the result itself. */
type Resolves = { performance: boolean; potential: boolean; talent: boolean; closed: boolean };
async function resolves(tx: Tx, reviewId: string): Promise<Resolves | undefined> {
  const [row] = await tx.execute<Resolves>(sql`select * from app.onehr_result_resolves(${reviewId}::uuid)`);
  return row;
}
type Review = { reviewId: string; cycleId: string; employmentId: string; companyId: string; grade: string };
async function cyclePolicy(tx: Tx, cycleId: string): Promise<{ cycleId: string; policy: Policy; status: string }> {
  const [row] = await tx.execute<{ policy: unknown; status: string }>(sql`
    select cfg.policy, c.status::text as status from review_cycle c join performance_onehr_cycle cfg on cfg.cycle_id=c.id and cfg.tenant_id=c.tenant_id
    where c.id=${cycleId}::uuid and c.tenant_id=app.current_tenant_id()`);
  if (!row) throw Error('Performance review cycle not found.');
  return { cycleId, policy: policySchema.parse(row.policy), status: row.status };
}
/** The 360 report is released from a closed result only (12170), and needs the valid minimum: `minimumRaters`, which the database repeats. Below it, only a confirmed "Release anyway" goes through (17408). */
async function ratersIn(tx: Tx, reviewId: string): Promise<number> {
  const [row] = await tx.execute<{ n: number }>(sql`select count(*)::int as n from app.onehr_panel_members(ARRAY[${reviewId}::uuid]) p where p.archived_at is null and p.submitted_at is not null`);
  return row?.n ?? 0;
}

export type BelowMinimum = { key: string; selected: number; rows: { reviewId: string; n: number; min: number }[] };
/** The people whose report is about to go out with too few raters in: closed, not released yet, below the minimum. */
async function releaseBelowMin(tx: Tx, reviews: readonly Pick<Review, 'reviewId' | 'cycleId' | 'grade'>[], policy: Policy) {
  const out: BelowMinimum['rows'] = [];
  for (const r of reviews) {
    const [released] = await tx.select({ at: assessmentRelease[EMPLOYEE.feedback] }).from(assessmentRelease).where(eq(assessmentRelease.reviewId, r.reviewId));
    if (released?.at || !(await resolves(tx, r.reviewId))?.closed) continue;
    const n = await ratersIn(tx, r.reviewId), min = minimumRaters(r.grade, policy);
    if (n < min) out.push({ reviewId: r.reviewId, n, min });
  }
  return out;
}
/** Ties the "Release anyway" answer to the people and numbers the box showed: any change asks again. */
const belowKey = (cycleId: string, rows: BelowMinimum['rows']) =>
  createHash('sha256').update(JSON.stringify(['release-below', cycleId, rows.map((r) => [r.reviewId, r.n, r.min]).sort()])).digest('base64url');

/** What the single-person release button asks first: null unless this viewer may release the report and too few raters are in. */
export async function reportReleaseBelowTx(tx: Tx, review: Pick<Review, 'reviewId' | 'cycleId' | 'grade'>, policy: Policy) {
  if (!(await flag(tx, sql`app.onehr_report_release_admin(${review.reviewId}::uuid)`))) return null;
  const rows = await releaseBelowMin(tx, [review], policy);
  return rows[0] ? { key: belowKey(review.cycleId, rows), n: rows[0].n, min: rows[0].min } : null;
}

type Change = { review: Review; component: ReleaseComponent; outcome: ReleaseOutcome; next: ReleaseRow; before: ReleaseRow };

/**
 * One review, every requested component, from the locked row. The caller holds the review's advisory lock
 * and has already decided authority. Returns one change per component.
 */
async function releaseReviewTx(tx: Tx, ctx: SessionContext, review: Review, policy: Policy, components: readonly ReleaseComponent[], step: ReleaseStep, action: ReleaseAction, now: Date, anyway?: { n: number; min: number }): Promise<Change[]> {
  const [locked] = await tx.select().from(assessmentRelease).where(eq(assessmentRelease.reviewId, review.reviewId)).for('update');
  const has = action === 'release' ? await resolves(tx, review.reviewId) : undefined;
  const patch: Record<string, Date | null> = {}, changes: Change[] = [];
  for (const component of components) {
    const before: ReleaseRow = {
      employee: (locked?.[EMPLOYEE[component]] as Date | null | undefined) ?? null,
      leader: isLeaderComponent(component) ? ((locked?.[LEADER[component]] as Date | null | undefined) ?? null) : null,
    };
    const resolvable = action !== 'release' ? true
      : component === 'feedback' ? !!has?.closed && (!!anyway || await ratersIn(tx, review.reviewId) >= minimumRaters(review.grade, policy))
      : !!has?.[component];
    const decided = decideRelease(component, before, step, action, resolvable, now);
    if (decided.outcome === 'done') {
      if (decided.next.employee?.getTime() !== before.employee?.getTime()) patch[EMPLOYEE[component]] = decided.next.employee;
      if (isLeaderComponent(component) && decided.next.leader?.getTime() !== before.leader?.getTime()) patch[LEADER[component]] = decided.next.leader;
    }
    changes.push({ review, component, outcome: decided.outcome, next: decided.next, before });
  }
  if (!Object.keys(patch).length) return changes;
  // The database refuses a report below the minimum unless this transaction names the review and its count.
  const below = anyway && patch[EMPLOYEE.feedback] ? anyway : undefined;
  if (below) await tx.execute(sql`select set_config('app.onehr_release_anyway', ${`${review.reviewId}:${below.n}`}, true)`);
  const columns = patch as Partial<typeof assessmentRelease.$inferInsert>;
  if (locked) await tx.update(assessmentRelease).set({ ...columns, updatedBy: ctx.userId!, updatedAt: now }).where(eq(assessmentRelease.reviewId, review.reviewId));
  else await tx.insert(assessmentRelease).values({ tenantId: ctx.tenantId, reviewId: review.reviewId, ...columns, updatedBy: ctx.userId!, updatedAt: now });
  const interim = !has?.closed;
  for (const c of changes.filter((x) => x.outcome === 'done')) {
    const employeeChanged = c.next.employee?.getTime() !== c.before.employee?.getTime();
    // Release 1 alone is administration history: the person is not told their result went to their leaders.
    const eventType = employeeChanged ? (action === 'release' ? 'onehr.result-released' : 'onehr.result-revoked') : (action === 'release' ? 'onehr.result-released-to-leaders' : 'onehr.result-revoked-from-leaders');
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: review.reviewId, eventType, actor: actorOf(ctx),
      subjectEmploymentId: employeeChanged ? review.employmentId : undefined, payload: { component: c.component, step, interim: action === 'release' ? interim : undefined,
        ...(below && c.component === 'feedback' ? { belowMinimum: true, raters: below.n, minimum: below.min } : {}) },
    });
  }
  return changes;
}

type Notified = { leaders: number; people: number };
/** Ledger and notice events for what this action released. Nothing for a revoke; never a band. */
async function noticesTx(tx: Tx, ctx: SessionContext, cycle: { cycleId: string; policy: Policy }, changes: readonly Change[], step: ReleaseStep, now: Date): Promise<Notified> {
  const out: Notified = { leaders: 0, people: 0 };
  const toLeaders = step !== 'employees' ? changes.filter((c) => isLeaderComponent(c.component) && c.next.leader && (c.outcome === 'done' || c.outcome === 'unchanged')) : [];
  const toPeople = step !== 'leaders' ? changes.filter((c) => c.next.employee && (c.outcome === 'done' || c.outcome === 'unchanged')) : [];
  if (toLeaders.length) {
    const reviewIds = [...new Set(toLeaders.map((c) => c.review.reviewId))].sort();
    const reach = await tx.execute<{ review_id: string; leader_role: string; employment_id: string }>(sql`select review_id, leader_role, employment_id from app.onehr_release_leaders(${uuids(reviewIds)}) order by employment_id, review_id, leader_role`);
    const leaders = [...new Set(reach.map((r) => r.employment_id))].sort();
    const eventOf = new Map(leaders.map((l) => [l, randomUUID()]));
    const rows = reach.flatMap((r) => toLeaders.filter((c) => c.review.reviewId === r.review_id).map((c) => ({
      tenantId: ctx.tenantId, reviewId: r.review_id, component: c.component, step: 'leaders', recipientEmploymentId: r.employment_id, eventId: eventOf.get(r.employment_id)!, notifiedBy: ctx.userId!, notifiedAt: now,
    })));
    const fresh = rows.length ? await tx.insert(assessmentReleaseNotice).values(dedupe(rows)).onConflictDoNothing().returning({ reviewId: assessmentReleaseNotice.reviewId, recipient: assessmentReleaseNotice.recipientEmploymentId }) : [];
    const moved = cycle.policy.kind === 'mid_year' ? new Set<string>()
      : new Set((await tx.execute<{ id: string }>(sql`select q as id from app.onehr_bg_moved(${uuids(reviewIds)}) q`)).map((r) => r.id));
    const unitOf = new Map((await tx.execute<{ review_id: string; name: string }>(sql`select r.review_id, c.legal_name as name from performance_onehr_review r join company c on c.id=r.company_id and c.tenant_id=r.tenant_id where r.review_id = any(${uuids(reviewIds)}) order by r.review_id`)).map((r) => [r.review_id, r.name]));
    for (const leader of leaders) {
      const people = [...new Set(fresh.filter((f) => f.recipient === leader).map((f) => f.reviewId))].sort();
      if (!people.length) continue;
      const asBu = people.filter((id) => reach.some((r) => r.employment_id === leader && r.review_id === id && r.leader_role === 'bu'));
      const payload: Record<string, unknown> = { cycleId: cycle.cycleId, count: people.length, both: step === 'both' };
      if (asBu.length && cycle.policy.kind !== 'mid_year') {
        payload.moved = asBu.filter((id) => moved.has(id)).length;
        payload.units = [...new Set(asBu.map((id) => unitOf.get(id)).filter((n): n is string => !!n))].sort();
      }
      await appendEvent(tx, { id: eventOf.get(leader), tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: cycle.cycleId, eventType: 'onehr.results-to-leader', actor: actorOf(ctx), subjectEmploymentId: leader, payload });
      out.leaders++;
    }
  }
  if (toPeople.length) {
    const reviewIds = [...new Set(toPeople.map((c) => c.review.reviewId))].sort();
    const reach = await tx.execute<{ review_id: string; employment_id: string }>(sql`select review_id, employment_id from app.onehr_release_people(${uuids(reviewIds)}) order by review_id`);
    const eventOf = new Map(reach.map((r) => [r.review_id, randomUUID()]));
    const rows = reach.flatMap((r) => toPeople.filter((c) => c.review.reviewId === r.review_id).map((c) => ({
      tenantId: ctx.tenantId, reviewId: r.review_id, component: c.component, step: 'person', recipientEmploymentId: r.employment_id, eventId: eventOf.get(r.review_id)!, notifiedBy: ctx.userId!, notifiedAt: now,
    })));
    const fresh = rows.length ? await tx.insert(assessmentReleaseNotice).values(dedupe(rows)).onConflictDoNothing().returning({ reviewId: assessmentReleaseNotice.reviewId, component: assessmentReleaseNotice.component }) : [];
    for (const r of reach) {
      const kinds = [...new Set(fresh.filter((f) => f.reviewId === r.review_id).map((f) => f.component))].sort((a, b) => releaseOrder(a) - releaseOrder(b));
      if (!kinds.length) continue;
      await appendEvent(tx, { id: eventOf.get(r.review_id), tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: r.review_id, eventType: 'onehr.results-to-person', actor: actorOf(ctx), subjectEmploymentId: r.employment_id, payload: { cycleId: cycle.cycleId, kinds } });
      out.people++;
    }
  }
  return out;
}
const releaseOrder = (c: string) => ['performance', 'potential', 'talent', 'feedback'].indexOf(c);
function dedupe<T extends { reviewId: string; component: string; step: string; recipientEmploymentId: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => { const k = `${r.reviewId}|${r.component}|${r.step}|${r.recipientEmploymentId}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

// ── Per-person panel: both steps at once (the source's form without a step) ──────────────────────────────

/** Kept for the per-person admin panel: release or revoke one component to leaders and the person together. */
export async function releaseOnehrResult(ctx: SessionContext, reviewId: string, component: ReleaseComponent, release: boolean, anyway?: string) {
  uuid.parse(reviewId); z.enum(['performance', 'potential', 'talent', 'feedback']).parse(component); z.boolean().parse(release);
  return withPerformanceTenant(ctx, async (tx) => {
    const [row] = await tx.execute<{ reviewId: string; cycleId: string; employmentId: string; companyId: string; grade: string }>(sql`
      select review_id as "reviewId", cycle_id as "cycleId", employment_id as "employmentId", company_id as "companyId", grade from performance_onehr_review where review_id=${reviewId}::uuid`);
    if (!row || !(await flag(tx, sql`app.onehr_cycle_admin(${row.cycleId}::uuid)`))) throw Error('Performance administrator access is required.');
    if (await flag(tx, sql`exists(select 1 from employment e where e.id=${row.employmentId}::uuid and app.is_self_person(e.person_id))`)) throw Error('Ask another administrator to release your results.');
    if (!(await flag(tx, sql`app.onehr_release_admin(${reviewId}::uuid)`))) throw Error('Performance administrator access is required.');
    // The 360 report: only a super administrator of the person's company gives it or takes it back.
    if (component === 'feedback' && !(await flag(tx, sql`app.onehr_report_release_admin(${reviewId}::uuid)`))) throw Error('Only a super administrator can release or take back a 360 report.');
    const cycle = await cyclePolicy(tx, row.cycleId), now = new Date();
    if (release && isEarlyYearCycle(cycle.policy)) throw Error('Only KPI setting runs in an Early Year.');
    await lockReview(tx, reviewId);
    const has = release ? await resolves(tx, reviewId) : undefined;
    if (release && !has) throw Error('This assessment is not available for release.');
    if (release && component === 'feedback' && !has?.closed) throw Error('Close this assessment before releasing its 360 report.');
    const [below] = release && component === 'feedback' ? await releaseBelowMin(tx, [row], cycle.policy) : [];
    if (below && anyway !== belowKey(row.cycleId, [below])) throw Error(`Only ${below.n} of ${below.min} raters are in. Confirm "Release anyway" to release this report.`);
    const [change] = await releaseReviewTx(tx, ctx, row, cycle.policy, [component], 'both', release ? 'release' : 'revoke', now, below);
    if (change.outcome === 'no-result') throw Error(component === 'feedback' ? 'Enough valid feedback submissions are required before releasing the report.' : 'There is no result to release for this component yet.');
    if (release) await noticesTx(tx, ctx, cycle, [change], 'both', now);
  });
}

// ── Bulk release ────────────────────────────────────────────────────────────────────────────────────────

const bulkSchema = z.object({
  cycleId: uuid,
  reviewIds: z.array(uuid).min(1).max(2000),
  result: z.enum(releaseResults),
  step: z.enum(releaseSteps),
  action: z.enum(['release', 'revoke']),
  /** The key of the "too few raters" box the releaser answered with "Release anyway". */
  anyway: z.string().max(64).optional(),
});
export type BulkReleaseInput = z.input<typeof bulkSchema>;
type Counts = Partial<Record<ReleaseComponent, number>>;
export type BulkReleaseResult = { done: Counts; noResult: Counts; leadersFirst: Counts; stillWithEmployee: Counts; notAllowed: number; notified: Notified; below?: BelowMinimum };
const bump = (m: Counts, c: ReleaseComponent) => { m[c] = (m[c] ?? 0) + 1; };

/**
 * Release or revoke one result kind for many people at one step. Each person is decided on their own
 * locked row and counted: released/revoked, no result yet, release to leaders first, still with the person,
 * or not yours to release (another company, yourself, another cycle). Idempotent per person.
 */
export async function releaseOnehrResults(ctx: SessionContext, raw: BulkReleaseInput): Promise<BulkReleaseResult> {
  const p = bulkSchema.parse(raw);
  const ids = [...new Set(p.reviewIds)].sort();
  return withPerformanceTenant(ctx, async (tx) => {
    if (!(await flag(tx, sql`app.onehr_cycle_admin(${p.cycleId}::uuid)`))) throw Error('Performance administrator access is required.');
    const cycle = await cyclePolicy(tx, p.cycleId), now = new Date();
    if (p.action === 'release' && isEarlyYearCycle(cycle.policy)) throw Error('Only KPI setting runs in an Early Year.');
    const components = requestedComponents(p.result, p.step, cycle.policy.modules.tm);
    const out: BulkReleaseResult = { done: {}, noResult: {}, leadersFirst: {}, stillWithEmployee: {}, notAllowed: 0, notified: { leaders: 0, people: 0 } };
    const reviews = await tx.execute<Review & { allowed: boolean }>(sql`
      select r.review_id as "reviewId", r.cycle_id as "cycleId", r.employment_id as "employmentId", r.company_id as "companyId", r.grade,
        app.onehr_release_admin(r.review_id) and (${p.result !== 'feedback'}::boolean or app.onehr_report_release_admin(r.review_id)) as allowed
      from performance_onehr_review r where r.review_id = any(${uuids(ids)}) and r.cycle_id=${p.cycleId}::uuid order by r.review_id`);
    out.notAllowed = ids.length - reviews.filter((r) => r.allowed).length;
    if (!components.length) return out;
    const changes: Change[] = [], allowed = reviews.filter((x) => x.allowed);
    for (const r of allowed) await lockReview(tx, r.reviewId);
    const below = p.action === 'release' && components.includes('feedback') ? await releaseBelowMin(tx, allowed, cycle.policy) : [];
    // Nobody is released until the box for exactly these people and numbers has been answered.
    if (below.length && p.anyway !== belowKey(p.cycleId, below)) return { ...out, below: { key: belowKey(p.cycleId, below), selected: ids.length, rows: below } };
    for (const r of allowed) changes.push(...await releaseReviewTx(tx, ctx, r, cycle.policy, components, p.step, p.action, now, below.find((b) => b.reviewId === r.reviewId)));
    for (const c of changes) {
      if (c.outcome === 'done' || c.outcome === 'unchanged') bump(out.done, c.component);
      else if (c.outcome === 'no-result') bump(out.noResult, c.component);
      else if (c.outcome === 'leaders-first') bump(out.leadersFirst, c.component);
      else bump(out.stillWithEmployee, c.component);
    }
    if (p.action === 'release') out.notified = await noticesTx(tx, ctx, cycle, changes, p.step, now);
    return out;
  });
}

// ── The release board ───────────────────────────────────────────────────────────────────────────────────

const boardFilters = z.object({
  businessGroup: z.string().trim().max(300).optional().transform((v) => v || undefined),
  companyId: uuid.optional().or(z.literal('').transform(() => undefined)),
  department: z.string().trim().max(300).optional().transform((v) => v || undefined),
  status: z.enum(releaseStatuses).optional().or(z.literal('').transform(() => undefined)),
});
export type ReleaseBoardFilters = z.input<typeof boardFilters>;
export type ReleaseBoardCell = BoardCell & { stage: string | null };
export type ReleaseBoardRow = {
  reviewId: string; employmentId: string; name: string; employeeCode: string | null; department: string | null; grade: string; companyId: string; company: string; businessGroup: string;
  performance: ReleaseBoardCell | null; potential: ReleaseBoardCell | null; talent: ReleaseBoardCell | null;
  report: { final: boolean; employeeAt: string | null } | null;
  leaders: { lm: string[]; hod: string[]; bu: string[] };
  state: ReturnType<typeof releaseRowState>;
};
const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());

/** One row per releasable person in the cycle, with the step counts taken before the Show filter. */
export async function getOnehrReleaseBoard(ctx: SessionContext, cycleId: string, raw: ReleaseBoardFilters = {}) {
  uuid.parse(cycleId);
  const f = boardFilters.parse(raw);
  return withPerformanceTenant(ctx, async (tx) => {
    if (!(await flag(tx, sql`app.onehr_cycle_admin(${cycleId}::uuid)`))) throw Error('Performance administrator access is required.');
    const cycle = await cyclePolicy(tx, cycleId);
    const [named] = await tx.execute<{ name: string }>(sql`select name from review_cycle where id=${cycleId}::uuid`);
    type Raw = { review_id: string; employment_id: string; company_id: string; grade: string; full_name: string | null; employee_code: string | null; company: string; business_group: string; department: string | null;
      card: Card; panels: number; report_admin: boolean; pl: string | null; ol: string | null; tl: string | null; pe: string | null; oe: string | null; te: string | null; fe: string | null };
    const rows = await tx.execute<Raw>(sql`
      select r.review_id, r.employment_id, r.company_id, r.grade, l.full_name, l.employee_code, co.legal_name as company, coalesce(bg.legal_name,'') as business_group,
       (select d.name from app.onehr_assignment a join department d on d.id=a.department_id and d.tenant_id=a.tenant_id
        where a.employment_id=r.employment_id and a.tenant_id=r.tenant_id and a.superseded_at is null and a.valid_from<=(now() at time zone 'Asia/Kuala_Lumpur')::date
         and (a.valid_to is null or a.valid_to>(now() at time zone 'Asia/Kuala_Lumpur')::date) order by a.valid_from desc, a.id limit 1) as department,
       app.onehr_result_card(r.review_id) as card,
       coalesce(pp.n,0) as panels,
       app.onehr_report_release_admin(r.review_id) as report_admin,
       rel.performance_leader_released_at as pl, rel.potential_leader_released_at as ol, rel.talent_leader_released_at as tl,
       rel.performance_released_at as pe, rel.potential_released_at as oe, rel.talent_released_at as te, rel.feedback_released_at as fe
      from performance_onehr_review r
      join company co on co.id=r.company_id and co.tenant_id=r.tenant_id
      left join company bg on bg.id=co.parent_company_id and bg.tenant_id=co.tenant_id
      left join lateral (select x.full_name, x.employee_code from app.onehr_person_labels(array[r.employment_id]::uuid[]) x limit 1) l on true
      left join performance_assessment_release rel on rel.review_id=r.review_id and rel.tenant_id=r.tenant_id
      left join (select m.review_id,count(*)::int as n from ${cycleMembers(cycleId)} m where m.archived_at is null and m.submitted_at is not null group by m.review_id) pp on pp.review_id=r.review_id
      where r.cycle_id=${cycleId}::uuid and r.tenant_id=app.current_tenant_id() and app.onehr_release_admin(r.review_id)
      order by l.full_name nulls last, r.review_id`);
    const withResult = rows.filter((r) => r.card);
    const leaders = withResult.length ? await tx.execute<{ review_id: string; leader_role: 'lm' | 'hod' | 'bu'; full_name: string }>(sql`
      select review_id, leader_role, full_name from app.onehr_release_leaders(${uuids(withResult.map((r) => r.review_id))}) order by review_id, leader_role, full_name`) : [];
    const minimum = (grade: string) => minimumRaters(grade, cycle.policy);
    const cell = (band: string | null | undefined, source: string | null | undefined, frozen: boolean, leaderAt: string | null, employeeAt: string | null): ReleaseBoardCell | null =>
      band ? { band, final: frozen, stage: frozen ? 'final' : source ?? null, leaderAt: iso(leaderAt), employeeAt: iso(employeeAt) } : null;
    const all: ReleaseBoardRow[] = withResult.map((r) => {
      const c = r.card!, frozen = c.frozen;
      const performance = cell(c.result.performance, c.result.performanceSource, frozen, r.pl, r.pe);
      const potential = cycle.policy.modules.tm ? cell(c.result.potential, c.result.potentialSource, frozen, r.ol, r.oe) : null;
      const talent = cycle.policy.modules.tm ? cell(c.result.talent, null, frozen, r.tl, r.te) : null;
      const mine = leaders.filter((l) => l.review_id === r.review_id);
      return {
        reviewId: r.review_id, employmentId: r.employment_id, name: r.full_name ?? '', employeeCode: r.employee_code, department: r.department, grade: r.grade, companyId: r.company_id, company: r.company, businessGroup: r.business_group,
        performance, potential, talent,
        report: cycle.policy.modules.tm && r.report_admin ? { final: r.panels >= minimum(r.grade), employeeAt: iso(r.fe) } : null,
        leaders: { lm: mine.filter((l) => l.leader_role === 'lm').map((l) => l.full_name), hod: mine.filter((l) => l.leader_role === 'hod').map((l) => l.full_name), bu: mine.filter((l) => l.leader_role === 'bu').map((l) => l.full_name) },
        state: releaseRowState([performance, potential, talent].filter((x): x is ReleaseBoardCell => !!x)),
      };
    });
    const groups = [...new Set(all.map((r) => r.businessGroup).filter(Boolean))].sort();
    const businessGroup = f.businessGroup && groups.includes(f.businessGroup) ? f.businessGroup : undefined;
    const inGroup = businessGroup ? all.filter((r) => r.businessGroup === businessGroup) : all;
    const companies = [...new Map(inGroup.map((r) => [r.companyId, r.company])).entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    const companyId = f.companyId && companies.some((c) => c.id === f.companyId) ? f.companyId : undefined;
    const inCompany = companyId ? inGroup.filter((r) => r.companyId === companyId) : inGroup;
    const departments = [...new Set(inCompany.map((r) => r.department).filter((d): d is string => !!d))].sort();
    const scoped = f.department ? inCompany.filter((r) => (r.department ?? '') === f.department) : inCompany;
    const counts = {
      all: scoped.length, ready: scoped.filter((r) => r.state.ready).length, withLeaders: scoped.filter((r) => r.state.withLeaders).length, toEmp: scoped.filter((r) => r.state.toEmp).length,
      leadAll: scoped.filter((r) => r.state.leadAll).length, notFinal: scoped.filter((r) => r.state.notFinal).length, leadOpen: scoped.filter((r) => r.state.leadOpen).length,
    };
    const shown = scoped.filter((r) => matchesReleaseStatus(f.status as ReleaseStatus | undefined, [r.performance, r.potential, r.talent].filter((x): x is ReleaseBoardCell => !!x), r.state));
    const [policyRow] = isModuleEnabled(ctx, 'notifications') ? await tx.select({ enabled: notificationEmailPolicy.enabled }).from(notificationEmailPolicy).where(eq(notificationEmailPolicy.category, 'performance')) : [];
    return {
      cycle: { id: cycleId, name: named?.name ?? '', status: cycle.status, kind: cycle.policy.kind, potential: cycle.policy.modules.tm },
      filters: { businessGroup: businessGroup ?? '', companyId: companyId ?? '', department: f.department ?? '', status: (f.status as ReleaseStatus | undefined) ?? '' },
      options: { businessGroups: groups, companies, departments },
      counts, rows: shown,
      /** Workflow email for performance notices: on, off, or the notifications module not bought. */
      email: !isModuleEnabled(ctx, 'notifications') ? 'off' as const : policyRow?.enabled ? 'on' as const : 'off' as const,
    };
  });
}

// ── What you led ────────────────────────────────────────────────────────────────────────────────────────

const ledSchema = z.object({ cycleId: uuid.optional(), tab: z.enum(ledTabs).optional() });
type LedRaw = { review_id: string; tabs: string[]; full_name: string; employee_code: string | null; department: string | null; grade: string; company: string | null; leaders_at: string | null; released_at: string | null; chain: LeaderChain | null };

/**
 * The people the viewer leads in one cycle, one tab per seat (narrowest first), each with what release 1 lets
 * the viewer read now. A viewer who leads nobody gets empty lists, never a refusal that would tell them more.
 */
export async function listOnehrLedPeople(ctx: SessionContext, raw: z.input<typeof ledSchema> = {}) {
  const p = ledSchema.parse(raw);
  return withPerformanceTenant(ctx, async (tx) => {
    const read = await tx.execute<{ cycle_id: string; name: string; period_end: string | Date; status: string; people: number; released: boolean }>(sql`select * from app.onehr_led_open_cycles()`);
    const cycles = read.map((c) => ({ id: c.cycle_id, name: c.name, periodEnd: c.period_end instanceof Date ? c.period_end.toISOString().slice(0, 10) : String(c.period_end).slice(0, 10), status: c.status, people: c.people }));
    // as OneHR: the newest cycle with something released, else the newest
    const cycle = cycles.find((c) => c.id === p.cycleId) ?? cycles.find((c) => c.id === read.find((r) => r.released)?.cycle_id) ?? cycles[0] ?? null;
    if (!cycle) return { cycles, cycle: null, tabs: [], tab: null, state: 'before' as const, atOnce: false, nFull: 0, nRes: 0, midYear: false, filter: null, people: [] };
    const rows = await tx.execute<LedRaw>(sql`select * from app.onehr_led_people(${cycle.id}::uuid)`);
    const tabs = ledTabs.map((key) => ({ key, n: rows.filter((r) => r.tabs.includes(key)).length })).filter((t) => t.n > 0);
    const tab: LedTab | null = tabs.find((t) => t.key === p.tab)?.key ?? tabs.at(-1)?.key ?? null;
    const people = rows.filter((r) => tab && r.tabs.includes(tab) && r.chain).map((r) => {
      const chain = r.chain!, summary = ledSummary(chain);
      return {
        reviewId: r.review_id, name: r.full_name, employeeCode: r.employee_code, department: r.department, grade: r.grade, company: r.company ?? '',
        role: chain.role, midYear: chain.midYear, summary, release: ledRelease(chain.role, summary, chain.midYear, iso(r.leaders_at), iso(r.released_at)),
        axes: chain.axes.map((a) => ({ axis: a.axis, final: a.final, full: a.full, hasResult: a.hasResult, steps: chainSteps(a, chain.role) })),
      };
    });
    const nRes = people.filter((x) => !x.summary.none).length, nFull = people.filter((x) => x.summary.full && !x.summary.none).length;
    const filterKey = tab === 'bg' ? 'company' as const : tab === 'bu' ? 'department' as const : null;
    const filter = filterKey ? { key: filterKey, items: [...people.reduce((m, x) => { const v = x[filterKey]; if (v) m.set(v, (m.get(v) ?? 0) + 1); return m; }, new Map<string, number>()).entries()].sort(([a], [b]) => a.localeCompare(b)).map(([value, n]) => ({ value, n })) } : null;
    return {
      cycles, cycle, tabs, tab, filter, people, nRes, nFull,
      state: nRes && nFull === nRes ? 'after' as const : nFull ? 'mixed' as const : 'before' as const,
      atOnce: people.some((x) => seesAtOnce(x.role)), midYear: people.some((x) => x.midYear),
    };
  });
}

/** One led person's band movement on both axes, cut at the viewer's step until release 1; null unless the viewer leads them. */
export async function getOnehrLedPerson(ctx: SessionContext, reviewId: string) {
  uuid.parse(reviewId);
  return withPerformanceTenant(ctx, async (tx) => {
    const [row] = await tx.execute<{ chain: LeaderChain | null }>(sql`select app.onehr_leader_result(${reviewId}::uuid) as chain where app.onehr_led_person_open(${reviewId}::uuid)`);
    const chain = row?.chain;
    if (!chain) return null;
    return { reviewId, role: chain.role, midYear: chain.midYear, talent: chain.talent, axes: chain.axes.map((a) => ({ axis: a.axis, final: a.final, full: a.full, hasResult: a.hasResult, steps: chainSteps(a, chain.role) })) };
  });
}

const historySchema = z.object({ cycleId: uuid.optional(), tab: z.enum(historyTabs).optional() });
type HistoryRaw = { review_id: string; tabs: string[]; full_name: string; department: string | null; state: HistoryState; performance: PMBand | null; potential: PotentialBand | null; talent: Talent | null; moves: number | null; mid_year: boolean };
const dateOnly = (v: string | Date | null) => (v === null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

/** A closed cycle as its leaders of that time read it, former leaders included: released results only, one tab per role held then. */
export async function listOnehrHistory(ctx: SessionContext, raw: z.input<typeof historySchema> = {}) {
  const p = historySchema.parse(raw);
  return withPerformanceTenant(ctx, async (tx) => {
    const cycles = (await tx.execute<{ cycle_id: string; name: string; closed_on: string | Date | null }>(sql`select * from app.onehr_history_cycles()`))
      .map((c) => ({ id: c.cycle_id, name: c.name, closedOn: dateOnly(c.closed_on) }));
    const cycle = cycles.find((c) => c.id === p.cycleId) ?? cycles[0] ?? null;
    if (!cycle) return { cycles, cycle: null, tabs: [], tab: null, people: [] };
    const rows = await tx.execute<HistoryRaw>(sql`select * from app.onehr_history_people(${cycle.id}::uuid)`);
    const tabs = historyTabs.map((key) => ({ key, n: rows.filter((r) => r.tabs.includes(key)).length })).filter((t) => t.n > 0);
    const tab: HistoryTab | null = tabs.find((t) => t.key === p.tab)?.key ?? tabs.at(-1)?.key ?? null;
    const people = rows.filter((r) => tab && r.tabs.includes(tab)).map((r) => ({
      reviewId: r.review_id, name: r.full_name, department: r.department, state: r.state, performance: r.performance, potential: r.potential, talent: r.talent, moves: r.moves, midYear: r.mid_year,
    }));
    return { cycles, cycle, tabs, tab, people };
  });
}

/** Does the viewer lead anyone in a OneHR cycle, or did they when one closed? (The /performance link and entry.) */
export async function hasLedPeople(ctx: SessionContext): Promise<boolean> {
  if (!ctx.userId || !isModuleEnabled(ctx, 'performance')) return false;
  return withPerformanceTenant(ctx, async (tx) => ((await tx.execute<{ n: number }>(sql`select (exists(select 1 from app.onehr_led_open_cycles()) or exists(select 1 from app.onehr_history_cycles()))::int as n`))[0]?.n ?? 0) > 0);
}

/** How many of the caller's own people have any result out, to their leaders and to themselves: counts only,
 * over the rows the release board would list for them. The 360 report has its own release and is not counted. */
export async function onehrReleaseCounts(session: SessionContext, cycleId: string) {
  return withPerformanceTenant(session, async (tx) => {
    const [row] = await tx.execute<{ people: number; leaders: number; person: number }>(sql`
      select count(*)::int as people,
        count(*) filter (where coalesce(rel.performance_leader_released_at, rel.potential_leader_released_at, rel.talent_leader_released_at) is not null)::int as leaders,
        count(*) filter (where coalesce(rel.performance_released_at, rel.potential_released_at, rel.talent_released_at) is not null)::int as person
      from performance_onehr_review r
      left join performance_assessment_release rel on rel.review_id=r.review_id and rel.tenant_id=r.tenant_id
      where r.cycle_id=${cycleId}::uuid and r.tenant_id=app.current_tenant_id() and app.onehr_release_admin(r.review_id)`);
    return row;
  });
}

// ---- Grade H ----
const STALE = 'This page is out of date. Open it again.';
type GradehBands = { perf: string; pot: string };
type UnitState = { company_id: string; name: string; people: number; submitted: number; acknowledged: number; complete: number; changed: number;
  signed_at: string | null; seated: boolean; released_at: string | null;
  /** How many of the people were rated on paper. */
  offline: number };
export type GradehUnitRow = { companyId: string; name: string; people: number; submitted: number; offline: number; signedOn: string | null; releasedOn: string | null;
  /** Where the unit is: `waiting` has people with no final band yet (`missing`). */
  stand: 'released' | 'ready' | 'noCeo' | 'unsigned' | 'waiting'; missing: number;
  /** Everyone in the unit was rated on paper, so there is nothing for a BU CEO to sign off. */
  noSignOff: boolean };

async function gradehCycle(tx: Tx): Promise<{ cycleId: string; name: string } | null> {
  const cycle = await yearEnd(tx);
  return cycle && policySchema.parse(cycle.policy).modules.gradeh ? { cycleId: cycle.cycleId, name: cycle.name } : null;
}
/** The running Grade H cycle for a super admin's action, or why not. */
async function gradehSuper(tx: Tx, ctx: SessionContext, cycleId: string, refusal: string) {
  if (!(await openGradeh(tx, ctx)).isSuper) throw new Error(refusal);
  const cycle = await gradehCycle(tx);
  if (!cycle) throw new Error(NOT_RUNNING);
  if (cycle.cycleId !== cycleId) throw new Error(STALE);
  return cycle;
}
const gradehUnits = async (tx: Tx, cycleId: string): Promise<UnitState[]> =>
  [...await tx.execute<UnitState>(sql`SELECT * FROM app.onehr_gradeh_release_state(${cycleId}::uuid)`)];
const noSignOff = (u: UnitState): boolean => u.offline === u.people;
const standOf = (u: UnitState): GradehUnitRow['stand'] => (u.released_at ? 'released' : !u.signed_at && !noSignOff(u) ? (u.seated ? 'unsigned' : 'noCeo')
  : u.complete < u.people ? 'waiting' : 'ready');

/** The Grade H card on the release page. Null: not the super admin, or Grade H is not running on this cycle. */
export async function gradehReleaseCard(ctx: SessionContext, cycleId: string) {
  if (!gradehSwitchedOn()) return null;
  return withPerformanceTenant(ctx, async (tx) => {
    if (!(await openGradeh(tx, ctx)).isSuper) return null;
    const cycle = await gradehCycle(tx);
    if (cycle?.cycleId !== cycleId) return null;
    const units = await gradehUnits(tx, cycleId), sum = (of: (u: UnitState) => number) => units.reduce((n, u) => n + of(u), 0);
    return {
      cycleId, cycleName: cycle.name,
      units: units.map((u): GradehUnitRow => ({ companyId: u.company_id, name: u.name, people: u.people, submitted: u.submitted,
        signedOn: u.signed_at ? dayWords(u.signed_at) : null, releasedOn: u.released_at ? dayWords(u.released_at) : null,
        stand: standOf(u), missing: u.people - u.complete, offline: u.offline, noSignOff: noSignOff(u) })),
      people: sum((u) => u.people), submitted: sum((u) => u.submitted), acknowledged: sum((u) => u.acknowledged), changed: sum((u) => u.changed),
      offline: sum((u) => u.offline), toSign: units.filter((u) => !noSignOff(u)).length,
      signed: units.filter((u) => u.signed_at && !noSignOff(u)).length, released: units.filter((u) => u.released_at).length,
    };
  });
}
export type GradehReleaseCard = NonNullable<Awaited<ReturnType<typeof gradehReleaseCard>>>;

export const gradehReleaseSchema = z.object({
  cycleId: uuid, companyIds: z.array(uuid).min(1, 'Pick a unit to release.').max(500),
  /** How many people the page said this reaches. */
  expect: z.number().int().min(1), email: z.boolean(),
}).strict();

/** Releases every unit given, or none. `email` tells their people; it is off unless ticked. */
export async function releaseGradeh(ctx: SessionContext, input: z.input<typeof gradehReleaseSchema>): Promise<{ message: string }> {
  const p = gradehReleaseSchema.parse(input);
  return withPerformanceTenant(ctx, async (tx) => {
    const cycle = await gradehSuper(tx, ctx, p.cycleId, 'Only the super admin releases results.');
    const done = [...await tx.execute<{ release_id: string; company_id: string; people: number; tell: string[] }>(
      sql`SELECT * FROM app.onehr_gradeh_release(${p.cycleId}::uuid, ${uuids(p.companyIds)}, ${p.expect})`)];
    for (const unit of done) {
      await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: p.cycleId, eventType: 'onehr.gradeh_released', actor: actorOf(ctx),
        payload: { companyId: unit.company_id, people: unit.people, email: p.email } });
      if (!p.email) continue;
      for (const employmentId of unit.tell) {
        await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: unit.release_id, eventType: 'onehr.gradeh-result-to-person',
          actor: actorOf(ctx), subjectEmploymentId: employmentId, payload: { cycleId: p.cycleId, cycleName: cycle.name } });
      }
    }
    const people = done.reduce((n, u) => n + u.people, 0), units = new Set(done.map((u) => u.company_id));
    const offline = p.email ? (await gradehUnits(tx, p.cycleId)).reduce((n, u) => n + (units.has(u.company_id) ? u.offline : 0), 0) : 0;
    return { message: `Released ${done.length} ${done.length === 1 ? 'unit' : 'units'} (${people} ${people === 1 ? 'person' : 'people'}).${offline ? ` ${offline} rated offline ${offline === 1 ? 'gets' : 'get'} no email.` : ''}` };
  });
}

export const gradehRevokeSchema = z.object({ cycleId: uuid, companyId: uuid }).strict();

/** Takes one unit back. Its people stop seeing the result at once, an email still waiting is dropped by the sweep, and none goes out. */
export async function revokeGradeh(ctx: SessionContext, input: z.input<typeof gradehRevokeSchema>): Promise<{ message: string }> {
  const p = gradehRevokeSchema.parse(input);
  return withPerformanceTenant(ctx, async (tx) => {
    await gradehSuper(tx, ctx, p.cycleId, 'Only the super admin takes a release back.');
    const name = (await gradehUnits(tx, p.cycleId)).find((u) => u.company_id === p.companyId)?.name ?? 'That unit';
    const [row] = await tx.execute<{ people: number }>(sql`SELECT app.onehr_gradeh_revoke(${p.cycleId}::uuid, ${p.companyId}::uuid) AS people`);
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: p.cycleId, eventType: 'onehr.gradeh_revoked', actor: actorOf(ctx),
      payload: { companyId: p.companyId, people: row!.people } });
    return { message: `${name} is no longer released. No email goes out for this.` };
  });
}

type FinalState = { submitted: boolean; released: boolean; own: boolean; bands: GradehBands; moves: { axis: 'perf' | 'pot'; from: string; to: string; remark: string; at: string }[] };
async function finalState(tx: Tx, cycleId: string, employmentId: string): Promise<FinalState | null> {
  const [row] = await tx.execute<{ s: FinalState | null }>(sql`SELECT app.onehr_gradeh_final_state(${cycleId}::uuid, ${employmentId}::uuid) AS s`);
  return row?.s ?? null;
}
const bandsSeen = (cycleId: string, employmentId: string, b: GradehBands): string =>
  createHash('sha256').update(JSON.stringify([cycleId, employmentId, b.perf, b.pot])).digest('hex');

/** One person's final bands with the changes made. Null: not the super admin, their own appraisal, or nothing submitted yet. */
export async function gradehFinalForm(ctx: SessionContext, employmentId: string) {
  return withPerformanceTenant(ctx, async (tx) => {
    const a = await openGradeh(tx, ctx), person = a.link.person(employmentId);
    if (!a.isSuper || !person) return null;
    const cycle = await gradehCycle(tx), s = cycle && await finalState(tx, cycle.cycleId, employmentId);
    if (!cycle || !s || !s.submitted || s.own) return null;
    return { cycleId: cycle.cycleId, cycleName: cycle.name, person: person.name, released: s.released, bands: s.bands,
      moves: s.moves.map((m) => ({ ...m, on: dayWords(m.at) })), seen: bandsSeen(cycle.cycleId, employmentId, s.bands) };
  });
}
export type GradehFinalForm = NonNullable<Awaited<ReturnType<typeof gradehFinalForm>>>;

export const gradehFinalSchema = z.object({
  cycleId: uuid, employmentId: uuid, perf: z.string().max(10), pot: z.string().max(10), remark: z.string().max(5000), seen: z.string().max(100),
}).strict();

/** The super admin's final change, before the release: either band or both, one remark, kept on the change and on the audit row. */
export async function changeGradehFinal(ctx: SessionContext, input: z.input<typeof gradehFinalSchema>): Promise<{ message: string }> {
  const p = gradehFinalSchema.parse(input);
  return withPerformanceTenant(ctx, async (tx) => {
    const cycle = await gradehSuper(tx, ctx, p.cycleId, 'Only the super admin changes a final band.');
    const why = remark(p.remark, 'remark', true), s = await finalState(tx, cycle.cycleId, p.employmentId);
    if (!s) throw new Error('That person is not on the Grade H list for this cycle.');
    if (s.submitted && !s.released && bandsSeen(cycle.cycleId, p.employmentId, s.bands) !== p.seen) throw new Error(STALE);
    const [row] = await tx.execute<{ r: { before: GradehBands; after: GradehBands; offline?: true } }>(sql`SELECT app.onehr_gradeh_final_change(${cycle.cycleId}::uuid,
      ${p.employmentId}::uuid, ${p.perf || null}, ${p.pot || null}, ${why}, ${JSON.stringify(s.bands)}::jsonb) AS r`);
    const { before, after, offline } = row!.r;
    // The person is named in the payload, not as the subject: a row with a subject is open to them and their manager.
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: cycle.cycleId, eventType: 'onehr.gradeh_final_band', actor: actorOf(ctx),
      payload: { employmentId: p.employmentId, before, after, remark: why, ...(offline && { offline }) } });
    const name = (await openGradeh(tx, ctx)).link.person(p.employmentId)?.name ?? 'That person';
    const said = ([['performance', 'perf'], ['potential', 'pot']] as const).filter(([, k]) => before[k] !== after[k]).map(([word, k]) => `${word} ${before[k]} to ${after[k]}`);
    return { message: `${name}'s final band is changed: ${said.join(', ')}.` };
  });
}

type ForCeoState = { own: boolean; offline: boolean; final: boolean; released: boolean | null; signed: boolean; bands: GradehBands;
  companyId: string; groupId: string; unit: string; curve: BuStored['unitCurve']; pairs: GradehBands[] | null;
  moves: { axis: 'perf' | 'pot'; from: string; to: string; remark: string; at: string }[] };
async function forCeoState(tx: Tx, cycleId: string, employmentId: string): Promise<ForCeoState | null> {
  const [row] = await tx.execute<{ s: ForCeoState | null }>(sql`SELECT app.onehr_gradeh_for_ceo_state(${cycleId}::uuid, ${employmentId}::uuid) AS s`);
  return row?.s ?? null;
}
async function forCeoRatio(tx: Tx, cycleId: string, s: ForCeoState) {
  const stored = new Map((await tx.select({ key: onehrSetting.key, value: onehrSetting.value }).from(onehrSetting)).map((r) => [r.key, r.value]));
  return pairsRatio({ companyId: s.companyId, groupId: s.groupId, name: s.unit, unitCurve: s.curve }, s.pairs ?? [], stored, cycleId);
}

/** The card for the super admin's move on the BU CEO's behalf. Null: not the super admin, or not on the list. */
export async function gradehForCeoForm(ctx: SessionContext, employmentId: string) {
  return withPerformanceTenant(ctx, async (tx) => {
    const a = await openGradeh(tx, ctx), person = a.link.person(employmentId);
    if (!a.isSuper || !person) return null;
    const cycle = await gradehCycle(tx), s = cycle && await forCeoState(tx, cycle.cycleId, employmentId);
    if (!cycle || !s) return null;
    const blocked = s.own ? "You can't calibrate your own band. Your BG CEO does that."
      : s.released !== false ? "This unit's results have been released, so nothing changes now."
      : s.signed ? 'The BU CEO has signed off this unit, so nothing changes now.'
      : s.final ? "Group People set this person's final band, so it can't be moved here." : null;
    const ratio = await forCeoRatio(tx, cycle.cycleId, s), warnings: Record<string, string> = {};
    for (const perf of GRADEH_PERF_BANDS) for (const pot of STAGE_BANDS.pot) {
      const words = buFullWarning(s.bands, { perf, pot }, ratio);
      if (words) warnings[`${perf}|${pot}`] = words;
    }
    return { cycleId: cycle.cycleId, cycleName: cycle.name, person: person.name, unit: s.unit, bands: s.bands, blocked, warnings,
      moves: s.moves.map((m) => ({ ...m, on: dayWords(m.at) })) };
  });
}
export type GradehForCeoForm = NonNullable<Awaited<ReturnType<typeof gradehForCeoForm>>>;

export const gradehForCeoSchema = z.object({
  cycleId: uuid, employmentId: uuid, perf: z.string().max(10), pot: z.string().max(10), remark: z.string().max(5000),
  seen: z.object({ perf: z.string().max(10), pot: z.string().max(10) }),
}).strict();

/** The super admin moves someone at the BU CEO's level for them. The remark is kept on the move and on the audit row, which only
 *  the super admin reads: the person is named in the payload, not as the subject. */
export async function moveGradehForCeo(ctx: SessionContext, input: z.input<typeof gradehForCeoSchema>): Promise<{ message: string }> {
  const p = gradehForCeoSchema.parse(input);
  return withPerformanceTenant(ctx, async (tx) => {
    const cycle = await gradehSuper(tx, ctx, p.cycleId, 'Only the super admin moves people for the BU CEO.');
    const why = remark(p.remark, 'remark', true), s = await forCeoState(tx, cycle.cycleId, p.employmentId);
    const ratio = s && await forCeoRatio(tx, cycle.cycleId, s);
    const [row] = await tx.execute<{ r: { before: GradehBands; after: GradehBands; forUser: string | null; offline: boolean } }>(sql`SELECT app.onehr_gradeh_for_ceo_move(${cycle.cycleId}::uuid,
      ${p.employmentId}::uuid, ${p.perf || null}, ${p.pot || null}, ${why}, ${JSON.stringify(p.seen)}::jsonb) AS r`);
    const { before, after, forUser, offline } = row!.r;
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: cycle.cycleId, eventType: 'onehr.gradeh_buceo_move_for', actor: actorOf(ctx),
      payload: { employmentId: p.employmentId, before, after, forUser, remark: why, ...(offline && { offline }) } });
    return { message: ['Saved.', buFullWarning(before, after, ratio ?? null)].filter(Boolean).join(' ') };
  });
}
