// Year-End slice 3d-1: an Unlock of tier "buceo" (a BU CEO's own calibration; units calibrated together unlock together), OneHR app.py @ cc994df2 L101431
// `_unlock_scope` with `_unlock_facts` (L101242), `_unlock_higher` (L101292) and `_bu_units_of` (L13179). No Start fresh. The Round 1 undo (3d-2, `r1`) reads
// the LEAD's plain key (`_tb_r1_late_units(bg, scope)`): a ticked unit counts only if the lead is in its fit's joined set; a tick with no `h.r1` wired throws. Same gates, order and words as `unlockBugrp`, with the buceo differences: the scope is the LEAD's plain key, every joined unit's two sessions
// unlock, only Everything is offered, the BG CEO's lock is read per unit, the people refreshed are those of the units.
import type { R1Prep } from './yearend-tbox-r1-undo-service';
import { Abort } from './yearend-calibration-group-service';
import { isSuper, withSuperRemark } from './yearend-talent-move-model';
import type { MoveUser } from './yearend-talent-move-service';
import type { LockPerson } from './yearend-calibration-lock-service';
import { calibJoin, buLabel, type R2Ports } from './yearend-tbox-round2-model';
import {
  daysClean, lateDisp, lateUtc, lateWhen, parseWhen, pyStrip, reasonError, unlockMailWords, whenDisp,
  type LateRow, type UnlockHooks, type UnlockLeader, type UnlockPart, type UnlockStore,
} from './yearend-calibration-unlock-service';

const UNLOCK_PARTS: readonly UnlockPart[] = ['all', 'tbox', 'perf', 'pot'];
const CELLS = ['pm_buceo', 'pot_buceo'] as const;
const DAYS_MIN = 1; const DAYS_MAX = 14;

/** `_unlock_facts`, tier buceo (L101242), already resolved: the units (`_bu_units_of`, the lead first), the lead's label and the lead's seat holder. */
export interface BuceoFacts { bg: string; lead: string; units: string[]; name: string; holder: UnlockLeader | null }
/** Every write hook here (`recordRefreshAxes`, `chatSectionMark`, `lateInsert`) must join `s`'s transaction: Python's refusal after them (`why` of the pass check) rolls them back with the unlocks. */
export interface BuceoHooks extends UnlockHooks {
  /** users WHERE business_group = bg AND company IN units AND role != 'admin' AND calibration_population_sql(): the people whose record is refreshed. */
  unitsPopulation(bg: string, units: readonly string[]): Promise<LockPerson[]>;
  /** `display_company(bg, unit)` (null/'' = none): the unit's words in the BG CEO's refusal. */
  displayCompany(bg: string, unit: string): string | null;
  /** `g.super_band_remark`: the box's remark `_leader_log` appends to the audit line (`_with_super_remark`, L46576), null when none. */
  superRemarkNow(): string | null;
}
/** `_unlock_facts` buceo branch: the units are the PERIOD's join (`_bu_units_of(db, pid, ...)`), the label the cycle's (`_talent_box_bu_label`). */
export function buceoFacts(p: R2Ports, holderOf: (bg: string, lead: string) => UnlockLeader | null, periodId: number, bg: string, company: string): BuceoFacts {
  const j = calibJoin(p, periodId, bg, company);
  const units = j ? [...j.members] : [company];
  const lead = units[0];
  return { bg, lead, units, name: buLabel(p, bg, lead) || p.displayCompany(bg, lead) || lead, holder: holderOf(bg, lead) };
}

/** `_unlock_scope`, tier buceo, no `fresh` (4f's family); `r1` is the Round 1 undo ticks (3d-2, `r1_units`, via `h.r1`): `f` null = `_unlock_facts` found nothing (404, after the super check). */
export async function unlockBuceo(s: UnlockStore, h: BuceoHooks, u: MoveUser, f: BuceoFacts | null, periodId: number, cycleId: number,
  days: string | undefined, remarkIn: string | undefined, parts: unknown, r1: readonly string[] = []): Promise<[boolean, string]> {
  if (!isSuper(u)) throw new Abort(403);
  if (!f) throw new Abort(404);
  const { bg, lead, units, name } = f;
  const leaders: UnlockLeader[] = f.holder && !f.holder.left_at ? [f.holder] : [];
  let lockedPm: string | null = null; let lockedPot: string | null = null; // the first locked session among the units
  for (const k of units) lockedPm ??= (await s.perfSession(periodId, k))?.locked_at || null;
  for (const k of units) lockedPot ??= (await s.potSession(cycleId, bg, k))?.locked_at || null;
  const part = (typeof parts === 'string' ? (parts || 'all').trim() : parts == null ? 'all' : null) as UnlockPart | null;
  if (!part || !UNLOCK_PARTS.includes(part)) return [false, "That reopen choice didn't come through. Nothing was unlocked."];
  // `_unlock_parts_offer` is [] for every tier but a calibration group: only Everything applies
  if (part !== 'all') return [false, `${name} reopens as a whole: only Everything applies here (Talent Box only needs both tables locked by Group People for a named calibrator). Nothing was unlocked.`];
  let closed = false;
  for (const c of CELLS) if ((await h.windowState(c)) === 'closed') { closed = true; break; }
  const lockedAny = !!(lockedPm || lockedPot);
  if (!lockedAny && !closed) return [false, `${name} isn't locked.`];
  if (await h.lateLeaderOut('pm_buceo', cycleId, lead, bg)) return [false, `Results are released to leaders for ${name}, so it can't be unlocked.`];
  for (const sc of units) {
    if (await h.bgClosedBoth(periodId, bg, sc)) {
      const w = `its BG CEO locked ${h.displayCompany(bg, sc) || sc}`;
      return [false, `${w[0].toUpperCase()}${w.slice(1)}. The higher rank's lock wins, pass or not: unlock it first.`];
    }
  }
  let running = '';
  if (closed && leaders.length) {
    const ends: string[] = []; let all = true;
    for (const L of leaders) {
      const rows = await h.lateHeldRows(L.id, 'pm_buceo', cycleId, lead);
      if (!rows.length) { all = false; break; }
      ends.push(rows[0].until_at ?? '');
    }
    if (all) running = lateDisp(ends.reduce((a, b) => (b < a ? b : a)));
  }
  if (!lockedAny && running) return [false, `${name} isn't locked, and their late pass still runs.`];
  const remark = (pyStrip(remarkIn ?? '').split(/\s+/).filter(Boolean).join(' ')) || null;
  let until: string | null = null; let daysN: number | null = null; let reason: string | null = null;
  if (closed) {
    const when = whenDisp(h.windowCloseDate('pm_buceo')) || whenDisp(h.windowCloseDate('pot_buceo'));
    if (!running) {
      daysN = daysClean(days);
      if (daysN === null) return [false, `Say how many days it stays open, from ${DAYS_MIN} to ${DAYS_MAX}${when ? `: it closed on ${when}, so it needs an end` : ''}.`];
    }
    const bad = reasonError(h, remark);
    if (bad) return [false, bad];
    reason = running ? null : remark;
    until = daysN ? h.daysUntilMyt(daysN) : null;
    if (!leaders.length) return [false, `${name} has nobody holding the seat, so there is nobody to give the time to. Seat someone first.`];
  }
  // 3d-2: the Round 1 undo ticked on the unlock: every check runs before anything is written (`_unlock_scope` L101527)
  const r1Preps: R1Prep[] = [];
  const posted = new Set(r1.filter((x) => x));
  if (closed && posted.size) {
    if (!h.r1) throw new Error('Round 1 undo ticked on an unlock with no h.r1 hook wired');
    for (const x of await h.r1.lateUnits(bg, lead)) {
      if (!posted.has(x.unit)) continue;
      const [prep, why] = await h.r1.revertCheck(u, bg, x.unit, remark);
      if (why || !prep) return [false, `Nothing was unlocked. ${why} Untick its undo to unlock alone.`];
      prep.via = leaders.map((L) => L.employee_id || String(L.id)).join(', ');
      r1Preps.push(prep);
    }
  }
  s.begin();
  if (lockedAny) for (const k of units) { await s.unlockPerf(periodId, k); await s.unlockPot(cycleId, bg, k); }
  const ids = await h.unitsPopulation(bg, units);
  if (lockedAny) await h.recordRefreshAxes(periodId, ids.map((p) => p.id), 'calib_unlock_buceo', u.id, ['pm', 'pot']);
  for (const L of leaders) await h.chatSectionMark(L.id, cycleId, 'buceo', lead);
  const given: [LateRow, UnlockLeader, boolean][] = []; const told: [LateRow, UnlockLeader, boolean][] = []; let held = false;
  if (closed) {
    for (const L of leaders) {
      if ((await h.lateHeldRows(L.id, 'pm_buceo', cycleId, lead)).length) { held = true; continue; }
      const { c, why } = await h.lateCheck(L, 'pm_buceo', lead);
      if (why) { s.rollback(); return [false, `${why} Nothing was unlocked.`]; }
      const row = await h.lateInsert(u, L, c, until, reason);
      row.fresh = false; row.part = part;
      given.push([row, L, await h.lateNoteLands(row)]);
    }
  } else {
    const closeAt = parseWhen(h.windowCloseDate('pm_buceo') || h.windowCloseDate('pot_buceo'));
    for (const L of leaders) {
      const row: LateRow = { id: null, cycle_id: cycleId, user_id: L.id, cell: 'pm_buceo', subject_id: L.id, until_at: closeAt === null ? null : lateUtc(closeAt),
        reason: remark ?? '', window_open: true, stage: 'calibration', fresh: false, part };
      told.push([row, L, await h.latePostNote(row, L.full_name ?? '')]);
    }
  }
  // the undo is in the unlock's transaction (a refusal or failure rolls the lot back); the record follows the moves only when nothing was unlocked
  const r1Said: string[] = [];
  try {
    if (h.r1) for (const prep of r1Preps) r1Said.push(await h.r1.revertApply(u as MoveUser & { id: number }, prep));
    if (r1Preps.length && !lockedAny) await h.recordRefreshAxes(periodId, ids.map((p) => p.id), 'calib_unlock_buceo', u.id, ['pm', 'pot']);
  } catch (e) { s.rollback(); throw e; }
  const axes = ([['performance', lockedPm], ['potential', lockedPot]] as const).filter(([, at]) => at).map(([w]) => w).join(' and ') || 'its locks';
  const state = lockedAny ? `unlocked (${axes})` : 'reopened with a late pass (nothing was locked)';
  const untilWords = until ? `; open until ${lateWhen(until.slice(0, 16))} MYT (${daysN} day${daysN === 1 ? '' : 's'}) for ${leaders.map((L) => L.full_name ?? '').join(', ')}` : '';
  await s.base.log({ user_id: u.id, action: 'calibration_unlock_both', detail: withSuperRemark(`BU calibration ${state}: ${name}${untilWords}`, h.superRemarkNow()), target_user_id: null });
  s.commit();
  const sent: [string, string, boolean][] = [];
  for (const [row, L, noted] of [...given, ...told]) sent.push([L.full_name ?? '', await h.lateEmail(row, L), noted]);
  let msg = lockedAny ? `${name} is unlocked, performance and potential together.` : `${name} is reopened.`;
  if (given.length) {
    msg += ` ${given.map(([, L]) => L.full_name ?? '').join(', ')} has until ${lateWhen((until ?? '').slice(0, 16))} MYT to finish it.`;
    if (sent.length) msg += ` ${unlockMailWords(sent)}`;
  } else if (told.length) msg += ` ${unlockMailWords(sent)}`;
  else if (held) msg += ' Their late pass is still open.';
  else msg += ' They can move their people and lock again; what they moved stays.';
  if (r1Said.length) msg += ` ${r1Said.join(' ')}`;
  return [true, msg];
}

