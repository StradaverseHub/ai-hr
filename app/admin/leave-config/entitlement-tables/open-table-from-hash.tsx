'use client';

/**
 * ef42c78b, 45febbb2: LINKS THAT NAMED A PLACE ON THE ENTITLEMENT TABLE STEP OPEN A DRAWER NOW (./table-drawer.tsx).
 * `#select-<table>` ("Edit selection: <table>" on a list of employees in two tables, a saved link) opens it on that table, which then
 * goes to its employees; `#new-entitlement-table` was the place of the form, for a new table or for the one the address names; and
 * `#employee-coverage` was the list of employees under the tables (./coverage-section.tsx).
 *
 * The address is completed in its place, so Back leads where it led. 10581fd1: the step stays on the page while another step is shown,
 * so a link from there is noticed by the address it brings; and a table open with unsaved changes, or the draft of a new one, is asked
 * about before another table takes its place.
 */
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAskBeforeGoingTo } from '@/components/leave-type-unsaved';
import { EDIT_TABLE_PARAM, EMPLOYEE_COVERAGE_ID, entitlementSelectionHref, leaveTypeStepOfAddress, NEW_TABLE_PARAM, openTableOf } from '@/lib/leave-configuration-tabs';
import { addressWith } from './coverage-address';
import { useTablesSearchParams } from './tables-address';

/** Where the form of a table stood. */
const FORM_HASH = '#new-entitlement-table';
/** Where the list of employees stood. */
const COVERAGE_HASH = `#${EMPLOYEE_COVERAGE_ID}`;
/** The table whose employees an address names, or undefined. */
const selectedIn = (hash: string) => hash.match(/^#select-(.+)$/)?.[1];

export function OpenTableFromHash({ tables, canCreate }: {
  /** Tables that can be opened. */
  tables: readonly string[];
  /** Its days come from its tables, so one can be made and employees are covered by them. */
  canCreate: boolean;
}) {
  const params = useTablesSearchParams();
  const askFirst = useAskBeforeGoingTo();
  useEffect(() => {
    const open = () => {
      if (leaveTypeStepOfAddress(window.location)?.view !== 'tables') return;
      const { hash, search, pathname } = window.location;
      const now = new URLSearchParams(search);
      const isOpen = openTableOf(now);
      if (hash === FORM_HASH) {
        window.history.replaceState(null, '', isOpen || !canCreate ? pathname + search : addressWith(now, { [NEW_TABLE_PARAM]: '1' }));
        return;
      }
      if (hash === COVERAGE_HASH) {
        window.history.replaceState(null, '', isOpen || !canCreate ? pathname + search : addressWith(now, { coverage: '1' }));
        return;
      }
      const lineageId = selectedIn(hash);
      if (!lineageId || lineageId === isOpen || !tables.includes(lineageId)) return;
      const href = addressWith(now, { [EDIT_TABLE_PARAM]: lineageId, [NEW_TABLE_PARAM]: null }) + hash;
      // Asked first, the address names no employees until HR has answered: after Stay the same link asks again.
      if (!askFirst(href, () => window.history.replaceState(null, '', href))) window.history.replaceState(null, '', pathname + search);
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, [tables, canCreate, params, askFirst]);
  return null;
}

/** On the page of every leave type's tables, a saved link to a table's employees opens them on its leave type's own step. */
export function ForwardSelection({ leaveTypeOf }: { /** The leave type of each table that can be opened, by table. */ leaveTypeOf: Readonly<Record<string, string>> }) {
  const router = useRouter();
  useEffect(() => {
    const open = () => {
      const lineageId = selectedIn(window.location.hash);
      if (lineageId && leaveTypeOf[lineageId]) router.replace(entitlementSelectionHref(leaveTypeOf[lineageId], lineageId));
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, [router, leaveTypeOf]);
  return null;
}
