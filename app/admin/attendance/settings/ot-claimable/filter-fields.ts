import 'server-only';
import { getTranslations } from 'next-intl/server';
import type { SelectionFilterField } from '@/components/employee-selection-drawer';
import { listBusinessUnits, listCostCenters, listPositions } from '@/core/admin';
import { listLocationChoices } from '@/core/location';
import { buildOrgCriteriaSections, type OrgCriteriaCatalogues } from '@/core/org-criteria-form';
import { listAllProfileOptions } from '@/core/profile-options';
import { listDepartments, listJobGrades } from '@/core/read';
import type { SessionContext } from '@/db/client';
import { OVERTIME_CLAIM_FILTERS, type OvertimeClaimFilter } from '@/lib/overtime-claim';

const NOTHING: OrgCriteriaCatalogues = { companies: [], departments: [], grades: [], positions: [], costCenters: [], businessUnits: [], locations: [], profileOptions: {} };

/** The employee filters a template may use, in the panel's order, with the words every criteria screen shares. */
async function fieldsOf(catalogues: OrgCriteriaCatalogues): Promise<(SelectionFilterField & { name: OvertimeClaimFilter })[]> {
  const [crit, org, employmentType] = await Promise.all([
    getTranslations('admin.leave.adjustmentsCriteria'), getTranslations('admin.profileOptions.category'), getTranslations('people.wizard.employmentType'),
  ]);
  const byName = new Map(buildOrgCriteriaSections(catalogues, { crit, org, employmentType }).flatMap((section) => section.fields).map((field) => [field.name, field]));
  return OVERTIME_CLAIM_FILTERS.map((name) => {
    const field = byName.get(name);
    if (!field) throw new Error(`No employee filter ${name}`);
    return { name, label: field.label, options: field.options ?? [] };
  });
}

/** What the filters are called, and the choices that are the same for every company; no statement. */
export const overtimeClaimFilterNames = () => fieldsOf(NOTHING);

/** The filters with every choice the companies offer. `companyIds` null: all companies this administrator may see. */
export async function overtimeClaimFilterFields(s: SessionContext, companyIds: string[] | null) {
  const of = companyIds ? { companyIds } : {}, one = companyIds?.length === 1 ? companyIds[0] : undefined;
  const [departments, grades, positions, costCenters, businessUnits, profileOptions, locations] = await Promise.all([
    listDepartments(s, { ...of, usage: false }), listJobGrades(s, one ? { companyId: one } : {}), listPositions(s, of), listCostCenters(s, of), listBusinessUnits(s, of),
    listAllProfileOptions(s, { activeOnly: true, ...(one ? { companyId: one } : {}) }), listLocationChoices(s, undefined, one),
  ]);
  return fieldsOf({ companies: [], departments, grades, positions, costCenters, businessUnits, locations, profileOptions });
}
