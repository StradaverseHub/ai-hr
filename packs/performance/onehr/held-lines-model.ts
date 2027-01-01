/** Held lines: the words and the one rule that sorts them (OneHR `after_import_check`). Pure, so the page and the service share it. */
export type HeldKind = 'kpi' | 'panel' | 'hod';
export type WaitsFor = 'taking_part' | 'group_people' | 'decision';
export type HeldStatus = 'held' | 'loaded' | 'dropped';

export const HELD_KINDS: Readonly<Record<HeldKind, string>> = { kpi: 'KPI lines', panel: '360 raters', hod: 'HOD' };
export const WAITS_FOR: Readonly<Record<WaitsFor, string>> = {
  taking_part: 'They start taking part', group_people: 'Group People correct the file', decision: 'A decision',
};
export const HELD_MAX_LINES = 500;
export const HELD_REASON_MAX = 1000;

/** gone = left. waiting = not taking part yet, or OneHR already has the lines. short = marked loaded, but not all there. */
export type HeldPlace = 'ready' | 'gone' | 'waiting' | 'short' | 'settled';
export type HeldFacts = { status: HeldStatus; lines: number; now: number; left: boolean; takesPart: boolean; loadedThisCycle: boolean };

export function heldPlace(f: HeldFacts): HeldPlace {
  if (f.status === 'dropped') return 'settled';
  if (f.status === 'loaded') return f.loadedThisCycle && !f.left && f.now < f.lines ? 'short' : 'settled';
  if (f.left) return 'gone';
  return f.takesPart && f.now < f.lines ? 'ready' : 'waiting';
}
