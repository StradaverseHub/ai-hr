'use client';

/**
 * ef42c78b: "Edit selection: <table>" on the list of employees who would be in two tables links to `#select-<table>`, which
 * opens that table's selection panel where it stands on the page. The panel stands in the table's form now, one table at a
 * time, so a link to another table opens that table's form first, with the same ending: the panel opens from it.
 */
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export function OpenSelectionFromHash({ tables }: { /** Tables that can be opened in the form. */ tables: readonly string[] }) {
  const router = useRouter();
  useEffect(() => {
    const open = () => {
      const lineageId = window.location.hash.match(/^#select-(.+)$/)?.[1];
      if (!lineageId || !tables.includes(lineageId) || document.getElementById(`select-${lineageId}`)) return;
      const next = new URLSearchParams(window.location.search);
      next.set('editTemplate', lineageId);
      router.replace(`?${next.toString()}#select-${lineageId}`);
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, [router, tables]);
  return null;
}
