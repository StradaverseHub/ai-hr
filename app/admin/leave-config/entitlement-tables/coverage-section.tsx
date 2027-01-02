'use client';

/**
 * ef42c78b: EMPLOYEE COVERAGE of one leave type: which entitlement table each employee receives, as the resolver decides it
 * (core/entitlement-coverage.ts). Search, five filters, 50 employees a page, and one employee's panel.
 *
 * HOLDS STILL. The filters, the count line, the panel and the row under it keep their size whatever is chosen: the rows scroll
 * inside a panel of one height, the page a person is reading stays while the next is read, and a failed read is said inside the
 * same panel with Try again. The address is the state (./coverage-address.ts); nothing here draws the page again.
 *
 * READ WHEN IT IS NEEDED: when the list comes near the screen, or at once when the address asks for it.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Card, inputCls, pagerStepButtonCls, theadCls } from '@/components/ui';
import { MultiSelectPopover } from '@/components/ui/multi-select-popover';
import type { CriteriaSection } from '@/core/org-criteria-form';
import { COVERAGE_STATUSES, type EntitlementCoverageRow } from '@/lib/entitlement-coverage';
import { BELOW_LEAVE_TYPE_HEADER, EMPLOYEE_COVERAGE_ID } from '@/lib/leave-configuration-tabs';
import { cn } from '@/lib/utils';
import { listEntitlementCoverageAction } from './coverage-actions';
import { COVERAGE_LISTS, coverageViewFrom, type CoverageListParam } from './coverage-address';
import { NO_FILTERS } from './coverage-cards';
import { CoverageDrawer } from './coverage-drawer';
import type { FollowingTypes } from './employee-tables';
import { CoverageStatusBadge, useCoverageWords, type CoverageWords } from './coverage-words';
import { useTablesSearchParams, writeTablesAddress } from './tables-address';
import { useAnswer } from './use-answer';

const PAGE_SIZE = 50;
const SEARCH_WAIT_MS = 250;
const askPage = (question: string) => listEntitlementCoverageAction(JSON.parse(question));
export const coverageRowId = (employmentId: string) => `coverage-row-${employmentId}`;

export function EmployeeCoverage({
  leaveType,
  tables,
  sections,
  today,
  hasOwnEligibility,
  following,
}: {
  leaveType: { id: string; name: string };
  /** The leave type's tables in force, for the filter. */
  tables: readonly { lineageId: string; name: string }[];
  sections: readonly CriteriaSection[];
  today: string;
  /** The leave type has its own "Who is eligible" rule: the figures and this list are about tables only. */
  hasOwnEligibility: boolean;
  following: FollowingTypes;
}) {
  const t = useTranslations('admin.entitlementCoverage');
  const tSelection = useTranslations('admin.entitlementSelection');
  const words = useCoverageWords(sections);
  const params = useTablesSearchParams();
  const view = coverageViewFrom(params);
  const sectionRef = useRef<HTMLElement>(null);

  const [near, setNear] = useState(false);
  const wanted = view.asked || near;
  useEffect(() => {
    if (wanted || !sectionRef.current) return;
    if (typeof IntersectionObserver === 'undefined') {
      const timer = setTimeout(() => setNear(true), 0);
      return () => clearTimeout(timer);
    }
    const seen = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: '200px' });
    seen.observe(sectionRef.current);
    return () => seen.disconnect();
  }, [wanted]);

  const list = useAnswer(wanted ? JSON.stringify({ leaveTypeId: leaveType.id, filter: view.filter, cursor: view.cursor }) : null, askPage);
  const page = list.latest;

  /** Where Previous goes from each page opened here. A page opened from an address goes back to the first. */
  const [before, setBefore] = useState<Record<string, string | null>>({});

  const go = writeTablesAddress;

  // The search box types freely; the address follows a moment later. A search set from outside (a figure, Back) shows here.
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
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const search = (value: string, wait: number) => {
    if (timer.current) clearTimeout(timer.current);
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

  return (
    <>
      <Card>
        <section ref={sectionRef} id={EMPLOYEE_COVERAGE_ID} tabIndex={-1} aria-labelledby={`${EMPLOYEE_COVERAGE_ID}-title`} className={cn(BELOW_LEAVE_TYPE_HEADER, 'space-y-4 p-4 outline-none')} data-testid="employee-coverage">
          <div className="space-y-1">
            <h2 id={`${EMPLOYEE_COVERAGE_ID}-title`} className="text-base font-semibold">
              {t('title')}
            </h2>
            <p className="text-sm text-muted-foreground">{t('intro')}</p>
            {hasOwnEligibility ? <p className="text-sm text-muted-foreground" data-testid="coverage-own-eligibility">{t('ownEligibility')}</p> : null}
          </div>

          {/* 1deea391: an open filter list counts inside this box only, so to the rest of the page it stands at 10, as high as the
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
                if (timer.current) clearTimeout(timer.current);
                setText('');
                setWritten('');
                go({ ...NO_FILTERS, coverage: '1' });
              }}
              className={pagerStepButtonCls}
            >
              {t('clearFilters')}
            </button>
          </div>

          <div className="@container isolate overflow-hidden rounded-md border border-border">
            <div className="@container relative h-[36rem] overflow-auto" aria-busy={list.busy} data-testid="coverage-panel" tabIndex={0} role="group" aria-label={t('title')}>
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
                <CoverageTable rows={page.rows} words={words} opened={view.employee} onOpen={(employee) => go({ employee })} />
              )}
            </div>
            {/* On a phone the count has a line of its own: beside the two buttons it was cut off after its first word. */}
            <div className="flex h-19 flex-col border-t border-border px-3 text-sm @2xl:h-11 @2xl:flex-row @2xl:items-center @2xl:justify-between @2xl:gap-3">
              <p className="h-7 min-w-0 truncate pt-2 text-muted-foreground @2xl:h-auto @2xl:pt-0" data-testid="coverage-shown">
                {page ? t('shown', { shown: page.rows.length, total: page.totalIsCapped ? `${page.total}+` : String(page.total), size: PAGE_SIZE }) : ''}
              </p>
              <div className="flex grow shrink-0 items-center justify-between gap-4 @2xl:grow-0">
                <button
                  type="button"
                  className={pagerStepButtonCls}
                  disabled={!view.cursor}
                  onClick={() => go({ coverage: '1', cursor: (view.cursor && before[view.cursor]) || null })}
                >
                  {t('previousPage')}
                </button>
                <button
                  type="button"
                  className={pagerStepButtonCls}
                  disabled={!page?.nextCursor || list.busy}
                  onClick={() => {
                    const next = page!.nextCursor!;
                    setBefore((b) => ({ ...b, [next]: view.cursor }));
                    go({ coverage: '1', cursor: next });
                  }}
                >
                  {t('nextPage')}
                </button>
              </div>
            </div>
          </div>
        </section>
      </Card>
      <CoverageDrawer
        leaveType={leaveType}
        employmentId={view.employee}
        known={page?.rows.find((r) => r.employmentId === view.employee) ?? null}
        asOf={view.asOf}
        today={today}
        sections={sections}
        following={following}
        onAsOf={(asOf) => go({ asOf }, 'replaceState')}
        onClose={() => go({ employee: null, asOf: null })}
        returnFocusTo={(employmentId) => document.getElementById(coverageRowId(employmentId)) ?? sectionRef.current}
      />
    </>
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
  opened,
  onOpen,
}: {
  rows: readonly EntitlementCoverageRow[];
  words: CoverageWords;
  opened: string | null;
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
              <th key={key} scope="col" className={cn('sticky top-0 z-10 bg-muted px-2 py-2 font-medium [overflow-wrap:anywhere]', width)}>
                {t(`column.${key}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="block @4xl:table-row-group">
          {rows.map((r) => (
            <tr
              key={r.employmentId}
              className={cn('block border-b border-border py-2 @4xl:table-row @4xl:py-0', opened === r.employmentId && 'bg-muted/60')}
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
                  id={coverageRowId(r.employmentId)}
                  aria-haspopup="dialog"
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
