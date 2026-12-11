import { curveKeyForPct } from './source-rules';
import { storedTextRefusal } from './source-screen';
import { superBandRemark, withSuperRemark } from './yearend-talent-move-model';
import {
  ValueError, dueOn, isSuper, lateDisp, parseWhen, roundCtx, roundGroup, roundLabel, roundLocked, roundReleased, roundRowsOf, roundState,
  utcNow, type R2Ctx, type R2Row, type R2Session, type R2User,
} from './yearend-tbox-round2-model';
import {
  MemoryRound2Store, snapshot, type Need, type Round2Env, type Round2Store, type Round2World,
} from './yearend-tbox-round2-service';

// Year-End slice 3b-2: the Talent Box Round 2 WRITERS (OneHR cc994df2 app.py): _tb_round_actual_save L109486, _tb_round_open L109567,
// _tb_round_remind L109685, _tb_round_lock L109717, _tb_round_seated L109379, _tb_round_pct L109385, _pat_figure L46297,
// _late_reason_error L139397. Refusals first (reads only, outside any transaction), then every write in ONE transaction that
// rolls back on any exception. Reads are one batched snapshot per phase (the 3b-1 service); the rest of OneHR a writer calls
// (the PAT store, the Talent Box rows, the mail queue, the late-pass store, the lock core) is a hook port, supplied by the caller.

// ------------------------------------------------------------------------------------------------------------ small helpers

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');
/** "YYYY-MM-DD HH:MM[:SS]" from the UTC parts of an epoch-ms value (the stored-time shape). */
const fmt = (t: number, secs: boolean): string => {
  const u = new Date(t);
  const base = `${u.getUTCFullYear()}-${pad(u.getUTCMonth() + 1)}-${pad(u.getUTCDate())} ${pad(u.getUTCHours())}:${pad(u.getUTCMinutes())}`;
  return secs ? `${base}:${pad(u.getUTCSeconds())}` : base;
};
/** _late_utc (L137320): a Malaysia wall time (epoch ms read as UTC parts) as the stored UTC string: minus 8 hours. */
export const lateUtc = (t: number): string => fmt(t - 8 * 3600_000, true);
/** str.split() on whitespace: no empty parts. */
const pyWords = (s: string): string[] => s.split(/\s+/).filter(Boolean);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** strftime("%d %b %Y").lstrip("0") of an ISO day. */
const dayWords = (iso: string): string => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

const PAT_CURVE_SHORT: Readonly<Record<string, string>> = { negative: 'Negatively skewed', normal: 'Normal', positive: 'Positively skewed' };
/** Python formats a NULL curve (a Round 1 row stored without one) as the word None. */
const short = (k: string | null): string => (k === null ? 'None' : PAT_CURVE_SHORT[k] ?? k);

/** C's %g (6 significant digits, trailing zeros dropped, exponent form below 1e-4 or from 1e6) of a finite number. */
export function pctG(v: number): string {
  if (v === 0) return '0';
  const [mant, ex] = v.toExponential(5).split('e');
  const e = Number(ex);
  if (e < -4 || e >= 6) {
    const m = mant.includes('.') ? mant.replace(/0+$/, '').replace(/\.$/, '') : mant;
    return `${m}e${e < 0 ? '-' : '+'}${pad(Math.abs(e))}`;
  }
  const f = v.toFixed(5 - e);
  return f.includes('.') ? f.replace(/0+$/, '').replace(/\.$/, '') : f;
}
/** Python round(x, 2): half to even on the EXACT binary value (a tie only when x is an odd multiple of 1/8). */
function round2dp(x: number): number {
  const x8 = x * 8;
  if (Number.isFinite(x8) && Number.isInteger(x8) && Math.abs(x8 % 2) === 1) {
    const n = x * 100 - 0.5; // the lower neighbour, exact for a multiple of 1/8 this small
    return (Math.abs(n) % 2 === 0 ? n : n + 1) / 100;
  }
  return Number(x.toFixed(2));
}
/** _tb_round_pct (L109385): "not entered", else the figure to 2 places as %g%%. */
export const roundPctWords = (p: number | null): string => (p === null ? 'not entered' : `${pctG(round2dp(p))}%`);

const FLOAT = /^[+-]?(?:inf(?:inity)?|nan|(?:\d(?:_?\d)*(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)(?:e[+-]?\d(?:_?\d)*)?)$/i;
/** _pat_figure (L46297): a typed actual PAT as [figure, why]: blank is [null, null]; 0 is allowed; non-finite or negative is refused. */
export function patFigure(rawIn: string | null | undefined): [number | null, string | null] {
  const raw = (rawIn ?? '').trim();
  if (!raw) return [null, null];
  const s = raw.replace(/,/g, '').trim();
  if (!FLOAT.test(s)) return [null, 'must be a number, e.g. 84 or 132.5'];
  const low = s.toLowerCase().replace(/^[+-]/, '');
  const v = low.startsWith('inf') ? Infinity : low === 'nan' ? NaN : Number(s.replace(/_/g, ''));
  if (!Number.isFinite(v) || v < 0) return [null, 'must be a positive number'];
  return [v, null];
}

/** _late_reason_error (L139397): the reason a late pass carries, checked as typed (whitespace folded). */
export function lateReasonError(reason: string | null | undefined): [string | null, string | null] {
  const r = pyWords(reason ?? '').join(' ');
  if (!r) return [null, 'Give a reason: the person sees it.'];
  if ([...r].length > 500) return [null, 'Keep the reason under 500 characters.'];
  if (storedTextRefusal(r, 'manager')) return [null, 'Reword the reason: it reads like an instruction rather than a reason.'];
  return [r, null];
}

// ---------------------------------------------------------------------------------------------------------------- the ports

type Sess = R2Session & { locked_by?: number | string | null };
export type R2Actor = R2User & { id: number | string };
export interface Round2Cycle { id: number }
export interface Round2Notify { queued: number; skipped: number }
export type Round2Skip = readonly [unknown, unknown, string];
export interface TbRoundRow { user: { id: number | string }; perf_band: unknown; pot_band: unknown; category: unknown }

/** What the writers write, one call each. Every write after `begin()` is inside the one transaction until `commit()`. */
export interface Round2WriteStore extends Round2Store {
  begin(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  inTx(): boolean;
  /** _tb_round_seated: users with bgceo_bg = bg, not left, not admins, ordered by full_name. */
  seatedUsers(bg: string): Promise<readonly { id: number | string }[]>;
  /** pm_pbt_achievement.achievement_pct of (cycle_id = period id, bg, company), undefined when there is no row. */
  patStored(periodId: number, bg: string, company: string): Promise<number | null | undefined>;
  insertRound(r: { period_id: number; cycle_id: number; business_group: string; company: string; forecast_pct: number | null; curve_before: string; r1_taken_at: string }): Promise<number>;
  insertMarkIgnore(m: { round_id: number; subject_id: number | string; perf_band: unknown; pot_band: unknown; category: unknown }): Promise<void>;
  setActual(periodId: number, bg: string, members: readonly string[], v: { actual_pct: number; curve_after: string; actual_set_at: string; actual_set_by: number | string; actual_remark: string }): Promise<void>;
  insertLockIgnore(periodId: number, cycleId: number, bg: string, company: string, by: number | string): Promise<void>;
  deleteLocks(periodId: number, bg: string, members: readonly string[]): Promise<void>;
  unlockSessions(periodId: number, cycleId: number, bg: string): Promise<void>;
  setCleared(periodId: number, bg: string, members: readonly string[], cleared: number): Promise<void>;
  /** UPDATE late_passes SET until_at = to WHERE id AND until_at < to. */
  extendPass(id: number | string, to: string): Promise<void>;
  setOpened(periodId: number, bg: string, members: readonly string[], v: { mode: string; opened_at: string; opened_by: number | string; remark: string; due_at: string | null }): Promise<void>;
  setEmailed(periodId: number, bg: string, members: readonly string[], at: string): Promise<void>;
  setReminded(periodId: number, bg: string, members: readonly string[], at: string): Promise<void>;
  /** _leader_log (L128193): one activity_log row, written in the caller's transaction. */
  logActivity(userId: number | string, action: string, detail: string | null): Promise<void>;
}

/** The rest of OneHR a writer calls. Each runs in the caller's transaction where it writes. */
export interface Round2WriteHooks {
  activeCycle(): Round2Cycle | null;
  /** _pat_save: the one PAT writer; `roundOk` is this slice only. Returns [changes, error]. */
  patSave(me: R2Actor, period: { id: number }, bg: string, entries: readonly (readonly [string, string])[], roundOk: boolean): Promise<[unknown, string | null]>;
  /** talent_box_rows over the context's population. */
  tbRows(ctx: R2Ctx): Promise<readonly TbRoundRow[]>;
  /** _tb_round_notify: queue the email to the seated BG CEOs -> [{queued, skipped}, skips]. */
  notify(actor: R2Actor, bg: string, rows: readonly R2Row[], cyc: Round2Cycle, reminder: boolean): Promise<[Round2Notify, readonly Round2Skip[]]>;
  writeSkips(cycleId: number, skips: readonly Round2Skip[], inTx: boolean): Promise<void>;
  windowState(cell: string, cycleId: number): Promise<string>;
  lateHeldRows(userId: number | string, cell: string, cycleId: number, subjectId: null, scope: readonly string[]): Promise<readonly { id: number | string }[]>;
  lateCheck(cyc: Round2Cycle, p: { id: number | string }, cell: string, scope: string, unlocking: boolean): Promise<[unknown, string | null]>;
  lateInsert(me: R2Actor, cyc: Round2Cycle, p: { id: number | string }, c: unknown, untilWall: string, reason: string, note: boolean): Promise<void>;
  limitRefusal(tier: string, ctx: R2Ctx, units: readonly string[]): Promise<string | null>;
  lockUnitCore(u: R2Actor, ctx: R2Ctx, company: string, note: string): Promise<{ whole: boolean }>;
}

export interface Round2WriteDeps { store: Round2WriteStore; env: Round2Env; hooks: Round2WriteHooks }

const NOT_UNIT = "That isn't a business unit of this cycle.";
const snap = (d: Round2WriteDeps, need: Need) => snapshot(d.store, d.env, need);
const relNeed = (ctx: R2Ctx): Need['released'] => ({ ids: ctx.population.map((x) => x.id), cycleIds: [ctx.period!.id, ctx.cycle_id as number] });
const nowUtc = (d: Round2WriteDeps): string => fmt(utcNow({ nowMyt: () => d.env.nowMyt() }), true);
const inUnit = (d: Round2WriteDeps, bg: string, company: string): boolean => { const m = d.env.orgMap(); return Object.hasOwn(m, bg) && (m[bg] ?? []).includes(company); };
const adminOf = (me: R2User): R2Actor => me as R2Actor;

/** _leader_log: the detail carries the super admin's round remark (_with_super_remark). */
const log = (d: Round2WriteDeps, me: R2Actor, action: string, detail: string): Promise<void> =>
  d.store.logActivity(me.id, action, withSuperRemark(detail, d.env.superRemark()));

/** _tb_round_seated (L109379). */
export async function round2Seated(d: Round2WriteDeps, bg: string): Promise<readonly { id: number | string }[]> {
  return d.store.seatedUsers(bg);
}

// ----------------------------------------------------------------------------------------------------------- actual PAT

/** _tb_round_actual_save (L109486): the super admin's actual PAT for a locked unit; the first save takes the Round 1 record. */
export async function round2ActualSave(d: Round2WriteDeps, me: R2User, bg: string, company: string, rawPct: string, remarkIn: string): Promise<[boolean, string]> {
  if (!isSuper(me)) return [false, 'Only the super admin enters the actual PAT.'];
  const [remark, err] = superBandRemark(remarkIn, storedTextRefusal);
  if (err) return [false, err];
  const [pct, why] = patFigure(rawPct);
  if (why || pct === null) return [false, `The actual PAT ${why || 'must be a number, e.g. 84 or 132.5'}.`];
  const period = d.env.activePeriod();
  if (!period || !inUnit(d, bg, company)) return [false, NOT_UNIT];
  const pid = period.id;
  const [ctx, cwhy] = roundCtx(await snap(d, { periods: [pid] }), me, bg);
  if (!ctx) return [false, cwhy as string];
  const p = await snap(d, { periods: [pid], locks: [[pid, ctx.business_group]], released: relNeed(ctx) });
  const grp = roundGroup(p, pid, bg, company);
  if (grp.follow !== company) {
    const fl = d.env.displayCompany(bg, grp.follow) || grp.follow;
    return [false, `${roundLabel(p, bg, grp.lead)} is calibrated together with other units and follows ${fl}'s PAT: enter the actual PAT for ${fl}.`];
  }
  const members = grp.members;
  const label = roundLabel(p, bg, grp.lead);
  if (!roundLocked(p, ctx, members)) return [false, `The BG CEO hasn't locked ${label} on the Talent Box yet, so its PAT is still the forecast: change it on PAT Ref.`];
  if (roundReleased(p, ctx, members)) return [false, `Results are released for people of ${label}, so its PAT can't change now.`];
  const rows = roundRowsOf(p, pid, bg, members);
  if (rows.some((r) => r.mode)) return [false, `Round 2 has already been opened for ${label}: the actual PAT can't change now.`];
  const stored = await d.store.patStored(pid, bg, company);
  const forecast = rows.length ? rows[0].forecast_pct : (stored ?? null);
  const before = rows.length ? (rows[0].curve_before as string) : curveKeyForPct(forecast);
  const after = curveKeyForPct(pct);
  const first = rows.length < members.length;
  const me_ = adminOf(me);
  try {
    await d.store.begin();
    for (const m of members) {
      const people = ctx.population.filter((x) => (x.company || '') === m);
      if (!rows.find((x) => x.company === m)) { // the first save for this unit: the Round 1 record, before the PAT changes
        const rid = await d.store.insertRound({ period_id: pid, cycle_id: ctx.cycle_id as number, business_group: bg, company: m, forecast_pct: forecast, curve_before: before, r1_taken_at: nowUtc(d) });
        if (people.length) {
          for (const row of await d.hooks.tbRows({ ...ctx, population: people })) {
            await d.store.insertMarkIgnore({ round_id: rid, subject_id: row.user.id, perf_band: row.perf_band, pot_band: row.pot_band, category: row.category });
          }
        }
      }
    }
    const [, perr] = await d.hooks.patSave(me_, period, bg, [[company, rawPct]], true);
    if (perr) { await d.store.rollback(); return [false, perr]; }
    await d.store.setActual(pid, bg, members, { actual_pct: pct, curve_after: after, actual_set_at: nowUtc(d), actual_set_by: me_.id, actual_remark: remark as string });
    await log(d, me_, 'tb_round_actual', `${label}: actual PAT ${roundPctWords(pct)} (forecast ${roundPctWords(forecast)}); curve ${short(before)} -> ${short(after)}${first ? '; the Round 1 record was taken' : ''}. Remark: ${remark}`);
    await d.store.commit();
  } catch (e) {
    await d.store.rollback();
    throw e;
  }
  return [true, `${label}: actual PAT ${roundPctWords(pct)} saved. ${before === after ? `The curve stays ${short(after)}: Round 1 stands.` : `The curve moves from ${short(before)} to ${short(after)}: choose Round 2 for it.`}`];
}

// ---------------------------------------------------------------------------------------------------------------- open

/** _tb_round_open (L109567): open a shifted unit's Round 2, here ('admin') or pushed to the BG CEO ('bgceo'). */
export async function round2Open(d: Round2WriteDeps, me: R2User, bg: string, company: string, mode: string, remarkIn: string, dueRaw: string | null = null): Promise<[boolean, string]> {
  if (!isSuper(me)) return [false, 'Only the super admin opens Round 2.'];
  if (mode !== 'admin' && mode !== 'bgceo') return [false, 'Choose how Round 2 is done: here, or sent to the BG CEO.'];
  const [remark, err] = superBandRemark(remarkIn, storedTextRefusal);
  if (err) return [false, err];
  const period = d.env.activePeriod();
  const cyc = d.hooks.activeCycle();
  if (!period || !cyc || !inUnit(d, bg, company)) return [false, NOT_UNIT];
  const pid = period.id;
  const [ctx, cwhy] = roundCtx(await snap(d, { periods: [pid] }), me, bg);
  const p = await snap(d, { periods: [pid], locks: ctx ? [[pid, ctx.business_group]] : [], released: ctx ? relNeed(ctx) : undefined });
  const grp = roundGroup(p, pid, bg, company);
  const members = grp.members;
  const label = roundLabel(p, bg, grp.lead);
  const rows = roundRowsOf(p, pid, bg, members);
  const st = rows.length === members.length ? roundState(p, rows[0]) : 'none';
  if (st !== 'waiting') {
    const words: Record<string, string> = {
      none: `Enter the actual PAT for ${label} first.`,
      same: `${label}'s curve didn't change, so there is no Round 2 to open.`,
      open: `Round 2 is already open for ${label}.`,
      due: `Round 2 is already open for ${label}.`,
      locked: `Round 2 is done for ${label}.`,
    };
    return [false, words[st] ?? `Round 2 can't be opened for ${label} now.`];
  }
  if (!ctx) return [false, cwhy as string];
  if (roundReleased(p, ctx, members)) return [false, `Results are released for people of ${label}, so Round 2 can't open now.`];
  if (!roundLocked(p, ctx, members)) return [false, `${label} isn't locked on the Talent Box now (it was unlocked since the actual PAT was saved): nothing to open.`];
  let dueAt: string | null = null;
  let dueDay: string | null = null;
  let ceos: readonly { id: number | string }[] = [];
  if (mode === 'bgceo') {
    ceos = await round2Seated(d, bg);
    if (!ceos.length) return [false, `${d.env.displayBg(bg) || bg} has nobody in the BG CEO seat: seat someone first, or do Round 2 here.`];
    const [day, dwhy] = dueOn({ nowMyt: () => d.env.nowMyt() }, dueRaw);
    if (dwhy) return [false, dwhy];
    dueDay = day as string;
    dueAt = lateUtc(parseWhen(`${dueDay} 23:59:59`) as number);
  }
  const me_ = adminOf(me);
  let sent: Round2Notify = { queued: 0, skipped: 0 };
  let skips: readonly Round2Skip[] = [];
  let note = '';
  let fresh: R2Row[] = [];
  try {
    await d.store.begin();
    if (mode === 'bgceo') {
      const others = [...new Set(ctx.population.filter((x) => x.company).map((x) => x.company as string))].sort().filter((c) => !members.includes(c));
      let cleared = 0;
      const pm = ctx.pm_session as Sess | null | undefined;
      const pot = ctx.pot_session as Sess | null | undefined;
      if ((pm && pm.locked_at) || (pot && pot.locked_at)) {
        // the whole group was locked: its sessions open again for the unit, so every OTHER unit (and anyone with no unit) keeps a lock row
        const by = (pm && pm.locked_by ? pm.locked_by : pot ? pot.locked_by : null) || me_.id;
        for (const c of [...others, ...(ctx.population.some((x) => !x.company) ? [''] : [])]) {
          await d.store.insertLockIgnore(pid, ctx.cycle_id as number, bg, c, by);
        }
        await d.store.unlockSessions(pid, ctx.cycle_id as number, bg);
        cleared = 1;
      }
      await d.store.deleteLocks(pid, bg, members);
      await d.store.setCleared(pid, bg, members, cleared);
      // the Talent Box window closed: the seated BG CEO gets a late pass for the group until the day
      if ((await d.hooks.windowState('tb_bgceo', cyc.id)) === 'closed') {
        const untilWall = `${dueDay} 23:59:59`;
        const untilUtc = lateUtc(parseWhen(untilWall) as number);
        const [reason, rerr] = lateReasonError(`Talent Box Round 2: PAT updated for ${label}`);
        if (rerr) throw new ValueError(rerr);
        for (const L of ceos) {
          const held = await d.hooks.lateHeldRows(L.id, 'tb_bgceo', cyc.id, null, [bg]);
          if (held.length) { // a pass of theirs is running: it runs at least to the day
            await d.store.extendPass(held[0].id, untilUtc);
            continue;
          }
          const [c, w] = await d.hooks.lateCheck(cyc, L, 'tb_bgceo', bg, true);
          if (w) throw new ValueError(w);
          await d.hooks.lateInsert(me_, cyc, L, c, untilWall, reason as string, false);
        }
      }
    }
    await d.store.setOpened(pid, bg, members, { mode, opened_at: nowUtc(d), opened_by: me_.id, remark: remark as string, due_at: dueAt });
    fresh = roundRowsOf(await snap(d, { periods: [pid] }), pid, bg, members);
    if (mode === 'bgceo') {
      [sent, skips] = await d.hooks.notify(me_, bg, fresh, cyc, false);
      if (sent.queued) await d.store.setEmailed(pid, bg, members, nowUtc(d));
      note = `; email to the BG CEO: ${sent.queued} queued, ${sent.skipped} skipped`;
    }
    await log(d, me_, 'tb_round_open', `${label}: Round 2 opened, ${mode === 'admin' ? 'Group People re-place it on the admin card' : `pushed to the BG CEO to lock by ${dueDay}`}${mode === 'bgceo' && fresh.length && fresh[0].cleared_bg_lock ? "; the whole group's lock was lifted for it" : ''}${note}. Remark: ${remark}`);
    await d.store.commit();
  } catch (e) {
    await d.store.rollback();
    if (e instanceof ValueError) return [false, e.message]; // a refusal inside the transaction (the late pass): nothing was written
    throw e;
  }
  await d.hooks.writeSkips(cyc.id, skips, d.store.inTx());
  if (mode === 'admin') return [true, `Round 2 is open for ${label}: re-place it on the admin card, then Lock Round 2.`];
  let msg = `Round 2 is open for ${label}: sent to the BG CEO to lock by ${dayWords(dueDay as string)}.`;
  if (sent.queued) msg += ' Emailed the BG CEO.';
  else if (skips.length) msg += ` No email went: ${skips[0][2]}.`;
  return [true, msg];
}

// -------------------------------------------------------------------------------------------------------------- remind

/** _tb_round_remind (L109685): the Round 2 email again to whoever holds the BG CEO seat now; a pushed round that is open. */
export async function round2Remind(d: Round2WriteDeps, me: R2User, bg: string, company: string): Promise<[boolean, string]> {
  if (!isSuper(me)) return [false, 'Only the super admin sends the reminder.'];
  const period = d.env.activePeriod();
  const cyc = d.hooks.activeCycle();
  if (!period || !cyc || !inUnit(d, bg, company)) return [false, NOT_UNIT];
  const pid = period.id;
  const p = await snap(d, { periods: [pid] });
  const grp = roundGroup(p, pid, bg, company);
  const label = roundLabel(p, bg, grp.lead);
  const rows = roundRowsOf(p, pid, bg, grp.members);
  if (!rows.length || rows.some((r) => r.mode !== 'bgceo') || roundState(p, rows[0]) !== 'open') return [false, `${label} has no Round 2 waiting on the BG CEO: there is nobody to remind.`];
  if (!(await round2Seated(d, bg)).length) return [false, `${d.env.displayBg(bg) || bg} has nobody in the BG CEO seat: seat someone first.`];
  const me_ = adminOf(me);
  let sent: Round2Notify;
  let skips: readonly Round2Skip[];
  try {
    await d.store.begin();
    [sent, skips] = await d.hooks.notify(me_, bg, rows, cyc, true);
    await d.store.setReminded(pid, bg, grp.members, nowUtc(d));
    await log(d, me_, 'tb_round_remind', `${label}: Round 2 reminder to the BG CEO: ${sent.queued} queued, ${sent.skipped} skipped`);
    await d.store.commit();
  } catch (e) {
    await d.store.rollback();
    throw e;
  }
  await d.hooks.writeSkips(cyc.id, skips, d.store.inTx());
  if (sent.queued) return [true, `Reminder sent to the BG CEO for ${label}.`];
  return [false, `No reminder went: ${skips.length ? skips[0][2] : 'nobody to send to'}.`];
}

// ---------------------------------------------------------------------------------------------------------------- lock

/** _tb_round_lock (L109717): Group People's Lock Round 2: an 'admin' round that is open, or a pushed one past its lock-by day. */
export async function round2Lock(d: Round2WriteDeps, me: R2User, bg: string, company: string, _remark: null = null): Promise<[boolean, string]> {
  if (!isSuper(me)) return [false, 'Only the super admin locks Round 2.'];
  const period = d.env.activePeriod();
  if (!period || !inUnit(d, bg, company)) return [false, NOT_UNIT];
  const pid = period.id;
  const p = await snap(d, { periods: [pid] });
  const grp = roundGroup(p, pid, bg, company);
  const { members, lead } = grp;
  const label = roundLabel(p, bg, lead);
  const rows = roundRowsOf(p, pid, bg, members);
  const st = rows.length && rows.length === members.length ? roundState(p, rows[0]) : 'none';
  if (st === 'locked') return [false, `Round 2 is already locked for ${label}.`];
  if (st !== 'open' && st !== 'due') return [false, `${label} has no open Round 2 to lock.`];
  if (rows[0].mode === 'bgceo' && st === 'open') return [false, `${label} is with the BG CEO until ${lateDisp(rows[0].due_at).split(',')[0]}: they lock it, or you finish it after that day.`];
  // _tb_round_ctx is asked only now (app.py 109741): the resolve is a read, but a refused lock never makes it
  const [ctx, cwhy] = roundCtx(await snap(d, { periods: [pid] }), me, bg);
  if (!ctx) return [false, cwhy as string];
  // asked as the one locking: the super admin's tier is exempt, so an off-curve unit locks with only the confirm box's warning
  const lim = await d.hooks.limitRefusal(isSuper(me) ? 'super' : 'bgceo', ctx, [lead]);
  if (lim) return [false, lim];
  const rr = rows[0].remark || '';
  const res = await d.hooks.lockUnitCore(adminOf(me), ctx, lead, `; Round 2 locked by Group People${rr && !(d.env.superRemark() ?? '').includes(rr) ? `. Remark: ${rr}` : ''}`);
  return [true, `Round 2 is locked for ${label}.${res.whole ? ' Every business unit is locked.' : ''}`];
}

// ----------------------------------------------------------------------------------------------- an in-memory write store

interface Sessions { id: number; cycle_id: number | string; tier: string; scope_key: string; business_group?: string | null; scope_label?: string | null; locked_at: string | null; locked_by: number | string | null }
export interface WriteTables {
  calib_unit_joins: Round2World['calib_unit_joins'] & object;
  tb_rounds: R2Row[];
  tb_round1_marks: { round_id: number; subject_id: number | string; perf_band: unknown; pot_band: unknown; category: unknown }[];
  talent_box_bu_locks: { id: number; period_id: number; cycle_id: number | null; business_group: string; company: string; locked_at: string; locked_by: number | string | null }[];
  pm_calibration_sessions: Sessions[];
  calibration_sessions: Sessions[];
  pm_pbt_achievement: { id: number; cycle_id: number; business_group: string; company: string; achievement_pct: number | null; updated_at: string | null; updated_by: number | string | null }[];
  late_passes: { id: number; cycle_id: number | string; user_id: number | string; cell: string; subject_id: number | string | null; scope_key: string | null; tier: string; business_group: string; until_at: string; reason: string; given_by: number | string; closed_at: string | null }[];
  outbox: { id: number; kind: string; business_group: string; reminder: number }[];
  activity_log: { id: number; user_id: number | string; action: string; detail: string | null; target_user_id: number | string | null }[];
  leader_releases: { subject_id: number | string; cycle_id: number }[];
  result_releases: { subject_id: number | string; cycle_id: number }[];
  talent_releases: { subject_id: number | string; cycle_id: number }[];
  users: { id: number | string; role?: string | null; bgceo_bg?: string | null; left_at?: string | null; full_name?: string | null }[];
}
type Autoinc = 'talent_box_bu_locks' | 'outbox' | 'late_passes' | 'pm_pbt_achievement';

/** Rows in memory with SQLite's rules: a transaction that rolls back restores every table and counter; AUTOINCREMENT ids never reuse. */
export class MemoryRound2WriteStore extends MemoryRound2Store implements Round2WriteStore {
  readonly t: WriteTables;
  /** sqlite_sequence for the AUTOINCREMENT tables (the world's own ids count). */
  seq: Record<Autoinc, number>;
  private saved: { t: string; seq: Record<Autoinc, number> } | null = null;
  /** @param now the clock a lock row's locked_at default (datetime('now')) reads: the env's, in UTC. */
  constructor(t: WriteTables, private readonly now: () => string) {
    super(t);
    this.t = t;
    this.seq = { talent_box_bu_locks: 0, outbox: 0, late_passes: 0, pm_pbt_achievement: 0 };
    for (const k of Object.keys(this.seq) as Autoinc[]) for (const r of t[k]) this.seq[k] = Math.max(this.seq[k], r.id);
  }
  /** The next id: AUTOINCREMENT tables count up for ever, INTEGER PRIMARY KEY ones take max + 1. */
  nextId(name: Autoinc | 'tb_rounds' | 'activity_log'): number {
    if (name === 'tb_rounds' || name === 'activity_log') return this.t[name].reduce((m, r) => Math.max(m, r.id), 0) + 1;
    this.seq[name] += 1;
    return this.seq[name];
  }
  async begin(): Promise<void> {
    if (this.saved) return;
    this.saved = { t: JSON.stringify(this.t), seq: { ...this.seq } };
  }
  async commit(): Promise<void> { this.saved = null; }
  async rollback(): Promise<void> {
    if (!this.saved) return;
    const back = JSON.parse(this.saved.t) as WriteTables;
    for (const k of Object.keys(back) as (keyof WriteTables)[]) (this.t as unknown as Record<string, unknown>)[k] = back[k];
    this.seq = this.saved.seq;
    this.saved = null;
  }
  inTx(): boolean { return this.saved !== null; }
  async seatedUsers(bg: string): Promise<readonly { id: number | string }[]> {
    return this.t.users.filter((u) => u.bgceo_bg === bg && !u.left_at && u.role !== 'admin').sort((a, b) => ((a.full_name ?? '') < (b.full_name ?? '') ? -1 : (a.full_name ?? '') > (b.full_name ?? '') ? 1 : 0));
  }
  async patStored(periodId: number, bg: string, company: string): Promise<number | null | undefined> {
    return this.t.pm_pbt_achievement.find((r) => r.cycle_id === periodId && r.business_group === bg && r.company === company)?.achievement_pct;
  }
  async insertRound(r: { period_id: number; cycle_id: number; business_group: string; company: string; forecast_pct: number | null; curve_before: string; r1_taken_at: string }): Promise<number> {
    await this.begin(); // a write opens the implicit transaction, as SQLite does
    if (this.t.tb_rounds.some((x) => x.period_id === r.period_id && x.business_group === r.business_group && x.company === r.company)) throw new Error('UNIQUE constraint failed: tb_rounds');
    const id = this.nextId('tb_rounds');
    this.t.tb_rounds.push({
      id, period_id: r.period_id, cycle_id: r.cycle_id, business_group: r.business_group, company: r.company, forecast_pct: r.forecast_pct, actual_pct: null,
      curve_before: r.curve_before, curve_after: null, r1_taken_at: r.r1_taken_at, actual_set_at: null, actual_set_by: null, actual_remark: null, mode: null,
      opened_at: null, opened_by: null, remark: null, due_at: null, cleared_bg_lock: 0, emailed_at: null, reminded_at: null, locked_at: null, locked_by: null,
    } as R2Row);
    return id;
  }
  async insertMarkIgnore(m: { round_id: number; subject_id: number | string; perf_band: unknown; pot_band: unknown; category: unknown }): Promise<void> {
    await this.begin(); // a write opens the implicit transaction, as SQLite does
    if (!this.t.tb_round1_marks.some((x) => x.round_id === m.round_id && x.subject_id === m.subject_id)) this.t.tb_round1_marks.push({ ...m });
  }
  private unitRows(periodId: number, bg: string, members: readonly string[]): R2Row[] {
    return this.t.tb_rounds.filter((r) => r.period_id === periodId && r.business_group === bg && members.includes(r.company));
  }
  async setActual(periodId: number, bg: string, members: readonly string[], v: { actual_pct: number; curve_after: string; actual_set_at: string; actual_set_by: number | string; actual_remark: string }): Promise<void> {
    await this.begin(); // a write opens the implicit transaction, as SQLite does
    for (const r of this.unitRows(periodId, bg, members)) Object.assign(r, v);
  }
  async insertLockIgnore(periodId: number, cycleId: number, bg: string, company: string, by: number | string): Promise<void> {
    await this.begin(); // a write opens the implicit transaction, as SQLite does
    if (this.t.talent_box_bu_locks.some((l) => l.period_id === periodId && l.business_group === bg && l.company === company)) {
      this.nextId('talent_box_bu_locks'); // SQLite AUTOINCREMENT: an ignored INSERT OR IGNORE still burns its id
      return;
    }
    this.t.talent_box_bu_locks.push({ id: this.nextId('talent_box_bu_locks'), period_id: periodId, cycle_id: cycleId, business_group: bg, company, locked_at: this.now(), locked_by: by });
  }
  async deleteLocks(periodId: number, bg: string, members: readonly string[]): Promise<void> {
    await this.begin(); // a write opens the implicit transaction, as SQLite does
    this.t.talent_box_bu_locks = this.t.talent_box_bu_locks.filter((l) => !((l.period_id === periodId || l.cycle_id === periodId) && l.business_group === bg && members.includes(l.company)));
  }
  async unlockSessions(periodId: number, cycleId: number, bg: string): Promise<void> {
    await this.begin(); // a write opens the implicit transaction, as SQLite does
    for (const s of this.t.pm_calibration_sessions) if (s.cycle_id === periodId && s.tier === 'bgceo' && s.scope_key === bg) { s.locked_at = null; s.locked_by = null; }
    for (const s of this.t.calibration_sessions) if (s.cycle_id === cycleId && s.tier === 'bgceo' && s.scope_key === bg) { s.locked_at = null; s.locked_by = null; }
  }
  async setCleared(periodId: number, bg: string, members: readonly string[], cleared: number): Promise<void> {
    await this.begin(); // a write opens the implicit transaction, as SQLite does
    for (const r of this.unitRows(periodId, bg, members)) r.cleared_bg_lock = cleared;
  }
  async extendPass(id: number | string, to: string): Promise<void> {
    await this.begin(); // a write opens the implicit transaction, as SQLite does
    for (const r of this.t.late_passes) if (r.id === id && r.until_at < to) r.until_at = to;
  }
  async setOpened(periodId: number, bg: string, members: readonly string[], v: { mode: string; opened_at: string; opened_by: number | string; remark: string; due_at: string | null }): Promise<void> {
    await this.begin(); // a write opens the implicit transaction, as SQLite does
    for (const r of this.unitRows(periodId, bg, members)) Object.assign(r, v);
  }
  async setEmailed(periodId: number, bg: string, members: readonly string[], at: string): Promise<void> {
    await this.begin(); // a write opens the implicit transaction, as SQLite does
    for (const r of this.unitRows(periodId, bg, members)) r.emailed_at = at;
  }
  async setReminded(periodId: number, bg: string, members: readonly string[], at: string): Promise<void> {
    await this.begin(); // a write opens the implicit transaction, as SQLite does
    for (const r of this.unitRows(periodId, bg, members)) r.reminded_at = at;
  }
  async logActivity(userId: number | string, action: string, detail: string | null): Promise<void> {
    await this.begin(); // a write opens the implicit transaction, as SQLite does
    this.t.activity_log.push({ id: this.nextId('activity_log'), user_id: userId, action, detail, target_user_id: null });
  }
}
