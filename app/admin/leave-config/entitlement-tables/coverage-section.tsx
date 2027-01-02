'use client';

/**
 * ef42c78b: EMPLOYEE COVERAGE of one leave type: which entitlement table each employee receives, as the resolver decides it
 * (core/entitlement-coverage.ts). Search, five filters, 50 employees a page, and one employee's answer.
 *
 * 45febbb2: IT OPENS ONLY WHEN SOMEBODY ASKS FOR IT, in a wide drawer: from the line above the list of tables, from a table's number
 * of employees, and from links on other pages. The address is the state (./coverage-address.ts), so Back closes it, and nothing is read
 * before it is open. One employee is a view of the same drawer, with a way back to the list, which stays as it was behind it.
 *
 * HOLDS STILL. The filters, the count line, the heading and the foot with the pages keep their place and size whatever is chosen: the
 * rows are last, the page a person is reading stays while the next is read, and a failed read is said above the rows with Try again.
 * The drawer has one scroll bar: the heading of the list stays in view, and so does the foot.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { inputCls, pagerStepButtonCls, theadCls } from '@/components/ui';
import { Drawer } from '@/components/ui/drawer';
import { MultiSelectPopover } from '@/components/ui/multi-select-popover';
import type { CriteriaSection } from '@/core/org-criteria-form';
import { COVERAGE_STATUSES, type EntitlementCoverageRow } from '@/lib/entitlement-coverage';
import { openTableOf } from '@/lib/leave-configuration-tabs';
import { cn } from '@/lib/utils';
import { listEntitlementCoverageAction } from './coverage-actions';
import { COVERAGE_CLOSED, COVERAGE_LISTS, NO_FILTERS, coverageViewFrom, type CoverageListParam, type CoverageView } from './coverage-address';
import { CoverageOfOne, askableDay, useCoverageOf } from './coverage-drawer';
import { CoverageStatusBadge, useCoverageWords, type CoverageWords } from './coverage-words';
import { DrawerView, STEADY_BODY, useDrawerView } from './drawer-view';
import type { FollowingTypes } from './employee-tables';
import { useTablesSearchParams, writeTablesAddress } from './tables-address';
import { useAnswer } from './use-answer';

const PAGE_SIZE = 50;
const SEARCH_WAIT_MS = 250;
const askPage = (question: string) => listEntitlementCoverageAction(JSON.parse(question));
const go = writeTablesAddress;

type CoverageProps = {
  leaveType: { id: string; name: string };
  /** The leave type's tables in force, for the filter. */
  tables: readonly { lineageId: string; name: string }[];
  sections: readonly CriteriaSection[];
  today: string;
  /** The leave type has its own "Who is eligible" rule: this list is about tables only. */
  hasOwnEligibility: boolean;
  following: FollowingTypes;
};

export function EmployeeCoverage(props: CoverageProps) {
  const params = useTablesSearchParams();
  const { asked, employee } = coverageViewFrom(params);
  // One drawer at a time: an address that names a table as well opens the table.
  const wanted = (asked || employee !== null) && openTableOf(params) === '';
  const address = params.toString();
  /** What it holds, also while it slides out. Another `times` reads everything anew. */
  const [drawer, setDrawer] = useState({ open: false, address: '', times: 0 });
  if (wanted ? !drawer.open || drawer.address !== address : drawer.open) {
    setDrawer(wanted ? { open: true, address, times: drawer.open ? drawer.times : drawer.times + 1 } : { ...drawer, open: false });
  }
  if (drawer.times === 0) return null;
  return <CoverageDrawer key={drawer.times} {...props} open={drawer.open} view={coverageViewFrom(new URLSearchParams(drawer.address))} />;
}

function CoverageDrawer({ leaveType, tables, sections, today, hasOwnEligibility, following, open, view }: CoverageProps & { open: boolean; view: CoverageView }) {
  const t = useTranslations('admin.entitlementCoverage');
  const tSelection = useTranslations('admin.entitlementSelection');
  const words = useCoverageWords(sections);
  const { employee } = view;
  const asOf = view.asOf && askableDay(view.asOf) && view.asOf !== today ? view.asOf : null;
  const detail = useCoverageOf(leaveType.id, employee, asOf);
  const list = useAnswer(view.asked ? JSON.stringify({ leaveTypeId: leaveType.id, filter: view.filter, cursor: view.cursor }) : null, askPage);
  const page = list.latest;
  const { box, leaveForm } = useDrawerView(employee === null ? null : 'employee');
  const rowsRef = useRef<HTMLDivElement>(null);

  /** Where Previous goes from each page opened here. A page opened from an address goes back to the first. */
  const [before, setBefore] = useState<Record<string, string | null>>({});

  // The search box types freely; the address follows a moment later. A search set from outside (Back, a link) shows here.
  const q = view.filter.q ?? '';
  const [text, setText] = useState(q);
  const [written, setWritten] = useState(q);
  const [lastQ, setLastQ] = useState(q);
  if (q !== lastQ) {
    setLastQ(q);
    if (q !== written) {
      setWritten(q);
      setText(q);
    }
  }
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopSearch = () => clearTimeout(timer.current);
  // A search typed a moment before the drawer closed would open it again.
  useEffect(() => {
    if (open) return () => clearTimeout(timer.current);
  }, [open]);
  const search = (value: string, wait: number) => {
    stopSearch();
    timer.current = setTimeout(() => {
      setWritten(value.trim());
      go({ coverage: '1', q: value.trim(), cursor: null }, 'replaceState');
    }, wait);
  };

  const options: Record<CoverageListParam, { id: string; name: string }[]> = {
    company: (words.field('companyIds')?.options ?? []).map((o) => ({ id: o.value, name: o.label })),
    grade: (words.field('gradeIds')?.options ?? []).map((o) => ({ id: o.value, name: o.label })),
    type: (words.field('employmentTypes')?.options ?? []).map((o) => ({ id: o.value, name: o.label })),
    table: tables.map((x) => ({ id: x.lineageId, name: x.name })),
    status: COVERAGE_STATUSES.map((s) => ({ id: s, name: t(`status.${s}`) })),
  };
  const chosen = (name: CoverageListParam) => new Set<string>(view.filter[COVERAGE_LISTS[name]] ?? []);
  const narrowed = q !== '' || (Object.keys(COVERAGE_LISTS) as CoverageListParam[]).some((name) => chosen(name).size > 0);
  const onlyUncovered = !q && view.filter.statuses?.join() === 'uncovered' && !(['company', 'grade', 'type', 'table'] as const).some((name) => chosen(name).size > 0);
  const total = page ? (page.totalIsCapped ? t('employeesCapped', { total: page.total }) : t('employees', { total: page.total })) : t('loading');

  /** To another page of the list: from its first row, when that is out of sight. */
  const turnTo = (cursor: string | null) => {
    go({ coverage: '1', cursor });
    const rows = rowsRef.current, body = rows?.closest('[data-drawer-body]');
    if (rows && body && rows.getBoundingClientRect().top < body.getBoundingClientRect().top) rows.scrollIntoView?.({ block: 'start' });
  };
  const toList = () => go({ coverage: '1', employee: null, asOf: null });

  const known = employee === null ? null : (detail.value ?? page?.rows.find((r) => r.employmentId === employee) ?? null);
  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        // Opened on one employee alone, a `table` in the address is not a filter: it marks that table on the step.
        if (!next) go(view.asked ? COVERAGE_CLOSED : { employee: null, asOf: null }, 'replaceState');
      }}
      onCloseAutoFocus={(event) => {
        // A link in here that leads to a table has given that table's row, or its drawer, the focus already.
        if (document.activeElement && document.activeElement !== document.body) event.preventDefault();
      }}
      onEscapeKeyDown={(event) => {
        // From one employee of the list, one step back. Where a link opened the employee alone there is no list behind.
        if (employee === null || !view.asked) return;
        event.preventDefault();
        toList();
      }}
      title={employee === null ? t('title') : (known?.employeeName ?? t('employeeDetails'))}
      description={employee === null ? leaveType.name : known?.employeeCode ? t('employeeIdIs', { id: known.employeeCode }) : t('employeeDetailsOf', { type: leaveType.name })}
      width="wide"
      // Nine columns side by side need more than two thirds of a usual window; the page stays in sight beside it.
      className={cn('lg:w-[min(72rem,calc(100vw-4rem))]', STEADY_BODY)}
      footer={employee !== null ? (
        <div className="flex justify-end">
          <button type="button" className={cn(pagerStepButtonCls, 'pointer-coarse:min-h-11')} onClick={toList} data-testid="coverage-back">
            {t('back')}
          </button>
        </div>
      ) : (
        // On a phone the count has a line of its own: beside the two buttons it was cut off after its first word.
        <div className="flex flex-col gap-1 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <p className="h-5 min-w-0 truncate text-muted-foreground" data-testid="coverage-shown">
            {page ? t('shown', { shown: page.rows.length, total: page.totalIsCapped ? `${page.total}+` : String(page.total), size: PAGE_SIZE }) : ''}
          </p>
          <div className="flex shrink-0 items-center justify-between gap-4">
            <button type="button" className={cn(pagerStepButtonCls, 'pointer-coarse:min-h-11')} disabled={!view.cursor} onClick={() => turnTo((view.cursor && before[view.cursor]) || null)}>
              {t('previousPage')}
            </button>
            <button
              type="button"
              className={cn(pagerStepButtonCls, 'pointer-coarse:min-h-11')}
              disabled={!page?.nextCursor || list.busy}
              onClick={() => {
                const next = page!.nextCursor!;
                setBefore((b) => ({ ...b, [next]: view.cursor }));
                turnTo(next);
              }}
            >
              {t('nextPage')}
            </button>
          </div>
        </div>
      )}
    >
      <div ref={box}>
        {view.asked ? (
          // Out of sight behind one employee, and still there: the way back finds it as it was.
          <div className={employee === null ? 'space-y-4' : 'hidden'} data-testid="employee-coverage">
            <div className="space-y-1 text-sm text-muted-foreground">
              <p>{t('intro')}</p>
              {hasOwnEligibility ? <p data-testid="coverage-own-eligibility">{t('ownEligibility')}</p> : null}
            </div>

            {/* 1deea391: an open filter list counts inside this box only, so to the rest of the drawer it stands at 10, as high as the
                table's heading. The table's box is isolated, which keeps its heading inside it, under the list. */}
            <div className="@container relative z-10">
              <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @3xl:grid-cols-3 @5xl:grid-cols-[minmax(0,1.5fr)_repeat(5,minmax(0,1fr))]" data-testid="coverage-filters">
                <label className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-muted-foreground">
                  {t('search')}
                  <input
                    type="search"
                    className={inputCls}
                    value={text}
                    maxLength={100}
                    placeholder={t('searchPlaceholder')}
                    onChange={(e) => {
                      setText(e.target.value);
                      search(e.target.value, SEARCH_WAIT_MS);
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter') return;
                      e.preventDefault();
                      search(text, 0);
                    }}
                  />
                </label>
                {(Object.keys(COVERAGE_LISTS) as CoverageListParam[]).map((name) => (
                  <MultiSelectPopover
                    key={name}
                    label={t(`filter.${name}`)}
                    allLabel={t('all')}
                    options={options[name]}
                    selected={chosen(name)}
                    onChange={(next) => go({ coverage: '1', [name]: [...next], cursor: null })}
                    searchPlaceholder={tSelection('filterSearchPlaceholder')}
                    selectAllLabel={tSelection('filterSelectAll')}
                    clearAllLabel={tSelection('filterClearAll')}
                    selectedCount={(n) => tSelection('filterSelectedCount', { count: n })}
                    triggerClassName="w-full"
                    listClassName="report-scroll"
                    panelClassName={name === 'table' || name === 'status' ? '@5xl:left-auto @5xl:right-0' : undefined}
                  />
                ))}
              </div>
            </div>

            <div className="flex h-6 items-center justify-between gap-3 text-sm">
              <p role="status" data-testid="coverage-count">
                {total}
              </p>
              <button
                type="button"
                disabled={!narrowed}
                onClick={() => {
                  stopSearch();
                  setText('');
                  setWritten('');
                  go({ ...NO_FILTERS, coverage: '1' });
                }}
                className={pagerStepButtonCls}
              >
                {t('clearFilters')}
              </button>
            </div>

            <div ref={rowsRef} className="@container isolate rounded-md border border-border" aria-busy={list.busy} data-testid="coverage-panel" role="group" aria-label={t('title')}>
              {list.error !== null ? (
                <p role="alert" className="border-b border-border px-3 py-3 text-sm text-destructive">
                  {list.error || t('listFailed')}{' '}
                  <button type="button" onClick={list.retry} className="font-medium underline underline-offset-4">
                    {t('tryAgain')}
                  </button>
                </p>
              ) : null}
              {!page ? (
                list.error === null ? <p className="px-3 py-3 text-sm text-muted-foreground">{t('loading')}</p> : null
              ) : page.rows.length === 0 ? (
                <p className="px-3 py-3 text-sm text-muted-foreground" data-testid="coverage-empty">
                  {onlyUncovered ? t('noneUncovered') : t('noneFound')}
                </p>
              ) : (
                <CoverageTable
                  rows={page.rows}
                  words={words}
                  onOpen={(employmentId) => {
                    leaveForm();
                    go({ employee: employmentId });
                  }}
                />
              )}
            </div>
          </div>
        ) : null}
        {employee === null ? null : (
          <DrawerView>
            <CoverageOfOne
              key={employee}
              leaveType={leaveType}
              employmentId={employee}
              detail={detail}
              asOf={asOf}
              today={today}
              sections={sections}
              following={following}
              onAsOf={(next) => go({ asOf: next }, 'replaceState')}
            />
          </DrawerView>
        )}
      </div>
    </Drawer>
  );
}

/** Labelled lines while the panel is narrow, nine columns from 56rem on. The panel's own width decides, not the window's. The
 *  theme gives a table cell a height of its own, which in a labelled line would print one field over the next. */
const CELL =
  'flex h-auto! min-w-0 items-baseline gap-3 px-3 py-1 [overflow-wrap:anywhere] @4xl:table-cell @4xl:px-2 @4xl:py-2 @4xl:align-top';
const COLUMNS = [
  // Wide enough for an ID of nine capitals and digits on one line from a 1280 pixel window with the side menu open.
  ['employeeId', '@4xl:w-[11%]'],
  ['employeeName', '@4xl:w-[13%]'],
  ['company', '@4xl:w-[13%]'],
  ['jobGrade', '@4xl:w-[12%]'],
  ['employmentType', '@4xl:w-[10%]'],
  ['applicableTable', '@4xl:w-[10%]'],
  ['yearsOfService', '@4xl:w-[8%]'],
  ['entitledDays', '@4xl:w-[8%]'],
  ['status', '@4xl:w-[15%]'],
] as const;

function CoverageTable({
  rows,
  words,
  onOpen,
}: {
  rows: readonly EntitlementCoverageRow[];
  words: CoverageWords;
  onOpen: (employmentId: string) => void;
}) {
  const t = useTranslations('admin.entitlementCoverage');
  const label = (key: (typeof COLUMNS)[number][0]) => (
    <span className="w-32 shrink-0 text-xs text-muted-foreground @4xl:hidden">{t(`column.${key}`)}</span>
  );
  const quiet = (text: string) => <span className="text-muted-foreground">{text}</span>;
  return (
    <div data-stacked-table>
      <table className="block w-full text-left text-sm @4xl:table @4xl:table-fixed" data-wrap-headings data-testid="coverage-table">
        <thead className={cn(theadCls, 'hidden @4xl:table-header-group')}>
          <tr>
            {COLUMNS.map(([key, width]) => (
              <th key={key} scope="col" className={cn('sticky -top-4 z-10 bg-muted px-2 py-2 font-medium [overflow-wrap:anywhere] first:rounded-tl-md last:rounded-tr-md', width)}>
                {t(`column.${key}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="block @4xl:table-row-group">
          {rows.map((r) => (
            <tr
              key={r.employmentId}
              className="block border-b border-border py-2 last:border-b-0 @4xl:table-row @4xl:py-0"
              data-testid="coverage-row"
            >
              <td className={CELL}>
                {label('employeeId')}
                <span className="min-w-0">{r.employeeCode ?? quiet(t('notRecorded'))}</span>
              </td>
              <td className={CELL}>
                {label('employeeName')}
                {/* Not the class `underline`: in a table the theme redraws that as a small row action (app/atelier.css). */}
                <button
                  type="button"
                  onClick={() => onOpen(r.employmentId)}
                  className="min-w-0 text-left font-medium text-primary underline-offset-4 outline-none hover:[text-decoration-line:underline] focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  {r.employeeName}
                </button>
              </td>
              <td className={CELL}>
                {label('company')}
                <span className="min-w-0">{r.companyName}</span>
              </td>
              <td className={CELL}>
                {label('jobGrade')}
                <span className="min-w-0">{r.gradeName ?? quiet(t('notRecorded'))}</span>
              </td>
              <td className={CELL}>
                {label('employmentType')}
                <span className="min-w-0">{r.employmentType ? words.employmentType(r.employmentType) : quiet(t('notRecorded'))}</span>
              </td>
              <td className={CELL}>
                {label('applicableTable')}
                <span className="min-w-0">{r.table?.name ?? quiet(t('noTable'))}</span>
              </td>
              <td className={CELL}>
                {label('yearsOfService')}
                <span className="min-w-0">{words.years(r.years)}</span>
              </td>
              <td className={CELL}>
                {label('entitledDays')}
                <span className="min-w-0 tabular-nums">{r.entitledDays === null ? quiet(t('noTable')) : words.days(r.entitledDays)}</span>
              </td>
              <td className={CELL}>
                {label('status')}
                <span className="min-w-0 space-y-1">
                  <CoverageStatusBadge status={r.status} />
                  {r.reason ? <span className="block text-xs text-muted-foreground">{words.reason(r.reason)}</span> : null}
                  {r.eligibleForLeaveType ? null : <span className="block text-xs text-muted-foreground">{t('notEligible')}</span>}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
