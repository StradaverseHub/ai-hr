// The line manager's side of a submitted check-in: read it, keep a private draft of the feedback, submit it once.
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import {
  onehrIdp27Checkin, onehrIdp27CheckinItem, onehrIdp27Feedback, onehrIdp27Plan,
} from '../../../db/schema';
import { actorOf, appendEvent } from '../../../db/events';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { loadAccess } from './access-store';
import { isSelf, loadCycle } from './review-access';
import { idp27QuarterDates, ownPlanCountsInstead } from './idp27-checkin-gates';
import {
  CheckinRefused, FEEDBACK_CLOSED, FEEDBACK_HELD, FEEDBACK_IN, FEEDBACK_SHUT, LM_ONLY, NO_THEIR_PLAN, STALE_FEEDBACK,
  cleanFeedback, dayFull, feedbackUntil, notInYet, quarterWindows, type Answer, type CheckinItem, type CheckinStatus,
  type Quarter,
} from './idp27-checkin-model';

type Cycle = Awaited<ReturnType<typeof loadCycle>>;
type Access = Awaited<ReturnType<typeof loadAccess>>;
export interface TheirPlan { employmentId: string; cycle: Cycle; year: number; writable: boolean }

const leaderOf = (cycle: Cycle) => ({ name: cycle.native.name, unitOut: null });

/** Each person's newest final 70-20-10 that counts, read in one query. Someone without one is left out. */
async function theirPlans(tx: Tx, ids: readonly string[]): Promise<Map<string, TheirPlan>> {
  const out = new Map<string, TheirPlan>();
  if (!ids.length) return out;
  const rows = await tx.select({
    cycleId: onehrIdp27Plan.cycleId, employmentId: onehrIdp27Plan.employmentId, savedAt: onehrIdp27Plan.savedAt,
  }).from(onehrIdp27Plan)
    .where(and(isNotNull(onehrIdp27Plan.savedAt), inArray(onehrIdp27Plan.employmentId, [...ids])));
  const cycles = new Map<string, Cycle>();
  for (const id of new Set(rows.map((r) => r.cycleId))) cycles.set(id, await loadCycle(tx, id));
  const newest = rows.map((r) => {
    const cycle = cycles.get(r.cycleId)!;
    const year = Number(cycle.native.periodEnd.slice(0, 4)) + (cycle.policy.kind === 'year_end' ? 1 : 0);
    return { ...r, cycle, year };
  }).sort((a, b) => b.year - a.year || b.savedAt!.getTime() - a.savedAt!.getTime());
  const seen = new Set<string>();
  for (const { employmentId, cycle, year } of newest) {
    if (seen.has(employmentId)) continue;
    seen.add(employmentId);
    const { modules } = cycle.policy;
    if (!modules.pm || !modules.idp || modules.review === false) continue;
    const own = await ownPlanCountsInstead(tx, employmentId, year);
    if (own !== true) out.set(employmentId, { employmentId, cycle, year, writable: own === false });
  }
  return out;
}

/** The submitted check-ins of these plans with the feedback the caller may read, in one query each. */
async function theirCheckins(tx: Tx, session: SessionContext, plans: ReadonlyMap<string, TheirPlan>) {
  if (!plans.size) return [];
  const rows = (await tx.select().from(onehrIdp27Checkin)
    .where(and(eq(onehrIdp27Checkin.status, 'submitted'), inArray(onehrIdp27Checkin.employmentId, [...plans.keys()]))))
    .filter((r) => plans.get(r.employmentId)!.cycle.native.id === r.cycleId);
  if (!rows.length) return [];
  const notes = await tx.select().from(onehrIdp27Feedback)
    .where(inArray(onehrIdp27Feedback.checkinId, rows.map((r) => r.id)));
  const today = todayInKualaLumpur();
  return rows.map((r) => {
    const mine = notes.filter((n) => n.checkinId === r.id);
    const submitted = mine.find((n) => n.status === 'submitted') ?? null;
    const draft = mine.find((n) => n.status === 'draft' && n.authorUserId === session.userId) ?? null;
    const submittedOn = todayInKualaLumpur(r.submittedAt!);
    const until = feedbackUntil(submittedOn);
    return { ...r, quarter: r.quarter as Quarter, submittedOn, until, inTime: today <= until, feedback: submitted, draft };
  });
}

/** The caller's own direct reports today. An admin account is nobody's line manager here. */
function reportsOf(access: Access) {
  return access.isSuper ? [] : access.link.reports().filter((p) => access.relations(p.employmentId).has('lm'));
}

export interface TeamRow {
  employmentId: string; name: string; department: string;
  quarter: string;
  /** How many check-ins still take the caller's feedback, and the last day of the one that closes first. */
  waiting: number;
  waitingUntil: string | null;
  hasCheckin: boolean;
}

async function teamRows(tx: Tx, session: SessionContext): Promise<TeamRow[]> {
  const access = await loadAccess(tx, session);
  const reports = reportsOf(access);
  const plans = await theirPlans(tx, reports.map((p) => p.employmentId));
  const all = await theirCheckins(tx, session, plans);
  const today = todayInKualaLumpur();
  const dates = new Map<string, Awaited<ReturnType<typeof idp27QuarterDates>>>();
  const rows: TeamRow[] = [];
  for (const p of reports) {
    const plan = plans.get(p.employmentId);
    if (!plan) continue;
    const key = `${plan.cycle.native.id}:${plan.year}`;
    if (!dates.has(key)) dates.set(key, await idp27QuarterDates(tx, plan.cycle.native.id, plan.year));
    const open = quarterWindows(dates.get(key)!, today).find((w) => w.state === 'open');
    const cis = all.filter((c) => c.employmentId === p.employmentId).sort((a, b) => b.quarter - a.quarter);
    const may = plan.writable && access.leaderMay('lm.idp_feedback', p.employmentId, leaderOf(plan.cycle))
      && access.leaderMay('lm.plan', p.employmentId, leaderOf(plan.cycle));
    const waiting = may ? cis.filter((c) => !c.feedback && c.inTime).map((c) => c.until).sort() : [];
    rows.push({
      employmentId: p.employmentId, name: p.name, department: p.department,
      quarter: open ? `Q${open.q} ${cis.some((c) => c.quarter === open.q) ? 'in' : 'not in yet'}`
        : cis.length ? `Q${cis[0].quarter} in` : 'No check-in yet',
      waiting: waiting.length, waitingUntil: waiting[0] ?? null, hasCheckin: cis.length > 0,
    });
  }
  return rows;
}

/** The line manager's own reports who hold a final 70-20-10, with where this quarter stands. */
export async function listIdp27Checkins(session: SessionContext) {
  return withPerformanceTenant(session, (tx) => teamRows(tx, session));
}

/** The line manager's action-list item, from the same rows as the team page; null when nothing waits. */
export async function idp27FeedbackAction(session: SessionContext) {
  const rows = (await listIdp27Checkins(session)).filter((r) => r.waiting)
    .sort((a, b) => a.waitingUntil!.localeCompare(b.waitingUntil!));
  if (!rows.length) return null;
  const count = rows.reduce((n, r) => n + r.waiting, 0);
  const names = rows.map((r) => r.name);
  return {
    count,
    title: `${count} IDP check-in${count === 1 ? '' : 's'} to read`,
    sub: `${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2} more` : ''} · feedback is optional`,
    due: `Until ${dayFull(rows[0].waitingUntil!)}`,
    button: 'Read their check-in',
    href: `/performance/team/checkin27?person=${rows[0].employmentId}`,
  };
}

async function gate(tx: Tx, session: SessionContext, employmentId: string) {
  const access = await loadAccess(tx, session);
  if (await isSelf(tx, employmentId) || !reportsOf(access).some((p) => p.employmentId === employmentId)) {
    throw new CheckinRefused(LM_ONLY);
  }
  const plan = (await theirPlans(tx, [employmentId])).get(employmentId);
  if (!plan) throw new CheckinRefused(NO_THEIR_PLAN);
  const leader = leaderOf(plan.cycle);
  const off = access.leaderMay('lm.idp_feedback', employmentId, leader) ? null
    : access.leaderRefusal('lm.idp_feedback', leader) ?? LM_ONLY;
  return { plan, off };
}

/** One report's submitted check-ins as their line manager reads them. */
export async function readTheirIdp27Checkins(session: SessionContext, employmentId: string) {
  return withPerformanceTenant(session, async (tx) => {
    const { plan, off } = await gate(tx, session, employmentId);
    const all = await theirCheckins(tx, session, new Map([[employmentId, plan]]));
    const answers = all.length ? await tx.select().from(onehrIdp27CheckinItem)
      .where(inArray(onehrIdp27CheckinItem.checkinId, all.map((c) => c.id))) : [];
    return {
      year: plan.year,
      shut: off ?? (plan.writable ? null : FEEDBACK_SHUT),
      cards: all.sort((a, b) => b.quarter - a.quarter).map((c) => {
        const by = new Map<string, Answer>(answers.filter((a) => a.checkinId === c.id)
          .map((a) => [a.itemId, { status: a.status as CheckinStatus | null, remark: a.remark, measure: a.measure }]));
        return {
          q: c.quarter, submittedOn: dayFull(c.submittedOn), until: dayFull(c.until), inTime: c.inTime,
          items: (c.planSnapshot as CheckinItem[]).map((it) => ({ item: it, answer: by.get(it.id) })),
          feedback: c.feedback
            ? { body: c.feedback.body, on: dayFull(todayInKualaLumpur(c.feedback.submittedAt!)) } : null,
          draft: { body: c.draft?.body ?? '', revision: c.draft?.revision ?? 0 },
        };
      }),
    };
  });
}

/** Save the writer's draft, or submit it: once, by the current line manager, while the feedback days last. */
export async function writeIdp27Feedback(
  session: SessionContext, employmentId: string, q: number, revision: number, text: unknown, submit: boolean,
) {
  return withPerformanceTenant(session, async (tx) => {
    const { plan, off } = await gate(tx, session, employmentId);
    if (off) throw new CheckinRefused(off);
    const c = (await theirCheckins(tx, session, new Map([[employmentId, plan]]))).find((x) => x.quarter === q);
    if (!c) throw new CheckinRefused(notInYet(q));
    if (!c.inTime) throw new CheckinRefused(FEEDBACK_CLOSED);
    if (!plan.writable) throw new CheckinRefused(FEEDBACK_SHUT);
    if (c.feedback) throw new CheckinRefused(c.feedback.authorUserId === session.userId ? FEEDBACK_IN : FEEDBACK_HELD);
    if ((c.draft?.revision ?? 0) !== revision) throw new CheckinRefused(STALE_FEEDBACK);
    const body = cleanFeedback(text, submit);
    const next = revision + 1;
    const me = sql<string>`app.current_user_id()`;
    const change = {
      body, revision: next, updatedAt: new Date(),
      ...(submit ? { status: 'submitted', submittedAt: new Date() } : {}),
    };
    const mine = (at: number) => and(eq(onehrIdp27Feedback.checkinId, c.id), eq(onehrIdp27Feedback.authorUserId, me),
      eq(onehrIdp27Feedback.revision, at), eq(onehrIdp27Feedback.status, 'draft'));
    // A row is always born a draft; a first write that submits is then moved on in the same transaction.
    if (!c.draft) {
      const [row] = await tx.insert(onehrIdp27Feedback)
        .values({ tenantId: session.tenantId, checkinId: c.id, authorUserId: me, body, revision: next })
        .onConflictDoNothing().returning({ checkinId: onehrIdp27Feedback.checkinId });
      if (!row) throw new CheckinRefused(STALE_FEEDBACK);
    }
    if (c.draft || submit) {
      const done = await tx.update(onehrIdp27Feedback).set(change).where(mine(c.draft ? revision : next))
        .returning({ checkinId: onehrIdp27Feedback.checkinId });
      if (!done.length) throw new CheckinRefused(STALE_FEEDBACK);
    }
    await appendEvent(tx, {
      tenantId: session.tenantId, aggregateType: 'onehr', aggregateId: employmentId,
      eventType: submit ? 'onehr.idp27-feedback-submitted' : 'onehr.idp27-feedback-saved', actor: actorOf(session),
      subjectEmploymentId: employmentId,
      payload: { cycleId: plan.cycle.native.id, employmentId, quarter: q, revision: next },
    });
    return { revision: next };
  });
}
