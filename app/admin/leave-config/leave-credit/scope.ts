import type { SessionContext } from '@/db/client';
import { listCompanies } from '@/core/read';
import { getScopeIds } from '@/lib/scope';

/**
 * 939767d3 — the companies this administrator has chosen in the header, for the page and for the actions the browser posts to it.
 * It only narrows: whose credits may be shown at all is decided again by the readers (core/replacement-credit-scope.ts).
 */
export async function replacementCreditCompanies(s: SessionContext): Promise<string[]> {
  const companies = await listCompanies(s);
  const chosen = await getScopeIds(companies.map((c) => c.id));
  return companies.filter((c) => chosen.includes(c.id)).map((c) => c.id);
}
