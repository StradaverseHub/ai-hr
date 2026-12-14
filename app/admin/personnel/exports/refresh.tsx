'use client';

import { RefreshWorkbookList } from '@/app/payroll/transaction-view/workbooks/refresh';

/** Whether an export Prepared exports shows is still being prepared; null when the answer could not be read. */
async function readPreparing(): Promise<boolean | null> {
  try {
    const response = await fetch('/admin/personnel/exports/preparing', { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    return typeof body === 'object' && body !== null && 'preparing' in body && typeof body.preparing === 'boolean' ? body.preparing : null;
  } catch {
    return null;
  }
}

/** The Workbooks list's poll (one small read every few seconds, one re-render when none is left), asking this list. */
export function RefreshPersonnelExports() {
  return <RefreshWorkbookList preparing={readPreparing} />;
}
