import type { SessionContext } from '@/db/client';
import { adminCompanyContextForPage } from '@/lib/scope';
import { ownTeamsCompanies } from '@/core/teams/own-teams';

/** AI-native rebuild P4-3 — the caller's current company context for own teams (core/teams/own-teams.ts): the admin
 * screen's company picker, or every company a role assignment covers when none is picked (the Teams page is an
 * administrator's screen). A page reuses the frame's cached read; an action reads the caller's companies once. No read at
 * all while the setting lists no company. */
export async function ownTeamsCompanyIds(session: SessionContext): Promise<readonly string[]> {
  if (ownTeamsCompanies().size === 0) return [];
  return (await adminCompanyContextForPage(session)).scopeIds;
}
