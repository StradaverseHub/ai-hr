import 'server-only';
/**
 * ef42c78b, 10581fd1 — THE ENTITLEMENT TABLE STEP OF ONE LEAVE TYPE: the default table, one list of tables and the carry forward
 * switch. It is one of the steps of the leave type's screen (../types/leave-type-screen.tsx) and is read when it is first opened, by the
 * same page and under the same guard as the others.
 *
 * 45febbb2 — WHAT HR WORKS IN OPENS OVER IT, when it is asked for and as the address says: a table in the drawer that makes and edits it,
 * and Employee Coverage. Above the list stands one line, only when an employee is not looked after by any table.
 *
 * COST. It reads the tables' configuration and one summary statement (core/entitlement-coverage.ts), in place of the measure of every
 * leave type's tables. The list of employees and the employee panel are read on demand.
 *
 * `drawn` is what the default table and each open table were drawn with, for the one Save (core/leave-type-drawn.ts); `at` is when this
 * read began.
 */
import type { ReactNode } from 'react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { tablesStepDrawnOf } from '@/core/leave-type-drawn';
import type { CriteriaSection } from '@/core/org-criteria-form';
import type { LeaveTypeScreenIdentity } from '@/core/read';
import type { SessionContext } from '@/db/client';
import { isCalendarDate } from '@/lib/calendar-date';
import type { EntitlementCoverageSummary } from '@/lib/entitlement-coverage';
import { overlapDays, overlapLabels } from '@/lib/entitlement-overlap';
import { NEW_TABLE } from '@/lib/leave-configuration-tabs';
import { REQUEST_SELECTION_AXES } from '@/lib/replacement-request-selection';
import { getScopeIds } from '@/lib/scope';
import { entitlementCoverageSummary, entitlementOverlapsAhead, replacementCreditCompanies, type ReplacementCreditCompany } from '@/packs/leave/service';
import { leaveConfigScreenHref } from '@/components/leave-config-map';
import type { SelectionFilterField } from '@/components/employee-selection-drawer';
import { Card, btnPrimary } from '@/components/ui';
import { EntitlementTablesBlock, loadEntitlementTablesData, type EntitlementTablesData } from '../../leave/entitlements/templates/entitlement-tables-block';
import { SavedConditionsBox, savedConditions } from '../types/eligibility-conditions';
import type { TablesDraw } from '../types/leave-type-screen';
import { CoverageLine } from './coverage-line';
import { EmployeeCoverage } from './coverage-section';
import type { FollowingTypes } from './employee-tables';
import { GoToLinkedPart } from './go-to-linked-part';
import { EmployeeLookUp } from './look-up';
import { OpenTable } from './open-table';
import { OpenTableFromHash } from './open-table-from-hash';
import { ReplacementCreditAssignment } from './replacement-credit-assignment';
import { TableCarryCard } from './table-carry-card';

/** What of the address changes what the server draws. The table in the drawer, the filter of Employee Coverage and its panels are read in
 *  the browser. */
export type LeaveTypeTablesSearch = {
  /** 3a4efe9f — the table a deep link came here to show. With `coverage=1` it is a filter of Employee Coverage instead. */
  table?: string;
  coverage?: string;
  /** a32e894e Stage 2 — `1` draws the read-only carry forward comparison. */
  carryCompare?: string;
  asOf?: string;
};

/** Null when the leave type is gone by the time its tables are read. `message`: something in the address that cannot be answered. */
export async function leaveTypeTablesDraw(
  s: SessionContext,
  type: LeaveTypeScreenIdentity,
  sp0: LeaveTypeTablesSearch,
): Promise<{ draw: TablesDraw; message?: string } | null> {
  const at = Date.now();
  const sp = sp0.coverage === '1' ? { ...sp0, table: undefined } : sp0;
  // ef42c78b — this step counts its leave type with its own summary, so it reads no selection report.
  const data = await loadEntitlementTablesData(s, { selection: false });
  const own = data.leaveTypes.find((x) => x.id === type.id);
  if (!own) return null;
  const tCoverage = await getTranslations('admin.entitlementCoverage');
  // b3a88b4c — a type that follows Replacement Credit takes no table: who gets its days is chosen per company there.
  const following = own.followsReplacementCredit === true;
  const followingTypes: FollowingTypes = {
    ids: data.leaveTypes.filter((x) => x.followsReplacementCredit).map((x) => x.id),
    href: leaveConfigScreenHref('leaveCreditRules'),
  };
  // ea12f4c1 — the conditions saved on the leave type itself still decide who may take it; they are read here, with or
  // without a table.
  const conditions = <SavedConditionsBox conditions={await savedConditions(own, data.profileOptions ?? {})} resting={following} />;
  // A typed or pasted day must be a real calendar day (2026-13-45 is not): otherwise it is reported and today is used.
  const badDay = sp.asOf != null && sp.asOf !== '' && !isCalendarDate(sp.asOf) ? sp.asOf : null;
  return {
    message: badDay ? tCoverage('invalidAsOf', { value: badDay }) : undefined,
    draw: {
      at,
      drawn: tablesStepDrawnOf({
        defaultLineageId: own.defaultEntitlementTemplateLineageId,
        tables: data.templates.filter((x) => x.leaveTypeId === type.id && x.validTo == null).map(({ lineageId, drawn }) => ({ lineageId, drawn })),
      }),
      node: (
        <div className="space-y-6">
          {following ? (
            <>
              {conditions}
              <FollowingReplacementCredit s={s} data={data} />
            </>
          ) : (
            await oneLeaveType({ s, sp, data, type: own, eventCycle: type.eventCycle, followingTypes, conditions })
          )}
          {/* Days per event or from Replacement Credits: there is no coverage list to open one employee in, so a link that names one opens
              that employee's tables across leave types. */}
          {following || type.eventCycle ? <EmployeeLookUp today={data.today} following={followingTypes} button={false} /> : null}
        </div>
      ),
    },
  };
}

/** Tables whose newest version is open: those the form can edit, and so those whose employees can be selected. */
export const openTables = (data: EntitlementTablesData, leaveTypeId?: string) =>
  data.templates.filter((x) => x.validTo == null && (!leaveTypeId || x.leaveTypeId === leaveTypeId)).map((x) => x.lineageId);

/** Step 3 of one leave type whose days come from its tables, or (event cycle) from its days per event. */
async function oneLeaveType({
  s,
  sp,
  data,
  type,
  eventCycle,
  followingTypes,
  conditions,
}: {
  s: SessionContext;
  sp: LeaveTypeTablesSearch;
  data: EntitlementTablesData;
  type: EntitlementTablesData['leaveTypes'][number];
  eventCycle: boolean;
  followingTypes: FollowingTypes;
  conditions: ReactNode;
}): Promise<ReactNode> {
  const t = await getTranslations('admin.entitlementTemplates');
  // 1472380d — employees two tables will share are looked for as well on the days still to come on which a table or a selection of
  // this leave type starts; without such a day nothing more is read.
  const lineages = new Set(data.templates.filter((x) => x.leaveTypeId === type.id).map((x) => x.lineageId));
  const startsLater =
    overlapDays({
      today: data.today,
      defaultLineageId: type.defaultEntitlementTemplateLineageId,
      tables: data.templates.filter((x) => x.leaveTypeId === type.id),
      selections: data.rules.filter((x) => lineages.has(x.templateLineageId)),
    }).length > 1;
  // The figures are one statement. If it cannot be read, the page still works: the line above the list says so and offers another try. So
  // does the list where an overlap may be missing.
  const [summary, ahead] = eventCycle
    ? [null, []]
    : await Promise.all([
        entitlementCoverageSummary(s, { leaveTypeId: type.id }).catch((e: unknown): EntitlementCoverageSummary | null => {
          console.error('entitlement coverage summary', e);
          return null;
        }),
        startsLater
          ? entitlementOverlapsAhead(s, { leaveTypeId: type.id }).catch((e: unknown) => {
              console.error('entitlement overlaps ahead', e);
              return null;
            })
          : [],
      ]);
  // This type's tables in force today (one version per table), for the list's filter and the carry card.
  const inForce = data.templates
    .filter((x) => x.leaveTypeId === type.id && x.validFrom <= data.today && (x.validTo == null || x.validTo > data.today))
    .map((x) => ({ lineageId: x.lineageId, name: x.name, carry: x.carry }));

  // a32e894e Stage 2 — carry forward by entitlement table, for the leave type in view.
  const carryCard = type.archived ? null : (
    <TableCarryCard
      s={s}
      typeId={type.id}
      leaveTypeName={type.name}
      fromYear={type.carryFromYear}
      tables={inForce}
      compare={sp.carryCompare === '1'}
    />
  );
  const step = {
    figures: summary,
    eventCycle,
    overlaps: overlapLabels([...(summary ? [{ asOf: summary.asOf, employees: summary.severalTables, perTable: summary.perTable }] : []), ...(ahead ?? [])]),
    overlapsUnread: !eventCycle && (summary === null || ahead === null),
    afterList: eventCycle ? null : carryCard,
  };

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{t('stepTitle')}</h2>
          <p className="text-sm text-muted-foreground">{eventCycle ? t('stepEventCycle') : t('stepDescription')}</p>
        </div>
        {eventCycle ? null : (
          <OpenTable leaveTypeId={type.id} table={NEW_TABLE} className={btnPrimary} data-testid="add-entitlement-table">
            + {t('list.add')}
          </OpenTable>
        )}
      </div>
      {conditions}
      {eventCycle ? null : <CoverageLine typeId={type.id} figures={summary} />}
      <EntitlementTablesBlock data={data} typeFilter={type.id} highlightTable={sp.table} step={step} showConfigHealth={false} showBenefitSchemes={false} />
      {eventCycle ? null : (
        <EmployeeCoverage
          key={type.id}
          leaveType={{ id: type.id, name: type.name }}
          tables={inForce.map(({ lineageId, name }) => ({ lineageId, name }))}
          sections={data.criteriaSections}
          today={data.today}
          hasOwnEligibility={summary?.hasOwnEligibility ?? false}
          following={followingTypes}
        />
      )}
      <OpenTableFromHash tables={openTables(data, type.id)} canCreate={!eventCycle} />
      <GoToLinkedPart />
    </>
  );
}

/**
 * b3a88b4c — Replacement Leave that follows Replacement Credit: one sentence, whom each company selects in Replacement Credit
 * Configuration (for reading only) and the way there. No figures, tables or form: there is no table to receive.
 */
async function FollowingReplacementCredit({ s, data }: { s: SessionContext; data: EntitlementTablesData }) {
  const tFollow = await getTranslations('admin.followReplacementCredit');
  const companies = await replacementCreditCompanies(s);
  const inScope = new Set(await getScopeIds(companies.map((c) => c.id)));
  const rows = companies
    .filter((c) => inScope.has(c.id))
    .map((c) => ({ ...c, href: `${leaveConfigScreenHref('leaveCreditRules')}?company=${encodeURIComponent(c.id)}` }));
  return (
    <>
      <Card data-testid="tables-from-replacement-credit">
        <p className="p-4 text-sm text-foreground">
          {tFollow('help')}{' '}
          <Link href={leaveConfigScreenHref('leaveCreditRules')} className="text-primary underline underline-offset-4">
            {tFollow('openConfiguration')}
          </Link>
        </p>
      </Card>
      <ReplacementCreditAssignment rows={rows} filterFields={usedFilterFields(rows, data.criteriaSections)} />
    </>
  );
}

/** The filters the companies' selections use, with only the choices they use: what a read-only list needs to name them. */
function usedFilterFields(rows: readonly ReplacementCreditCompany[], criteriaSections: readonly CriteriaSection[]): SelectionFilterField[] {
  const fields = criteriaSections.flatMap((section) => section.fields);
  return REQUEST_SELECTION_AXES.flatMap((name) => {
    const used = new Set(rows.flatMap((row) => row.selection?.criteria[name] ?? []));
    const field = fields.find((f) => f.name === name);
    return used.size > 0 && field
      ? [{ name, label: field.label, options: (field.options ?? []).filter((o) => used.has(o.value)).map(({ value, label }) => ({ value, label })) }]
      : [];
  });
}
