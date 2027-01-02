'use client';

/**
 * GENERATE ENTITLEMENT, WHO IS SELECTED (board 470dbc9d revision 2): how many employees the run is for and who they are, under the
 * choice of step 2, whichever way they were chosen. It says who is selected and nothing about what the run will do for them.
 *
 * THE SERVER SELECTS. The browser sends what HR chose and gets the number and one page back, by the function the run selects with; the
 * run selects again when it starts. A count is kept WITH the choices it belongs to: `known` is the answer to what the form holds now,
 * and nothing else is given as its number.
 *
 * IT HOLDS STILL. While the next answer is read the last one of the same method stays, dimmed. The list scrolls inside one box, whose
 * height does not depend on what it holds (598a34e2), and the lines above and below it keep one height each, whatever they say: so a
 * filter moves nothing. Only people picked one by one make a box that grows as they are picked, up to the same height.
 *
 * THE BOX TAKES THE HEIGHT THAT IS LEFT. With everybody in the entitlement tables the whole step fits into the window, and the box
 * grows into what the rest leaves (`grow`), in every look and language. With the filters, with the picking list and on a phone the page
 * is longer than the window whatever the box does. There its height is that of the window less `--around`, which is everything that is
 * seen together with it at the end of the page: the top bars, the pinned title, the number, the page buttons and Next. Measured in
 * test/generate-employee-box-598a34e2-rendered.test.ts.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { PagedSearchBox, PagedSearchPager, usePagedSearch, type PagedSearch, type SearchAnswer } from '@/components/paged-search';
import { tbodyCls, thCls, theadCls } from '@/components/ui';
import type { CriteriaValues } from '@/lib/criteria-values';
import { employeeCoverageHref } from '@/lib/leave-configuration-tabs';
import type { GenerationSelectedRow } from '@/lib/leave-generation-people';
import type { GenerationTargetMode } from '@/lib/leave-generation-status';
import { cn } from '@/lib/utils';
import type { LeaveGenerationSelectionPage } from '@/packs/leave/service';

/** What decides who is selected: the values the form would post. The month is not one of them. */
export type GenerationQuestion = {
  year: number;
  leaveTypeIds: string[];
  targetMode: GenerationTargetMode;
  criteria: CriteriaValues;
  employmentIds: string[];
};
export type SelectEmployees = (p: { asked: GenerationQuestion; search: string; after: string | null }) => Promise<SearchAnswer<LeaveGenerationSelectionPage>>;
type SelectedPage = LeaveGenerationSelectionPage & { to: GenerationQuestion };

const WAIT_MS = 250;
const ROW_HEIGHT = 48;
/** Never less than the column names and three rows, never more than the column names and a full page of 25. */
const BOX: Record<GenerationTargetMode, string> = {
  tables: 'grow shrink-0 basis-[clamp(var(--least),calc(100dvh_-_var(--around)),78rem)] sm:basis-[var(--least)] max-h-[78rem]',
  criteria: 'grow shrink-0 basis-[clamp(var(--least),calc(100dvh_-_var(--around)),78rem)] max-h-[78rem]',
  individual: 'max-h-[clamp(var(--least),calc(100dvh_-_var(--around)),78rem)]',
};
/** The column names and three rows. On a phone and a tablet also the bar that slides the box sideways, and half a row; on a computer no
 *  more than that, so the page buttons stand above the bar on a laptop of 1366 by 768. */
const LEAST = '[--least:14rem] lg:[--least:11.5rem]';
/** The highest case of the six languages that was measured, and room for a little more: a phone, a tablet, a computer in Atelier and
 *  Classic, and in Monolith. */
const AROUND = '[--around:44rem] sm:[--around:42rem] lg:[--around:27rem] lg:monolith:[--around:30rem]';
/** The number of employees keeps the room of four figures. */
const ROOM_FOR = 9999;
/** The names of the columns stay while the rows pass under them: nothing shows through, and the line below goes with them. */
const headCls = cn(thCls, 'border-b-0! bg-[color-mix(in_srgb,var(--muted)_50%,var(--card))] shadow-[inset_0_-1px_0_var(--border)] atelier:bg-sidebar');

/** The selection of what the form holds now. `active` false: it is not on screen, or there is nothing to ask yet. */
export function useGenerationSelection(select: SelectEmployees, question: GenerationQuestion, active: boolean) {
  const [asked, setAsked] = useState(question);
  useEffect(() => {
    if (asked === question) return;
    const timer = setTimeout(() => setAsked(question), WAIT_MS);
    return () => clearTimeout(timer);
  }, [asked, question]);
  /** The question whose last answer was a failure. */
  const [refused, setRefused] = useState<GenerationQuestion | null>(null);
  const load = useCallback(
    async (at: { search: string; after: string | null }): Promise<SearchAnswer<SelectedPage>> => {
      const answer = await select({ asked, ...at }).catch((): SearchAnswer<LeaveGenerationSelectionPage> => ({ ok: false, error: '' }));
      if (answer.ok) return { ok: true, value: { ...answer.value, to: asked } };
      setRefused(asked);
      return answer;
    },
    [asked, select],
  );
  const list = usePagedSearch<GenerationSelectedRow, string, SelectedPage>(load, active);
  const known = active && list.page?.to === question ? list.page : null;
  const failed = active && known === null && refused === question && !list.busy;
  return { list, known, failed, busy: active && (asked !== question || list.busy || (known === null && !failed)) };
}
export type GenerationSelection = ReturnType<typeof useGenerationSelection>;

/** A number that could not be read, and the way to ask again. */
export function SelectionFailed({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations('admin.leave');
  const tPage = useTranslations('components.pagedSearch');
  return (
    <span className="text-destructive">
      {t('generateMatchedUnknown')}{' '}
      <button type="button" onClick={onRetry} className="font-medium underline underline-offset-4">
        {tPage('retry')}
      </button>
    </span>
  );
}

export function GenerateSelection({
  selection,
  mode,
  chosen,
  filtered,
}: {
  selection: GenerationSelection;
  mode: GenerationTargetMode;
  /** Employees picked one by one. */
  chosen: number;
  /** At least one filter is in use. */
  filtered: boolean;
}) {
  const t = useTranslations('admin.leave');
  const tGenerate = useTranslations('admin.leaveGenerate');
  const tSelected = useTranslations('admin.leaveGenerate.selected');
  const tCriteria = useTranslations('admin.leave.adjustmentsCriteria');
  const { list, busy, failed } = selection;
  const nobodyPicked = mode === 'individual' && chosen === 0;
  // The last answer for the same method. The people of a list that was cleared do not come back while the next is read.
  const page = nobodyPicked || failed || list.page?.to.targetMode !== mode ? null : list.page;
  const rows = page?.rows ?? [];
  const query = list.search.trim();
  const empty = nobodyPicked || (page !== null && rows.length === 0);
  const selected = nobodyPicked ? 0 : (page?.selected ?? null);
  const by: 'byTables' | 'byPicks' | 'byFilters' | 'byNoFilter' =
    mode === 'tables' ? 'byTables' : mode === 'individual' ? 'byPicks' : filtered ? 'byFilters' : 'byNoFilter';
  /** "33 employees selected with no filter chosen". */
  const said = (count: number, how: typeof by, figure?: string) => (
    <>
      <span className="font-semibold">
        {tSelected.rich('count', {
          count,
          big: (chunks: ReactNode) => <span data-figure={figure} className="text-3xl tabular-nums">{chunks}</span>,
        })}
      </span>{' '}
      <span className="text-muted-foreground">{tSelected(how)}</span>
    </>
  );
  const line = 'col-start-1 row-start-1 flex min-h-10 flex-wrap items-baseline gap-x-2 text-sm';
  const outside = mode === 'tables' ? (page?.outside ?? null) : null;
  const pages: PagedSearch = nobodyPicked
    ? { ...list, page: { rows: [], next: null, total: { count: 0, capped: false } }, error: null, previous: null, next: null }
    : page === null
      ? { ...list, page: null, previous: null, next: null }
      : list;
  // Other employees are read from the first one; the same ones, read again, stay where HR was.
  const box = useRef<HTMLDivElement>(null);
  const shown = `${mode} ${rows.map((r) => r.employmentId).join(' ')}`;
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = 0;
  }, [shown]);
  return (
    <section aria-busy={busy} data-testid="generate-selected" className={cn('flex min-w-0 flex-col gap-2', mode !== 'individual' && 'grow')}>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {/* The longest it may say is drawn unseen in the same place, so the line is as high for one employee as for thousands, in every
            language and at every width, and the list below it does not move. */}
        <div className="grid min-w-0 grid-cols-1">
          <p role="status" className={cn(line, 'transition-opacity', busy && 'opacity-60')}>
            {selected !== null ? said(selected, by, 'selected')
              : failed ? <SelectionFailed onRetry={list.refresh} />
                : <span className="text-muted-foreground">{t('adjustmentsMatchedPending')}</span>}
          </p>
          {(mode === 'criteria' ? (['byFilters', 'byNoFilter'] as const) : [by]).map((how) => (
            <p key={how} aria-hidden className={cn(line, 'invisible')}>{said(Math.max(selected ?? 0, ROOM_FOR), how)}</p>
          ))}
        </div>
        <PagedSearchBox list={list} label={tGenerate('search')} placeholder={tGenerate('search')} className="w-full shrink-0 lg:w-72" />
      </div>
      {mode === 'tables' ? (
        // Its place is kept while the number is read, and where nobody is left out.
        <p className={cn('min-h-10 text-sm text-muted-foreground transition-opacity sm:min-h-5', busy && 'opacity-60')} data-testid="generate-outside">
          {outside && outside.employees === 0 ? tSelected('outsideNone') : null}
          {outside && outside.employees > 0 ? (
            <>
              {tSelected('outside', { count: outside.employees })}{' '}
              {outside.leaveType ? (
                <Link href={employeeCoverageHref(outside.leaveType.id, { status: 'uncovered' })} className="font-medium text-primary underline underline-offset-4 hover:no-underline">
                  {tSelected('outsideLink', { type: outside.leaveType.name })}
                </Link>
              ) : null}
            </>
          ) : null}
        </p>
      ) : null}
      {/* The one box that scrolls, both ways. At its end the page goes on. `isolate`: its column names never come over the page. Its
          scrollbar is there for one employee too: Safari's engine keeps no room free for one that comes and goes, and the columns moved. */}
      <div
        ref={box}
        role="region"
        aria-label={tSelected('title')}
        tabIndex={0}
        data-testid="generate-selected-list"
        className={cn(
          'report-scroll relative isolate overflow-x-auto overflow-y-scroll rounded-md border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
          LEAST,
          AROUND,
          BOX[mode],
        )}
      >
        <table aria-label={tSelected('title')} className="w-full min-w-[56rem] table-fixed text-sm [&_tr[data-employee]>td]:py-1!">
          <colgroup>
            <col className="w-[30%]" />
            <col className="w-[28%]" />
            <col className="w-[20%]" />
            <col />
          </colgroup>
          <thead className={cn(theadCls, 'sticky top-0 z-10')}>
            <tr>
              <th scope="col" className={headCls}>{t('generateIssuesEmployee')}</th>
              <th scope="col" className={headCls}>{tCriteria('company')}</th>
              <th scope="col" className={headCls}>{tCriteria('department')}</th>
              <th scope="col" className={headCls}>{tCriteria('position')}</th>
            </tr>
          </thead>
          <tbody className={cn(tbodyCls, 'transition-opacity', busy && 'opacity-60')}>
            {rows.map((r) => (
              <tr key={r.employmentId} data-employee={r.employmentId} style={{ height: ROW_HEIGHT }}>
                <td className="px-3 py-1">
                  <span className="block truncate font-medium" title={r.name}>{r.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{r.employeeCode ?? '–'}</span>
                </td>
                {[r.company, r.department, r.position].map((value, i) => (
                  <td key={i} className="px-3 py-1"><span className="block truncate" title={value ?? undefined}>{value ?? '–'}</span></td>
                ))}
              </tr>
            ))}
            {empty ? (
              <tr style={{ height: ROW_HEIGHT }}>
                <td colSpan={4} className="px-3 py-1 text-muted-foreground">
                  {nobodyPicked ? t('generateEmployeeNonePicked') : query ? t('generateEmployeeNoMatch', { query }) : tSelected(mode === 'tables' ? 'nobodyTables' : 'nobodyFilters')}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <PagedSearchPager list={pages} outlined />
    </section>
  );
}
