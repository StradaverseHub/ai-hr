/**
 * The line manager's team chat for Year-End. Whom they may open is the page's own rule (the database's effective
 * reviewer). Locking, approving and closing are proposed here and done only on Confirm, through the review chat's typed
 * command, which calls the same writers as the card's buttons and records both lines in the manager's conversation about
 * that person. "Plan comment:", "Goal comment:" and "Career comment:" are passed to the review chat and saved at once.
 * No model is called from this file.
 */
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { onehrCycle, onehrReview, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { takeRequestBudget, RequestBudgetExceeded } from '../../../lib/request-budget';
import { CHAT_PER_MINUTE, CHAT_SLOW_SAY, chatGate } from './review-chat-gate';
import { screenMessage } from './source-screen';
import { assertReviewWindow, loadReview } from './review-access';
import { getReviewConversation, sendReviewMessage, type ConversationStage } from './conversation';
import { getOnehrReview, performanceWorkspaceTx, PLAN_NEEDS_REMARK, type PerformanceWorkspaceItem } from './service';
import { actsAtOnce, matchKpi, matchPeople, namesAnother, readTeamIntent, type TeamAct, type TeamIntent } from './team-chat-model';
import { ACT_CHIP, ACT_LABEL, TEAM_SAY, TEAM_SAYS } from './team-chat-words';
import type { WindowCell } from './model';

export type TeamPerson = { reviewId: string; name: string; cycleId: string; cycle: string; parts: { module: 'pm' | 'tm' | 'idp'; state: PerformanceWorkspaceItem['state']; stage: string; open: boolean }[] };
export type TeamProposal = { reviewId: string; act: TeamAct; kpiId?: string; heldOn?: string; text?: string; name: string; label: string; lines: string[]; stamp: string };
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

/** What the page shows before anything is said. Null: no Year-End team, so no chat. A fault here leaves the chat out, never the page. */
export async function teamChatStart(ctx: SessionContext): Promise<{ say: string; chips: string[]; locked: string | null } | null> {
  const people = await withPerformanceTenant(ctx, (tx) => teamTx(tx, ctx)).catch((error) => {
    console.error('Team chat left out of the page', error instanceof Error ? error.name : 'unknown');
    return [];
  });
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
function proposalLines(view: View, act: TeamAct, kpiId?: string, heldOn?: string | null, text?: string | null): string[] {
  if (act === 'results' || act === 'kpi') {
    const draft = draftOf(view, 'moderation')?.payload;
    const lines = view.kpis.filter((k) => view.canModerateIds.includes(k.id) && (act === 'results' || k.id === kpiId)).map((k) => {
      const line = draft?.kind === 'moderation' ? draft.lines.find((l) => l.id === k.id) : null;
      const actual = line?.actual ?? k.approvedActual ?? k.actual;
      const note = (line ? line.note : k.moderationRemark).trim();
      return `${k.title}: ${actual ?? 'no result entered'}${note ? `\nYour note: ${note}` : ''}`;
    });
    if (act === 'results' && !lines.length && view.calculatedPerformance) lines.push(`Manager assessment: ${view.calculatedPerformance}`);
    // Saving the draft already stores its overall remark as this one, so it is the newest and confirming keeps it.
    if (act === 'results' && view.ownReviewerRemark) lines.push(`Your remark: ${view.ownReviewerRemark}`);
    return lines;
  }
  if (act === 'competencies') {
    const saved = draftOf(view, 'competency_manager')?.payload, draft = saved?.kind === 'competency_manager' ? saved : null;
    const answers = view.competencies.map((c) => ({ c, answer: draft ? draft.answers[c.id]?.answer : c.manager ?? c.self, remark: (draft ? draft.answers[c.id]?.remark ?? '' : c.managerRemark).trim() }));
    const overall = (draft ? draft.remark : view.competencyManagerRemark).trim();
    const sections = Object.entries(draft ? draft.sections ?? {} : view.competencyManagerSections).filter(([, remark]) => remark.trim());
    const yes = answers.filter((a) => a.answer === 'yes').length, changed = answers.filter((a) => a.answer !== a.c.self).length;
    return [`${view.competencies.length} statements: ${yes} yes, ${answers.filter((a) => a.answer === 'no').length} no`, `${changed} differ from their own answers`,
      overall ? `Your overall remark: ${overall}` : 'No overall remark', ...sections.map(([name, remark]) => `${name}: ${remark.trim()}`),
      ...answers.filter((a) => a.remark).map((a) => `${a.c.text}\nYour remark: ${a.remark}`)];
  }
  const plan = planOf(view);
  const date = heldOn ?? plan?.conversationHeldOn, talk = text ?? plan?.conversation;
  return [`Overall remark: ${plan?.managerComment ?? ''}`, date ? `Conversation held on: ${date}` : 'No conversation date', talk ? `Conversation: ${talk}` : 'No conversation notes', 'The plan is agreed and closed. It cannot be changed afterwards.'];
}

async function propose(ctx: SessionContext, person: TeamPerson, intent: Extract<TeamIntent, { kind: 'act' }>): Promise<TeamReply> {
  const view = await getOnehrReview(ctx, person.reviewId);
  if (!view || view.self || !view.manager) return { say: TEAM_SAY.notFound, chips: [] };
  const ready = waiting(view);
  let kpiId: string | undefined;
  let chosen: TeamAct | undefined;
  if (intent.acts[0] === 'kpi') {
    const found = matchKpi(intent.kpi ?? '', view.kpis.filter((k) => view.canModerateIds.includes(k.id)).map((k) => ({ id: k.id, name: k.title })));
    if (found.length !== 1) return { say: TEAM_SAY.nothingToAct, chips: [] };
    kpiId = found[0].id; chosen = 'kpi';
  } else {
    // Only what was asked for and not left out, and only while it is waiting.
    const meant = ready.filter((a) => (!intent.acts.length || intent.acts.includes(a)) && !intent.not.includes(a));
    if (meant.length > 1) return { say: TEAM_SAY.whichAct, chips: meant.map((a) => ACT_CHIP[a as 'results' | 'competencies' | 'plan']) };
    chosen = meant[0];
  }
  if (!chosen) return { say: TEAM_SAY.nothingToAct, chips: [] };
  const module = chosen === 'competencies' ? 'tm' : chosen === 'plan' ? 'idp' : 'pm';
  const closed = await withPerformanceTenant(ctx, async (tx) => {
    try { await assertReviewWindow(tx, await loadReview(tx, person.reviewId), CELL[module], false); return null; } catch (e) { return e instanceof Error ? e.message : TEAM_SAY.locked; }
  });
  if (closed) return { say: closed, chips: [] };
  if (chosen === 'plan' && !planOf(view)?.managerComment.trim()) return { say: `${PLAN_NEEDS_REMARK} ${view.planRemarkWriter ? TEAM_SAY.remarkYours : TEAM_SAY.remarkTheirs}`, chips: [] };
  return { say: TEAM_SAY.propose, chips: [], open: { reviewId: person.reviewId, name: person.name, cycleId: person.cycleId, module },
    proposal: { reviewId: person.reviewId, act: chosen, kpiId, heldOn: intent.heldOn ?? undefined, text: intent.text ?? undefined, name: person.name, label: ACT_LABEL[chosen], lines: proposalLines(view, chosen, kpiId, intent.heldOn, intent.text), stamp: stampOf(view) } };
}

async function budget(ctx: SessionContext): Promise<void> {
  try { await takeRequestBudget(['onehr-team-chat', ctx.tenantId, ctx.userId!], CHAT_PER_MINUTE, 60); }
  catch (e) { if (e instanceof RequestBudgetExceeded) throw Error(CHAT_SLOW_SAY); throw e; }
}

/** What this review calls its KPIs, statements and goals. */
async function titlesOf(ctx: SessionContext, reviewId: string): Promise<string[]> {
  const view = await getOnehrReview(ctx, reviewId);
  return view ? [...view.kpis.map((k) => k.title), ...view.competencies.map((c) => c.text), ...(planOf(view)?.goals ?? []).map((g) => g.area)] : [];
}

const words = z.string().trim().min(1).max(2500);

/** One message. It reads, opens and proposes, and passes a typed comment on to be saved; it never locks, approves or closes. */
export async function askTeamChat(ctx: SessionContext, raw: string, openId: string | null, requestId: string): Promise<TeamReply> {
  const text = words.parse(raw);
  z.uuid().parse(requestId);
  if (openId !== null) z.uuid().parse(openId);
  await budget(ctx);
  const people = await withPerformanceTenant(ctx, (tx) => teamTx(tx, ctx));
  if (!people.length) return { say: TEAM_SAY.noTeam, chips: [], open: null };
  if (shut(people)) return { say: TEAM_SAY.locked, chips: [] };
  // The open person is looked up in the team just read, never trusted from the page.
  const person = people.find((p) => p.reviewId === openId) ?? null;
  const intent = readTeamIntent(text, person?.name);
  // A bare message is a name only when it is someone's full name, or every word of it is long enough to be one.
  const bare = text.length <= 60 && (text.split(/\s+/).every((w) => w.length >= 3) || people.some((p) => p.name.toLocaleLowerCase('en') === text.toLocaleLowerCase('en'))) ? text : '';
  const named = intent.kind === 'open' || intent.kind === 'other' ? matchPeople(intent.kind === 'open' ? intent.name : bare, people) : [];
  // Anything else about the open person goes to the review chat, which counts it, screens it and keeps both lines.
  const part = person?.parts.find((p) => p.state === 'open' && p.open);
  const comment = intent.kind === 'comment';
  // Words naming someone else are never carried out on the open person, here or in the review chat.
  const reads = person && !named.length && ['act', 'unread', 'comment', 'open', 'other'].includes(intent.kind);
  // Read again with this review's own KPI and goal names, so that one holding a person's name is not taken for them.
  const clash = reads && namesAnother(text, intent.kind, person, people) ? namesAnother(text, intent.kind, person, people, await titlesOf(ctx, person.reviewId)) : null;
  if (person && !clash && (comment || part && (intent.kind === 'open' || intent.kind === 'other') && !named.length && !actsAtOnce(text)) && !screenMessage(text)) {
    const stage: ConversationStage = comment || !part ? 'career' : part.module === 'tm' ? 'competency' : part.module === 'idp' ? 'career' : part.stage === 'setting' ? 'setting' : 'moderation';
    const conversation = await getReviewConversation(ctx, person.reviewId, stage);
    const sent = await sendReviewMessage(ctx, person.reviewId, stage, conversation.revision, requestId, text);
    const said = sent.messages.at(-1)?.text ?? TEAM_SAY.help;
    const say = !sent.draftUpdated ? TEAM_SAYS.passedOn : !comment ? TEAM_SAYS.savedDraft : /^career/i.test(text) ? TEAM_SAYS.savedCareer : TEAM_SAYS.savedPlan;
    return { say: say(person.name, said), chips: [] };
  }
  // Every message answered here is counted and screened here: one message, one count.
  const blocked = await chatGate(ctx, text, 'manager');
  if (blocked) return { say: blocked, chips: [] };
  if (intent.kind === 'left') return whoIsLeft(people);
  if (intent.kind === 'hold') return { say: TEAM_SAY.hold, chips: [] };
  if (intent.kind === 'band') return { say: TEAM_SAY.band, chips: [] };
  if (person && clash?.fits === 'unknown') return { say: TEAM_SAYS.stranger(person.name), chips: ['Who is left?'] };
  if (person && clash) return { say: clash.fits === 'another' && clash.people.length === 1 ? TEAM_SAYS.openNamed(clash.people[0].name, person.name) : TEAM_SAY.whichPerson, chips: clash.people.slice(0, 4).map((p) => `Open ${p.name}`) };
  if (intent.kind === 'act' || intent.kind === 'unread' || intent.kind === 'comment') {
    if (person && intent.kind === 'unread') return { say: TEAM_SAY.unread, chips: [] };
    return person && intent.kind === 'act' ? propose(ctx, person, intent) : { say: TEAM_SAY.openFirst, chips: ['Who is left?'] };
  }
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
  return { say: TEAM_SAY.help, chips: ['Who is left?'] };
}

const confirmInput = z.object({ reviewId: z.uuid(), act: z.enum(['results', 'kpi', 'competencies', 'plan']), kpiId: z.uuid().optional(), stamp: z.string().max(100), requestId: z.uuid(),
  heldOn: z.iso.date().optional(), text: words.optional() }).strict()
  .refine((i) => i.act === 'plan' || i.heldOn === undefined && i.text === undefined, 'Only closing a plan takes a date or words.');

/** The Confirm button: the one place the team chat locks, approves or closes. Typed comments are saved without it. */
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
    : input.act === 'competencies' ? 'Approve competency review' : `Close development plan${input.heldOn ? ` on ${input.heldOn}` : ''}${input.text ? `: ${input.text}` : ''}`;
  const stage = STAGE[input.act];
  const conversation = await getReviewConversation(ctx, input.reviewId, stage);
  const sent = await sendReviewMessage(ctx, input.reviewId, stage, conversation.revision, input.requestId, command);
  const done = sent.draftUpdated;
  return { say: `${person.name}: ${sent.messages.at(-1)?.text ?? ''}`, chips: done ? ['Who is left?'] : [], proposal: null };
}
