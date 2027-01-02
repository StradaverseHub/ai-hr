'use client';
/**
 * 10581fd1 — THE ADDRESS AS THE ENTITLEMENT TABLE STEP READS IT. The filter, the page and the open panel of its employee list are in the
 * address. The steps of a leave type are one screen now, and while another step is shown the address is that step's: this one then keeps
 * the parameters it had, so its list is not read again, and closes the panels that would stand over the other step.
 */
import { createContext, useContext, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { ACTION_FEEDBACK_PARAMS } from '@/lib/action-navigation';
import { EDIT_TABLE_PARAM, leaveTypeStepOfAddress, NEW_TABLE_PARAM } from '@/lib/leave-configuration-tabs';
import { COVERAGE_CLOSED, addressWith } from './coverage-address';

const HeldParams = createContext<URLSearchParams | null>(null);

/** `held`: the step's own parameters while another step is shown; null while this one is. */
export function TablesAddress({ held, children }: { held: URLSearchParams | null; children: ReactNode }) {
  return <HeldParams.Provider value={held}>{children}</HeldParams.Provider>;
}

export function useTablesSearchParams(): Pick<URLSearchParams, 'get' | 'getAll' | 'toString'> {
  const live = useSearchParams();
  return useContext(HeldParams) ?? live;
}

/** What stands over the page (a table, the list of employees, an answer for one of them) closes when another step is shown, and a
 *  message was said once: none of it is kept. */
const NOT_KEPT = [EDIT_TABLE_PARAM, NEW_TABLE_PARAM, 'employee', 'lookup', 'asOf', ...ACTION_FEEDBACK_PARAMS] as const;
/** The parameters to keep for the step, and to come back to. */
export function keptTablesParams(params: Pick<URLSearchParams, 'toString'>): string {
  const kept = new URLSearchParams(params.toString());
  // `table` belongs to the list of employees while that is open, and marks a table on the step otherwise.
  const closed = kept.get('coverage') === '1' ? Object.keys(COVERAGE_CLOSED) : [];
  for (const name of [...NOT_KEPT, ...closed]) kept.delete(name);
  return kept.toString();
}

/** Changes the address of this step or page. A change that comes late (a search typed a moment before another step was opened) is
 *  dropped: the address is not this step's any more. */
export function writeTablesAddress(change: Parameters<typeof addressWith>[1], how: 'pushState' | 'replaceState' = 'pushState') {
  const at = leaveTypeStepOfAddress(window.location);
  if (at && at.view !== 'tables') return;
  window.history[how](null, '', addressWith(new URLSearchParams(window.location.search), change));
}
