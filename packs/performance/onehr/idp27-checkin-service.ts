// The person's quarterly check-in on their own 70-20-10. A submitted one is read only and keeps the items as they stood.
import { and, asc, desc, eq, inArray, isNotNull, notInArray, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import {
  onehrIdp27Checkin, onehrIdp27CheckinItem, onehrIdp27Feedback, onehrIdp27Item, onehrIdp27Plan, onehrIdp27Point,
} from '../../../db/schema';
import { actorOf, appendEvent } from '../../../db/events';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { loadAccess } from './access-store';
import { isSelf, loadCycle } from './review-access';
import { idp27QuarterDates, ownPlanCountsInstead, idp27PageOn } from './idp27-checkin-gates';
import { queueIdp27Card } from './idp27-mail-service';
import {
  CheckinRefused, NOTHING_RUNS, NO_CHECKIN, NO_PLAN, STALE_CHECKIN, askedItems, cleanCheckin, dayFull, isIn,
  quarterWindows, type Answer, type CheckinItem, type CheckinStatus, type Quarter, type QuarterWindow,
} from './idp27-checkin-model';
import type { Kind, Part } from './idp27-plan-model';

const UNCHECKED = "Your check-in can't be taken right now.";

type Cycle = Awaited<ReturnType<typeof loadCycle>>;

/** The caller's newest final 70-20-10 that counts, or null. */
async function ownPlan(tx: Tx, session: SessionContext) {
  const rows = await tx.select({
    cycleId: onehrIdp27Plan.cycleId, employmentId: onehrIdp27Plan.employmentId, savedAt: onehrIdp27Plan.savedAt,
  }).from(onehrIdp27Plan)
    .where(and(isNotNull(onehrIdp27Plan.savedAt), sql`app.onehr_idp27_is_mine(${onehrIdp27Plan.employmentId})`))
    .orderBy(desc(onehrIdp27Plan.savedAt));
  if (!rows.length || (await loadAccess(tx, session)).isSuper) return null;
  const plans: (typeof rows[number] & { cycle: Cycle; year: number })[] = [];
  for (const row of rows) {
    const cycle = await loadCycle(tx, row.cycleId);
    const year = Number(cycle.native.periodEnd.slice(0, 4)) + (cycle.policy.kind === 'year_end' ? 1 : 0);
    plans.push({ ...row, cycle, year });
  }
  // The sort is stable, so within a year the plan shared last stays first.
  const [plan] = plans.sort((a, b) => b.year - a.year);
  const { modules } = plan.cycle.policy;
  if (!modules.idp) return null;
  if (!await isSelf(tx, plan.employmentId)) return null;
  const own = await ownPlanCountsInstead(tx, plan.employmentId, plan.year);
  return own === true ? null : { ...plan, writable: own === false && await idp27PageOn(tx) };
}

type OwnPlan = NonNullable<Awaited<ReturnType<typeof ownPlan>>>;

async function planItems(tx: Tx, plan: OwnPlan): Promise<CheckinItem[]> {
  const rows = await tx.select().from(onehrIdp27Item)
    .where(and(eq(onehrIdp27Item.cycleId, plan.cycleId), eq(onehrIdp27Item.employmentId, plan.employmentId)))
    .orderBy(desc(onehrIdp27Item.part), asc(onehrIdp27Item.seq), asc(onehrIdp27Item.id));
  return rows.map((r) => ({
    id: r.id, kind: r.kind as Kind, part: r.part as Part, personName: r.personName, personRole: r.personRole,
    title: r.title, metric: r.metric, fromOn: r.fromOn, toOn: r.toOn,
  }));
}

async function checkins(tx: Tx, plan: OwnPlan) {
  const rows = await tx.select().from(onehrIdp27Checkin)
    .where(and(eq(onehrIdp27Checkin.cycleId, plan.cycleId), eq(onehrIdp27Checkin.employmentId, plan.employmentId)))
    .orderBy(desc(onehrIdp27Checkin.quarter));
  const out = [];
  for (const row of rows) {
    const answers = new Map<string, Answer>((await tx.select().from(onehrIdp27CheckinItem)
      .where(eq(onehrIdp27CheckinItem.checkinId, row.id)))
      .map((a) => [a.itemId, { status: a.status as CheckinStatus | null, remark: a.remark, measure: a.measure }]));
    out.push({ ...row, quarter: row.quarter as Quarter, answers });
  }
  return out;
}

type Checkin = Awaited<ReturnType<typeof checkins>>[number];

const doneBefore = (all: readonly Checkin[], q: Quarter) => new Set(all
  .filter((c) => c.quarter < q && c.status === 'submitted')
  .flatMap((c) => [...c.answers].filter(([, a]) => a.status === 'done').map(([id]) => id)));

async function windows(tx: Tx, plan: OwnPlan): Promise<QuarterWindow[]> {
  return quarterWindows(await idp27QuarterDates(tx, plan.cycleId, plan.year), todayInKualaLumpur());
}

/** The check-in page's data for the signed-in person; null when they hold no final plan that counts. */
export async function readMyIdp27Checkin(session: SessionContext) {
  return withPerformanceTenant(session, async (tx) => {
    const plan = await ownPlan(tx, session);
    if (!plan) return null;
    const all = await checkins(tx, plan);
    const quarters = await windows(tx, plan);
    const ids = all.filter((c) => c.status === 'submitted').map((c) => c.id);
    const notes = ids.length ? (await tx.select().from(onehrIdp27Feedback)
      .where(inArray(onehrIdp27Feedback.checkinId, ids))).filter((n) => n.body) : [];
    // The writer's current name; "Your line manager" when it can't be read.
    const names = new Map(notes.length ? [...await tx.execute<{ id: string; name: string }>(
      sql`select id, full_name as name from app.actor_display_names(array[${sql.join(
        notes.map((n) => sql`${n.authorUserId}`), sql`, `)}]::uuid[])`)].map((r) => [r.id, r.name]) : []);
    const feedback = new Map(notes.map((n) => [n.checkinId, {
      body: n.body, on: dayFull(todayInKualaLumpur(n.updatedAt)), from: names.get(n.authorUserId) || 'Your line manager',
    }]));
    const open = quarters.find((w) => w.state === 'open');
    let now = null;
    if (open) {
      const current = all.find((c) => c.quarter === open.q);
      const submitted = current?.status === 'submitted';
      now = {
        q: open.q, due: open.due!, submittedOn: submitted ? dayFull(todayInKualaLumpur(current.submittedAt!)) : null,
        revision: current?.revision ?? 0,
        asked: submitted ? [] : askedItems(await planItems(tx, plan), plan.year, open.q, doneBefore(all, open.q)),
        answers: submitted ? {} : Object.fromEntries(current?.answers ?? []) as Record<string, Answer>,
        shut: plan.writable ? null : UNCHECKED,
      };
    }
    return {
      employmentId: plan.employmentId, cycleId: plan.cycleId, year: plan.year,
      setOn: dayFull(todayInKualaLumpur(plan.savedAt!)), windows: quarters, now,
      // Submitted quarters read from their own copy of the items, never from the plan as it is today.
      cards: all.filter((c) => c.status === 'submitted').map((c) => ({
        q: c.quarter, submittedOn: dayFull(todayInKualaLumpur(c.submittedAt!)), feedback: feedback.get(c.id) ?? null,
        items: (c.planSnapshot as CheckinItem[]).map((it) => ({ item: it, answer: c.answers.get(it.id) })),
      })),
    };
  });
}

/** The gate a save passes, for one asked item: what the item says, for wording a remark. Writes nothing. */
export async function idp27SuggestGate(session: SessionContext, cycleId: string, q: number, itemId: string) {
  return withPerformanceTenant(session, async (tx) => {
    const plan = await ownPlan(tx, session);
    if (!plan) throw new CheckinRefused(NO_PLAN);
    if (plan.cycleId !== cycleId) throw new CheckinRefused(STALE_CHECKIN);
    const w = (await windows(tx, plan)).find((x) => x.q === q);
    if (!w || !w.opens || !w.due) throw new CheckinRefused(NO_CHECKIN);
    if (w.state !== 'open') throw new CheckinRefused(`The Q${w.q} check-in is open ${dayFull(w.opens)} to ${dayFull(w.due)}.`);
    if (!plan.writable) throw new CheckinRefused(UNCHECKED);
    const all = await checkins(tx, plan);
    if (all.some((c) => c.quarter === w.q && c.status === 'submitted')) throw new CheckinRefused(isIn(w.q));
    const asked = askedItems(await planItems(tx, plan), plan.year, w.q, doneBefore(all, w.q));
    const item = asked.find((it) => it.id === itemId);
    if (!item) throw new CheckinRefused("That item isn't part of this quarter's check-in.");
    const [row] = await tx.select({ details: onehrIdp27Item.details, frequency: onehrIdp27Item.frequency })
      .from(onehrIdp27Item).where(eq(onehrIdp27Item.id, item.id));
    const points = await tx.select({ text: onehrIdp27Point.text }).from(onehrIdp27Point)
      .where(eq(onehrIdp27Point.itemId, item.id)).orderBy(asc(onehrIdp27Point.seq));
    return { ...item, details: row?.details, frequency: row?.frequency, points: points.map((p) => p.text) };
  });
}

/** Save the draft, or submit it: all of it or nothing, once, and only while the quarter is open. */
export async function writeIdp27Checkin(
  session: SessionContext, cycleId: string, q: number, revision: number, payload: unknown, submit: boolean,
) {
  return withPerformanceTenant(session, async (tx) => {
    const plan = await ownPlan(tx, session);
    if (!plan) throw new CheckinRefused(NO_PLAN);
    if (plan.cycleId !== cycleId) throw new CheckinRefused(STALE_CHECKIN);
    const w = (await windows(tx, plan)).find((x) => x.q === q);
    if (!w || !w.opens || !w.due) throw new CheckinRefused(NO_CHECKIN);
    if (w.state !== 'open') throw new CheckinRefused(`The Q${w.q} check-in is open ${dayFull(w.opens)} to ${dayFull(w.due)}.`);
    if (!plan.writable) throw new CheckinRefused(UNCHECKED);
    const all = await checkins(tx, plan);
    const current = all.find((c) => c.quarter === w.q);
    if (current?.status === 'submitted') throw new CheckinRefused(isIn(w.q));
    if ((current?.revision ?? 0) !== revision) throw new CheckinRefused(STALE_CHECKIN);
    const asked = askedItems(await planItems(tx, plan), plan.year, w.q, doneBefore(all, w.q));
    if (!asked.length) throw new CheckinRefused(NOTHING_RUNS);
    const answers = cleanCheckin(payload, asked, submit);

    const me = sql<string>`app.current_user_id()`;
    const draftAt = (id: string, at: number) => and(
      eq(onehrIdp27Checkin.id, id), eq(onehrIdp27Checkin.revision, at), eq(onehrIdp27Checkin.status, 'draft'));
    // The check-in row is written first: it takes the lock and checks the revision before any answer changes.
    const [row] = current
      ? await tx.update(onehrIdp27Checkin).set({ revision: revision + 1, updatedAt: new Date(), updatedBy: me })
        .where(draftAt(current.id, revision)).returning({ id: onehrIdp27Checkin.id })
      : await tx.insert(onehrIdp27Checkin).values({
        tenantId: session.tenantId, cycleId: plan.cycleId, employmentId: plan.employmentId, quarter: w.q, updatedBy: me,
      }).onConflictDoNothing().returning({ id: onehrIdp27Checkin.id });
    if (!row) throw new CheckinRefused(STALE_CHECKIN);
    const next = current ? revision + 1 : 1;
    for (const [itemId, answer] of answers) {
      await tx.insert(onehrIdp27CheckinItem).values({ tenantId: session.tenantId, checkinId: row.id, itemId, ...answer })
        .onConflictDoUpdate({
          target: [onehrIdp27CheckinItem.tenantId, onehrIdp27CheckinItem.checkinId, onehrIdp27CheckinItem.itemId],
          set: answer,
        });
    }
    if (submit) {
      await tx.delete(onehrIdp27CheckinItem).where(and(eq(onehrIdp27CheckinItem.checkinId, row.id),
        notInArray(onehrIdp27CheckinItem.itemId, asked.map((it) => it.id))));
      const done = await tx.update(onehrIdp27Checkin)
        .set({ status: 'submitted', submittedAt: new Date(), planSnapshot: asked })
        .where(draftAt(row.id, next)).returning({ id: onehrIdp27Checkin.id });
      if (!done.length) throw new CheckinRefused(STALE_CHECKIN);
    }
    await appendEvent(tx, {
      tenantId: session.tenantId, aggregateType: 'onehr', aggregateId: plan.employmentId,
      eventType: submit ? 'onehr.idp27-checkin-submitted' : 'onehr.idp27-checkin-saved', actor: actorOf(session),
      subjectEmploymentId: plan.employmentId,
      payload: { cycleId: plan.cycleId, employmentId: plan.employmentId, quarter: w.q, revision: next },
    });
    if (submit) await queueIdp27Card(tx, plan.cycleId, w.q);
    return { revision: next };
  });
}
