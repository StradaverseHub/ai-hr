/** The Executive Chairman's talent chat and insight on this app's session and logins. The database answers the holder of the seat only,
 * signed in as himself and with the switch on (migration 20031); everyone else gets null, which the caller shows as not found. */
import { sql } from 'drizzle-orm';
import { getTranslations } from 'next-intl/server';
import { z } from 'zod';
import { withTenant, type SessionContext, type Tx } from '@/db/client';
import { scopedSession } from '@/lib/scope';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { CHAIR_CHIPS, CHAIR_TALENT, EMPTY_STATE, NO_PAST, chairInsight, chairLastInsight, chairTalentLeaks, insightPeople, readCommand, runTool, talentWorld, type ChairInsightCard, type ChairRender, type ChairState, type Say, type TalentJobs, type TalentLast, type TalentPast, type TalentRow, type ToolResult } from './chair-talent-model';
import { chairBoxView, type ChairBoxView, type ChairPicks } from './chair-box-model';
import { type ChairPick, type ChairRead, type ChairReview } from './chair-review-model';
import { loadChairBoxMore, loadChairReview } from './chair-review-service';
import { chairOn } from './core-live-result';
import { audit } from './review-access';
import { screenMessage } from './source-screen';

export type ChairReply = {
  say: string; render?: ChairRender; quick: string[]; state: ChairState; chatId: string | null;
  /** False when nothing was kept: asked too fast, or an empty message. */
  kept: boolean;
};
export type ChairChat = { id: string; at: string; messages: { role: 'user' | 'assistant'; text: string }[] };
export type ChairPanel = { chips: string[]; chats: ChairChat[] };

const reading = z.object({ title: z.string().max(80), gradeMin: z.number().int(), gradeMax: z.number().int().nullable(), skills: z.array(z.string().max(300)).max(12), newSkills: z.array(z.string().max(60)).max(6) });
const stateSchema = z.object({ listed: z.array(z.number().int()).max(CHAIR_TALENT.listMax), reading: reading.nullable(), waiting: z.enum(['skills', 'grade', 'role', 'people']).nullable() });
const askSchema = z.object({ message: z.string().max(10_000), chatId: z.uuid().nullable(), state: stateSchema });

const words = async (): Promise<Say> => {
  const t = await getTranslations('onehr.chairTalent.say');
  return (key, values) => t(key as never, values as never);
};
const onTx = async (tx: Tx): Promise<boolean> => (await tx.execute<{ ok: boolean }>(sql`select app.onehr_chair_talent_on() as ok`))[0]?.ok === true;

/** Earlier Year-Ends' talent status. This is the app's only way to it, for his chat and the insight on his page; the database answers
 * him alone. Nothing else may call it (test/onehr-chair-talent.test.ts). */
async function pastTalent(tx: Tx, forInsight: boolean): Promise<TalentPast> {
  const [row] = await tx.execute<{ past: TalentPast | null }>(sql`select app.onehr_chair_talent_past(${forInsight}) as past`);
  return row?.past ?? NO_PAST;
}
const yearOf = (read: ChairRead): number | null => Number(read.cycle?.year) || Number(/\b(20\d\d)\b/.exec(read.cycle?.name ?? '')?.[1]) || null;

async function loadWorld(s: SessionContext, read: ChairRead, review: ChairReview, say: Say) {
  const got = await withTenant(s, async (tx) => {
    const [row] = await tx.execute<{ people: TalentRow[] | null; jobs: TalentJobs | null }>(sql`select app.onehr_chair_talent_people() as people, app.onehr_chair_talent_jobs() as jobs`);
    return row?.people ? { people: row.people, jobs: row.jobs, past: await pastTalent(tx, false) } : null;
  });
  if (!got) return null;
  return talentWorld(got.people, got.jobs ?? { profiles: [], skills: [], careerRoutes: [], keyRule: {} }, review, yearOf(read), got.past, todayInKualaLumpur(), say);
}

/** What the panel opens with: the chips and his kept chats. Null for anyone else and while the switch is off. */
export async function chairTalentPanel(s: SessionContext): Promise<ChairPanel | null> {
  if (!chairOn(process.env)) return null;
  return withTenant(s, async (tx) => {
    if (!await onTx(tx)) return null;
    const rows = await tx.execute<{ id: string; at: string; messages: ChairChat['messages'] }>(sql`select id, to_jsonb(last_at)#>>'{}' as at, messages from app.onehr_chair_chats()`);
    return { chips: [...CHAIR_CHIPS], chats: rows.map((r) => ({ id: r.id, at: r.at, messages: r.messages.map(({ role, text }) => ({ role, text })) })) };
  });
}

/** One question. In live OneHR's order: the seat, the six a minute (counted, with its first 200 characters logged, before anything reads the words), the screen, the
 * tool, the leak check, and only then is it kept and shown. */
export async function askChairTalent(s: SessionContext, raw: unknown): Promise<ChairReply | null> {
  if (!chairOn(process.env)) return null;
  const input = askSchema.parse(raw), say = await words(), message = input.message.trim().slice(0, CHAIR_TALENT.messageMax);
  const counted = await withTenant(s, async (tx) => {
    if (!await onTx(tx)) return null;
    if (!message) return 'empty' as const;
    const [row] = await tx.execute<{ ok: boolean | null }>(sql`select app.onehr_chair_chat_ask(${message}) as ok`);
    return row?.ok ?? null;
  });
  if (counted === null) return null;
  const plain = (text: string, kept: boolean): ChairReply => ({ say: text, quick: [], state: input.state, chatId: input.chatId, kept });
  if (counted === 'empty') return plain(say('empty'), false);
  if (!counted) return plain(say('slowed'), false);

  const blocked = screenMessage(message);
  let done: Pick<ToolResult, 'say' | 'render' | 'quick' | 'state'> & Partial<ToolResult>;
  if (blocked) done = { say: say(blocked === 'not_allowed' ? 'notAllowed' : 'outside'), quick: [], state: { ...input.state, waiting: null } };
  else {
    const got = await loadChairReview(s);
    const world = got && await loadWorld(s, got.read, got.review, say);
    if (!world) return null;
    const command = readCommand(world, message, input.state, say);
    done = command ? runTool(world, command, input.state, say) : { say: say('unread'), quick: [...CHAIR_CHIPS], state: { ...EMPTY_STATE, reading: input.state.reading } };
  }
  // A reply that carries the AI's own instructions is dropped whole: nothing of it is shown, kept or logged as shown.
  if (chairTalentLeaks([done.say, done.render, done.quick, done.state])) done = { say: say('outside'), quick: [], state: EMPTY_STATE };

  const chatId = await withTenant(s, async (tx) => {
    const [row] = await tx.execute<{ id: string | null }>(sql`select app.onehr_chair_chat_save(${input.chatId}::uuid, ${message}, ${done.say}) as id`);
    if (!row?.id) return null;
    if (done.found !== undefined) await audit(tx, s, s.tenantId, 'chair-talent-listed', { tool: done.tool, found: done.found });
    for (const employment of done.opened ?? []) if (employment) await audit(tx, s, employment, 'chair-talent-person', { how: done.how });
    return row.id;
  });
  // The seat or the switch went while this was worked out: nothing is shown.
  if (!chatId) return null;
  return { say: done.say, render: done.render, quick: done.quick, state: done.state, chatId, kept: true };
}

/** Takes one of his chats off his list. */
export async function hideChairChat(s: SessionContext, id: unknown): Promise<boolean | null> {
  const wanted = z.uuid().parse(id);
  if (!chairOn(process.env)) return null;
  return withTenant(s, async (tx) => {
    if (!await onTx(tx)) return null;
    const [row] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_chair_chat_hide(${wanted}::uuid) as ok`);
    return row?.ok === true;
  });
}

/** The latest Year-End released to leaders, or Group People's newest record: counts only, for the insight before this one's first release. */
async function lastTalent(tx: Tx): Promise<TalentLast | null> {
  const [row] = await tx.execute<{ last: TalentLast | null }>(sql`select app.onehr_chair_talent_last() as last`);
  return row?.last ?? null;
}

/** His Talent Box page: the box, the insight over it, the people an insight's link narrows it to, and the chat while it is on. */
export async function chairTalentPage(pick: ChairPick, show?: string, picks: ChairPicks = {}): Promise<{
  view: ChairBoxView; insight: ChairInsightCard | null; only: ReadonlySet<number> | null; chat: ChairPanel | null;
} | null> {
  const { s } = await scopedSession();
  const got = await loadChairReview(s);
  if (!got) return null;
  const year = yearOf(got.read), say = await words(), live = got.review.people.length > 0;
  const past = live ? await withTenant(s, (tx) => pastTalent(tx, true)) : NO_PAST;
  const last = live ? null : await withTenant(s, lastTalent);
  return { view: chairBoxView(got.read, got.review, await loadChairBoxMore(s), pick, picks), insight: last ? chairLastInsight(last, got.read.joins, say) : chairInsight(got.review, year, past, say), only: insightPeople(got.review, year, past, show), chat: await chairTalentPanel(s) };
}
