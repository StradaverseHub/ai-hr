import { getTranslations } from 'next-intl/server';
import { buildOrgCriteriaSections, type CriteriaField, type OrgCriteriaCatalogues } from '@/core/org-criteria-form';
import { ELIGIBILITY_FIELDS } from '@/packs/payroll/service';

/** Board aa66fa72 — the eligibility fields always shown on the form, in its order; every other offered field is behind "More fields". */
const MAIN: readonly string[] = ['employmentStatuses', 'employmentTypes', 'departmentIds', 'orgDivision', 'orgSection', 'workLocationIds', 'positionIds', 'gradeIds'];

/** The shared employee filters (core/org-criteria-form.ts) as a configuration may use them: without the company, which is its
 *  own list, and without the personal fields (plan aa66fa72, D6). The form draws them and the list names their values. */
export async function eligibilityFields(catalogues: OrgCriteriaCatalogues): Promise<{ main: CriteriaField[]; more: CriteriaField[]; all: CriteriaField[] }> {
  const [t, crit, org, employmentType] = await Promise.all([
    getTranslations('payroll.transactionSubmission'), getTranslations('admin.leave.adjustmentsCriteria'), getTranslations('admin.profileOptions.category'),
    getTranslations('people.wizard.employmentType'),
  ]);
  const offered = buildOrgCriteriaSections(catalogues, { crit: (k) => crit(k as never), org: (k) => org(k as never), employmentType: (k) => employmentType(k as never) })
    .flatMap((section) => section.fields).filter((f) => ELIGIBILITY_FIELDS.includes(f.name))
    .map((f) => (f.name === 'employmentStatuses' ? { ...f, label: t('settings.employmentStatus') } : f));
  const byName = new Map(offered.map((f) => [f.name, f]));
  return { main: MAIN.flatMap((name) => byName.get(name) ?? []), more: offered.filter((f) => !MAIN.includes(f.name)), all: offered };
}
