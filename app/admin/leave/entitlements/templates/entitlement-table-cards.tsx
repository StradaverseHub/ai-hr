/**
 * 16282297 — THE LEAVE TYPE'S ENTITLEMENT TABLES AS CARDS, EACH CARRYING ITS OWN EMPLOYEES.
 *
 * Replaces the separate "Benefit schemes" list on the leave type's Entitlement tab (the list stays in source, gated
 * off by `showBenefitSchemes`, pinned by r270/r369 until a clean-up removes it). Each card shows the table's name, its tiers, "Eligible
 * employees: N", how they are chosen, and the two buttons that open the selection panel and the list
 * (`EntitlementTableSelection`). A table holding an employee another table also holds is marked red, and the list of
 * those employees sits above the cards with an "Edit selection" link per table.
 *
 * "USE FOR ANYONE NOT IN ANOTHER TABLE" is today's default table, now a choice on the card. All the cards sit inside
 * ONE card form of the tab (`kind="defaultTable"`, the same command and the same `leave_type.default_entitlement_
 * template_lineage_id` as the old select), posting one `defaultTemplateLineageId`, so the tab's Save writes it and
 * runs the overlap check with the rest of the tab.
 *
 * A server component: every number on it comes from `loadEntitlementTablesData`'s one overlap report, read once per
 * page. Renaming, editing tiers and deleting stay on the table's own editor (the link on each card).
 */
import type { ReactNode } from 'react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { CriteriaSection } from '@/core/org-criteria-form';
import type { EntitlementTemplateRow } from '@/packs/leave/service';
import { summariseOrgCriteria } from '@/lib/entitlement-criteria-summary';
import { formatDays } from '@/lib/day-format';
import { Card, SectionHeader } from '@/components/ui';
import { TabCardForm } from '@/app/admin/leave-config/types/tab-save';
import { setLeaveTypeDefaultTemplateAction } from './actions';
import type { EntitlementSelectionData } from './entitlement-tables-block';
import { EntitlementTableSelection, type SelectionFilterField } from './entitlement-selection-panel';
import { EntitlementConflictList } from './entitlement-conflict-list';
import {
  maxBalanceBelowEntitlement,
  serviceDurationMessage,
  tierCountsFromYears,
  type LeaveTypeOwnTierRules,
} from './entitlement-tier-display';
import { TierSettingsNotUsedNotice } from './tier-settings-notice';

/** The panel's filters, in the order the reporter listed them, taken from the criteria builder's own fields. */
const PANEL_FILTERS = [
  'companyIds',
  'businessUnitIds',
  'departmentIds',
  'orgDivision',
  'gradeIds',
  'positionIds',
  'employmentTypes',
  'employmentStatuses',
  'orgRegion',
  'workLocationIds',
] as const;

export function selectionFilterFields(sections: readonly CriteriaSection[]): SelectionFilterField[] {
  const byName = new Map(sections.flatMap((s) => s.fields).map((f) => [f.name, f]));
  return PANEL_FILTERS.flatMap((name) => {
    const f = byName.get(name);
    return f && f.kind === 'multi' ? [{ name, label: f.label, options: f.options ?? [] }] : [];
  });
}

/** 4a310717 — every other limit a saved group may have (an older rule, an import): no filter of the panel, but it says them by name. */
export function selectionLimitFields(sections: readonly CriteriaSection[]): SelectionFilterField[] {
  const filters = new Set<string>(PANEL_FILTERS);
  return sections.flatMap((s) => s.fields).flatMap((f) => (filters.has(f.name) ? [] : [{ name: f.name, label: f.label, options: f.options ?? [] }]));
}

export async function EntitlementTableCards({
  leaveTypeId,
  tables,
  defaultLineageId,
  selection,
  criteriaSections,
  returnField,
  manageHref,
  formFooter,
  ownTierRules = null,
}: {
  leaveTypeId: string;
  /** This leave type's tables in force today (one row per lineage). */
  tables: EntitlementTemplateRow[];
  defaultLineageId: string | null;
  selection: EntitlementSelectionData;
  criteriaSections: CriteriaSection[];
  returnField: ReactNode;
  /** Where the table's own editor opens (rename, tiers, delete). */
  manageHref: (lineageId: string) => string;
  /** Phase B: the new leave type's set-up has no tab save bar, so it passes its own Save for the default choice here,
   *  inside the form. The Entitlement tab passes nothing: its one Save sends this card with the rest of the tab. */
  formFooter?: ReactNode;
  /** a4c7243d stage 1 — this leave type's own carry forward / maximum balance when it has rules of its own (the
   *  tier values are then not read), else null. Drives the "Not used yet" notice only. */
  ownTierRules?: LeaveTypeOwnTierRules | null;
}) {
  const t = await getTranslations('admin.entitlementSelection');
  const tTier = await getTranslations('admin.entitlementTemplates');
  const filterFields = selectionFilterFields(criteriaSections);
  const limitFields = selectionLimitFields(criteriaSections);
  const conflictTables = new Set(selection.conflictTables);
  const conflicts = selection.conflicts.filter((c) => c.leaveTypeId === leaveTypeId);
  const conflictCount = selection.conflictCountByType[leaveTypeId] ?? 0;
  const uncovered = selection.uncoveredByType[leaveTypeId] ?? 0;
  const defaultTable = tables.find((x) => x.lineageId === defaultLineageId) ?? null;

  return (
    <Card>
      <SectionHeader title={t('cardsTitle')} count={tables.length} />
      <div className="space-y-4 p-4" data-testid="entitlement-table-cards">
        <p className="text-xs text-muted-foreground">{t('cardsIntro')}</p>
        <EntitlementConflictList conflicts={conflicts} conflictCount={conflictCount} />
        {tables.length === 0 ? <p className="text-sm text-muted-foreground">{t('noTables')}</p> : null}
        <TabCardForm kind="defaultTable" action={setLeaveTypeDefaultTemplateAction} className="space-y-3">
          {returnField}
          <input type="hidden" name="leaveTypeId" value={leaveTypeId} />
          <div className="grid gap-3 lg:grid-cols-2">
            {tables.map((table) => {
              const isDefault = table.lineageId === defaultLineageId;
              const chosen = selection.selectionByTable[table.lineageId] ?? null;
              const members = selection.membersByTable[table.lineageId] ?? 0;
              const summary = chosen?.mode === 'criteria' ? summariseOrgCriteria(chosen.criteria as Record<string, unknown>, criteriaSections) : [];
              const red = conflictTables.has(table.lineageId);
              // The default table holds everyone no other table holds, so its tiers split that population.
              const tierCounts = tierCountsFromYears(
                table.serviceBands,
                isDefault ? selection.uncoveredYearsByType[leaveTypeId] : selection.membersByTableYears[table.lineageId],
              );
              return (
                <section
                  key={table.lineageId}
                  data-testid={`entitlement-table-card-${table.lineageId}`}
                  className={`min-w-0 space-y-2 rounded-md border p-3 ${red ? 'border-red-400 bg-red-50/40 dark:border-red-700 dark:bg-red-950/20' : 'border-border'}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="font-medium">{table.name}</h3>
                    <Link href={manageHref(table.lineageId)} className="text-xs underline">
                      {t('manageTable')}
                    </Link>
                  </div>
                  {/* a4c7243d stage 1 — one plain-words Service Duration column, the reporter's column names, and how many
                      of the table's employees fall in each tier today (the same population as the count below, split by
                      completed years of service in the same statement). No figure here is recalculated. */}
                  {/* The five columns are wider than a phone: they scroll inside the card, never the whole page. */}
                  <div className="relative overflow-x-auto">
                    <table className="w-full text-xs" data-testid={`entitlement-tiers-${table.lineageId}`}>
                      <thead>
                        <tr className="text-left text-muted-foreground">
                          <th className="pr-2">{tTier('tierColService')}</th>
                          <th className="pr-2">{tTier('bandDays')}</th>
                          <th className="pr-2">{tTier('bandCarry')}</th>
                          <th className="pr-2">{tTier('bandMaxBalance')}</th>
                          <th>{tTier('tierColEmployees')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {table.serviceBands.map((b, i) => {
                          const duration = serviceDurationMessage(b);
                          return (
                            <tr key={i}>
                              <td className="pr-2">{tTier(duration.key, duration.values)}</td>
                              <td className="pr-2">{formatDays(b.days)}</td>
                              <td className="pr-2">{formatDays(b.carryForwardDays ?? null)}</td>
                              <td className="pr-2">
                                {formatDays(b.maxBalanceDays ?? null)}
                                {maxBalanceBelowEntitlement(b) ? (
                                  <span className="ml-1 text-amber-800 dark:text-amber-300" aria-hidden>
                                    !
                                  </span>
                                ) : null}
                              </td>
                              <td data-testid={`tier-count-${table.lineageId}-${i}`}>{tierCounts[i] ?? 0}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-xs text-muted-foreground">{tTier('maxBalanceNote')}</p>
                  {table.serviceBands.map((b, i) =>
                    maxBalanceBelowEntitlement(b) ? (
                      <p key={i} className="text-xs text-amber-800 dark:text-amber-300" data-testid={`tier-max-below-${table.lineageId}-${i}`}>
                        {tTier('maxBelowDaysTier', { tier: tTier(serviceDurationMessage(b).key, serviceDurationMessage(b).values) })}
                      </p>
                    ) : null,
                  )}
                  <TierSettingsNotUsedNotice own={ownTierRules} bands={table.serviceBands} testId={`tier-not-used-${table.lineageId}`} />
                  <p className="text-sm" data-testid={`eligible-count-${table.lineageId}`}>
                    {isDefault ? t('defaultCardCount', { count: uncovered }) : t('eligibleCount', { count: members })}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {!chosen
                      ? t('noSelection')
                      : chosen.mode === 'named'
                        ? t('chosenByName')
                        : summary.length === 0
                          ? t('chosenByCriteriaEveryone')
                          : t('chosenByCriteria', {
                              summary: summary.map((a) => `${a.label}: ${a.values.join(', ') || '…'}`).join(' · '),
                            })}
                  </p>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="radio" name="defaultTemplateLineageId" value={table.lineageId} defaultChecked={isDefault} />
                    {t('useForAnyoneElse')}
                  </label>
                  {isDefault ? <p className="text-xs text-muted-foreground">{t('defaultCardNote')}</p> : null}
                  <EntitlementTableSelection
                    templateLineageId={table.lineageId}
                    tableName={table.name}
                    mode={chosen?.mode ?? null}
                    criteria={chosen ? (chosen.criteria as Record<string, unknown>) : null}
                    filterFields={filterFields}
                    limitFields={limitFields}
                    legacyRuleCount={chosen?.ruleCount ?? 0}
                  />
                </section>
              );
            })}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" name="defaultTemplateLineageId" value="" defaultChecked={!defaultLineageId} />
            {t('noDefault')}
          </label>
          {formFooter}
        </TabCardForm>
        {uncovered > 0 ? (
          <p className="text-xs text-amber-800 dark:text-amber-300" data-testid="entitlement-uncovered">
            {defaultTable ? t('uncoveredWithDefault', { count: uncovered, table: defaultTable.name }) : t('uncovered', { count: uncovered })}
          </p>
        ) : null}
      </div>
    </Card>
  );
}
