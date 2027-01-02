'use client';
/**
 * 5bd47b9c stage 1 — the open leave type's unsaved changes, told by its steps to the screen around them
 * (components/leave-type-unsaved-guard.tsx), which asks before they would be lost.
 *
 * a32e894e revision 4 — the screen holds one leave type, so its cards are one count; it is 0 when they go away (their edits
 * go with them). `ask` is the same question for a control that leaves the screen (Duplicate, which 10581fd1 left on the
 * list alone): it runs `go` at once when nothing is unsaved, else after "Leave without saving". Where no screen is around the
 * control (a row of the list) nothing can be unsaved.
 *
 * 10581fd1 — the steps are one screen with one Save, so the question offers that Save (`useLeaveTypeSave`). Two parts report under a
 * name of their own, because a move INSIDE the screen can close them: the entitlement table open for editing, and the draft of a new
 * table, which no Save writes. 45febbb2: both stand in the drawer of the Entitlement Table step, and closing it is such a move.
 */
import { createContext, useContext, useEffect } from 'react';

/** Saves every changed card. True when nothing is unsaved any more; false when the Save was refused or HR stopped it. */
export type SaveLeaveType = () => Promise<boolean>;

export type LeaveTypeUnsavedReporter = {
  report: (key: string, changed: number) => void;
  /** Lets the screen ask for the count at this moment, until the returned function is called. */
  countsNow: (key: string, count: () => number) => () => void;
  ask: (go: () => void) => void;
  /** 10581fd1 — the same before a move by the program to an address of this screen, when that would lose something. Whether it went. */
  askFor: (href: string, go: () => void) => boolean;
  /** 10581fd1 — the leave type's one Save and the names of the steps it would save, for the question. */
  savesWith: (save: SaveLeaveType | null, steps: string) => void;
  /** Whether something is unsaved now: under this key, or anywhere. */
  holds: (key?: string) => boolean;
};

/** The table open for editing on the Entitlement Table step, and the draft of a new one (`report`'s keys). */
export const OPEN_TABLE = 'open-table';
export const NEW_TABLE_DRAFT = 'new-table';

export const LeaveTypeUnsavedContext = createContext<LeaveTypeUnsavedReporter | null>(null);

/** Ask before leaving the leave type's screen (see above). */
export function useAskBeforeLeavingLeaveType(): (go: () => void) => void {
  const guard = useContext(LeaveTypeUnsavedContext);
  return guard ? guard.ask : (go) => go();
}

/** 10581fd1 — ask before the program itself moves to `href`, if that closes something unsaved. True: it did not, and `go` has run. */
export function useAskBeforeGoingTo(): (href: string, go: () => void) => boolean {
  return useContext(LeaveTypeUnsavedContext)?.askFor ?? justGo;
}
const justGo = (_href: string, go: () => void) => {
  go();
  return true;
};

const NOTHING = () => false;
/** Whether something on the leave type's screen is unsaved at the moment it is asked: under this key, or anywhere. */
export const useLeaveTypeHolds = (): ((key?: string) => boolean) => useContext(LeaveTypeUnsavedContext)?.holds ?? NOTHING;
/** Whether a leave type's screen is around this, and so asks before what is reported to it would be lost. */
export const useInLeaveTypeGuard = () => useContext(LeaveTypeUnsavedContext) !== null;

/**
 * Report a count of unsaved changes to the screen around them, if there is one: this type's cards (all steps together), or one of
 * the two parts above.
 *
 * `changed` arrives with the drawing after the change, and on a busy page HR's Back can be there first. `count` answers at once, and
 * the screen asks it too before it lets anything go. It can only add a question: it need not know everything `changed` counts.
 */
export function useReportLeaveTypeUnsaved(key: string, changed: number, count?: () => number): void {
  const reporter = useContext(LeaveTypeUnsavedContext);
  useEffect(() => {
    reporter?.report(key, changed);
  }, [reporter, key, changed]);
  useEffect(() => () => reporter?.report(key, 0), [reporter, key]);
  useEffect(() => (count ? reporter?.countsNow(key, count) : undefined), [reporter, key, count]);
}

/** Offer the leave type's one Save to that question, with the steps that are not saved yet. */
export function useLeaveTypeSave(save: SaveLeaveType, steps: string): void {
  const reporter = useContext(LeaveTypeUnsavedContext);
  useEffect(() => {
    reporter?.savesWith(save, steps);
  }, [reporter, save, steps]);
  useEffect(() => () => reporter?.savesWith(null, ''), [reporter]);
}
