'use client';
/**
 * 5bd47b9c stage 1 — the open leave type's unsaved changes, told by its tabs to the screen around them
 * (components/leave-type-unsaved-guard.tsx), which asks "Leave without saving?" before they would be lost.
 *
 * a32e894e revision 4 — the screen holds one leave type, so its cards are one count; it is 0 when they go away (their edits
 * go with them). `ask` is the same question for a control that leaves the screen (Duplicate, which 10581fd1 left on the
 * list alone): it runs `go` at once when nothing is unsaved, else after "Leave without saving". Where no screen is around the
 * control (a row of the list) nothing can be unsaved.
 */
import { createContext, useContext, useEffect } from 'react';

export type LeaveTypeUnsavedReporter = {
  report: (key: string, changed: number) => void;
  ask: (go: () => void) => void;
};

export const LeaveTypeUnsavedContext = createContext<LeaveTypeUnsavedReporter | null>(null);

/** Ask before leaving the leave type's screen (see above). */
export function useAskBeforeLeavingLeaveType(): (go: () => void) => void {
  const guard = useContext(LeaveTypeUnsavedContext);
  return guard ? guard.ask : (go) => go();
}

/** Report a count of unsaved changes to the screen around them, if there is one: this type's cards (all tabs together), or on
 *  Entitlement Table one of its forms, each under a key of its own. */
export function useReportLeaveTypeUnsaved(key: string, changed: number): void {
  const reporter = useContext(LeaveTypeUnsavedContext);
  useEffect(() => {
    reporter?.report(key, changed);
  }, [reporter, key, changed]);
  useEffect(() => () => reporter?.report(key, 0), [reporter, key]);
}
