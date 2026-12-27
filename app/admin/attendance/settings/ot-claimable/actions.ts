'use server';

/**
 * Board b0cdd1da — the server actions of OT Claimable Condition.
 *
 * NOTHING IS DECIDED HERE. packs/attendance/overtime-claim-templates.ts asks for an HR administrator who manages every company of the
 * template, on every call, and row security asks again; `requireAdmin` is this surface's own guard.
 *
 * EACH ANSWERS WITH A VALUE and revalidates nothing. A refusal keeps what HR typed; after a change the page draws itself again inside
 * its frame.
 */
import { getTranslations } from 'next-intl/server';
import type { SelectionFilterField } from '@/components/employee-selection-drawer';
import { requireAdmin } from '@/lib/authz';
import type { OvertimeClaimField, OvertimeClaimTemplateInput } from '@/lib/overtime-claim';
import { publicErrorMessage } from '@/lib/public-error';
import {
  OvertimeClaimTemplateError, checkOvertimeClaimMatches, deleteOvertimeClaimTemplate, moveOvertimeClaimTemplate, saveOvertimeClaimTemplate, searchOvertimeClaimEmployees,
  setOvertimeClaimTemplateActive, type OvertimeClaimCheck,
} from '@/packs/attendance/service';
import type { SelectionSearchResult } from '@/packs/leave/service';
import { overtimeClaimFilterFields } from './filter-fields';

type Refused = { ok: false; error: string; field?: OvertimeClaimField };
type Answer<T> = { ok: true; value: T } | Refused;

async function answer<T>(work: () => Promise<T>): Promise<Answer<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    if (!(error instanceof OvertimeClaimTemplateError)) return { ok: false, error: publicErrorMessage(error) };
    const t = await getTranslations('overtimeClaim.errors');
    const { code, field } = error;
    return { ok: false, error: code === 'invalid' && field ? t(`invalid.${field}`) : t(code === 'invalid' ? 'stale' : code), ...(field ? { field } : {}) };
  }
}
type Change = { id: string; versionId: string };
const changeOf = (p: Change): Change => ({ id: String(p?.id ?? ''), versionId: String(p?.versionId ?? '') });

export async function saveOvertimeClaimTemplateAction(p: { template: (Change & { active: boolean }) | null; input: OvertimeClaimTemplateInput }): Promise<Answer<{ version: number; newVersion: boolean }>> {
  const s = await requireAdmin();
  return answer(async () => {
    const { version, newVersion } = await saveOvertimeClaimTemplate(s, { template: p?.template ? { ...changeOf(p.template), active: p.template.active === true } : null, input: p?.input });
    return { version, newVersion };
  });
}
export async function setOvertimeClaimTemplateActiveAction(p: Change & { active: boolean }): Promise<Answer<null>> {
  const s = await requireAdmin();
  return answer(async () => { await setOvertimeClaimTemplateActive(s, { ...changeOf(p), active: p?.active === true }); return null; });
}
export async function deleteOvertimeClaimTemplateAction(p: Change): Promise<Answer<null>> {
  const s = await requireAdmin();
  return answer(async () => { await deleteOvertimeClaimTemplate(s, changeOf(p)); return null; });
}
export async function moveOvertimeClaimTemplateAction(p: { id: string; neighbourId: string; up: boolean }): Promise<Answer<null>> {
  const s = await requireAdmin();
  return answer(async () => { await moveOvertimeClaimTemplate(s, { id: String(p?.id ?? ''), neighbourId: String(p?.neighbourId ?? ''), up: p?.up === true }); return null; });
}
/** "Check matches": counts for what is on the form, saved or not. */
export async function checkOvertimeClaimMatchesAction(input: OvertimeClaimTemplateInput): Promise<Answer<OvertimeClaimCheck>> {
  const s = await requireAdmin();
  return answer(() => checkOvertimeClaimMatches(s, input));
}
/** The choices of the Select Eligible Employees panel, read when it opens: they follow the companies on the form. */
export async function overtimeClaimFilterFieldsAction(p: { allCompanies: boolean; companyIds: string[] }): Promise<Answer<SelectionFilterField[]>> {
  const s = await requireAdmin();
  return answer(() => overtimeClaimFilterFields(s, p?.allCompanies === true ? null : (Array.isArray(p?.companyIds) ? p.companyIds : []).map(String)));
}
export async function searchOvertimeClaimEmployeesAction(p: { allCompanies: boolean; companyIds: string[]; filter: { search?: unknown; criteria?: unknown }; after?: unknown }): Promise<Answer<SelectionSearchResult>> {
  const s = await requireAdmin();
  return answer(() => searchOvertimeClaimEmployees(s, { allCompanies: p?.allCompanies === true, companyIds: p?.companyIds ?? [], filter: p?.filter ?? {}, after: p?.after }));
}
