/**
 * Is a part open: the pure half. The dates live once, in the cycle's `policy.windows`; `partState` (access-rules)
 * decides open or not; this file words the answer. The dashboard, the admin's screen and `cycle-window-service`
 * all read it from here.
 */
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { partState } from './access-rules';
import type { Opening } from './late-pass-store';
import type { Policy, WindowCell } from './model';

export type HomePartDates = { state: 'before' | 'open' | 'closed'; canAct: boolean; opensOn: string | null; closesOn: string | null;
  openUntil?: string | null; again?: boolean };

/** `not_dated` is only the answer when nobody can be answered for (no cycle, or nobody by that ID). */
export type PartWindowState = 'not_dated' | 'not_open' | 'open' | 'closed';
/** Days are Malaysia days. `openUntil` is set only when a late pass or reopen holds a closed part open. */
export type PartWindow = { state: PartWindowState; canAct: boolean; opensOn: string | null; closesOn: string | null;
  openUntil?: string | null; again?: boolean };

/** The cycle's dates, and whether a part without one stays shut. */
export type CycleDates = Pick<Policy, 'windows' | 'opensByDate'>;

const klDate = (iso: string) => todayInKualaLumpur(new Date(iso));

/** A part's own dates and whether it is open, as the dashboard draws it. */
export function stepDates(policy: CycleDates, cell: WindowCell, now: Date, opening?: Opening): HomePartDates {
  const w = policy.windows[cell];
  const p = partState({ opensAt: w?.opensAt ?? null, closesAt: w?.closesAt ?? null, opensByDate: policy.opensByDate, ...opening }, now);
  const dates = { opensOn: w?.opensAt ? klDate(w.opensAt) : null, closesOn: w?.closesAt ? klDate(w.closesAt) : null };
  const again = opening?.reopenUntil !== undefined;
  // Closed to everyone else but open to them: the card says until when, never why or by whom.
  if (p.state === 'closed' && p.canAct) {
    const ends = [opening?.reopenUntil, opening?.latePassUntil].filter((u): u is string => !!u && Date.parse(u) > now.getTime()).sort();
    const until = opening?.reopenUntil === null ? null : ends.at(-1) ?? null;
    return { ...dates, state: 'open', canAct: true, openUntil: until && klDate(until), again };
  }
  return { ...dates, state: p.state, canAct: p.canAct, ...(again ? { again } : {}) };
}

/** The answer for one part. With no dates it is not open in a cycle that opens by date, and open in any other. */
export function partWindow(policy: CycleDates, cell: WindowCell, now: Date, opening?: Opening): PartWindow {
  const d = stepDates(policy, cell, now, opening);
  const state = d.canAct ? 'open' : d.state === 'before' ? 'not_open' : 'closed';
  return { ...d, state };
}

/** The same answer with the exact times, for a sentence that says the hour. */
export function partTimes(policy: CycleDates, cell: WindowCell | null | undefined, now: Date) {
  const w = cell ? policy.windows[cell] : undefined;
  const opensAt = w?.opensAt ?? null, closesAt = w?.closesAt ?? null;
  return { state: partState({ opensAt, closesAt, opensByDate: policy.opensByDate }, now).state, opensAt, closesAt };
}

export type PartOutside = 'opensBefore' | 'closesAfter' | 'opensAfter' | 'closesBefore';
/** Why a part's stored days sit outside the cycle's period, or null when they do not. The first reason that holds. */
export function partOutside(period: { start: string; end: string }, opensOn: string | null, closesOn: string | null): { why: PartOutside; day: string } | null {
  if (opensOn && opensOn < period.start) return { why: 'opensBefore', day: period.start };
  if (closesOn && closesOn > period.end) return { why: 'closesAfter', day: period.end };
  if (opensOn && opensOn > period.end) return { why: 'opensAfter', day: period.end };
  if (closesOn && closesOn < period.start) return { why: 'closesBefore', day: period.start };
  return null;
}

/** A picked day as the stored instant: a part opens at the start of its day and closes at the end of it, Malaysia time. */
export const dayOpensAt = (day: string) => new Date(`${day}T00:00:00+08:00`).toISOString();
export const dayClosesAt = (day: string) => new Date(`${day}T23:59:59.999+08:00`).toISOString();

export type PartDateRefusal = 'outside_cycle' | 'closes_before_opens';

/** Both days must sit inside the cycle's own period. */
export function partDateRefusal(period: { start: string; end: string }, opensOn: string | null, closesOn: string | null): PartDateRefusal | null {
  if ([opensOn, closesOn].some((d) => d !== null && (d < period.start || d > period.end))) return 'outside_cycle';
  return opensOn && closesOn && closesOn < opensOn ? 'closes_before_opens' : null;
}
