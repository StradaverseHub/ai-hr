'use client';

/**
 * ef42c78b: "Edit selection: <table>" on the list of employees who would be in two tables links to `#select-<table>`, which
 * opens that table's selection panel where it stands on the page. The panel stands in the table's form now, one table at a
 * time, so a link to another table opens that table's form first, with the same ending: the panel opens from it. 10581fd1: the
 * step stays on the page while another step is shown, so a link from there is noticed by the address it brings; and a table open with
 * unsaved changes, or the draft of a new one, is asked about before another table takes its place.
 */
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAskBeforeGoingTo } from '@/components/leave-type-unsaved';
import { useTablesSearchParams } from './tables-address';

export function OpenSelectionFromHash({ tables }: { /** Tables that can be opened in the form. */ tables: readonly string[] }) {
  const router = useRouter();
  const params = useTablesSearchParams();
  const askFirst = useAskBeforeGoingTo();
  useEffect(() => {
    const open = () => {
      const lineageId = window.location.hash.match(/^#select-(.+)$/)?.[1];
      if (!lineageId || !tables.includes(lineageId) || document.getElementById(`select-${lineageId}`)) return;
      const next = new URLSearchParams(window.location.search);
      next.set('editTemplate', lineageId);
      const href = `?${next.toString()}#select-${lineageId}`;
      // Asked first, the address names no panel until HR has answered: after Stay the same link asks again.
      if (!askFirst(href, () => router.replace(href))) history.replaceState(null, '', window.location.pathname + window.location.search);
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, [router, tables, params, askFirst]);
  return null;
}
