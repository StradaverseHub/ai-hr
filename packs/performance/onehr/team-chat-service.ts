/**
 * The line manager's team chat for Year-End. Whom they may open is the page's own rule (the database's effective
 * reviewer); every act is proposed here and done only on Confirm, through the review chat's typed command, which calls
 * the same writers as the card's buttons and records both lines in the manager's conversation about that person.
 * No model is called from this file.
 */
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { onehrCycle, onehrReview, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { takeRequestBudget, RequestBudgetExceeded } from '../../../lib/request-budget';
import { CHAT_PER_MINUTE, CHAT_SLOW_SAY, chatGate } from './review-chat-gate';
import { assertReviewWindow, loadReview } from './review-access';
import { getReviewConversation, sendReviewMessage, type ConversationStage } from './conversation';
import { getOnehrReview, performanceWorkspaceTx, type PerformanceWorkspaceItem } from './service';
import { actsAtOnce, matchPeople, readTeamIntent, type TeamAct } from './team-chat-model';
import { ACT_CHIP, ACT_LABEL, TEAM_SAY } from './team-chat-words';
import type { WindowCell } from './model';

export type TeamPerson = { reviewId: string; name: string; cycleId: string; cycle: string; parts: { module: 'pm' | 'tm' | 'idp'; state: PerformanceWorkspaceItem['state']; stage: string; open: boolean }[] };
export type TeamProposal = { reviewId: string; act: TeamAct; kpiId?: string; name: string; label: string; lines: string[]; stamp: string };
export type TeamReply = { say: string; chips: string[]; open?: { reviewId: string; name: string; cycleId: string; module: 'pm' | 'tm' | 'idp' } | null; proposal?: TeamProposal | null };

const CELL: Record<'pm' | 'tm' | 'idp', WindowCell> = { pm: 'pm_approve', tm: 'tc_approve', idp: 'idp_review' };
const STAGE: Record<TeamAct, ConversationStage> = { results: 'moderation', kpi: 'moderation', competencies: 'competency', plan: 'career' };

/** Whether this manager's part of a review may still be acted on: the writers' own window rule, late passes included. */
async function windowOpenTx(tx: Tx, reviewId: string, cell: WindowCell) {
  try { await assertReviewWindow(tx, await loadReview(tx, reviewId), cell, false); return true; } catch { return false; }
}

/** The manager's Year-End team: the worklist's team items, kept where the page would show them as this manager's report. */
async function teamTx(tx: Tx, ctx: SessionContext): Promise<TeamPerson[]> {
  const items = (await performanceWorkspaceTx(tx, ctx)).filter((i) => i.kind === 'review' && i.view === 'team');
  if (!items.length) return [];
  const mine = await tx.select({ reviewId: onehrReview.reviewId }).from(onehrReview)
    .innerJoin(reviewCycle, eq(reviewCycle.id, onehrReview.cycleId)).innerJoin(onehrCycle, eq(onehrCycle.cycleId, onehrReview.cycleId))
    .where(and(sql`${onehrCycle.policy}->>'kind'='year_end'`, sql`${reviewCycle.status}<>'closed'`, sql`app.onehr_effective_reviewer(${onehrReview.reviewId})`));
  const managed = new Set(mine.map((r) => r.reviewId));
  const people = new Map<string, TeamPerson>();
  for (const i of items) {
    if (!managed.has(i.id)) continue;
    const person = people.get(i.id) ?? { reviewId: i.id, name: i.title, cycleId: i.cycleId, cycle: i.cycle, parts: [] };
    const module = i.module as 'pm' | 'tm' | 'idp';
    person.parts.push({ module, state: i.state, stage: i.stage, open: i.state !== 'done' && await windowOpenTx(tx, i.id, i.cell ?? CELL[module]) });
    people.set(i.id, person);
  }
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const shut = (people: TeamPerson[]) => people.length > 0 && people.every((p) => p.parts.every((part) => !part.open));

/** What the page shows before anything is said. Null: no Year-End team, so no chat. */
export async function teamChatStart(ctx: SessionContext): Promise<{ say: string; chips: string[]; locked: string | null } | null> {
  const people = await withPerformanceTenant(ctx, (tx) => teamTx(tx, ctx));
  if (!people.length) return null;
  const locked = shut(people) ? TEAM_SAY.locked : null;
  return { say: locked ?? TEAM_SAY.opening, chips: locked ? [] : ['Who is left?'], locked };
}

const PART = { pm: 'KPI results', tm: 'competencies', idp: 'development plan' } as const;
function whoIsLeft(people: TeamPerson[]): TeamReply {
  const mine = people.filter((p) => p.parts.some((x) => x.state === 'open' && x.open));
  const waiting = people.filter((p) => p.parts.some((x) => x.state === 'waiting'));
  const lines = mine.map((p) => `${p.name}: ${p.parts.filter((x) => x.state === 'open' && x.open).map((x) => PART[x.module]).join(', ')}`);
  const say = [mine.length ? `Waiting on you (${mine.length}):\n${lines.join('\n')}` : TEAM_SAY.allDone,
    waiting.length ? `Not ready for you yet: ${waiting.map((p) => p.name).join(', ')}` : ''].filter(Boolean).join('\n\n');
  return { say, chips: mine.slice(0, 3).map((p) => `Open ${p.name}`) };
}

type View = NonNullable<Awaited<ReturnType<typeof getOnehrReview>>>;
const planOf = (view: View) => view.plans.find((p) => p.planYear === view.planYear) ?? null;

/** The acts this review is waiting on from this manager. The writers check again, with their own switches and windows. */
function waiting(view: View): TeamAct[] {
  const acts: TeamAct[] = [];
  if (view.policy.modules.review === false || view.cycle.status === 'closed') return acts;
  if (view.policy.modules.pm && !view.finalized && (view.canModerateIds.length || !view.managerPerformance && view.calculatedPerformance && view.resultsSubmitted)) acts.push('results');
  if (view.policy.modules.tm && !view.competencyFinalized && view.competencyStatus === 'submitted') acts.push('competencies');
  if (view.policy.modules.idp && planOf(view)?.status === 'shared') acts.push('plan');
  return acts;
}

const draftOf = <K extends 'moderation' | 'competency_manager'>(view: View, kind: K) => view.drafts.find((d) => d.kind === kind);
/** What Confirm would act on. Any change to it between the card and the press refuses the press. */
const stampOf = (view: View) => `${view.revision}.${draftOf(view, 'moderation')?.revision ?? 0}.${draftOf(view, 'competency_manager')?.revision ?? 0}.${planOf(view)?.revision ?? 0}`;

/** What will be recorded, in the card's own figures: the saved draft where there is one, else what the card shows. */
function proposalLines(view: View, act: TeamAct, kpiId?: string): string[] {
  if (act === 'results' || act === 'kpi') {
    const draft = draftOf(view, 'moderation')?.payload;
    const lines = view.kpis.filter((k) => view.canModerateIds.includes(k.id) && (act === 'results' || k.id === kpiId)).map((k) => {
      const line = draft?.kind === 'moderation' ? draft.lines.find((l) => l.id === k.id) : null;
      const actual = line?.actual ?? k.approvedActual ?? k.actual;
      return `${k.title}: ${actual ?? 'no result entered'}`;
    });
    if (act === 'results' && !lines.length && view.calculatedPerformance) lines.push(`Manager assessment: ${view.calculatedPerformance}`);
    if (view.ownReviewerRemark) lines.push(`Your remark: ${view.ownReviewerRemark}`);
    return lines;
  }
  if (act === 'competencies') {
    const draft = draftOf(view, 'competency_manager')?.payload;
    const answers = view.competencies.map((c) => ({ c, answer: draft?.kind === 'competency_manager' ? draft.answers[c.id]?.answer : c.manager ?? c.self }));
    const yes = answers.filter((a) => a.answer === 'yes').length, changed = answers.filter((a) => a.answer !== a.c.self).length;
    return [`${view.competencies.length} statements: ${yes} yes, ${answers.filter((a) => a.answer === 'no').length} no`, `${changed} differ from their own answers`];
  }
  const plan = planOf(view);
  return [plan?.managerComment ? `Your overall remark: ${plan.managerComment}` : 'No overall remark yet', 'The plan is agreed and closed. It cannot be changed afterwards.'];
}

async function propose(ctx: SessionContext, person: TeamPerson, act: TeamAct | null, kpiName?: string): Promise<TeamReply> {
  const view = await getOnehrReview(ctx, person.reviewId);
  if (!view || view.self || !view.manager) return { say: TEAM_SAY.notFound, chips: [] };
  const ready = waiting(view);
  let kpiId: string | undefined;
  if (act === 'kpi') {
    const found = matchPeople(kpiName ?? '', view.kpis.filter((k) => view.canModerateIds.includes(k.id)).map((k) => ({ id: k.id, name: k.title })));
    if (found.length !== 1) return { say: TEAM_SAY.nothingToAct, chips: [] };
    kpiId = found[0].id;
  }
  if (!act && ready.length > 1) return { say: TEAM_SAY.whichAct, chips: ready.map((a) => ACT_CHIP[a as 'results' | 'competencies' | 'plan']) };
  const chosen = act ?? ready[0];
  if (!chosen || chosen !== 'kpi' && !ready.includes(chosen)) return { say: TEAM_SAY.nothingToAct, chips: [] };
  const module = chosen === 'competencies' ? 'tm' : chosen === 'plan' ? 'idp' : 'pm';
  const closed = await withPerformanceTenant(ctx, async (tx) => {
    try { await assertReviewWindow(tx, await loadReview(tx, person.reviewId), CELL[module], false); return null; } catch (e) { return e instanceof Error ? e.message : TEAM_SAY.locked; }
  });
  if (closed) return { say: closed, chips: [] };
  return { say: TEAM_SAY.propose, chips: [], open: { reviewId: person.reviewId, name: person.name, cycleId: person.cycleId, module },
    proposal: { reviewId: person.reviewId, act: chosen, kpiId, name: person.name, label: ACT_LABEL[chosen], lines: proposalLines(view, chosen, kpiId), stamp: stampOf(view) } };
}

async function budget(ctx: SessionContext): Promise<void> {
  try { await takeRequestBudget(['onehr-team-chat', ctx.tenantId, ctx.userId!], CHAT_PER_MINUTE, 60); }
  catch (e) { if (e instanceof RequestBudgetExceeded) throw Error(CHAT_SLOW_SAY); throw e; }
}

const words = z.string().trim().min(1).max(2500);

/** One message. It reads, opens and proposes; it never locks, approves or closes. */
export async function askTeamChat(ctx: SessionContext, raw: string, openId: string | null, requestId: string): Promise<TeamReply> {
  const text = words.parse(raw);
  z.uuid().parse(requestId);
  if (openId !== null) z.uuid().parse(openId);
  await budget(ctx);
  const people = await withPerformanceTenant(ctx, (tx) => teamTx(tx, ctx));
  if (!people.length) return { say: TEAM_SAY.noTeam, chips: [], open: null };
  if (shut(people)) return { say: TEAM_SAY.locked, chips: [] };
  const blocked = await chatGate(ctx, text, 'manager');
  if (blocked) return { say: blocked, chips: [] };
  // The open person is looked up in the team just read, never trusted from the page.
  const person = people.find((p) => p.reviewId === openId) ?? null;
  const intent = readTeamIntent(text);
  if (intent.kind === 'left') return whoIsLeft(people);
  if (intent.kind === 'hold') return { say: TEAM_SAY.hold, chips: [] };
  if (intent.kind === 'band') return { say: TEAM_SAY.band, chips: [] };
  if (intent.kind === 'act') {
    // Words naming someone else are never carried out on the open person.
    const said = text.toLocaleLowerCase('en');
    const other = people.some((p) => p.reviewId !== person?.reviewId && said.includes(p.name.toLocaleLowerCase('en')));
    return person && !other ? propose(ctx, person, intent.act, intent.kpi) : { say: TEAM_SAY.openFirst, chips: ['Who is left?'] };
  }
  // A bare message is a name only when every word of it is long enough to be one.
  const bare = text.length <= 60 && text.split(/\s+/).every((w) => w.length >= 3) ? text : '';
  const named = matchPeople(intent.kind === 'open' ? intent.name : bare, people);
  if (named.length === 1) {
    const found = named[0];
    const next = found.parts.find((p) => p.state === 'open' && p.open) ?? found.parts[0];
    const view = await getOnehrReview(ctx, found.reviewId);
    if (!view || view.self || !view.manager) return { say: TEAM_SAY.notFound, chips: [] };
    const ready = waiting(view).filter((a) => found.parts.some((p) => p.module === (a === 'competencies' ? 'tm' : a === 'plan' ? 'idp' : 'pm') && p.open));
    const say = [`${found.name} is open.`, ...found.parts.map((p) => `${PART[p.module]}: ${p.state === 'done' ? 'done' : !p.open ? 'closed, read only' : p.state === 'open' ? 'waiting on you' : 'not ready yet'}`)].join('\n');
    return { say, chips: ready.map((a) => ACT_CHIP[a as 'results' | 'competencies' | 'plan']), open: { reviewId: found.reviewId, name: found.name, cycleId: found.cycleId, module: next.module }, proposal: null };
  }
  if (named.length > 1) return { say: TEAM_SAY.which, chips: named.slice(0, 4).map((p) => `Open ${p.name}`) };
  if (intent.kind === 'open' && !person) return { say: TEAM_SAY.notFound, chips: ['Who is left?'] };
  // Anything else about the open person goes to the review chat, which screens it again and keeps both lines.
  const part = person?.parts.find((p) => p.state === 'open' && p.open);
  if (!person || !part || actsAtOnce(text)) return { say: TEAM_SAY.help, chips: ['Who is left?'] };
  const stage: ConversationStage = part.module === 'tm' ? 'competency' : part.module === 'idp' ? 'career' : part.stage === 'setting' ? 'setting' : 'moderation';
  const conversation = await getReviewConversation(ctx, person.reviewId, stage);
  const sent = await sendReviewMessage(ctx, person.reviewId, stage, conversation.revision, requestId, text);
  return { say: sent.messages.at(-1)?.text ?? TEAM_SAY.help, chips: [] };
}

const confirmInput = z.object({ reviewId: z.uuid(), act: z.enum(['results', 'kpi', 'competencies', 'plan']), kpiId: z.uuid().optional(), stamp: z.string().max(100), requestId: z.uuid() });

/** The Confirm button: the one place the team chat changes a review. */
export async function confirmTeamAct(ctx: SessionContext, raw: unknown): Promise<TeamReply> {
  const input = confirmInput.parse(raw);
  await budget(ctx);
  const people = await withPerformanceTenant(ctx, (tx) => teamTx(tx, ctx));
  const person = people.find((p) => p.reviewId === input.reviewId);
  const view = person ? await getOnehrReview(ctx, input.reviewId) : null;
  if (!person || !view || view.self || !view.manager) return { say: TEAM_SAY.notFound, chips: [] };
  if (stampOf(view) !== input.stamp || input.act !== 'kpi' && !waiting(view).includes(input.act)) return { say: TEAM_SAY.changed, chips: [] };
  const kpi = input.act === 'kpi' ? view.kpis.find((k) => k.id === input.kpiId && view.canModerateIds.includes(k.id)) : null;
  if (input.act === 'kpi' && !kpi) return { say: TEAM_SAY.changed, chips: [] };
  const command = input.act === 'results' ? 'Confirm all KPI results' : input.act === 'kpi' ? `Confirm KPI: ${kpi!.title}`
    : input.act === 'competencies' ? 'Approve competency review' : 'Close development plan';
  const stage = STAGE[input.act];
  const conversation = await getReviewConversation(ctx, input.reviewId, stage);
  const sent = await sendReviewMessage(ctx, input.reviewId, stage, conversation.revision, input.requestId, command);
  const done = sent.draftUpdated;
  return { say: `${person.name}: ${sent.messages.at(-1)?.text ?? ''}`, chips: done ? ['Who is left?'] : [], proposal: null };
}
