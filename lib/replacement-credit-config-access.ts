/**
 * 2af612d5 — WHO MAY CHANGE REPLACEMENT CREDIT CONFIGURATION, AND FOR WHICH COMPANIES, for the page itself and for a screen
 * that offers a link to it. One owner, so a link is never offered to somebody the page would send home, or for a company
 * the page would not open: with another company in the address it opens the first of its list instead.
 *
 * Read-only, and not the control: core/replacement-credit-settings.ts asks for an administrator of the company on every save.
 */
import type { SessionContext } from '@/db/client';
import { adminCompanies } from '@/core/read';
import { isAdmin } from './authz-model';
import { getScopeIds } from './scope';
import { companiesQuery } from './company-filter';
import { REPLACEMENT_REQUEST_SECTION_ID, type ReplacementNoticeReason } from './replacement-availability';

export const REPLACEMENT_CREDIT_CONFIG_PATH = '/admin/leave-config/leave-credit/rules';

/** The companies this administrator manages, inside the company scope of the top bar. Nobody else has any. Both callers ask
 *  first whether Replacement Credit is part of the group's system: without it the page shows a notice and no company. */
export async function replacementCreditConfigCompanies(session: SessionContext): Promise<{ id: string; name: string }[]> {
  if (!isAdmin(session)) return [];
  const managed = await adminCompanies(session);
  const scopeIds = await getScopeIds(managed.map((c) => c.id));
  return managed.filter((c) => scopeIds.includes(c.id));
}

/** Where on the page each cause is put right. A company that does not use Replacement Credit has no sections there, only the
 *  button that starts it. A cause that is not here is not a setting of that page. */
const SETTING_AT: Partial<Record<ReplacementNoticeReason, string>> = {
  not_enabled: '',
  employee_requests_off: `#${REPLACEMENT_REQUEST_SECTION_ID}`,
  not_eligible: `#${REPLACEMENT_REQUEST_SECTION_ID}`,
};

/** The address that opens the setting behind `reason` for `companyId`, or null when this person cannot change it there. */
export async function replacementCreditSettingHref(
  session: SessionContext,
  p: { companyId: string; reason: ReplacementNoticeReason | undefined },
): Promise<string | null> {
  const at = p.reason === undefined ? undefined : SETTING_AT[p.reason];
  if (at === undefined) return null;
  const companies = await replacementCreditConfigCompanies(session);
  if (!companies.some((c) => c.id === p.companyId)) return null;
  return `${REPLACEMENT_CREDIT_CONFIG_PATH}?${companiesQuery([p.companyId], companies.length)}${at}`;
}
