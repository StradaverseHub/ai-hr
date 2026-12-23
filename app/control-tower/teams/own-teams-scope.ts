import type { SessionContext } from '@/db/client';
import { adminCompanyContextForPage, companyContextForPage } from '@/lib/scope';
import { ownTeamsCompanies, ownTeamsOn } from '@/core/teams/own-teams';

/** AI-native rebuild P4-3 — the caller's current company context for own teams (core/teams/own-teams.ts): the admin
 * screen's company picker, or every company a role assignment covers when none is picked (the Teams page is an
 * administrator's screen). A page reuses the frame's cached read; an action reads the caller's companies once. No read at
 * all while the setting lists no company. */
export async function ownTeamsCompanyIds(session: SessionContext): Promise<readonly string[]> {
  if (ownTeamsCompanies().size === 0) return [];
  return (await adminCompanyContextForPage(session)).scopeIds;
}

/** AI-native P4-4 — the company Run on a saved ask asks in, or null: the floating chat's company
 * (app/assistant/conversation-scope.ts: the first of the caller's company context by id), when AIHR_OWN_TEAMS_COMPANIES
 * lists it and the Ask path covers it (app/assistant/turn-stream.ts savedAskCompany: AIHR_ASK_EVERY_PAGE_COMPANIES lists it
 * and ask_page_turn_v1 is approved). From the frame's cached read, the one ownTeamsCompanyIds derives from, so a page reads
 * nothing more. No read at all while either setting lists no company. */
export async function savedAskRunCompany(session: SessionContext): Promise<string | null> {
  if (ownTeamsCompanies().size === 0) return null;
  const { savedAskCompany } = await import('@/app/assistant/turn-stream');
  return savedAskCompany(async () => {
    const companyId = [...(await companyContextForPage(session)).scopeIds].sort()[0];
    return companyId !== undefined && ownTeamsOn([companyId]) ? companyId : null;
  });
}
