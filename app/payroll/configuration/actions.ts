'use server';

import { publicErrorMessage } from '@/lib/public-error';
import { getTranslations } from 'next-intl/server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getSession } from '@/lib/session';
import { packFor } from '@/localization/registry';
import { PCB_TAX_YEAR_MISMATCH, StatutoryRulesetInvalidError } from '@/localization/my/statutory-config';
import { STATUTORY_BODIES, type StatutoryBody, type StatutoryRuleset } from '@/localization/my/statutory-tables';
import { CompanyEpfRoundingError } from '@/localization/my/company-statutory';
import { parseEpfRateRounding } from '@/localization/my/epf-rounding';
import { requestsClientNavigation, type ActionNavigation } from '@/lib/action-navigation';
import { isAdmin } from '@/lib/authz-model';

const BASE = '/payroll/configuration';

/** What a refused save tells the administrator, in their language where the refusal is a code. */
async function refusal(e: unknown): Promise<string> {
  if (!(e instanceof StatutoryRulesetInvalidError)) return publicErrorMessage(e);
  const t = await getTranslations('payroll.config');
  if (e.problems.includes('pcb_child_relief_configuration_invalid')) return t('childQualificationInvalid');
  if (e.problems.includes(PCB_TAX_YEAR_MISMATCH)) return t('pcbYearMismatch');
  return e.problems.join('; ');
}

/** Publish a new effective-dated statutory version (admin; RLS enforces the write). */
export async function saveStatutoryAction(formData: FormData) {
  const s = await getSession();
  const pack = packFor('MY');
  if (!pack) redirect(`${BASE}?error=${encodeURIComponent('No localization pack for MY.')}`);

  // Optional same-origin return path (31646c85 — per-body sub-menu redesign): the advanced band-table
  // editor now launches from each body tab (/payroll/configuration/{epf,socso,eis,pcb}), so a publish
  // should return to the tab it was launched from, not always the index. Same allow-list regex as
  // setStatutoryComponentAction so it can't be turned into an open redirect. Defaults to BASE.
  const returnToRaw = String(formData.get('returnTo') ?? '').trim();
  const returnTo = /^\/[A-Za-z0-9/_-]*$/.test(returnToRaw) ? returnToRaw : BASE;

  // 07fa93d7 — the PCB editor belongs to one tax year: come back to that year, saved or refused.
  const taxYear = String(formData.get('taxYear') ?? '');
  const inYear = /^\d{4}$/.test(taxYear) ? `year=${taxYear}&` : '';
  // The bodies the form showed. Without the field every body counts as shown, which is the strict reading.
  const listed = formData.has('sections') ? String(formData.get('sections')).split(',') : null;
  const sections = listed ? STATUTORY_BODIES.filter((body) => listed.includes(body)) : undefined;

  const version = String(formData.get('version') ?? '').trim();
  const effectiveFrom = String(formData.get('effectiveFrom') ?? '');
  const notes = String(formData.get('notes') ?? '').trim() || null;

  let data: StatutoryRuleset;
  try {
    data = JSON.parse(String(formData.get('data') ?? '')) as StatutoryRuleset;
  } catch {
    redirect(`${returnTo}?${inYear}edit=1&error=${encodeURIComponent('Malformed configuration payload.')}`);
  }

  try {
    await pack!.statutoryConfig.save(s, { version, effectiveFrom, data, notes, sections });
  } catch (e) {
    redirect(`${returnTo}?${inYear}edit=1&error=${encodeURIComponent(await refusal(e))}`);
  }
  // Revalidate both the return tab AND the index (the overview banner/history/versions grid reflect the
  // new whole-ruleset version regardless of which tab published it).
  revalidatePath(returnTo);
  if (returnTo !== BASE) revalidatePath(BASE);
  redirect(`${returnTo}?${inYear}toast=${encodeURIComponent('Statutory version published')}`);
}

/**
 * Publish an effective-dated override for ONE statutory body (ADR-0037, #6). The scalar form covers EPF
 * rates / OT ceiling / HRDF rates; for EPF the scalars merge onto the current EPF slice so the band
 * tables (Part A / Part E) survive. Band-heavy bodies (SOCSO/EIS/PCB) stay pack/whole-ruleset managed.
 */
export async function setStatutoryComponentAction(formData: FormData) {
  const s = await getSession();
  const pack = packFor('MY');
  if (!pack) redirect(`${BASE}?error=${encodeURIComponent('No localization pack for MY.')}`);

  // Each body's own tab posts here with its address as returnTo (overtime's is /payroll/configuration/ot since
  // board a7d320fa). Allow-list to same-origin app paths so it can't be turned into an open redirect.
  const returnToRaw = String(formData.get('returnTo') ?? '').trim();
  const returnTo = /^\/[A-Za-z0-9/_-]*$/.test(returnToRaw) ? returnToRaw : BASE;

  const body = String(formData.get('body') ?? '') as StatutoryBody;
  const version = String(formData.get('version') ?? '').trim();
  const effectiveFrom = String(formData.get('effectiveFrom') ?? '');
  const notes = String(formData.get('notes') ?? '').trim() || null;
  const num = (k: string) => Number(formData.get(k));
  /** An optional numeric field: present + non-empty ⇒ its number; absent/blank ⇒ undefined (preserve). */
  const optNum = (k: string): number | undefined => {
    const raw = formData.get(k);
    if (raw == null || String(raw).trim() === '') return undefined;
    return Number(raw);
  };

  // Merge onto the baseline that will be active on the effective date (preserves EPF band tables).
  const current = (await pack!.statutoryConfig.readActive(s, { asOf: effectiveFrom || undefined })).ruleset;
  let data: unknown;
  if (body === 'epf') {
    data = {
      ...current.epf,
      employeeRate: num('employeeRate'),
      employerRateLow: num('employerRateLow'),
      employerRateHigh: num('employerRateHigh'),
      employerThreshold: num('employerThreshold'),
    };
  } else if (body === 'ot') {
    // Merge onto the active ot slice (epf-style spread) so editing wageCeiling alone preserves the two excess
    // multipliers, and editing a multiplier alone preserves wageCeiling. A submitted (non-blank) field wins;
    // a blank field falls through to the current value (or the EA fallback the calculator applies).
    const restMult = optNum('restDayExcessMultiplier');
    const holidayMult = optNum('holidayExcessMultiplier');
    data = {
      ...current.ot,
      wageCeiling: num('wageCeiling'),
      ...(restMult !== undefined ? { restDayExcessMultiplier: restMult } : {}),
      ...(holidayMult !== undefined ? { holidayExcessMultiplier: holidayMult } : {}),
    };
  } else if (body === 'hrdf') {
    data = { mandatoryRate: num('mandatoryRate'), optionalRate: num('optionalRate') };
  } else {
    redirect(`${BASE}?error=${encodeURIComponent('Only EPF, OT and HRDF support the scalar override form.')}`);
  }

  try {
    await pack!.statutoryConfig.setComponent(s, { body, version, effectiveFrom, data, notes });
  } catch (e) {
    redirect(`${returnTo}?error=${encodeURIComponent(await refusal(e))}`);
  }
  revalidatePath(returnTo);
  redirect(`${returnTo}?toast=${encodeURIComponent('Per-body override published')}`);
}

/** Archive a per-body override so the overlay skips it (admin). */
export async function archiveStatutoryComponentAction(formData: FormData) {
  const s = await getSession();
  const pack = packFor('MY');
  if (!pack) redirect(`${BASE}?error=${encodeURIComponent('No localization pack for MY.')}`);
  const id = String(formData.get('id') ?? '');
  try {
    await pack!.statutoryConfig.archiveComponent(s, id);
  } catch (e) {
    redirect(`${BASE}?error=${encodeURIComponent(publicErrorMessage(e))}`);
  }
  revalidatePath(BASE);
  redirect(`${BASE}?toast=${encodeURIComponent('Override archived')}`);
}

/** Archive a stored version so the active resolution skips it (admin). */
export async function archiveStatutoryAction(formData: FormData) {
  const s = await getSession();
  const pack = packFor('MY');
  if (!pack) redirect(`${BASE}?error=${encodeURIComponent('No localization pack for MY.')}`);
  const id = String(formData.get('id') ?? '');
  try {
    await pack!.statutoryConfig.archive(s, id);
  } catch (e) {
    redirect(`${BASE}?error=${encodeURIComponent(publicErrorMessage(e))}`);
  }
  revalidatePath(BASE);
  redirect(`${BASE}?toast=${encodeURIComponent('Version archived')}`);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EPF_ROUNDING_ERRORS = {
  forbidden: 'epfRoundingErrorForbidden',
  not_my_company: 'epfRoundingErrorNotMy',
  invalid_method: 'epfRoundingErrorInvalid',
} as const;

/**
 * Board e742b5d2 — save one company's EPF Contribution Rounding Method (Payroll Settings ▸ Statutory
 * Configuration ▸ EPF). Keeps the frame (ADR 0181 rule 4): from <ActionNavigateForm> it returns where to go; from a
 * plain form it redirects, with no revalidatePath. The owner (`setCompanyStatutoryMY`) refuses unless the actor
 * administers that company and it is Malaysian, writes only this field, and audits an actual change; row security
 * (company_statutory_my WITH CHECK app.is_admin_for) is the backstop.
 */
export async function setEpfRoundingAction(formData: FormData): Promise<ActionNavigation> {
  const t = await getTranslations('payroll.config');
  const companyId = String(formData.get('companyId') ?? '');
  const rounding = parseEpfRateRounding(formData.get('epfRateRounding'));
  const page = UUID.test(companyId) ? `${BASE}/epf?company=${companyId}` : `${BASE}/epf`;
  const go = (href: string): ActionNavigation => {
    if (requestsClientNavigation(formData)) return { navigate: href };
    redirect(href);
  };
  const failed = (key: (typeof EPF_ROUNDING_ERRORS)[keyof typeof EPF_ROUNDING_ERRORS] | null, fallback?: string) =>
    go(`${page}${page.includes('?') ? '&' : '?'}error=${encodeURIComponent(key ? t(key) : fallback ?? '')}`);
  const s = await getSession();
  if (!isAdmin(s)) return failed('epfRoundingErrorForbidden');
  if (!UUID.test(companyId) || !rounding) return failed('epfRoundingErrorInvalid');
  try {
    const pack = packFor('MY');
    if (!pack) throw new Error('No localization pack for MY.');
    await pack.companyStatutory.set(s, { companyId, epfRateRounding: rounding });
  } catch (e) {
    if (e instanceof CompanyEpfRoundingError) return failed(EPF_ROUNDING_ERRORS[e.code]);
    return failed(null, publicErrorMessage(e));
  }
  return go(`${page}&toast=${encodeURIComponent(t('epfRoundingSaved'))}`);
}
