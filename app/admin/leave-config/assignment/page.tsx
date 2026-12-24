import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

import { requireAdmin } from '@/lib/authz';
import { Card, ErrorBanner, Field, PageHeader, SectionHeader, btnGhost, inputCls } from '@/components/ui';
import { LeaveConfigMap, leaveConfigPageHeader, leaveConfigScreenHref } from '@/components/leave-config-map';
import { LeaveFollowUpJobs } from '@/components/leave/leave-follow-up-jobs';
import { employeeAssignmentOverviewFor } from '@/core/read';
import { loadEntitlementTablesData } from '../../leave/entitlements/templates/entitlement-tables-block';
import { EntitlementTableCards } from '../../leave/entitlements/templates/entitlement-table-cards';
import { EligibilityExplainPanel } from '../../leave/entitlements/templates/eligibility-explain';
import { UncoveredEmployeesCard } from '../../leave/entitlements/templates/uncovered-employees';
import { isCalendarDate } from '@/lib/calendar-date';
import { getScopeIds } from '@/lib/scope';
import { REQUEST_SELECTION_AXES } from '@/lib/replacement-request-selection';
import { replacementCreditCompanies, type ReplacementCreditCompany } from '@/packs/leave/service';
import type { CriteriaSection } from '@/core/org-criteria-form';
import type { SessionContext } from '@/db/client';
import type { SelectionFilterField } from '@/components/employee-selection-drawer';
import { leaveTypeMetadata, leaveTypeOfAddress } from '../types/leave-type-identity';
import { LeaveTypeScreenHeader } from '../types/leave-type-screen-header';
import { ReplacementCreditAssignment } from './replacement-credit-assignment';

/**
 * 9fc1a7ab (Stage 1) — EMPLOYEE ASSIGNMENT (`/admin/leave-config/assignment`), the fourth tab of Leave Configuration:
 * who gets which entitlement table, and why.
 *
 * NOTHING HERE IS A NEW STORE OR A NEW MATCHER. Every surface is an existing one, mounted from the file it already
 * lives in, over the reads the Entitlement Table tab already makes (`loadEntitlementTablesData`, one set of reads):
 *  · the table selection cards (16282297) for the chosen leave type — who each table selects, and the default table
 *    for everyone else — saved through the same value-returning selection actions and the same default-table action
 *    (its return field `assignmentLeaveTypeId` brings the save back here);
 *  · LOOK UP ONE EMPLOYEE: the employee's answer for every leave type at once (`employeeAssignmentOverviewFor`, one
 *    batched resolver read, the same answer `resolveEntitlementForEmployment` gives per type) and, for one leave type,
 *    the rule-by-rule "why" (`EligibilityExplainPanel` → `explainEntitlementEligibilityFor`), moved here from the
 *    Entitlement Table tab with its four GET parameters;
 *  · the employees no table reaches (`UncoveredEmployeesCard`), moved here from the Entitlement Table tab.
 *
 * Guard: `requireAdmin()`, and the address is in lib/permissions.ts's leaveConfig routes, the permission every Leave
 * Configuration tab asks. Every read runs under the session's tenant and row security, so an administrator sees the
 * employees of the companies they may see and nothing else.
 *
 * b3a88b4c — Replacement Leave that follows Replacement Credit has no table to assign: this tab shows whom each company
 * selects in Replacement Credit Configuration, for reading only (replacement-credit-assignment.tsx).
 */
export const generateMetadata = ({ searchParams }: { searchParams: Promise<{ leaveType?: string }> }) => leaveTypeMetadata(searchParams);

export default async function LeaveConfigAssignmentPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string;
    leaveType?: string;
    explainQ?: string;
    explainEmployment?: string;
    explainLeaveType?: string;
    explainAsOf?: string;
  }>;
}) {
  const s = await requireAdmin();
  const sp = await searchParams;
  const t = await getTranslations('admin.leaveAssignment');
  const header = await leaveConfigPageHeader('employeeAssignment');
  const data = await loadEntitlementTablesData(s);

  // a32e894e revision 4 — with a leave type in the address this is that leave type's own tab, inactive ones included: its
  // shared header stands above and there is no leave type to choose. Without one the page asks which, as before.
  const screenType = await leaveTypeOfAddress(sp.leaveType);
  const activeTypes = data.leaveTypes.filter((x) => !x.archived);
  const chosen =
    (screenType ? data.leaveTypes.find((x) => x.id === screenType.id) : undefined) ??
    activeTypes.find((x) => x.id === sp.explainLeaveType) ??
    activeTypes[0] ??
    null;
  const tables = chosen
    ? data.templates.filter(
        (x) => x.leaveTypeId === chosen.id && x.validFrom <= data.today && (x.validTo == null || x.validTo > data.today),
      )
    : [];

  const following = new Set(data.leaveTypes.filter((x) => x.followsReplacementCredit).map((x) => x.id));
  const creditAssignment = chosen && following.has(chosen.id) ? await replacementCreditAssignment(s, data.criteriaSections) : null;

  // A typed or pasted date must be a real calendar day (2026-13-45 is not): otherwise it is reported and today is used,
  // rather than reaching the database as a date it cannot read.
  const asOfInvalid = sp.explainAsOf != null && sp.explainAsOf !== '' && !isCalendarDate(sp.explainAsOf);
  const asOf = sp.explainAsOf && !asOfInvalid ? sp.explainAsOf : data.today;
  const explainParams = asOfInvalid ? { ...sp, explainAsOf: undefined } : sp;
  const employmentId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sp.explainEmployment ?? '')
    ? sp.explainEmployment!
    : null;
  // Asked only once somebody picked an employee in the look-up below: a load with no employee costs nothing.
  const overview = employmentId ? await employeeAssignmentOverviewFor(s, { employmentId, asOf }) : null;
  const explainHref = (leaveTypeId: string) =>
    `?${screenType ? `leaveType=${screenType.id}&` : ''}explainQ=${encodeURIComponent(sp.explainQ ?? '')}&explainEmployment=${encodeURIComponent(employmentId ?? '')}` +
    `&explainLeaveType=${encodeURIComponent(leaveTypeId)}&explainAsOf=${encodeURIComponent(asOf)}#eligibility-explain`;

  return (
    <div className={screenType ? 'space-y-6 lg:pt-3' : 'space-y-6'}>
      {screenType ? (
        <LeaveTypeScreenHeader type={screenType} current="employeeAssignment" />
      ) : (
        <>
          <PageHeader title={header.title} description={header.description} />
          <LeaveConfigMap current="employeeAssignment" />
        </>
      )}
      <ErrorBanner message={sp.error ?? (asOfInvalid ? t('invalidAsOf', { value: sp.explainAsOf! }) : undefined)} />
      <LeaveFollowUpJobs session={s} />

      {screenType ? null : (
      <Card>
        <form className="flex flex-wrap items-end gap-3 p-4" method="get">
          <Field label={t('leaveTypeLabel')}>
            <select className={inputCls} name="leaveType" defaultValue={chosen?.id ?? ''} data-testid="assignment-leave-type">
              {activeTypes.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </Field>
          <button type="submit" className={btnGhost}>
            {t('show')}
          </button>
          <p className="basis-full text-xs text-muted-foreground">{t('intro')}</p>
        </form>
      </Card>
      )}

      {creditAssignment ? <ReplacementCreditAssignment {...creditAssignment} /> : null}

      {chosen && !creditAssignment ? (
        tables.length > 0 ? (
          <EntitlementTableCards
            leaveTypeId={chosen.id}
            tables={tables}
            defaultLineageId={chosen.defaultEntitlementTemplateLineageId ?? null}
            selection={data.selection}
            criteriaSections={data.criteriaSections}
            returnField={<input type="hidden" name="assignmentLeaveTypeId" value={chosen.id} />}
            manageHref={(lineageId) =>
              `${leaveConfigScreenHref('entitlementTables')}?leaveType=${encodeURIComponent(chosen.id)}&table=${encodeURIComponent(lineageId)}#table-${lineageId}`
            }
            formFooter={
              <button type="submit" className={btnGhost} data-testid="assignment-save-default">
                {t('saveDefault')}
              </button>
            }
          />
        ) : (
          <Card>
            <p className="p-4 text-sm text-muted-foreground" data-testid="assignment-no-tables">
              {t('noTables', { type: chosen.name })}{' '}
              <Link
                href={`${leaveConfigScreenHref('entitlementTables')}?leaveType=${encodeURIComponent(chosen.id)}&returnTo=${encodeURIComponent(chosen.id)}#new-entitlement-table`}
                className="text-primary underline underline-offset-4"
              >
                {t('addTable')}
              </Link>
            </p>
          </Card>
        )
      ) : null}

      {overview ? (
        <Card data-testid="assignment-employee-overview">
          <SectionHeader title={t('overviewTitle')} count={overview.length} />
          <div className="overflow-x-auto p-4">
            <p className="mb-3 text-xs text-muted-foreground">{t('overviewIntro', { date: asOf })}</p>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="py-1 pr-3 font-medium">{t('colLeaveType')}</th>
                  <th className="py-1 pr-3 font-medium">{t('colConditions')}</th>
                  <th className="py-1 pr-3 font-medium">{t('colTable')}</th>
                  <th className="py-1 font-medium">{t('colWhy')}</th>
                </tr>
              </thead>
              <tbody>
                {overview.map((r) => (
                  <tr key={r.leaveTypeId} className="border-t border-border" data-testid={`assignment-row-${r.leaveTypeId}`}>
                    <td className="py-1.5 pr-3">{r.leaveTypeName}</td>
                    <td className="py-1.5 pr-3">{r.eligible ? t('conditionsMet') : t('conditionsNotMet')}</td>
                    <td className="py-1.5 pr-3">
                      {following.has(r.leaveTypeId)
                        ? t('fromReplacementCredits')
                        : (r.tableName ?? (r.hasTables ? t('noTableReaches') : t('noTablesForType')))}
                    </td>
                    <td className="py-1.5">
                      <Link href={following.has(r.leaveTypeId) ? leaveConfigScreenHref('leaveCreditRules') : explainHref(r.leaveTypeId)} className="text-xs text-primary underline underline-offset-4">
                        {following.has(r.leaveTypeId)
                          ? t('viaReplacementCredit')
                          : r.via === 'rule'
                          ? t('viaRule', { rule: r.ruleName ?? '' })
                          : r.via === 'default'
                            ? t('viaDefault')
                            : r.via === 'sole'
                              ? t('viaSole')
                              : t('explain')}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {/* b3a88b4c — both ask which table reaches an employee. On the own tab of a type that follows Replacement Credit no
          table does, by choice, so neither question is asked there. */}
      {screenType && creditAssignment ? null : (
        <>
      <div id="eligibility-explain">
        <EligibilityExplainPanel s={s} data={data} params={explainParams} />
      </div>

      <UncoveredEmployeesCard s={s} asOf={data.today} />
        </>
      )}
    </div>
  );
}

/** The companies in the top bar's choice, each with its row in Replacement Credit Configuration, and the names of the
 *  values their filters use (from the criteria this page has already read; nothing more is asked per company). */
async function replacementCreditAssignment(s: SessionContext, criteriaSections: CriteriaSection[]) {
  const companies = await replacementCreditCompanies(s);
  const inScope = new Set(await getScopeIds(companies.map((c) => c.id)));
  const rows = companies
    .filter((c) => inScope.has(c.id))
    .map((c) => ({ ...c, href: `${leaveConfigScreenHref('leaveCreditRules')}?company=${encodeURIComponent(c.id)}` }));
  return { rows, filterFields: usedFilterFields(rows, criteriaSections) };
}

/** Only the values a choice names: a list of every department of the organisation has no reader here. */
function usedFilterFields(rows: readonly ReplacementCreditCompany[], criteriaSections: CriteriaSection[]): SelectionFilterField[] {
  const fields = criteriaSections.flatMap((section) => section.fields);
  return REQUEST_SELECTION_AXES.flatMap((name) => {
    const used = new Set(rows.flatMap((row) => row.selection?.criteria[name] ?? []));
    const field = fields.find((f) => f.name === name);
    return used.size > 0 && field ? [{ name, label: field.label, options: (field.options ?? []).filter((o) => used.has(o.value)).map(({ value, label }) => ({ value, label })) }] : [];
  });
}
