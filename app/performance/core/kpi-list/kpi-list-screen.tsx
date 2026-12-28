/**
 * Performance Core slice E — the admin KPI list screen, one page of people at a time.
 *  - "Search in" (OneHR: every admin list of people has Search in, `_search_in.html`, test_search_in) asks the server for
 *    a name, Employee ID or department over the whole list, not the page shown. It is a plain GET form, so it works
 *    without JavaScript and a search can be linked to.
 *  - The table shows a fixed number of rows and scrolls inside itself, its heading row fixed (OneHR UI rule).
 *  - One action, Download, on the right (the slice D route): always the whole list, never the page or the search. No
 *    Total KPI score and no talent: the rows are slice D's `PeopleTable` (lines as stored, a 2026 band only where the
 *    service returns one).
 *  - The correction form only when the server says the viewer is the super admin; BG and BU admins see the list only. It
 *    is the one part that runs in the browser, and it is sent only the names and records it offers.
 */
import type { ReactNode } from 'react';
import Form from 'next/form';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button, Card, Input, PageHeader } from '@/components/ui';
import { DEFAULT_PAGE_SIZE, pageHref, type PageSize } from '@/lib/pagination';
import type { PersonView } from '@/packs/performance/onehr/core-read-service';
import { DownloadAction, PeopleTable } from '../core-views';
import { CorrectionForm } from './correction-form';

export const KPI_LIST_PATH = '/performance/core/kpi-list';
/** Rows shown before the table scrolls inside itself (about 10 rows of 2.5rem plus the heading). */
export const KPI_LIST_SCROLL_CLASS = 'max-h-[28rem] overflow-y-auto';

/**
 * The people table's own heading row stays in place. Its wrapper must not scroll too (a sticky heading holds to the nearest
 * scrolling box), and the headings of the record tables inside a row stay with their row. The card draws the border.
 */
const PINNED_HEADING_CLASS = '[&>.ui-table-wrap]:overflow-visible [&>.ui-table-wrap]:rounded-none [&>.ui-table-wrap]:border-0 [&>.ui-table-wrap>table>thead]:sticky [&>.ui-table-wrap>table>thead]:top-0 [&>.ui-table-wrap>table>thead]:z-10 [&>.ui-table-wrap>table>thead]:bg-card';

export function KpiListScreen({ people, showResults, search, size, canCorrect, downloadHref, pager }: {
  people: readonly PersonView[]; showResults: boolean; search: string; size: PageSize; canCorrect: boolean; downloadHref: string; pager: ReactNode;
}) {
  const t = useTranslations('performanceCore');
  const keptSize = size === DEFAULT_PAGE_SIZE ? undefined : String(size);
  const correctable = people.flatMap((p) => (p.hasRecord && p.record ? [{ employmentId: p.employmentId, employeeNo: p.employeeNo, name: p.name, record: p.record }] : []));
  return (
    <div className="w-full space-y-6">
      <PageHeader title={t('titles.list')} actions={<DownloadAction href={downloadHref} t={t} />} />
      <Form action={KPI_LIST_PATH} role="search" className="flex flex-wrap items-end gap-2">
        {keptSize && <input type="hidden" name="size" value={keptSize} />}
        <label className="block w-full max-w-sm">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">{t('list.searchIn')}</span>
          {/* Keyed by the search in use, so Clear and the browser's Back also change what the box says. */}
          <Input key={search} type="search" name="q" defaultValue={search} maxLength={100} placeholder={t('list.searchPlaceholder')} data-core-search-in />
        </label>
        <Button type="submit" variant="outline">{t('list.search')}</Button>
        {search && <Button asChild variant="ghost"><Link href={pageHref(KPI_LIST_PATH, { size: keptSize })} data-core-search-clear>{t('list.clear')}</Link></Button>}
      </Form>
      <Card className="overflow-hidden">
        {pager}
        <div className={`${KPI_LIST_SCROLL_CLASS} ${PINNED_HEADING_CLASS}`} data-core-scroll>
          {people.length ? <PeopleTable people={people} showBands={showResults} />
            : <p className="p-4 text-sm text-muted-foreground">{t(search ? 'list.noMatch' : 'noPeople')}</p>}
        </div>
      </Card>
      {/* Keyed by who it offers: a value typed for someone on one page never waits for someone else on the next. */}
      {canCorrect && <CorrectionForm key={correctable.map((p) => p.employmentId).join()} people={correctable} />}
    </div>
  );
}
