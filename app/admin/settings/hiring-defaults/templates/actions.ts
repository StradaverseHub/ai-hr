'use server';

/**
 * Board 85115f2d: Hiring Default Templates, the server actions.
 *
 * Every action answers with a value and never redirects, so the app frame is not drawn again (lib/action-navigation.ts)
 * and a refusal is shown beside what was typed. They take typed arguments, as the draft's own actions do, because the form
 * is the draft's form. Nothing here is trusted: core/hiring-templates.ts checks the switch, the administrator, the company
 * and every value again.
 */
import { getTranslations } from 'next-intl/server';
import type { DraftFormCatalogs } from '@/app/admin/personnel/new/wizard';
import {
  createHiringTemplate,
  deleteHiringTemplate,
  hiringTemplateOwners,
  HIRING_TEMPLATES_SETTING,
  HiringTemplateError,
  setHiringTemplateActive,
  updateHiringTemplate,
  type HiringTemplateProblem,
} from '@/core/hiring-templates';
import { setTenantSetting, TenantSettingError } from '@/core/tenant-settings';
import { WorkforceAccessError } from '@/core/workforce-access';
import type { DraftTabKey, EmployeeDraftData } from '@/lib/employee-draft-schema';
import { requireAdmin } from '@/lib/authz';
import { publicUnexpectedErrorMessage } from '@/lib/public-error';
import { scopedAdmin } from '@/lib/scope';
import { hiringTemplateCatalogs } from './catalogs';

export type HiringTemplateActionResult = { ok: true } | { ok: false; message: string };
export type SaveHiringTemplateResult = { ok: true } | {
  ok: false;
  /** What was refused, or null for a failure nobody can put right on the form. */
  problem: HiringTemplateProblem | null;
  message: string;
  /** The fields the refusal is about: never their values. */
  issues: { tab: DraftTabKey; field: string }[];
  unavailable: string[];
};
export type HiringTemplateCatalogsResult = { ok: true; catalogs: DraftFormCatalogs } | { ok: false; message: string };

async function refusalText(e: unknown): Promise<string> {
  const t = await getTranslations('hiringDefaults.templates');
  if (e instanceof HiringTemplateError) return t(`problem.${e.problem}`);
  if (e instanceof TenantSettingError && e.reason === 'not_group_admin') return t('switchGroupOnly');
  if (e instanceof WorkforceAccessError) return t('noCompanyAccess');
  return publicUnexpectedErrorMessage(e, 'hiring template');
}

/** Turn the function on or off for the whole system. Saved templates are kept either way. */
export async function setHiringTemplatesEnabledAction(on: boolean): Promise<HiringTemplateActionResult> {
  const s = await requireAdmin();
  try {
    await setTenantSetting(s, { key: HIRING_TEMPLATES_SETTING, value: on === true });
    return { ok: true };
  } catch (e) {
    return { ok: false, message: await refusalText(e) };
  }
}

/** Create a template (`id` null), or save the whole form over the version it was opened with. */
export async function saveHiringTemplateAction(p: { id: string | null; version: number; name: string; companyId: string | null; data: EmployeeDraftData }): Promise<SaveHiringTemplateResult> {
  const s = await requireAdmin();
  try {
    if (p.id === null) await createHiringTemplate(s, { name: p.name, companyId: p.companyId, data: p.data });
    else await updateHiringTemplate(s, { id: p.id, version: p.version, name: p.name, data: p.data });
    return { ok: true };
  } catch (e) {
    const known = e instanceof HiringTemplateError ? e : null;
    return { ok: false, problem: known?.problem ?? null, message: await refusalText(e), issues: [...(known?.issues ?? [])], unavailable: [...(known?.unavailable ?? [])] };
  }
}

export async function setHiringTemplateActiveAction(p: { id: string; active: boolean }): Promise<HiringTemplateActionResult> {
  const s = await requireAdmin();
  try {
    await setHiringTemplateActive(s, { id: p.id, active: p.active === true });
    return { ok: true };
  } catch (e) {
    return { ok: false, message: await refusalText(e) };
  }
}

export async function deleteHiringTemplateAction(p: { id: string }): Promise<HiringTemplateActionResult> {
  const s = await requireAdmin();
  try {
    await deleteHiringTemplate(s, { id: p.id });
    return { ok: true };
  } catch (e) {
    return { ok: false, message: await refusalText(e) };
  }
}

/** The choices of another company, when "For" is changed on the Create page. Only for a company this administrator may
 *  write templates for; the all-companies form has the System Labels alone. */
export async function hiringTemplateCatalogsAction(companyId: string | null): Promise<HiringTemplateCatalogsResult> {
  const { s, scopeIds } = await scopedAdmin();
  try {
    const owners = await hiringTemplateOwners(s);
    if (companyId === null ? !owners.allCompanies : !owners.companyIds.includes(companyId)) {
      throw new HiringTemplateError(companyId === null ? 'group_admin_required' : 'other_company');
    }
    return { ok: true, catalogs: await hiringTemplateCatalogs(s, companyId, scopeIds) };
  } catch (e) {
    return { ok: false, message: await refusalText(e) };
  }
}
