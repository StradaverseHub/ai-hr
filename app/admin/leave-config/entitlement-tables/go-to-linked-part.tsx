'use client';

/**
 * 69d66f90 / ef42c78b: a link to a part of this page goes there. "Manage in Entitlement tables" names one table's row, and Leave
 * Policy names the carry forward comparison.
 *
 * The page arrives in pieces, so the browser looks for the named part before it is on the page and stays at the top. This
 * stands with the tables and looks once they are here, and again when a link on this page names another part. A change of
 * filter, page or employee leaves the name out of the address (./coverage-address.ts), so it never scrolls.
 *
 * The links that open a drawer (`#new-entitlement-table`, `#select-<table>`, `#employee-coverage`) are ./open-table-from-hash.tsx.
 */
import { useEffect } from 'react';
import { useTablesSearchParams } from './tables-address';

/** Brings a section into view when it is not, and gives it the keyboard. Nothing scrolls when it is on screen already. */
function goToSection(id: string) {
  const section = document.getElementById(id);
  if (!section) return;
  const top = section.getBoundingClientRect().top;
  if (top < 0 || top > window.innerHeight * 0.75) section.scrollIntoView({ block: 'start' });
  section.focus({ preventScroll: true });
}

export function GoToLinkedPart() {
  const params = useTablesSearchParams();
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id.startsWith('table-')) goToSection(id);
  }, [params]);
  return null;
}
