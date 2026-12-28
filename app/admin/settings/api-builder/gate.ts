import 'server-only';
import { redirect } from 'next/navigation';
import type { SessionContext } from '@/db/client';
import { ApiBuilderError } from '@/core/api-builder/access';
import { apiBuilderPageContext } from '@/core/api-builder/screens';

/**
 * Board 4972accf — the API Builder pages' guard: a signed-in person who holds "View API actions" in at least one
 * company (System and HR Administrators from installation, board 55958aa0; others through Security Center > Roles).
 * Anyone else is sent home, as the Support Desk
 * does. Each page calls scopedSession() itself (the route guard the function-access scan reads). Never a grant: every read is filtered by the tables' row security and every write checks again.
 */
export async function apiBuilderGate(s: SessionContext) {
  try {
    return await apiBuilderPageContext(s);
  } catch (error) {
    if (error instanceof ApiBuilderError && error.code === 'forbidden') redirect('/');
    throw error;
  }
}
