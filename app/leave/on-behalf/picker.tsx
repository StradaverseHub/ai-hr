import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { SessionContext } from '@/db/client';
import { Button, Card, inputCls } from '@/components/ui';
import { searchLeaveOnBehalfPeople, type LeaveOnBehalfPerson, type LeaveOnBehalfPurpose } from '@/packs/leave/service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const parseQuery = (raw: string | undefined) => (typeof raw === 'string' ? raw.slice(0, 100) : '');
export const parseAfter = (raw: string | undefined) => (typeof raw === 'string' && UUID.test(raw) ? raw.toLowerCase() : null);

/** 60c7dca0 — step one of both on-behalf screens: search by Employee ID or name among only the people the caller may
 *  act for (one bounded set-based read per page, forward keyset by the last row shown). A plain GET form. */
export async function LeaveOnBehalfPicker({ s, purpose, basePath, query, after, chooseParam }: {
  s: SessionContext; purpose: LeaveOnBehalfPurpose; basePath: string; query: string; after: string | null; chooseParam: 'employee' | 'approver';
}) {
  const t = await getTranslations('leaveOnBehalf');
  const result = await searchLeaveOnBehalfPeople(s, { purpose, query, after });
  const last = result.rows.at(-1)?.employmentId;
  const nextHref = last ? `${basePath}?${new URLSearchParams({ q: query, after: last }).toString()}` : null;
  const firstHref = `${basePath}?${new URLSearchParams({ q: query }).toString()}`;
  return (
    <Card className="space-y-4 p-5">
      <form method="get" action={basePath} role="search" className="flex flex-wrap items-end gap-2">
        <label className="block min-w-64 flex-1 text-sm">{t(purpose === 'request' ? 'searchEmployee' : 'searchApprover')}
          <input name="q" defaultValue={query} maxLength={100} placeholder={t('searchPlaceholder')} className={`${inputCls} mt-1 w-full`} />
        </label>
        <Button type="submit" className="min-h-11">{t('search')}</Button>
      </form>
      {result.rows.length ? (
        <ul className="divide-y divide-border" aria-label={t(purpose === 'request' ? 'resultsEmployees' : 'resultsApprovers')}>
          {result.rows.map((row: LeaveOnBehalfPerson) => (
            <li key={row.employmentId} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
              <div>
                <p className="font-medium">{row.name}</p>
                <p className="text-xs text-muted-foreground">{[row.employeeCode, row.company].filter(Boolean).join(' · ')}</p>
              </div>
              <Link href={`${basePath}?${chooseParam}=${encodeURIComponent(row.employmentId)}`} className="inline-flex min-h-11 items-center rounded-md border border-border px-3 text-primary">{t('choose')}</Link>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">{t('noResults')}</p>}
      {(after || result.more) && (
        <nav className="flex gap-3 text-sm" aria-label={t('pages')}>
          {after && <Link className="inline-flex min-h-11 items-center text-primary underline" href={firstHref}>{t('first')}</Link>}
          {result.more && nextHref && <Link className="inline-flex min-h-11 items-center text-primary underline" href={nextHref}>{t('next')}</Link>}
        </nav>
      )}
    </Card>
  );
}

/** The chosen person, above the form or the queue, with a way back to the search. */
export async function LeaveOnBehalfBanner({ name, employeeCode, company, changeHref, kind = 'employee' }: {
  name: string; employeeCode: string | null; company: string; changeHref: string; kind?: 'employee' | 'approver';
}) {
  const t = await getTranslations('leaveOnBehalf');
  const label = [name, employeeCode].filter(Boolean).join(' · ');
  return (
    <div role="status" data-leave-on-behalf-banner className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-accent p-3 text-sm text-accent-foreground">
      <p className="font-medium">{kind === 'employee' ? t('banner', { name: label }) : t('approverBanner', { name: label })} <span className="text-muted-foreground">· {company}</span></p>
      <Link href={changeHref} className="inline-flex min-h-11 items-center text-primary underline">{t(kind === 'employee' ? 'changeEmployee' : 'changeApprover')}</Link>
    </div>
  );
}
