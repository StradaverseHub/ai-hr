import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { isModuleEnabled } from '../../../core/entitlements';
import { withPerformanceTenant } from '../../../core/module-gate';
import { myEmploymentsTx } from '../../../core/read';
import { person } from '../../../db/schema';
import { loadAccess } from './access-store';
import {
  FEEDBACK_COMMENT_MAX, feedbackPersonas, askedSignOffParts, feedbackWhere, leaderFeedbackPersonas, leaderPartFinished, ownPartFinished,
  teamPartFinished, wiredFeedbackPersonas, type FeedbackPersona, type FeedbackStatus, type WiredFeedbackPersona,
} from './journey-feedback-model';
import { isEarlyYearCycle } from './model';
import { journeyFinishFactsTx } from './service';
import { storedTextRefusal } from './source-screen';

export type FeedbackRefusal = 'bad' | 'off' | 'notShown' | 'pickFace' | 'tooLong' | 'notAllowed';
export type FeedbackResult =
  | { ok: true; status: FeedbackStatus; rating: number | null }
  | { ok: false; error: FeedbackRefusal; length?: number };

export async function feedbackWhereTx(tx: Tx) {
  const [row] = await tx.execute<{ value: string | null }>(sql`select app.onehr_feedback_where() as value`);
  return feedbackWhere(row?.value ?? null);
}

/**
 * Which cycles the signed-in person has finished, per wired persona. No entry for a closed or Early Year cycle. Live never
 * asks an admin account, which is a login apart that takes no part; here an admin who takes part as staff is one login,
 * and is asked for their own part like anyone. One who takes no part has nothing to finish.
 */
export async function finishedFeedbackTx(tx: Tx, ctx: SessionContext) {
  const access = await loadAccess(tx, ctx);
  const reports = new Set<string>(access.link.reports().filter((p) => access.relations(p.employmentId).has('lm')).map((p) => p.employmentId));
  const own = (await myEmploymentsTx(tx, ctx)).map((e) => e.employmentId);
  const { items, reviews, cycles, leaderParts } = await journeyFinishFactsTx(tx, ctx);
  const finished: { cycleId: string; periodEnd: string; kind: string; persona: WiredFeedbackPersona }[] = [];
  for (const [cycleId, policy] of cycles) {
    if (isEarlyYearCycle(policy)) continue;
    const here = items.filter((i) => i.cycleId === cycleId), periodEnd = here[0].periodEnd, kind = policy.kind;
    if (ownPartFinished(here.filter((i) => i.view === 'mine'))) finished.push({ cycleId, periodEnd, kind, persona: 'employee' });
    const team = here.flatMap((i) => {
      const review = i.view === 'team' && i.kind === 'review' ? reviews.get(i.id) : undefined;
      return review && reports.has(review.employmentId) && i.state !== 'later' ? [{ state: i.state, module: i.module, kpis: review.kpis }] : [];
    });
    if (teamPartFinished(team, own)) finished.push({ cycleId, periodEnd, kind, persona: 'lm' });
  }
  const signedOff = leaderParts.flatMap((l) => {
    const persona = leaderFeedbackPersonas[l.tier];
    return persona && !isEarlyYearCycle(l.policy) ? [{ ...l, persona }] : [];
  });
  for (const key of new Set(signedOff.map((l) => `${l.cycleId}.${l.persona}`))) {
    const roles = signedOff.filter((l) => `${l.cycleId}.${l.persona}` === key);
    const { cycleId, periodEnd, policy, persona } = roles[0];
    if (leaderPartFinished(roles.flatMap((l) => askedSignOffParts(l.tier, l.parts)))) finished.push({ cycleId, periodEnd, kind: policy.kind, persona });
  }
  return finished;
}

/** A finished part with no card yet. The screen shows it only when it appears while the person is already there. */
export interface FeedbackOffer { cycleId: string; persona: WiredFeedbackPersona; first: string; repeat: boolean; year: string; kind: string }

export async function journeyFeedbackOffers(ctx: SessionContext): Promise<FeedbackOffer[]> {
  if (!ctx.userId || !isModuleEnabled(ctx, 'performance')) return [];
  return withPerformanceTenant(ctx, async (tx) => {
    const where = await feedbackWhereTx(tx);
    if (!wiredFeedbackPersonas.some((p) => where[p])) return [];
    const finished = (await finishedFeedbackTx(tx, ctx)).filter((f) => where[f.persona]);
    if (!finished.length) return [];
    const rows = await tx.execute<{ cycleId: string; persona: string }>(
      sql`select cycle_id as "cycleId", persona from public.onehr_journey_feedback where user_id = ${ctx.userId}::uuid`);
    const [me] = ctx.personId
      ? await tx.select({ first: person.firstName, preferred: person.preferredName }).from(person).where(eq(person.id, ctx.personId)).limit(1)
      : [];
    const first = (me?.preferred || me?.first || '').trim();
    return finished.filter((f) => !rows.some((r) => r.cycleId === f.cycleId && r.persona === f.persona)).map((f) => ({
      cycleId: f.cycleId, persona: f.persona, first, repeat: rows.some((r) => r.cycleId === f.cycleId),
      year: f.periodEnd.slice(0, 4), kind: f.kind,
    }));
  });
}

export type FeedbackWrite =
  | { action: 'asked'; cycleId: string; persona: FeedbackPersona }
  | { action: 'rate'; cycleId: string; persona: FeedbackPersona; rating: number }
  | { action: 'comment'; cycleId: string; persona: FeedbackPersona; comment: string }
  | { action: 'close'; cycleId: string; persona: FeedbackPersona };

const target = { cycleId: z.uuid(), persona: z.enum(feedbackPersonas) };
const writeSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('asked'), ...target }),
  z.object({ action: z.literal('rate'), ...target, rating: z.unknown() }),
  z.object({ action: z.literal('comment'), ...target, comment: z.string() }),
  z.object({ action: z.literal('close'), ...target }),
]);

/**
 * The one writer of a feedback row, always the signed-in person's own. Each step repeats safely: a second send of the same
 * step changes nothing. It is not an admin write, so it leaves no audit row; the row carries its own times.
 */
export async function writeJourneyFeedback(ctx: SessionContext, input: FeedbackWrite): Promise<FeedbackResult> {
  const parsed = writeSchema.safeParse(input);
  if (!parsed.success || !ctx.userId) return { ok: false, error: 'bad' };
  return withPerformanceTenant(ctx, (tx) => writeTx(tx, ctx, parsed.data));
}

async function writeTx(tx: Tx, ctx: SessionContext, input: z.infer<typeof writeSchema>): Promise<FeedbackResult> {
  const { action, cycleId, persona } = input;
  if (!(await feedbackWhereTx(tx))[persona]) return { ok: false, error: 'off' };
  const mine = sql`tenant_id = ${ctx.tenantId}::uuid and user_id = ${ctx.userId}::uuid and cycle_id = ${cycleId}::uuid and persona = ${persona}`;
  const read = async (lock: boolean) => (await tx.execute<{ status: FeedbackStatus; rating: number | null }>(
    sql`select status, rating from public.onehr_journey_feedback where ${mine} ${lock ? sql`for update` : sql``}`))[0];
  const same = (row: { status: FeedbackStatus; rating: number | null }): FeedbackResult => ({ ok: true, status: row.status, rating: row.rating });
  const row = await read(true);

  if (action === 'asked') {
    if (row) return same(row);
    const finished = await finishedFeedbackTx(tx, ctx);
    if (!finished.some((f) => f.cycleId === cycleId && f.persona === persona)) return { ok: false, error: 'bad' };
    await tx.execute(sql`insert into public.onehr_journey_feedback (tenant_id, user_id, cycle_id, persona)
      values (${ctx.tenantId}::uuid, ${ctx.userId}::uuid, ${cycleId}::uuid, ${persona}) on conflict do nothing`);
    return same(await read(false));
  }
  if (!row) return { ok: false, error: 'notShown' };
  if (action === 'rate') {
    const rating = z.number().int().min(1).max(5).safeParse(input.rating);
    if (!rating.success) return { ok: false, error: 'pickFace' };
    if (row.status !== 'asked' && row.status !== 'rated') return same(row);
    await tx.execute(sql`update public.onehr_journey_feedback set rating = ${rating.data}, status = 'rated', rated_at = now() where ${mine}`);
    return { ok: true, status: 'rated', rating: rating.data };
  }
  if (action === 'comment') {
    const comment = input.comment.trim();
    if (row.status === 'commented' || !comment) return same(row);
    if (row.status !== 'rated') return { ok: false, error: 'pickFace' };
    const length = [...comment].length;
    if (length > FEEDBACK_COMMENT_MAX) return { ok: false, error: 'tooLong', length };
    if (storedTextRefusal(comment, 'manager')) return { ok: false, error: 'notAllowed' };
    await tx.execute(sql`update public.onehr_journey_feedback set comment = ${comment}, status = 'commented', commented_at = now() where ${mine}`);
    return { ok: true, status: 'commented', rating: row.rating };
  }
  if (row.status !== 'asked') return same(row);
  await tx.execute(sql`update public.onehr_journey_feedback set status = 'closed' where ${mine}`);
  return { ok: true, status: 'closed', rating: row.rating };
}
