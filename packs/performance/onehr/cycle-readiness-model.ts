/**
 * Is the cycle ready to run, and may it close: the words, order and states of each check. Pure data.
 * A check whose store is not wired in is `not_checked`: it never reads as ready, and it stops a close.
 */
import { adminPageHref, adminPartHome, type AdminPart } from './admin-sections';

export type CheckState = 'done' | 'partial' | 'todo' | 'waiting' | 'not_checked';
export type CheckGroup = 'foundation' | 'feedback' | 'performance' | 'calibration';
export const checkGroupLabels: Record<CheckGroup, string> = {
  foundation: 'Foundation',
  feedback: '360 feedback',
  performance: 'Performance',
  calibration: 'Calibration and talent',
};

export type ReadyCheck = {
  key: string;
  group: CheckGroup;
  label: string;
  why: string;
  state: CheckState;
  detail: string;
  /** How many people or records are still outstanding; null when not checked or not counted that way. */
  outstanding: number | null;
  href: string | null;
  /** Employment ids behind the outstanding count, where it counts people. */
  people: string[];
};

export type CloseBlocker = {
  kind: string;
  label: string;
  /** null = not checked. */
  count: number | null;
  unit: string;
  href: string | null;
  linkLabel: string;
  people: string[];
};

export type CloseBlockers = { blocking: CloseBlocker[]; info: CloseBlocker[] };

export const NOT_CHECKED = 'not checked';

export function readyState(done: number, total: number): CheckState {
  if (total === 0) return 'todo';
  if (done >= total) return 'done';
  return done ? 'partial' : 'todo';
}

type Base = Pick<ReadyCheck, 'key' | 'group' | 'label' | 'why' | 'href'>;

/** A counted step: "n of total"; `waits` marks work that sits with other people. */
export function step(base: Base, done: number, total: number, unit: string, opts: { waits?: boolean; people?: string[] } = {}): ReadyCheck {
  let state = readyState(done, total);
  if (opts.waits && state !== 'done' && total) state = 'waiting';
  return {
    ...base,
    state,
    detail: total ? `${done} of ${total}${unit}` : 'nothing yet',
    outstanding: total ? Math.max(0, total - done) : null,
    people: opts.people ?? [],
  };
}

/** A presence step: there is something, or there is not. */
export function has(base: Base, count: number, unit: string, name?: string): ReadyCheck {
  return { ...base, state: count ? 'done' : 'todo', detail: count ? name ?? `${count}${unit}` : 'nothing yet', outstanding: null, people: [] };
}

export function notChecked(base: Base): ReadyCheck {
  return { ...base, state: 'not_checked', detail: NOT_CHECKED, outstanding: null, people: [] };
}

export function partHref(cycleId: string, part: AdminPart): string | null {
  const home = adminPartHome(part);
  return home ? adminPageHref(cycleId, home.section, home.tab, home.page) : null;
}

/** Ready only when every check is done. */
export const cycleReady = (checks: ReadyCheck[]) => checks.length > 0 && checks.every((c) => c.state === 'done');

/**
 * The one sentence both the close button and the server refusal use; '' when nothing blocks.
 * Each kind is said once.
 */
export function closeRefusal(blocking: CloseBlocker[]): string {
  const once = [...new Map(blocking.map((b) => [b.kind, b])).values()];
  if (!once.length) return '';
  return `Finish these first: ${once.map((b) => `${b.label} (${b.count === null ? NOT_CHECKED : `${b.count} ${b.unit}`})`).join('; ')}.`;
}

export const closeRefusalFor = (cycleName: string, refusal: string) => `${cycleName} can't close yet. ${refusal}`;
export const CLOSE_SUPER_REFUSAL = 'Only the super admin can close a cycle.';
