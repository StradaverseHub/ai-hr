'use client';
/**
 * 5bd47b9c stage 1 — which leave type holds unsaved changes, told by the open type's tabs to the workspace around
 * them, so the rail can mark the type with a dot and ask "Leave without saving?" before another type is chosen.
 *
 * Only the selected type's tabs are mounted, so at most one type reports a non-zero count; it reports 0 when it
 * goes away (its edits go with it).
 */
import { createContext, useContext, useEffect } from 'react';

export type LeaveTypeUnsavedReporter = { report: (typeId: string, changed: number) => void };

export const LeaveTypeUnsavedContext = createContext<LeaveTypeUnsavedReporter | null>(null);

/** Report this type's count of unsaved cards (all tabs together) to the workspace, if there is one. */
export function useReportLeaveTypeUnsaved(typeId: string, changed: number): void {
  const reporter = useContext(LeaveTypeUnsavedContext);
  useEffect(() => {
    reporter?.report(typeId, changed);
  }, [reporter, typeId, changed]);
  useEffect(() => () => reporter?.report(typeId, 0), [reporter, typeId]);
}
