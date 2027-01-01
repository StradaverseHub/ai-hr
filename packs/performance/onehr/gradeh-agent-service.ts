// The AI+ helper on the head of department's and the BU CEO's Grade H reviews. It explains, lists and offers the page's
// own move box or submit box. Every fact comes from the page's own function, so its access checks apply, and it writes
// nothing. No model is called: no contract lets a model read a Grade H message, so it is read here, on the server.
// What is said is kept (migration 20602): the leader's own on reopening, and the super admin's through a person's conversations.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { publicErrorMessage } from '../../../lib/public-error';
import { assessmentAiConfigTx } from './ai-settings';
import { listReply, parseAsk, people, spreadReply, subjectOf, type Ask, type HelperReply, type HelperTurn } from './gradeh-agent-model';
import { checkGradehBuMove, gradehBuReview, type GradehBuReview } from './gradeh-buceo-service';
import { HOD_STAGES, STAGE_BANDS, STAGE_WORD, type HodStage } from './gradeh-hod-model';
import { checkGradehHodMove, gradehHodReview, type GradehHodStage } from './gradeh-hod-service';
import { gradehTalentLabel } from './gradeh-model';
import { audit } from './review-access';
import { CHAT_SLOW_SAY, chatGate } from './review-chat-gate';
import { screenMessage } from './source-screen';

const CLOSED = 'The deadline for this part has passed, so the helper is closed. You can still read everything on the page.';
const OFF = "AI+ isn't switched on for this yet. Everything on the page still works.";

const message = z.string().trim().min(1, 'Type a question first.').max(1000);
export const gradehHelperHodSchema = z.object({ message, stage: z.enum(HOD_STAGES) }).strict();
export const gradehHelperBuSchema = z.object({ message, companyId: z.uuid() }).strict();

/** Whether the AI switch for calibration is on. Off locks the box; the pages work as they are. */
export async function gradehHelperOn(ctx: SessionContext): Promise<boolean> {
  // The pages ask this too, so a broken AI set-up reads as off and never stops them.
  return withPerformanceTenant(ctx, async (tx) => (await assessmentAiConfigTx(tx, ctx, 'calib')) !== null).catch(() => false);
}

const PART: Record<HodStage, string> = { pot: 'potential', perf: 'performance' };
type Thread = { cycleId: string; part: string; companyId: string | null };
const cardSchema = z.union([
  z.object({ type: z.literal('sign') }),
  z.object({ type: z.literal('move'), employmentId: z.string(), name: z.string(), bands: z.object({ pot: z.string().optional(), perf: z.string().optional() }) }),
]);
const turnsSchema = z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string(), card: cardSchema.optional().catch(undefined) }));

/** The leader's own thread of one part, as live `gradeh_agent_thread`: its last 20 rows. The database gives it to them only. */
async function thread(ctx: SessionContext, at: Thread): Promise<HelperTurn[]> {
  const [row] = await withPerformanceTenant(ctx, (tx) => tx.execute<{ said: unknown }>(
    sql`select app.onehr_gradeh_chat(${at.cycleId}::uuid, ${at.part}, ${at.companyId}::uuid) as said`));
  return turnsSchema.parse(row?.said ?? []).map((m) => ({ mine: m.role === 'user', text: m.text, card: m.card }));
}
export const gradehHodThread = (ctx: SessionContext, cycleId: string, stage: HodStage) => thread(ctx, { cycleId, part: PART[stage], companyId: null });
export const gradehBuThread = (ctx: SessionContext, cycleId: string, companyId: string) => thread(ctx, { cycleId, part: 'unit', companyId });

/** Keeps the question and its answer, and only then gives the answer: what could not be kept is not shown. */
async function keep(ctx: SessionContext, at: Thread, question: string, reply: HelperReply): Promise<HelperReply> {
  const card = reply.card ? JSON.stringify(reply.card) : null;
  const [row] = await withPerformanceTenant(ctx, (tx) => tx.execute<{ ok: boolean }>(
    sql`select app.onehr_gradeh_chat_save(${at.cycleId}::uuid, ${at.part}, ${at.companyId}::uuid, ${question}, ${reply.say}, ${card}::jsonb) as ok`));
  if (!row?.ok) throw new Error('Not found.');
  return reply;
}

/** The words to answer with instead, or null to carry on: the shared limit and screen, then the AI switch. None of these is kept. A
 * message that tried to change the AI, or asked for what is not allowed, leaves a log row (live `_screen_trace`): its kind, never its words. */
async function gate(ctx: SessionContext, words: string): Promise<string | null> {
  try {
    const refused = await chatGate(ctx, words);
    if (refused) {
      const kind = screenMessage(words);
      if (kind === 'injection' || kind === 'not_allowed') {
        await withPerformanceTenant(ctx, (tx) => audit(tx, ctx, ctx.tenantId, 'screen-blocked', { kind, role: 'leader' }));
      }
      return refused;
    }
  } catch (error) {
    if (error instanceof Error && error.message === CHAT_SLOW_SAY) return CHAT_SLOW_SAY;
    throw error;
  }
  return (await gradehHelperOn(ctx)) ? null : OFF;
}

/** A page function's refusal is the answer. */
async function refusal(check: Promise<unknown>): Promise<string | null> {
  try {
    await check;
    return null;
  } catch (error) {
    return publicErrorMessage(error);
  }
}

const HELP_HOD = 'I can list your people (no line manager input, moved, in a band, who still needs a band), show the curve, tell you about one person, open a move ("move <name> to <band>") or open Submit.';
const HELP_BU = 'I can summarise the Talent Box, list who is in a box or band, show the curve, say which HODs have not submitted, tell you about one person, open a move ("move <name> to <band>") or open Sign off.';

/** One turn for the head of department, on one part. */
export async function askGradehHodHelper(ctx: SessionContext, input: z.infer<typeof gradehHelperHodSchema>): Promise<HelperReply> {
  const view = await gradehHodReview(ctx);
  const stage = view.stages.find((s) => s.key === input.stage)!;
  // A part that is not open, or whose deadline has passed, takes no message.
  if (stage.shut || (stage.signedAt && stage.over)) return { say: stage.shut ?? CLOSED, closed: true };
  const stopped = await gate(ctx, input.message);
  if (stopped) return { say: stopped };
  const list = stage.people.map((p) => ({ ...p, sub: p.department }));
  return keep(ctx, { cycleId: view.cycleId, part: PART[input.stage], companyId: null }, input.message,
    await hodAnswer(ctx, view.cycleId, stage, list, parseAsk(input.message, list.map((p) => p.name), [])));
}

type HodRow = GradehHodStage['people'][number] & { sub: string | null };

async function hodAnswer(ctx: SessionContext, cycleId: string, stage: GradehHodStage, list: HodRow[], ask: Ask): Promise<HelperReply> {
  const key: HodStage = stage.key, word = STAGE_WORD[key];
  const names = (head: string, pick: HodRow[]) => ({ say: listReply(head, pick.map((p) => ({ name: p.name, fact: p.shown }))) });
  const need = list.filter((p) => p.lm === null && p.hod === null);
  switch (ask.kind) {
    case 'who':
      if (ask.what === 'nolm') return names('No line manager input', list.filter((p) => p.lm === null));
      if (ask.what === 'moved') return names('Moved by you', list.filter((p) => p.moved));
      if (ask.what === 'need') {
        if (stage.signedAt) return { say: 'You have already submitted this part.' };
        if (need.length) return names('Need a band from you before you submit', need);
        return { say: stage.block ?? `Nothing stops you: everyone has a ${word} band and the spread fits the curve.` };
      }
      return names('Your Grade H people', list);
    case 'whoBand': {
      const band = key === 'pot' ? ask.pot : ask.perf;
      return band ? names(`${band} ${word}`, list.filter((p) => p.shown === band)) : { say: `This part is ${word}: ${STAGE_BANDS[key].join(', ')}.` };
    }
    case 'curve':
      return ask.axis && ask.axis !== key ? { say: `This box is for ${word}. Ask the other part in its own box.` }
        : { say: spreadReply(`Grade H ${word}`, stage.spread!.rows) };
    case 'explain': {
      const found = subjectOf(list, ask.who);
      if ('why' in found) return { say: found.why };
      const p = found.person;
      return { say: [
        `${p.name}${p.sub ? `, ${p.sub}` : ''}, ${word}.`,
        `Line manager: ${p.lm ?? 'no input, so the default shows'}.`,
        p.figure === null ? null : `${key === 'pot' ? 'Potential score' : 'Performance rating'}: ${p.figure}.`,
        `Your band: ${p.shown} (${p.moved ? 'moved' : p.agreed ? 'agreed' : 'not reviewed yet'}).`,
        p.moved && p.remark ? `Your remark: "${p.remark}"` : null,
      ].filter(Boolean).join('\n') };
    }
    case 'move': {
      const found = subjectOf(list, ask.who);
      if ('why' in found) return { say: found.why };
      const p = found.person, band = key === 'pot' ? ask.pot : ask.perf;
      if (!band) return { say: `This part is ${word}: pick one of ${STAGE_BANDS[key].join(', ')}.` };
      const why = await refusal(checkGradehHodMove(ctx, { cycleId, stage: key, employmentId: p.employmentId, band }));
      if (why) return { say: why };
      return {
        say: `Open the move for ${p.name}, ${p.shown} to ${band}. Write your remark there and save it, or leave it.`,
        card: { type: 'move', employmentId: p.employmentId, name: p.name, bands: { [key]: band } },
      };
    }
    case 'sign':
      if (stage.signedAt) return { say: 'You have already submitted this part.' };
      if (stage.block) return { say: stage.block };
      return { say: `Submit is ready for ${people(list.length)}. The confirm box is yours to press.`, card: { type: 'sign' } };
    case 'fit':
      return { say: 'There is no AI fit on this page.' };
    default:
      return { say: HELP_HOD };
  }
}

/** One turn for the BU CEO, on one unit. Another unit reads as the page does. */
export async function askGradehBuHelper(ctx: SessionContext, input: z.infer<typeof gradehHelperBuSchema>): Promise<HelperReply> {
  const view = await gradehBuReview(ctx, input.companyId);
  const review = view.review;
  if (!review || (review.signedAt && view.over)) return { say: view.shut ?? CLOSED, closed: true };
  const stopped = await gate(ctx, input.message);
  if (stopped) return { say: stopped };
  // People rated offline are on the box but in no list; only a move looks them up, to get the page's own refusal.
  const list = review.people.map((p) => ({ ...p, sub: p.department }));
  const all = [...list.map((p) => p.name), ...review.offline.map((p) => p.name)];
  const boxes = [...new Set(STAGE_BANDS.perf.flatMap((perf) => STAGE_BANDS.pot.map((pot) => gradehTalentLabel(perf, pot))))];
  return keep(ctx, { cycleId: view.cycleId, part: 'unit', companyId: view.companyId }, input.message,
    await buAnswer(ctx, { cycleId: view.cycleId, companyId: view.companyId }, view.unitName, review, list, parseAsk(input.message, all, boxes)));
}

type BuRow = GradehBuReview['people'][number] & { sub: string | null };
const bandOf = (p: BuRow, axis: HodStage) => p.bands.find((b) => b.axis === axis)!;
const movedByYou = (p: BuRow) => p.setBy === null && p.bands.some((b) => b.moved);

async function buAnswer(ctx: SessionContext, target: { cycleId: string; companyId: string }, unit: string, review: GradehBuReview,
  list: BuRow[], ask: Ask): Promise<HelperReply> {
  const names = (head: string, pick: BuRow[]) => ({ say: listReply(head, pick.map((p) => ({ name: p.name, fact: p.status }))) });
  const hods = review.openHods.length ? `HODs not submitted: ${review.openHods.join(', ')}.` : 'Every HOD has submitted.';
  switch (ask.kind) {
    case 'who':
      if (ask.what === 'nolm') return names('No line manager input', list.filter((p) => p.bands.some((b) => b.lm === null)));
      if (ask.what === 'moved') return names('Moved by you', list.filter(movedByYou));
      if (ask.what === 'need') return { say: review.signedAt ? 'You have already signed off this unit.' : review.block ?? `Nothing stops the sign-off. ${hods}` };
      return names(`Grade H people of ${unit}`, list);
    case 'whoBox':
      return names(ask.box, list.filter((p) => p.status === ask.box));
    case 'whoBand': {
      const wanted = HOD_STAGES.flatMap((axis) => (ask[axis] ? [[axis, ask[axis]] as const] : []));
      return names(wanted.map(([axis, band]) => `${band} ${STAGE_WORD[axis]}`).join(' and '),
        list.filter((p) => wanted.every(([axis, band]) => bandOf(p, axis).shown === band)));
    }
    case 'boxes': {
      const counts = new Map<string, number>();
      for (const p of list) counts.set(p.status, (counts.get(p.status) ?? 0) + 1);
      const rows = review.ratio
        ? review.ratio.map((r) => `- ${r.status} — ${r.count}, target ${r.target} ± ${r.allow}, ${r.word}`)
        : [...counts].map(([status, n]) => `- ${status} — ${n}`);
      return { say: [`${unit}: ${people(list.length)} placed.`, ...rows, hods,
        `Moved by you: ${list.filter(movedByYou).length}.`, review.signedAt ? 'Signed off.' : 'Not signed off.'].join('\n') };
    }
    case 'curve': {
      const axes = ask.axis ? [ask.axis] : HOD_STAGES;
      return { say: axes.map((axis) => spreadReply(`${unit}, ${STAGE_WORD[axis]}`,
        review.spreads.find((s) => s.axis === axis)!.rows)).join('\n\n') };
    }
    case 'hods':
      return { say: hods };
    case 'explain': {
      const found = subjectOf(list, ask.who);
      if ('why' in found) return { say: found.why };
      const p = found.person;
      return { say: [
        `${p.name}${p.sub ? `, ${p.sub}` : ''}: ${p.status}, ${p.route === 'A' ? 'KPI route' : 'line manager route'}.`,
        ...p.bands.map((b) => [
          `${b.axis === 'pot' ? 'Potential' : 'Performance'}: ${b.shown}`,
          `line manager ${b.lm ?? 'no input'}`,
          `HOD ${b.hod ?? 'none'}${b.hodOpen ? ' (not submitted)' : ''}`,
          b.figure === null ? null : `figure ${b.figure}`,
          // Group People's remark is not for this page.
          p.setBy === null && b.moved && b.remark ? `your remark "${b.remark}"` : null,
        ].filter(Boolean).join(', ') + '.'),
        p.setBy ? 'Set by Group People.' : null,
      ].filter(Boolean).join('\n') };
    }
    case 'move': {
      const everyone = [...list, ...review.offline.map((p) => ({ ...p, sub: p.department }))];
      const found = subjectOf(everyone, ask.who);
      if ('why' in found) return { say: found.why };
      const p = found.person;
      const now = Array.isArray(p.bands)
        ? { pot: p.bands.find((b) => b.axis === 'pot')!.shown, perf: p.bands.find((b) => b.axis === 'perf')!.shown }
        : p.bands;
      if (!now) return { say: "You can't calibrate your own band. Your BG CEO does that." };
      const next = { pot: ask.pot ?? now.pot, perf: ask.perf ?? now.perf };
      const why = await refusal(checkGradehBuMove(ctx, { ...target, employmentId: p.employmentId, ...next }));
      if (why) return { say: why };
      return {
        say: `Open the move for ${p.name}, ${gradehTalentLabel(now.perf, now.pot)} to ${gradehTalentLabel(next.perf, next.pot)}. Save it there, with a remark if you want one, or leave it.`,
        card: { type: 'move', employmentId: p.employmentId, name: p.name, bands: next },
      };
    }
    case 'sign':
      if (review.signedAt) return { say: 'You have already signed off this unit.' };
      if (review.block) return { say: review.block };
      if (!list.length) return { say: 'There is nobody on the list to sign off.' };
      return { say: `Sign off is ready for ${people(list.length)}. ${hods} The confirm box is yours to press.`, card: { type: 'sign' } };
    case 'fit':
      return { say: 'There is no AI fit on this page.' };
    default:
      return { say: HELP_BU };
  }
}
