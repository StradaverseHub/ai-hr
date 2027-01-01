'use client';

/**
 * 69d66f90 / ef42c78b: a link to a part of this page goes there. A saved link names Employee Coverage, "Manage in
 * Entitlement tables" names one table's row, and Leave Policy names the carry forward comparison.
 *
 * The page arrives in pieces, so the browser looks for the named part before it is on the page and stays at the top. This
 * stands with the tables and looks once they are here, and again when a link on this page names another part. A change of
 * filter, page or employee leaves the name out of the address (./coverage-address.ts), so it never scrolls.
 *
 * The form (`#new-entitlement-table`) and a selection panel (`#select-<table>`) are brought into view by their own code.
 */
import { useEffect } from 'react';
import { EMPLOYEE_COVERAGE_ID } from '@/lib/leave-configuration-tabs';
import { goToSection } from './coverage-cards';
import { useTablesSearchParams } from './tables-address';

const isPart = (id: string) => id === EMPLOYEE_COVERAGE_ID || id.startsWith('table-');

export function GoToLinkedPart() {
  const params = useTablesSearchParams();
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (isPart(id)) goToSection(id);
  }, [params]);
  return null;
}
