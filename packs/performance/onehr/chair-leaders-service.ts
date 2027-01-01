// The Executive Chairman's Talent Box of his own leaders, on this app's session. The database gives the box to the holder of his seat only,
// in a Year-End with a talent status; anyone else, his delegate and the super admin included, gets null. He is the only one who moves or locks.
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '@/db/client';
import { scopedSession } from '@/lib/scope';
import { loadAccess } from './access-store';
import { chairLeaders, chairYearEnd, type ChairStepsRead, type ChairYearEnd, LEADERS_WORDS as W, lockRefusal, lockRows, moveRefusal, startBands, type ChairLeaders, type LeadersRead, type StartBands } from './chair-leaders-model';
import { liveOf } from './chair-review-service';
import { chairOn } from './core-live-result';
import { storedTextRefusal } from './source-screen';
import { loadCalibFacts } from './yearend-calib-facts';
import { yearendPartDates } from './yearend-part-dates';

type Ability = 'ec.view' | 'ec.move' | 'ec.lock';
interface Loaded { read: LeadersRead; refused: string | null; closed: string | null; opensOn: string | null; view: (group?: string) => ChairLeaders }
export type LeadersResult = { ok: boolean; message: string };

/** The box opens with the BG CEOs' Talent Box date. */
async function notOpenYet(tx: Tx, s: SessionContext, year: number): Promise<{ why: string; opensOn: string | null } | null> {
  const w = await yearendPartDates(tx, s, { year, half: 2 }, null).window('tb_bgceo');
  if (w?.state === 'open' || w?.state === 'closed') return null;
  return w?.state === 'not_open' && w.opensOn ? { why: W.opens(w.opensOn), opensOn: w.opensOn } : { why: W.notOpen, opensOn: null };
}

async function load(tx: Tx, s: SessionContext, ability: Ability): Promise<Loaded | null> {
  if (!chairOn(process.env)) return null;
  const [row] = await tx.execute<{ r: LeadersRead | null }>(sql`select app.onehr_ye_chair_leaders() as r`);
  const read = row?.r;
  if (!read) return null;
  const access = await loadAccess(tx, s);
  const refused = access.leaderRefusal(ability, { name: null, unitOut: null });
  const wait = await notOpenYet(tx, s, read.year), closed = wait?.why ?? null;
  const ids = read.people.map((p) => p.id);
  const starts: ReadonlyMap<number, StartBands> = refused || !ids.length ? new Map() : await liveOf(s.tenantId, read.cycle, ids, async (found, calcTx, deps) => {
    const facts = await loadCalibFacts(calcTx, tx, s.tenantId, read.cycle, ids, found, deps);
    return new Map(ids.map((id) => [id, startBands(found.get(String(id)), facts.of(id).ownEntry)] as const));
  });
  return { read, refused, closed, opensOn: wait?.opensOn ?? null, view: (group) => chairLeaders(read, starts, closed, group) };
}

/** Null where there is no box to show. `refused` is his switched-off ability, `closed` a box that has not opened. */
export async function chairLeadersFor(s: SessionContext, group?: string): Promise<{ refused: string } | { refused: null; view: ChairLeaders } | null> {
  return withTenant(s, async (tx) => {
    const got = await load(tx, s, 'ec.view');
    if (!got) return null;
    const refused = got.refused ?? got.closed;
    return refused ? { refused } : { refused: null, view: got.view(group) };
  });
}
export const chairLeadersPage = async (group?: string) => chairLeadersFor((await scopedSession()).s, group);

/** His Year-End at a glance on the Performance page (`_chair_dash`). Null for anyone but the holder of the seat. */
export async function chairYearEndFor(s: SessionContext): Promise<ChairYearEnd | null> {
  if (!chairOn(process.env)) return null;
  const card = (withBox: boolean) => withTenant(s, async (tx) => {
    const [row] = await tx.execute<{ r: ChairStepsRead | null }>(sql`select app.onehr_ye_chair_steps() as r`);
    if (!row?.r) return null;
    const box = withBox && row.r.cycle ? await load(tx, s, 'ec.view') : null;
    return chairYearEnd(row.r, box && !box.refused
      ? { locked: box.read.locked, closed: box.closed !== null, opensOn: box.opensOn, people: box.view().people } : null);
  });
  try {
    return await card(true);
  } catch (error) {
    // The kind of error only: no error text goes to the log.
    console.error('[chair-year-end] leaders step unavailable', error instanceof Error ? error.name : typeof error);
    const rest = await card(false);
    return rest && { ...rest, unavailable: true };
  }
}

const no = (message: string): LeadersResult => ({ ok: false, message });

export async function moveChairLeader(s: SessionContext, id: number, perf: string, pot: string, remark: string): Promise<LeadersResult> {
  return withTenant(s, async (tx) => {
    const got = await load(tx, s, 'ec.move');
    if (!got) return no(W.onlyHeMoves);
    if (got.refused ?? got.closed) return no((got.refused ?? got.closed)!);
    const view = got.view(), bands = { pm: perf, pot }, note = remark.trim();
    const why = moveRefusal(view, got.read.me, id, bands, note);
    if (why) return no(why);
    if (storedTextRefusal(note)) return no(W.screened);
    const p = view.people.find((x) => x.id === id)!;
    await tx.execute(sql`select app.onehr_ye_chair_move(${id}::integer, ${JSON.stringify(bands)}::jsonb, ${JSON.stringify(p.start)}::jsonb, ${note})`);
    return { ok: true, message: `${p.name} is ${p.shown.pm && p.shown.pot ? 'moved' : 'placed'}.` };
  });
}

/** Final: the whole box at once, with no unlock. `seen` is the stamp of the box the page showed. */
export async function lockChairLeaders(s: SessionContext, seen: string): Promise<LeadersResult> {
  return withTenant(s, async (tx) => {
    const got = await load(tx, s, 'ec.lock');
    if (!got) return no(W.onlyHeLocks);
    if (got.refused ?? got.closed) return no((got.refused ?? got.closed)!);
    const view = got.view();
    const why = lockRefusal(view, seen);
    if (why) return no(why);
    await tx.execute(sql`select app.onehr_ye_chair_lock_box(${JSON.stringify(lockRows(view))}::jsonb)`);
    return { ok: true, message: 'Your Talent Box is locked.' };
  });
}
