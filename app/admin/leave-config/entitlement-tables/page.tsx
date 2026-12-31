import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import Link from 'next/link';
import { redirect } from 'next/navigation';

import { requireAdmin } from '@/lib/authz';
import type { SessionContext } from '@/db/client';
// 3a4efe9f — the same resolver the block scopes itself with, so this page's caption and the table under it
// cannot disagree about whether a filter is in force.
import { resolveViewLeaveTypeId } from '@/lib/entitlement-tables-scope';
import { isCalendarDate } from '@/lib/calendar-date';
import type { EntitlementCoverageSummary } from '@/lib/entitlement-coverage';
import { overlapDays, overlapLabels } from '@/lib/entitlement-overlap';
import { leaveAssignmentForwardHref, leaveConfigTabHref, leaveTypeScreenHref, LEAVE_TABLES_HREF } from '@/lib/leave-configuration-tabs';
import { REQUEST_SELECTION_AXES } from '@/lib/replacement-request-selection';
import { getScopeIds } from '@/lib/scope';
import { cn } from '@/lib/utils';
import type { CriteriaSection } from '@/core/org-criteria-form';
import { entitlementCoverageSummary, entitlementOverlapsAhead, entitlementOverlapsToday, replacementCreditCompanies, type ReplacementCreditCompany } from '@/packs/leave/service';
import type { SelectionFilterField } from '@/components/employee-selection-drawer';
import { Card, ErrorBanner, Field, PageHeader, btnPrimary, inputCls } from '@/components/ui';
import { LeaveConfigMap, leaveConfigPageHeader, leaveConfigScreenHref } from '@/components/leave-config-map';
import { LeaveFollowUpJobs } from '@/components/leave/leave-follow-up-jobs';
import { LeaveTypeUnsavedGuard } from '@/components/leave-type-unsaved-guard';
import {
  EntitlementTablesBlock,
  loadEntitlementTablesData,
  type EntitlementTablesData,
} from '../../leave/entitlements/templates/entitlement-tables-block';
import { UncoveredEmployeesCard } from '../../leave/entitlements/templates/uncovered-employees';
import { CoverageCards } from './coverage-cards';
import { EmployeeCoverage } from './coverage-section';
import type { FollowingTypes } from './employee-tables';
import { GoToLinkedPart } from './go-to-linked-part';
import { EmployeeLookUp } from './look-up';
import { OpenSelectionFromHash } from './open-selection-from-hash';
import { ReplacementCreditAssignment } from './replacement-credit-assignment';
import { TableCarryCard } from './table-carry-card';
import { SavedConditionsBox, savedConditions } from '../types/eligibility-conditions';
import { leaveTypeMetadata, leaveTypeOfAddress } from '../types/leave-type-identity';
import { LeaveTypeScreenHeader } from '../types/leave-type-screen-header';
import { LeaveTypeStepBar } from '../types/leave-type-steps';
import { LEAVE_TYPE_WORKSPACE_ATTR, WORKSPACE_BODY_CLS, WORKSPACE_CLS, WORKSPACE_FOOT_CLS } from '../types/leave-type-workspace';
import { NoSaveBar } from '../types/tab-save';

/**
 * a6fe37fc — ENTITLEMENT TABLES (`/admin/leave-config/entitlement-tables`), and since ef42c78b THE ONE PAGE FOR WHO GETS HOW
 * MUCH: the tables, who each selects, the default, and which employee receives which.
 *
 * WITH A LEAVE TYPE IN THE ADDRESS it is step 3 of that leave type's screen: four figures, the default table, one list of
 * tables, Employee Coverage, the carry forward switch, and the table form. The Employee Assignment step is folded into it;
 * its address forwards here (lib/leave-configuration-tabs.ts `leaveAssignmentForwardHref`), and so does an explain link that
 * still names this page.
 *
 * WITHOUT ONE it stays the list of every leave type's tables with its filter, plus the look-up of one employee across leave
 * types and, on demand, the employees no table reaches. Coverage is about one leave type, so there are no figures here.
 *
 * ONE COMPONENT, SEVERAL MOUNT POINTS (IA §2.3): the rows, their controls and the form are `EntitlementTablesBlock`'s on both.
 *
 * COST. One leave type's page reads the tables' configuration and one summary statement (core/entitlement-coverage.ts), in
 * place of the measure of every leave type's tables the block took before. The list and the employee panel are read on demand.
 *
 * F49 (r212, the named-employee explain panel, IA §3.2) is the employee panel of Employee Coverage now: "Every table checked".
 *
 * THE HEADING without a leave type is the menu's own string (`leaveConfigPageHeader`), so the name in the menu and the name on
 * the page cannot drift; with one it is the leave type's name.
 */
export const generateMetadata = ({ searchParams }: { searchParams: Promise<{ leaveType?: string }> }) => leaveTypeMetadata(searchParams);

type Search = {
  error?: string;
  editTemplate?: string;
  editRule?: string;
  /**
   * 3a4efe9f (r369) — THE LEAVE TYPE FILTER, AS A QUERY PARAMETER ON THIS ADDRESS AND NOT A NEW ROUTE. A filter is a view of
   * this screen, not another screen, so it belongs in the query string — which is also what makes it linkable. Absent or
   * naming no live leave type ⇒ every leave type side by side, this screen's default.
   */
  leaveType?: string;
  /** 3a4efe9f — the table a deep link came here to show: highlighted, and scrolled to by the same link's
   *  `#table-<lineageId>` fragment. With `coverage=1` it is a filter of Employee Coverage instead. */
  table?: string;
  /** a32e894e Stage 2 — `1` draws the read-only carry forward comparison for the filtered leave type. */
  carryCompare?: string;
  /**
   * 3a4efe9f — the leave type to put the operator back on after a save, set by "+ New table" on that leave type's own
   * screen. It becomes the `embeddedLeaveTypeId` the create form posts. An id, never a URL: `returnFor`'s header records
   * that it is interpolated into a fixed internal path, so nothing hand-crafted can open a redirect through it.
   */
  returnTo?: string;
  /** ef42c78b — Employee Coverage and the look-up (./coverage-address.ts). The server reads only what changes what it draws. */
  coverage?: string;
  employee?: string;
  lookup?: string;
  asOf?: string;
  /** ef42c78b — `1` lists the employees no table reaches, of every leave type at once (all leave types only). */
  uncovered?: string;
  /** r212 — an older explain link. Its four parameters are carried over by the redirect below. */
  explainQ?: string;
  explainEmployment?: string;
  explainLeaveType?: string;
  explainAsOf?: string;
};

export default async function LeaveConfigEntitlementTablesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const s = await requireAdmin();
  const t = await getTranslations('admin.entitlementTemplates');
  const tCoverage = await getTranslations('admin.entitlementCoverage');
  const sp0 = await searchParams;
  // An explain link sent from the older screens still opens the same answer: the employee, the leave type and the day.
  if (sp0.explainQ != null || sp0.explainEmployment != null || sp0.explainLeaveType != null || sp0.explainAsOf != null) {
    redirect(leaveAssignmentForwardHref(sp0));
  }
  const sp: Search = sp0.coverage === '1' ? { ...sp0, table: undefined } : sp0;
  // a32e894e revision 4 — with a leave type in the address this is that leave type's own step: its shared header stands
  // above, and there is no leave type to choose. Without one it stays the list of every leave type's tables.
  const screenType = await leaveTypeOfAddress(sp.leaveType);
  // ea12f4c1 — a No Balance leave type has no Entitlement Table step: the address opens Basic Information, before the tables
  // are read.
  if (screenType?.noBalance) redirect(leaveTypeScreenHref(screenType.id, 'type', { error: sp.error }));
  const [data, overlaps]: [EntitlementTablesData, ReadonlyMap<string, number> | null] = await Promise.all([
    // ef42c78b — one leave type's page counts it with its own summary, so it reads no selection report; nor does the list of every one.
    loadEntitlementTablesData(s, { selection: false }),
    // 1472380d — that list marks the tables that share employees, by a narrow read of its own. If it cannot be read, the list stands
    // without the label and says so.
    screenType
      ? null
      : entitlementOverlapsToday(s).catch((e: unknown) => {
          console.error('entitlement tables: employees in more than one table', e);
          return null;
        }),
  ]);
  // 10b59703 — this is a TAB of Entitlements: the heading and the description are the row's, and the
  // tab row below says which tab.
  const header = await leaveConfigPageHeader('entitlementTables');
  /** The leave type the filter is actually on — resolved through the SAME pure function the block scopes
   *  itself with, so the caption and the table below it cannot disagree about whether a filter applied. An
   *  id naming nothing resolves to undefined here exactly as it does there, and the caption says "all". */
  const filteredType = data.leaveTypes.find(
    (x) => x.id === resolveViewLeaveTypeId({ typeFilter: sp.leaveType, known: data.leaveTypes }),
  );
  const filteredTypeName = filteredType?.name;
  // b3a88b4c — a type that follows Replacement Credit takes no table: who gets its days is chosen per company there.
  const following = filteredType?.followsReplacementCredit === true;
  const followingTypes: FollowingTypes = {
    ids: data.leaveTypes.filter((x) => x.followsReplacementCredit).map((x) => x.id),
    href: leaveConfigScreenHref('leaveCreditRules'),
  };
  // A typed or pasted day must be a real calendar day (2026-13-45 is not): otherwise it is reported and today is used.
  const badDay = sp.asOf != null && sp.asOf !== '' && !isCalendarDate(sp.asOf) ? sp.asOf : null;
  const banner = <ErrorBanner message={sp.error ?? (badDay ? tCoverage('invalidAsOf', { value: badDay }) : undefined)} />;

  if (screenType && filteredType) {
    // ea12f4c1 — the conditions saved on the leave type itself still decide who may take it; they are read here, with or
    // without a table.
    const conditions = <SavedConditionsBox conditions={await savedConditions(filteredType, data.profileOptions ?? {})} resting={following} />;
    const at = { type: screenType, current: 'entitlementTables' } as const;
    // Days per event or from Replacement Credits: no table is saved here.
    const noTables = following || screenType.eventCycle;
    return (
      // 10581fd1 — the same frame as the other steps (types/leave-type-workspace.ts). Each table is saved in its own form, so the
      // bar's Discard Changes and Save are greyed out and it says why; the ways out ask first when one of them is not saved.
      <LeaveTypeUnsavedGuard key={screenType.id} browserBack={false}>
        <div {...{ [LEAVE_TYPE_WORKSPACE_ATTR]: '' }} className={WORKSPACE_CLS}>
          <LeaveTypeScreenHeader type={screenType} />
          <NoSaveBar says={noTables ? undefined : tCoverage('eachTableSaves')} />
          {await LeaveTypeStepBar(at)}
          {banner}
          <div data-testid="leave-type-scroll-body" className={cn(WORKSPACE_BODY_CLS, 'space-y-6')}>
            {following ? (
              <>
                {conditions}
                <FollowingReplacementCredit s={s} data={data} />
              </>
            ) : (
              await oneLeaveType({ s, sp, data, type: filteredType, eventCycle: screenType.eventCycle, followingTypes, conditions })
            )}
            {/* No coverage list to open one employee in, so a link that names one opens that employee's tables across leave types. */}
            {noTables ? <EmployeeLookUp today={data.today} following={followingTypes} button={false} /> : null}
          </div>
          <div className={WORKSPACE_FOOT_CLS}><LeaveFollowUpJobs session={s} compact /></div>
        </div>
      </LeaveTypeUnsavedGuard>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title={header.title} description={header.description} />
      {/* `current="entitlementTables"` because this IS that tab of the Entitlements row. */}
      <LeaveConfigMap current="entitlementTables" />
      {banner}
      <LeaveFollowUpJobs session={s} />

      <Card>
        <div className="space-y-2 p-4 text-sm">
          {/* The tab's own one-liner leads its content, now that the header carries the row's. */}
          <p className="font-medium text-foreground">{t('pageDescription')}</p>
          <p className="text-muted-foreground">{t('intro')}</p>
          <p className="text-muted-foreground">{t('coexistNote')}</p>
          <p className="text-muted-foreground">{t('datedNote')}</p>
        </div>
      </Card>

      {/* ── 3a4efe9f (r369) · THE LEAVE TYPE FILTER ───────────────────────────────────────────────────
          A plain GET form, so this stays a server component and the filter is a URL the operator can send.
          Submitting drops `?table=` and `?editTemplate=` on purpose: both name a record inside whatever
          was on screen before, and carrying them across a change of filter would highlight or open a table
          the new filter does not show.

          ⚠️ THIS IS NOT THE HARDCODED FILTER RETURNING. The default — "All leave types", the empty value —
          is this screen's every-type view, unchanged, and it is what an operator who never touches the
          control sees. What the filter buys is a screen that KNOWS which leave type it is about, which is
          the only condition under which the create form's reach warning can be worded at all. Choosing one
          opens that leave type's own screen, whose header names it and whose list is the way to another. */}
      <Card>
        <form className="flex flex-wrap items-end gap-3 p-4" method="get">
          <Field label={t('filterLeaveType')}>
            <select className={inputCls} name="leaveType" defaultValue={sp.leaveType ?? ''}>
              {/* An EMPTY value clears the filter — the same "no choice is a real instruction" shape the
                  default-table picker uses, so the way out of a filter is the way into it. */}
              <option value="">{t('filterAllTypes')}</option>
              {data.leaveTypes
                .filter((x) => !x.archived)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </select>
          </Field>
          <button
            type="submit"
            className="h-9 rounded-md border border-input bg-card px-4 text-sm font-medium"
          >
            {t('filterApply')}
          </button>
          <div className="ml-auto flex flex-wrap items-center gap-3">
            {/* ef42c78b — the question the Employee Assignment page answered for every leave type at once. */}
            <EmployeeLookUp today={data.today} following={followingTypes} />
            {/* "+ New entitlement table" at the top right, opposite the filter. The create form is still at the
                foot of the list, so this is a jump to it rather than a second form. One definition, two ways in. */}
            <Link href="#new-entitlement-table" className="h-9 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
              {t('newTableJump')}
            </Link>
          </div>
          {/* ⚠️ THE LINE HAS TO FOLLOW THE FILTER, because it states what is on screen. A fixed sentence
              reading "Showing all leave types side by side" over a filtered list would be a caption that
              contradicts the table under it — and the sentence's job is to tell an operator who narrowed the
              screen how to widen it again. */}
          <p className="basis-full text-xs text-muted-foreground">
            {filteredTypeName ? t('filterHintScoped', { type: filteredTypeName }) : t('filterHint')}
          </p>
        </form>
      </Card>

      {/* F33 — unfiltered BY DEFAULT: no `leaveTypeId`, so with no filter chosen the Leave type column stays
          and the create form keeps its type picker.

          r270 — and two surfaces of the block are switched OFF here, both because this screen was drawing
          a second copy of something that already has one home:
            · `showConfigHealth={false}` (5527ce8f) — Leave balance health is the first thing on the Leave
              types tab, drawn there at page level; this tab drew the identical card above the tables.
            · `showBenefitSchemes={false}` (995387c6) — who a table selects is chosen on the table.
          No prop here names `leaveTypeId`, and two guards read the mount text to prove it: this mount carries NO
          HARDCODED leave type. What `typeFilter` adds is the operator's own choice, read from the URL. */}
      <EntitlementTablesBlock data={data} overlaps={overlaps} typeFilter={sp.leaveType} highlightTable={sp.table} returnToType={sp.returnTo} editTemplate={sp.editTemplate} editRule={sp.editRule} showConfigHealth={false} showBenefitSchemes={false} />
      <OpenSelectionFromHash tables={openTables(data)} />
      <GoToLinkedPart />

      {/* 9e2a89e9 — every employee no entitlement table reaches, whatever the leave type. It sweeps every active
          employee, so it is read when it is asked for. */}
      {sp.uncovered === '1' ? (
        <UncoveredEmployeesCard s={s} asOf={data.today} />
      ) : (
        <p className="text-sm">
          <Link href={`${LEAVE_TABLES_HREF}?uncovered=1`} scroll={false} className="font-medium text-primary underline underline-offset-4" data-testid="show-uncovered-employees">
            {tCoverage('showUncovered')}
          </Link>
        </p>
      )}
    </div>
  );
}

/** Tables whose newest version is open: those the form can edit, and so those whose employees can be selected. */
const openTables = (data: EntitlementTablesData, leaveTypeId?: string) =>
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
  sp: Search;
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
  // The figures are one statement. If it cannot be read, the page still works: the cards say so and offer another try. So does the
  // list where an overlap may be missing.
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
    afterList: eventCycle ? null : (
      <>
        <EmployeeCoverage
          key={type.id}
          leaveType={{ id: type.id, name: type.name }}
          tables={inForce.map(({ lineageId, name }) => ({ lineageId, name }))}
          sections={data.criteriaSections}
          today={data.today}
          hasOwnEligibility={summary?.hasOwnEligibility ?? false}
          following={followingTypes}
        />
        {carryCard}
      </>
    ),
  };
  const addTable = `${sp.editTemplate ? leaveConfigTabHref(LEAVE_TABLES_HREF, type.id) : ''}#new-entitlement-table`;

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{t('stepTitle')}</h2>
          <p className="text-sm text-muted-foreground">{eventCycle ? t('stepEventCycle') : t('stepDescription')}</p>
        </div>
        {eventCycle ? null : (
          <Link href={addTable} className={btnPrimary} data-testid="add-entitlement-table">
            + {t('list.add')}
          </Link>
        )}
      </div>
      {conditions}
      {eventCycle ? null : <CoverageCards typeId={type.id} figures={summary} />}
      <EntitlementTablesBlock data={data} typeFilter={type.id} highlightTable={sp.table} returnToType={sp.returnTo} editTemplate={sp.editTemplate} step={step} showConfigHealth={false} showBenefitSchemes={false} />
      <OpenSelectionFromHash tables={openTables(data, type.id)} />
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
