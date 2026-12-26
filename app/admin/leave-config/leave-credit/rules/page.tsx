import { getTranslations } from 'next-intl/server';

import { requireAdmin, requireModule } from '@/lib/authz';
import { getScopeIds } from '@/lib/scope';
import { resolveCompaniesFilter } from '@/lib/company-filter';
import { adminCompanies, listDepartments, listJobGrades } from '@/core/read';
import { listBusinessUnits, listPositions } from '@/core/admin';
import { listAllProfileOptions } from '@/core/profile-options';
import { listLocationChoices } from '@/core/location';
import { buildOrgCriteriaSections } from '@/core/org-criteria-form';
import { isModuleEnabledOrFalse } from '@/core/entitlements';
import type { SessionContext } from '@/db/client';
import { listToilPolicies, replacementRequestOverview, type ToilPolicyView } from '@/packs/leave/service';
import type { ReplacementCreditSettings } from '@/lib/replacement-credit-settings';
import { REQUEST_SELECTION_AXES, type RequestSelectionCriteria } from '@/lib/replacement-request-selection';
import { Card, PageHeader } from '@/components/ui';
import type { SelectionFilterField } from '@/components/employee-selection-drawer';
import { LeaveConfigMap, leaveConfigPageHeader } from '@/components/leave-config-map';
import { ReplacementCreditConfiguration } from './configuration';
import { ReplacementCreditSeveralCompanies } from './several-companies';

/**
 * LEAVE › SETTINGS › REPLACEMENT CREDIT CONFIGURATION (`/admin/leave-config/leave-credit/rules`), for one company or several.
 *
 * cc6006e7 stage 1 replaced the stacked form of every company (3fb1a611, 75bdb706) with sections for the company
 * chosen in the address (`?company=`). The list is the companies this administrator manages, inside the company scope of the
 * top bar; an id outside it opens the first of the list, and the services refuse it for themselves.
 *
 * 29246f3d stage 2: `?company=` can be repeated, and then the page shows the settings of all of them together
 * (several-companies.tsx). It reads the settings of every company of the list in the one statement that reads one, for the
 * list's own "Not in use" too, and nothing company by company: who may ask, and its counts, are read for one company only.
 *
 * GATED ON `toil`. The Settings card is hidden without the module, and the page still refuses for itself, because a hidden
 * card is not a gate. Without the module it shows only the notice; everything stored stays stored.
 *
 * SERVER COMPONENT: it hands `configuration.tsx` plain data. A company that does not use Replacement Credit reads no filter
 * lists, because nothing on its page shows them.
 */
export default async function ReplacementCreditConfigurationPage({ searchParams }: { searchParams: Promise<{ company?: string | string[] }> }) {
  const s = await requireAdmin();
  // The slice-4 courtesy redirect every module entry page carries. The in-page gate below still decides what
  // renders when the entitlement snapshot could not be resolved (requireModule lets that case through).
  await requireModule('toil');
  const t = await getTranslations('admin.leaveCredit');
  const header = await leaveConfigPageHeader('leaveCreditRules');
  const map = <LeaveConfigMap current="leaveCreditRules" />;

  if (!isModuleEnabledOrFalse(s, 'toil'))
    return (
      <div className="space-y-6">
        <PageHeader title={header.title} description={header.description} />
        {map}
        <Card className="p-4" data-testid="leave-credit-module-off">
          <h2 className="text-sm font-semibold text-foreground">{t('moduleOffTitle')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t('moduleOffBody')}</p>
        </Card>
      </div>
    );

  const { company: asked } = await searchParams;
  const managed = await adminCompanies(s);
  const scopeIds = await getScopeIds(managed.map((c) => c.id));
  const companies = managed.filter((c) => scopeIds.includes(c.id));
  const chosen = resolveCompaniesFilter(asked, companies.map((c) => c.id));
  const company = companies.find((c) => c.id === chosen[0]);
  if (!company) {
    const tr = await getTranslations('admin.replacementLeave');
    return (
      <div className="space-y-6">
        <PageHeader title={header.title} description={header.description} />
        {map}
        <p className="text-sm text-muted-foreground">{tr('noCompanies')}</p>
      </div>
    );
  }

  const [policies, requests] = await Promise.all([
    listToilPolicies(s, companies.map((c) => c.id)),
    chosen.length === 1 ? replacementRequestOverview(s, { companyId: company.id }) : null,
  ]);
  const policyOf = new Map(policies.map((p) => [p.companyId, p]));
  const frame = {
    title: header.title,
    description: header.description,
    map,
    companies: companies.map((c) => ({ id: c.id, name: c.name, inUse: policyOf.get(c.id)!.enabled })),
  };

  if (chosen.length > 1) {
    const ticked = companies.filter((c) => chosen.includes(c.id)).map((c) => ({ ...c, policy: policyOf.get(c.id)! }));
    return (
      <ReplacementCreditSeveralCompanies
        // Other companies are another form: what was typed goes with the ones it was typed for.
        key={chosen.join()}
        {...frame}
        inUse={ticked.filter((c) => c.policy.enabled).map((c) => ({ id: c.id, name: c.name, version: c.policy.version, settings: settingsOf(c.policy) }))}
        notInUse={ticked.filter((c) => !c.policy.enabled).map((c) => ({ id: c.id, name: c.name, requestsOn: c.policy.employeeRequestEnabled }))}
      />
    );
  }

  const policy = policyOf.get(company.id)!;
  const filterFields = policy.enabled ? await filterFieldsFor(s, company.id, requests?.selection.criteria ?? {}) : [];
  return (
    <ReplacementCreditConfiguration
      // One company's form never becomes another's: what was typed goes with the company it was typed for.
      key={company.id}
      {...frame}
      company={company}
      inUse={policy.enabled}
      settings={settingsOf(policy)}
      version={policy.version}
      requests={requests}
      filterFields={filterFields}
    />
  );
}

/** The page's own settings out of a company's stored ones. */
const settingsOf = (policy: ToilPolicyView): ReplacementCreditSettings => ({
  accrualBasis: policy.accrualBasis,
  extendedHoursEnabled: policy.extendedHoursEnabled,
  extendedHalfDayMinutes: policy.extendedHalfDayMinutes,
  extendedFullDayMinutes: policy.extendedFullDayMinutes,
  extendedBreakMinutes: policy.extendedBreakMinutes,
  extendedGraceMinutes: policy.extendedGraceMinutes,
  allowFirstScheduleEligible: policy.allowFirstScheduleEligible,
  expiryBasis: policy.expiryBasis,
  expiryUnit: policy.expiryUnit,
  expiryDays: policy.expiryDays,
  expiryMonths: policy.expiryMonths,
  expiryFixedDay: policy.expiryFixedDay,
  expiryFixedMonth: policy.expiryFixedMonth,
  onExpiry: policy.onExpiry,
  employeeRequestEnabled: policy.employeeRequestEnabled,
});

/**
 * The panel's eleven filters with this company's choices, from the criteria builder every selection screen uses. A value
 * the saved choice holds but no list offers any more (an archived department) is added under its own words, so HR can see
 * it is there and take it out.
 */
async function filterFieldsFor(s: SessionContext, companyId: string, saved: RequestSelectionCriteria): Promise<SelectionFilterField[]> {
  const t = await getTranslations('admin.replacementCreditConfig');
  const tOrg = await getTranslations('admin.profileOptions.category');
  const tEmploymentType = await getTranslations('people.wizard.employmentType');
  const tCrit = await getTranslations('admin.leave.adjustmentsCriteria');
  const companyIds = [companyId];
  const [departments, grades, positions, businessUnits, profileOptions, locations] = await Promise.all([
    listDepartments(s, { companyIds, usage: false }),
    listJobGrades(s, { companyId }),
    listPositions(s, { companyIds }),
    listBusinessUnits(s, { companyIds }),
    listAllProfileOptions(s, { activeOnly: true, companyId }),
    listLocationChoices(s, undefined, companyId),
  ]);
  const sections = buildOrgCriteriaSections(
    { companies: [], departments, grades, positions, costCenters: [], businessUnits, locations, profileOptions },
    { crit: tCrit, org: tOrg, employmentType: tEmploymentType },
  );
  const byName = new Map(sections.flatMap((section) => section.fields).map((f) => [f.name, f]));
  return REQUEST_SELECTION_AXES.flatMap((name) => {
    const field = byName.get(name);
    if (!field || field.kind !== 'multi') return [];
    const options = field.options ?? [];
    const offered = new Set(options.map((o) => o.value));
    const left = (saved[name] ?? []).filter((value) => !offered.has(value)).map((value) => ({ value, label: t('noLongerListed'), left: true as const }));
    return [{ name, label: name === 'employmentCategory' ? t('filterEmployeeCategory') : field.label, options: [...options, ...left] }];
  });
}
