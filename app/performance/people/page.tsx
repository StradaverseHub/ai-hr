/** Finding people inside the reader's own admin scope. The service decides who may read; this only shows it. */
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { getSession } from '@/lib/session';
import { Card, PageHeader, btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { SearchIn } from '@/components/search-in';
import { readSearchField } from '@/lib/people-search';
import * as perf from '@/packs/performance/service';
import { peopleRoles, peopleShows, peopleWho } from '@/packs/performance/onehr/people-find-service';
import { isSuperSession } from '@/packs/performance/onehr/role-admin-service';
import { AdminListButton } from './admin-list-button';

type Params = Record<'q' | 'in' | 'role' | 'show' | 'who' | 'page', string | undefined>;

export default async function PeoplePage({ searchParams }: { searchParams: Promise<Partial<Params>> }) {
  await requireOnehrAdminAccess();
  const [params, session, t, ts, tj, td] = await Promise.all([searchParams, getSession(), getTranslations('onehr.peoplePage'), getTranslations('onehr.peopleSearch'), getTranslations('onehr.joiners'), getTranslations('onehr.dataCheck')]);
  const cycleId = (await perf.getAssessmentOverview(session)).overview?.cycle.id;
  const result = await perf.findPeople(session, {
    q: params.q, field: params.in, role: params.role, show: params.show, who: params.who, page: Number(params.page), cycleId,
  });
  if (!result) notFound();
  const href = (page: number) => `?${new URLSearchParams({ ...Object.fromEntries(Object.entries(params).filter((p): p is [string, string] => !!p[1])), page: String(page) })}`;
  const select = (name: 'role' | 'show' | 'who', group: 'roles' | 'shows' | 'whos', values: readonly string[], fallback: string) => (
    <label className="grid gap-1 text-xs text-muted-foreground">{t(name)}
      <select name={name} defaultValue={values.includes(params[name] ?? '') ? params[name] : fallback} className={`${inputCls} text-foreground`}>
        {values.map((v) => <option key={v} value={v}>{t(`${group}.${v}`)}</option>)}
      </select>
    </label>
  );
  const columns = ['eid', 'name', 'title', 'grade', 'unit', 'dept'] as const;
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader title={t('title')} description={t('intro')} />
      <div className="flex justify-end gap-3">
        {isSuperSession(session) && <Link href="/performance/people/data-check" className={btnGhost}>{td('title')}</Link>}
        <Link href="/performance/people/joiners" className={btnGhost}>{tj('title')}</Link>
      </div>
      <form className="space-y-3">
        <SearchIn fields={perf.peopleSearchExtras} defaultField={readSearchField(params.in, perf.peopleSearchExtras)} defaultQuery={params.q ?? ''} label={ts('searchPeople')} />
        <div className="flex flex-wrap items-end justify-end gap-3">
          <div className="mr-auto flex flex-wrap gap-3">
            {select('role', 'roles', peopleRoles, 'all')}
            {select('show', 'shows', peopleShows, 'active')}
            {select('who', 'whos', peopleWho, 'all')}
          </div>
          {isSuperSession(session) && <AdminListButton listKey="profile-refused" label={t('profileRefused')} className={btnGhost}>{t('profileRefused')}</AdminListButton>}
          {isSuperSession(session) && <AdminListButton listKey="ready-no-lm" args={{ cycleId }} label={t('noLineManager')} className={btnGhost}>{t('noLineManager')}</AdminListButton>}
          <button type="submit" className={btnPrimary}>{t('apply')}</button>
        </div>
      </form>
      {result.status === 'unavailable' ? <p role="status" className="text-sm text-muted-foreground">{t('unavailable')}</p>
        : result.rows.length === 0 ? <p role="status" className="text-sm text-muted-foreground">{t('empty')}</p> : <>
          <Card className="max-w-full overflow-hidden"><div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted/30"><tr>{columns.map((c) => <th key={c} scope="col" className="whitespace-nowrap p-3">{t(`columns.${c}`)}</th>)}</tr></thead>
              <tbody className="divide-y divide-border">
                {result.rows.map((r) => <tr key={r.id}>{columns.map((c) => <td key={c} className="p-3">{c === 'name' ? <Link href={`/performance/people/${r.id}`} className="font-medium text-primary transition-colors hover:text-foreground">{r.name}</Link> : (c === 'eid' ? r.code : r[c]) ?? '—'}</td>)}</tr>)}
              </tbody>
            </table>
          </div></Card>
          <div className="flex flex-wrap items-center justify-end gap-3 text-sm">
            <span className="mr-auto text-muted-foreground">{t('page', { page: result.page, pages: result.pages, total: result.total })}</span>
            {result.page > 1 && <Link href={href(result.page - 1)} className={btnGhost}>{t('previous')}</Link>}
            {result.page < result.pages && <Link href={href(result.page + 1)} className={btnGhost}>{t('next')}</Link>}
          </div>
        </>}
    </div>
  );
}
