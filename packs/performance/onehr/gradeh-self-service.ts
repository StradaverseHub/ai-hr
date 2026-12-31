// A Grade H staff member's own page. The person is always the one signed in. The tables are closed to them: they read
// through app.onehr_gradeh_self, which gives nothing the line manager wrote until it is submitted.
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { onehrGradehSetting as S } from '../../../db/onehr-gradeh-schema';
import { onehrCycle, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { AREAS_OFF } from './access-admin-items';
import { loadAccess } from './access-store';
import { gradehFormText, gradehHelpText } from './form-text-service';
import { remark } from './gradeh-appraisal-model';
import { gradehDeemedDeadline, gradehSetting, GRADEH_STATEMENTS } from './gradeh-model';
import {
  countedAs, helpFor, helpItems, helpOn, mergeLines, selfStep, selfWeighted, sendCheck, type SelfStored,
} from './gradeh-self-model';
import { gradehWindowShut } from './gradeh-window';
import { policySchema } from './model';

const NOT_FOUND = 'Not found.';
const STALE = 'This page is out of date. Open it again.';
const SENT = 'You have already sent this. It can no longer be changed.';

/** The signed-in person, as staff: never an admin. */
async function own(tx: Tx, ctx: SessionContext): Promise<string> {
  if (process.env.ONEHR_GRADEH !== '1' || !ctx.userId) throw new Error(NOT_FOUND);
  const a = await loadAccess(tx, ctx, { ...AREAS_OFF, gradeH: true });
  const me = a.link.me?.employmentId;
  if (!me || a.isSuper || a.adminItems.size) throw new Error(NOT_FOUND);
  return me;
}
const read = async (tx: Tx, cycleId: string, me: string) =>
  (await tx.select({ self: sql<SelfStored | null>`app.onehr_gradeh_self(${cycleId}::uuid, ${me}::uuid)` }).from(sql`(SELECT 1) one`))[0]?.self ?? null;

/** Someone rated on paper has no form: only their final bands, and only once released. Null for everyone else. */
const readOffline = async (tx: Tx, cycleId: string, me: string) =>
  (await tx.select({ self: sql<{ final: SelfStored['final'] } | null>`app.onehr_gradeh_offline_self(${cycleId}::uuid, ${me}::uuid)` }).from(sql`(SELECT 1) one`))[0]?.self ?? null;

/** Their newest closed year-end with a released result, read only, and only while no running year-end has Grade H. No write opens it. */
async function openPast(tx: Tx, ctx: SessionContext) {
  if (process.env.ONEHR_GRADEH !== '1') return null;
  const gradeH = sql`${onehrCycle.policy}->>'kind' = 'year_end' AND ${onehrCycle.policy}->'modules'->>'gradeh' = 'true'`;
  const [running] = await tx.select({ id: reviewCycle.id }).from(reviewCycle).innerJoin(onehrCycle, eq(onehrCycle.cycleId, reviewCycle.id))
    .where(and(inArray(reviewCycle.status, ['open', 'calibration']), gradeH)).limit(1);
  if (running) return null;
  const me = await own(tx, ctx);
  const [cycle] = await tx.select({ cycleId: reviewCycle.id, name: reviewCycle.name })
    .from(reviewCycle).innerJoin(onehrCycle, eq(onehrCycle.cycleId, reviewCycle.id))
    .where(and(eq(reviewCycle.status, 'closed'), gradeH, sql`app.onehr_gradeh_released_band(${reviewCycle.id}, ${me}::uuid) IS NOT NULL`))
    .orderBy(desc(reviewCycle.periodEnd), desc(reviewCycle.createdAt)).limit(1);
  if (!cycle) return null;
  // Someone the cut-off held out and who was then rated on paper has a form too: the paper result is the one that stands.
  const offline = await readOffline(tx, cycle.cycleId, me), self = offline ? null : await read(tx, cycle.cycleId, me);
  return self || offline ? { cycle, self, offline } : null;
}

/** The signed-in person and the running year-end with Grade H on. */
async function running(tx: Tx, ctx: SessionContext) {
  const me = await own(tx, ctx);
  const [cycle] = await tx.select({ cycleId: reviewCycle.id, name: reviewCycle.name, policy: onehrCycle.policy })
    .from(reviewCycle).innerJoin(onehrCycle, eq(onehrCycle.cycleId, reviewCycle.id))
    .where(and(inArray(reviewCycle.status, ['open', 'calibration']), sql`${onehrCycle.policy}->>'kind' = 'year_end'`))
    .orderBy(desc(reviewCycle.periodEnd)).limit(1);
  if (!cycle) throw new Error(NOT_FOUND);
  const policy = policySchema.parse(cycle.policy);
  if (!policy.modules.gradeh) throw new Error(NOT_FOUND);
  return { me, cycle, policy };
}

async function openOffline(tx: Tx, ctx: SessionContext) {
  const { me, cycle } = await running(tx, ctx), offline = await readOffline(tx, cycle.cycleId, me);
  return offline ? { cycle, offline } : null;
}

/** Their own form. Every write goes through here, so someone rated on paper reaches none of them. */
async function open(tx: Tx, ctx: SessionContext, cycleId?: string) {
  const { me, cycle, policy } = await running(tx, ctx);
  if (cycleId && cycleId !== cycle.cycleId) throw new Error(STALE);
  const self = await read(tx, cycle.cycleId, me);
  if (!self) throw new Error(NOT_FOUND);
  const stored = new Map((await tx.select({ key: S.key, value: S.value }).from(S)).map((r) => [r.key, r.value]));
  const deemed = {
    gradeh_deemed_on: gradehSetting('gradeh_deemed_on', stored, cycle.cycleId),
    gradeh_deemed_mode: gradehSetting('gradeh_deemed_mode', stored, cycle.cycleId),
    gradeh_deemed_at: gradehSetting('gradeh_deemed_at', stored, cycle.cycleId),
    gradeh_deemed_days: gradehSetting('gradeh_deemed_days', stored, cycle.cycleId),
  };
  // Stamps are UTC, written "YYYY-MM-DD HH:MM:SS".
  const stamp = (v: string | Date) => new Date(v).toISOString().slice(0, 19).replace('T', ' ');
  const deadline = self.submittedAt ? gradehDeemedDeadline(stamp(self.submittedAt), deemed) : null;
  const passed = deadline !== null && deadline <= stamp(new Date());
  return {
    me, cycle, policy, self, ...selfStep(self, passed),
    deemedOn: Boolean(deemed.gradeh_deemed_on), deadline: deadline ? `${deadline.replace(' ', 'T')}Z` : null,
  };
}
type Opened = Awaited<ReturnType<typeof open>>;

const helpHere = async (tx: Tx, o: Opened, locale?: string) => helpOn(helpItems(await gradehHelpText(tx, locale)), 'form').filter((x) =>
  (x.id !== 'deadline' || o.deemedOn) && (x.id !== 'kpi_shared' || o.self.lines.some((l) => l.shared)));

const helpOffline = async (tx: Tx, locale?: string) => helpOn(helpItems(await gradehHelpText(tx, locale)), 'offline');

/** The result page of someone rated on paper: a closed year's, else the running one's. */
async function paperPage(tx: Tx, ctx: SessionContext, past: Awaited<ReturnType<typeof openPast>>) {
  return past ? past.offline && { cycle: past.cycle, offline: past.offline } : openOffline(tx, ctx);
}

/** Whether the signed-in person has this page at all, and whether it is a closed year's. */
export async function gradehSelfOpen(ctx: SessionContext): Promise<'now' | 'past' | 'offline' | false> {
  if (process.env.ONEHR_GRADEH !== '1') return false;
  try {
    return await withPerformanceTenant(ctx, async (tx) => {
      if (await openPast(tx, ctx)) return 'past';
      if (await openOffline(tx, ctx)) return 'offline';
      await open(tx, ctx);
      return 'now';
    });
  } catch (error) {
    if (error instanceof Error && error.message === NOT_FOUND) return false;
    throw error;
  }
}

/** All the page draws. The final result is in `self.final`, and only once the unit is released. */
export async function gradehSelf(ctx: SessionContext, locale?: string) {
  return withPerformanceTenant(ctx, async (tx) => {
    const past = await openPast(tx, ctx);
    const offline = await paperPage(tx, ctx, past);
    if (offline) {
      return {
        offline: true as const, past: Boolean(past), cycleName: offline.cycle.name, final: offline.offline.final,
        text: offline.offline.final ? await gradehFormText(tx, locale) : null,
        questions: (await helpOffline(tx, locale)).map((x) => x.question),
      };
    }
    if (past?.self) {
      return {
        offline: false as const, past: true, cycleId: past.cycle.cycleId, cycleName: past.cycle.name, step: 'done' as const, kind: null, self: past.self,
        lines: past.self.lines.map((l) => ({ ...l, countedAs: countedAs(l) })), weighted: selfWeighted(past.self.lines),
        statements: GRADEH_STATEMENTS.length, shut: null, closesAt: null, deadline: null, text: await gradehFormText(tx, locale), questions: [],
      };
    }
    const o = await open(tx, ctx);
    const kpiShut = o.step === 'kpi' ? gradehWindowShut(o.policy, 'gradeh_kpi') : null, ackShut = o.step === 'ack' ? gradehWindowShut(o.policy, 'gradeh_ack') : null;
    return {
      offline: false as const, past: false, cycleId: o.cycle.cycleId, cycleName: o.cycle.name, step: o.step, kind: o.kind, self: o.self,
      lines: o.self.lines.map((l) => ({ ...l, countedAs: countedAs(l) })), weighted: selfWeighted(o.self.lines),
      statements: GRADEH_STATEMENTS.length, shut: kpiShut ?? ackShut,
      closesAt: o.policy.windows[o.step === 'ack' ? 'gradeh_ack' : 'gradeh_kpi']?.closesAt ?? null,
      deadline: o.step === 'ack' ? o.deadline : null,
      // Only the attribute titles are drawn, and only on a submitted result.
      text: o.self.result ? await gradehFormText(tx, locale) : null,
      questions: (await helpHere(tx, o, locale)).filter((x) => x.steps.includes(o.step)).map((x) => x.question),
    };
  });
}
export type GradehSelf = Awaited<ReturnType<typeof gradehSelf>>;

const values = z.record(z.string(), z.string().max(40));
export const gradehSelfSaveSchema = z.object({
  cycleId: z.string().uuid(), values, note: z.string().max(5000).optional(), send: z.boolean(),
}).strict();

/** Saves a draft, or sends it for good. One bad thing refuses the whole request. */
export async function saveGradehSelf(ctx: SessionContext, input: z.input<typeof gradehSelfSaveSchema>) {
  const p = gradehSelfSaveSchema.parse(input);
  return withPerformanceTenant(ctx, async (tx) => {
    const o = await open(tx, ctx, p.cycleId);
    if (o.self.route !== 'A') throw new Error('You have no KPI achievement to fill in.');
    if (!o.self.lines.length) throw new Error('Your KPIs are not here yet.');
    if (o.self.sentAt || o.self.submittedAt) throw new Error(SENT);
    const closed = gradehWindowShut(o.policy, 'gradeh_kpi');
    if (closed) throw new Error(closed);
    const lines = mergeLines(o.self.lines, p.values);
    const note = p.note === undefined ? null : remark(p.note, 'note');
    if (p.send) sendCheck(lines);
    const sent = JSON.stringify(Object.fromEntries(lines.filter((l) => l.id in p.values).map((l) => [l.id, l.staffPct])));
    await tx.execute(sql`SELECT app.onehr_gradeh_self_save(${p.cycleId}::uuid, ${o.me}::uuid, ${sent}::jsonb, ${note}::text, ${p.send}::boolean)`);
    if (p.send) {
      await appendEvent(tx, {
        tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: o.me, eventType: 'onehr.gradeh_kpi_sent',
        actor: actorOf(ctx), payload: { cycleId: p.cycleId },
      });
    }
  });
}

export const gradehSelfPreviewSchema = z.object({ cycleId: z.string().uuid(), values }).strict();
/** The weighted achievement for what is typed now. Never stored. */
export async function previewGradehSelf(ctx: SessionContext, input: z.input<typeof gradehSelfPreviewSchema>) {
  const p = gradehSelfPreviewSchema.parse(input);
  return withPerformanceTenant(ctx, async (tx) => {
    const o = await open(tx, ctx, p.cycleId);
    if (o.self.route !== 'A') throw new Error(NOT_FOUND);
    const lines = mergeLines(o.self.lines, p.values);
    return { weighted: selfWeighted(lines), counted: Object.fromEntries(lines.map((l) => [l.id, countedAs(l)])) };
  });
}

export const gradehSelfAckSchema = z.object({ cycleId: z.string().uuid(), discussed: z.literal(true), agree: z.literal(true) }).strict();
/** Their own acknowledgement, once, after the line manager has submitted. */
export async function acknowledgeGradehSelf(ctx: SessionContext, input: z.input<typeof gradehSelfAckSchema>) {
  const p = gradehSelfAckSchema.parse(input);
  return withPerformanceTenant(ctx, async (tx) => {
    const o = await open(tx, ctx, p.cycleId);
    if (!o.self.submittedAt) throw new Error('Your line manager has not submitted your appraisal yet.');
    if (o.kind === 'deemed') throw new Error('The deadline has passed, so this counts as acknowledged.');
    if (o.kind) throw new Error('This is already acknowledged.');
    const closed = gradehWindowShut(o.policy, 'gradeh_ack');
    if (closed) throw new Error(closed);
    const [done] = await tx.select({ ok: sql<boolean>`app.onehr_gradeh_self_ack(${p.cycleId}::uuid, ${o.me}::uuid)` }).from(sql`(SELECT 1) one`);
    if (!done?.ok) throw new Error('This is already acknowledged.');
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: o.me, eventType: 'onehr.gradeh_acknowledged',
      actor: actorOf(ctx), payload: { cycleId: p.cycleId, discussed: true },
    });
  });
}

/** A question about the page, answered from fixed loaded words: no model, nothing kept, sent to nobody. */
export async function askGradehSelf(ctx: SessionContext, message: string, locale?: string): Promise<{ answer: string | null }> {
  const said = z.string().max(2000).parse(message);
  return withPerformanceTenant(ctx, async (tx) => {
    if (await paperPage(tx, ctx, await openPast(tx, ctx))) return { answer: helpFor(await helpOffline(tx, locale), 'offline', said)?.answer ?? null };
    const o = await open(tx, ctx);
    const found = helpFor(await helpHere(tx, o, locale), o.step, said);
    if (found?.id === 'deadline' && o.step === 'ack') return { answer: gradehWindowShut(o.policy, 'gradeh_ack') ?? found.answer };
    return { answer: found?.answer ?? null };
  });
}
