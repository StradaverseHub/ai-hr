// Year-End slice 5c-2(c): which cycle a page is about, and the minimum rating count (OneHR app.py @ f17ddf0: `active_cycle`, `last_closed_cycle`,
// `viewed_cycle`, `_config_cycle`, `default_min_valid`, `effective_min_valid`, `min_valid`). Pure: the caller loads the whole cycles table (a few
// rows a year). The minimum belongs to the VIEWED cycle for an admin, not to the period being released.
import { pyInt } from './midyear-checkin-model';

export interface CycleRec { id: number; is_active: number | null; min_valid: number | null; closed_at: string | null; archived_at: string | null }

/** `MIN_VALID_SUBMISSIONS`. */
export const MIN_VALID_SUBMISSIONS = 4;

/** `WHERE is_active=1 ORDER BY id LIMIT 1`. */
export function activeCycle<C extends CycleRec>(cycles: readonly C[]): C | null {
  return [...cycles].filter((c) => c.is_active === 1).sort((a, b) => a.id - b.id)[0] ?? null;
}

/** `WHERE is_active=0 ORDER BY COALESCE(closed_at, archived_at, '') DESC, id DESC LIMIT 1` (binary text order). */
export function lastClosedCycle<C extends CycleRec>(cycles: readonly C[]): C | null {
  const key = (c: C): string => c.closed_at ?? c.archived_at ?? '';
  return [...cycles].filter((c) => c.is_active === 0).sort((a, b) => (key(a) < key(b) ? 1 : key(a) > key(b) ? -1 : b.id - a.id))[0] ?? null;
}

/** `viewed_cycle`: the session's cycle when it names a real one, else the active one, else the most recently closed. */
export function viewedCycle<C extends CycleRec>(cycles: readonly C[], sessionCycleId: number | null): C | null {
  const chosen = sessionCycleId ? cycles.find((c) => c.id === sessionCycleId) : undefined;
  return chosen ?? activeCycle(cycles) ?? lastClosedCycle(cycles);
}

/** `_config_cycle`: an admin reads the cycle they are viewing; anyone else, or no user, the active one. */
export function configCycle<C extends CycleRec>(cycles: readonly C[], user: { role?: string | null } | null, sessionCycleId: number | null): C | null {
  return user?.role === 'admin' ? viewedCycle(cycles, sessionCycleId) : activeCycle(cycles);
}

/** `default_min_valid`: the `min_valid` setting through Python's `int()`, else the constant (blank, missing or unreadable). */
export function defaultMinValid(setting: string | null): number {
  if (!setting) return MIN_VALID_SUBMISSIONS;
  try { return pyInt(setting); } catch { return MIN_VALID_SUBMISSIONS; }
}

/** `effective_min_valid` of a cycle: its own minimum when truthy (not null, not 0), else the default. */
export function effectiveMinValid(cycle: CycleRec | null, setting: string | null): number {
  return cycle?.min_valid ? cycle.min_valid : defaultMinValid(setting);
}

/** `min_valid()`. */
export function minValid(cycles: readonly CycleRec[], user: { role?: string | null } | null, sessionCycleId: number | null, setting: string | null): number {
  return effectiveMinValid(configCycle(cycles, user, sessionCycleId), setting);
}
