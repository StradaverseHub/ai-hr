import 'server-only';
import type { SessionContext } from '@/db/client';
import type { DraftFormCatalogs } from '@/app/admin/personnel/new/wizard';
import { listBusinessUnits, listCostCenters, listPositions } from '@/core/admin';
import { isModuleEnabledOrFalse } from '@/core/entitlements';
import { listAllProfileOptions } from '@/core/profile-options';
import { listDepartments, listJobGrades, listManagerCandidates } from '@/core/read';
import { organisationChoiceLabels } from '@/lib/organisation-choice-label';
import { listAssignablePolicies, listPayComponents } from '@/packs/payroll/service';

/**
 * Board 85115f2d: the choices a Hiring Default Template form offers, from the readers the Draft Employee page uses.
 *
 * FOR ONE COMPANY it reads that company's lists. FOR ALL COMPANIES only the System Labels are read: every choice that
 * differs by company is grey on that form (lib/hiring-template-schema.ts), so there is nothing to offer for it.
 * `scopeIds` is who a Direct Superior may be, as on a draft: a superior is often in another company of the group.
 */
export async function hiringTemplateCatalogs(s: SessionContext, companyId: string | null, scopeIds: readonly string[]): Promise<DraftFormCatalogs> {
  const payrollOn = companyId !== null && isModuleEnabledOrFalse(s, 'payroll', companyId);
  const [labels, company] = await Promise.all([
    listAllProfileOptions(s, { activeOnly: true, companyId }),
    companyId === null ? null : companyLists(s, companyId, scopeIds, payrollOn),
  ]);
  const choices = (rows: { value: string; label: string }[]) => rows.map((o) => ({ value: o.value, label: o.label }));
  return {
    ...(company ?? { businessUnits: [], departments: [], positions: [], costCenters: [], grades: [], managers: [], payrollPolicies: [], payComponents: [] }),
    payrollOn,
    nationalityOptions: choices(labels.nationality),
    profileOptions: { salutation: choices(labels.salutation), religion: choices(labels.religion), race: choices(labels.race) },
    relationshipOptions: choices(labels.dependentRelationship),
    countryOptions: choices(labels.country),
    stateOptions: choices(labels.state),
    orgLabelOptions: {
      division: choices(labels.division),
      branch: choices(labels.branch),
      region: choices(labels.region),
      line: choices(labels.line),
      section: choices(labels.section),
      team: choices(labels.team),
      base: choices(labels.base),
      category: choices(labels.category),
    },
    emergencyRelationshipOptions: choices(labels.relationship),
    qualificationLevelOptions: choices(labels.qualificationLevel),
  };
}

async function companyLists(s: SessionContext, companyId: string, scopeIds: readonly string[], payrollOn: boolean) {
  const companyIds = [companyId];
  const [businessUnits, departments, positions, costCenters, grades, managers, policies, components] = await Promise.all([
    listBusinessUnits(s, { companyIds }),
    listDepartments(s, { companyIds }),
    listPositions(s, { companyIds }),
    listCostCenters(s, { companyIds }),
    listJobGrades(s, { companyId }),
    listManagerCandidates(s, { companyIds: [...new Set([...scopeIds, companyId])] }),
    payrollOn ? listAssignablePolicies(s, companyId) : [],
    payrollOn ? listPayComponents(s, { readyOnly: true, companyId }) : [],
  ]);
  // Every row was read for this one company, so each is offered for it (`companies`), global labels included.
  const offered = <T extends { id: string; displayLabel: string }>(rows: T[]) => rows.map((r) => ({ id: r.id, label: r.displayLabel, companies: companyId }));
  const usableUnits = new Set(businessUnits.map((b) => b.id));
  return {
    businessUnits: offered(organisationChoiceLabels(businessUnits)),
    departments: organisationChoiceLabels(departments).map((d) => ({
      id: d.id,
      label: d.displayLabel,
      companies: companyId,
      businessUnitId: d.businessUnitId ?? '',
      buCompanies: d.businessUnitId && usableUnits.has(d.businessUnitId) ? companyId : '',
    })),
    positions: offered(organisationChoiceLabels(positions)),
    costCenters: offered(organisationChoiceLabels(costCenters)),
    grades: organisationChoiceLabels(grades).map((g) => ({ id: g.id, label: g.displayLabel })),
    managers: managers.map((m) => ({ id: m.employmentId, label: m.employeeCode ? `${m.employeeCode} – ${m.name}` : m.name })),
    payrollPolicies: policies.map((p) => ({ id: p.id, name: p.name })),
    payComponents: components.map((c) => ({ id: c.id, code: c.code, name: c.name })),
  };
}
