import { getTranslations } from 'next-intl/server';

import Link from 'next/link';
import { redirect } from 'next/navigation';

import { requireAdmin } from '@/lib/authz';
// 3a4efe9f — the same resolver the block scopes itself with, so this page's caption and the table under it
// cannot disagree about whether a filter is in force.
import { resolveViewLeaveTypeId } from '@/lib/entitlement-tables-scope';
import { isCalendarDate } from '@/lib/calendar-date';
import { editEntitlementTableHref, leaveAssignmentForwardHref, leaveTypeStepMovedHref, LEAVE_TABLES_HREF } from '@/lib/leave-configuration-tabs';
import { entitlementOverlapsToday } from '@/packs/leave/service';
import { ForwardAddress } from '@/components/forward-address';
import RouteLoading from '@/components/route-loading';
import { Card, ErrorBanner, Field, PageHeader, inputCls } from '@/components/ui';
import { LeaveConfigMap, leaveConfigPageHeader, leaveConfigScreenHref } from '@/components/leave-config-map';
import { LeaveFollowUpJobs } from '@/components/leave/leave-follow-up-jobs';
import {
  EntitlementTablesBlock,
  loadEntitlementTablesData,
  type EntitlementTablesData,
} from '../../leave/entitlements/templates/entitlement-tables-block';
import { UncoveredEmployeesCard } from '../../leave/entitlements/templates/uncovered-employees';
import type { FollowingTypes } from './employee-tables';
import { GoToLinkedPart } from './go-to-linked-part';
import { EmployeeLookUp } from './look-up';
import { ForwardSelection } from './open-table-from-hash';

/**
 * a6fe37fc — ENTITLEMENT TABLES (`/admin/leave-config/entitlement-tables`): the list of every leave type's tables with its filter, the
 * look-up of one employee across leave types and, on demand, the employees no table reaches. Coverage is about one leave type, so
 * there are no figures here.
 *
 * 10581fd1 — ONE LEAVE TYPE'S TABLES ARE A STEP OF THAT LEAVE TYPE'S SCREEN (./leave-type-tables-step.tsx, drawn by ../types/page.tsx). An
 * address that names a leave type here is an older one: it opens that step, with the filter, the table, the message and the `#part` it
 * asked for. Employee Assignment's addresses and older explain links do too (`leaveAssignmentForwardHref`).
 *
 * 45febbb2 — A TABLE IS MADE AND EDITED ON ITS LEAVE TYPE'S OWN STEP, in the drawer there: Edit, and a new table once its leave type is
 * chosen, open that step. The rows and their other controls are `EntitlementTablesBlock`'s on both (IA §2.3).
 *
 * THE HEADING is the menu's own string (`leaveConfigPageHeader`), so the name in the menu and the name on the page cannot drift.
 */
type Search = {
  error?: string;
  /** 45febbb2 — an older address of the form that edited a table here. */
  editTemplate?: string;
  editRule?: string;
  /** 3a4efe9f (r369) — the leave type filter. A well-formed one opens that leave type's own step; anything else is every leave type
   *  side by side, this screen's default. */
  leaveType?: string;
  /** 3a4efe9f — the table a deep link came here to show: highlighted, and scrolled to by the same link's
   *  `#table-<lineageId>` fragment. With `coverage=1` it is a filter of Employee Coverage instead. */
  table?: string;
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
  // 10581fd1 — a leave type's tables are a step of its own screen: forwarded before anything is read.
  const moved = leaveTypeStepMovedHref(LEAVE_TABLES_HREF, sp0);
  if (moved) {
    return (
      <>
        <ForwardAddress to={moved} />
        <RouteLoading />
      </>
    );
  }
  const [data, overlaps]: [EntitlementTablesData, ReadonlyMap<string, number> | null] = await Promise.all([
    loadEntitlementTablesData(s, { selection: false }),
    // 1472380d — the list marks the tables that share employees, by a narrow read of its own. If it cannot be read, the list stands
    // without the label and says so.
    entitlementOverlapsToday(s).catch((e: unknown) => {
      console.error('entitlement tables: employees in more than one table', e);
      return null;
    }),
  ]);
  // 45febbb2 — the table an older address edited here opens on its leave type's step.
  const edited = sp.editTemplate ? data.templates.find((x) => x.lineageId === sp.editTemplate && x.validTo == null) : undefined;
  if (edited) redirect(editEntitlementTableHref(edited.leaveTypeId, edited.lineageId));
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
  const followingTypes: FollowingTypes = {
    ids: data.leaveTypes.filter((x) => x.followsReplacementCredit).map((x) => x.id),
    href: leaveConfigScreenHref('leaveCreditRules'),
  };
  // A typed or pasted day must be a real calendar day (2026-13-45 is not): otherwise it is reported and today is used.
  const badDay = sp.asOf != null && sp.asOf !== '' && !isCalendarDate(sp.asOf) ? sp.asOf : null;
  const banner = <ErrorBanner message={sp.error ?? (badDay ? tCoverage('invalidAsOf', { value: badDay }) : undefined)} />;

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
          the only condition under which a new table can be typed at all (1472380d). Choosing one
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
            {/* "+ New entitlement table" at the top right, opposite the filter: a jump to the foot of the list, where HR
                chooses the leave type whose step creates it (1472380d). */}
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
          and a new table starts with the choice of its leave type.

          r270 — and two surfaces of the block are switched OFF here, both because this screen was drawing
          a second copy of something that already has one home:
            · `showConfigHealth={false}` (5527ce8f) — Leave balance health is the first thing on the Leave
              types tab, drawn there at page level; this tab drew the identical card above the tables.
            · `showBenefitSchemes={false}` (995387c6) — who a table selects is chosen on the table.
          No prop here names `leaveTypeId`, and two guards read the mount text to prove it: this mount carries NO
          HARDCODED leave type. What `typeFilter` adds is the operator's own choice, read from the URL. */}
      <EntitlementTablesBlock data={data} overlaps={overlaps} typeFilter={sp.leaveType} highlightTable={sp.table} editRule={sp.editRule} showConfigHealth={false} showBenefitSchemes={false} />
      <ForwardSelection leaveTypeOf={Object.fromEntries(data.templates.filter((x) => x.validTo == null).map((x) => [x.lineageId, x.leaveTypeId]))} />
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
