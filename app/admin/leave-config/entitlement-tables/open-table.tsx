'use client';

/**
 * 45febbb2 — A LINK THAT OPENS THE DRAWER of the Entitlement Table step (./table-drawer.tsx): on one table, or on a new one. A plain
 * click changes the address alone, which reads nothing from the server, so the list stays where it is behind the drawer and Back closes
 * it again. While another change of the leave type is not saved, HR is asked to save that first (D5), since the drawer has the same
 * Save. Opened in another tab, it is an address like any other.
 */
import type { ComponentProps } from 'react';
import { EDIT_TABLE_PARAM, editEntitlementTableHref, NEW_TABLE, NEW_TABLE_PARAM, newEntitlementTableHref } from '@/lib/leave-configuration-tabs';
import { useSaveFirst } from '../types/tab-save';
import { writeTablesAddress } from './tables-address';

/** Marks such a link, with what it opens: where the focus goes when a drawer opened by its address closes. */
export const OPENS_TABLE_ATTR = 'data-opens-table';

export function OpenTable({ leaveTypeId, table, ...rest }: {
  leaveTypeId: string;
  /** The table's lineage, or `NEW_TABLE`. */
  table: string;
} & Omit<ComponentProps<'a'>, 'href' | 'onClick'>) {
  const saveFirst = useSaveFirst();
  const isNew = table === NEW_TABLE;
  return (
    <a
      {...rest}
      {...{ [OPENS_TABLE_ATTR]: table }}
      href={isNew ? newEntitlementTableHref(leaveTypeId) : editEntitlementTableHref(leaveTypeId, table)}
      onClick={(event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (!saveFirst()) writeTablesAddress({ [EDIT_TABLE_PARAM]: isNew ? null : table, [NEW_TABLE_PARAM]: isNew ? '1' : null });
      }}
    />
  );
}
