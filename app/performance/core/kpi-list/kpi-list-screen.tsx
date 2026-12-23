'use client';

/**
 * Performance Core slice E — the admin KPI list screen.
 *  - "Search in" over the people (OneHR: every admin list of people has Search in, `_search_in.html`, test_search_in):
 *    it filters by name, Employee ID or department, in the browser, over the list the server already scoped.
 *  - The table shows a fixed number of rows and scrolls inside itself, its heading row fixed (OneHR CLAUDE.md UI rules).
 *  - One action, Download, on the right (the slice D route). No Total KPI score and no talent: the rows are slice D's
 *    `PeopleTable` (lines as stored, a 2026 band only where the service returns one).
 *  - The correction form only when the server says the viewer is the super admin; BG and BU admins see the list only.
 */
import { useMemo, useState } from 'react';
import { Input, PageHeader, buttonVariants } from '@/components/ui';
import type { PersonView } from '@/packs/performance/onehr/core-read-service';
import { CORE_VIEW_LABELS, PeopleTable } from '../core-views';
import { CorrectionForm } from './correction-form';

export const KPI_LIST_LABELS = {
  title: 'KPI list',
  searchIn: 'Search in',
  searchPlaceholder: 'Name, Employee ID or department',
  noMatch: 'No one matches.',
} as const;
/** Rows shown before the table scrolls inside itself (about 10 rows of 2.5rem plus the heading). */
export const KPI_LIST_SCROLL_CLASS = 'max-h-[28rem] overflow-y-auto';

/**
 * The people table's own heading row stays in place. Its wrapper must not scroll too (a sticky heading holds to the nearest
 * scrolling box), and the headings of the record tables inside a row stay with their row.
 */
const PINNED_HEADING_CLASS = '[&>.ui-table-wrap]:overflow-visible [&>.ui-table-wrap>table>thead]:sticky [&>.ui-table-wrap>table>thead]:top-0 [&>.ui-table-wrap>table>thead]:z-10 [&>.ui-table-wrap>table>thead]:bg-card';

export function searchPeople(people: readonly PersonView[], query: string): PersonView[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...people];
  return people.filter((p) => [p.name, p.employeeNo, p.department ?? ''].some((v) => v.toLowerCase().includes(q)));
}

export function KpiListScreen({ people, canCorrect, downloadHref }: { people: readonly PersonView[]; canCorrect: boolean; downloadHref: string }) {
  const [query, setQuery] = useState('');
  const shown = useMemo(() => searchPeople(people, query), [people, query]);
  return (
    <div className="w-full space-y-6">
      <PageHeader
        title={KPI_LIST_LABELS.title}
        actions={<a href={downloadHref} download data-core-action="download" className={buttonVariants({ size: 'sm' })}>{CORE_VIEW_LABELS.download}</a>}
      />
      <label className="block max-w-sm">
        <span className="mb-1 block text-xs font-medium text-muted-foreground">{KPI_LIST_LABELS.searchIn}</span>
        <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={KPI_LIST_LABELS.searchPlaceholder} data-core-search-in />
      </label>
      <div className={`${KPI_LIST_SCROLL_CLASS} ${PINNED_HEADING_CLASS}`} data-core-scroll>
        {people.length && !shown.length ? <p className="text-sm text-muted-foreground">{KPI_LIST_LABELS.noMatch}</p> : <PeopleTable people={shown} />}
      </div>
      {canCorrect && <CorrectionForm people={people.filter((p) => p.hasRecord && p.record)} />}
    </div>
  );
}
