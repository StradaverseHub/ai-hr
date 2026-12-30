/** New joiners: who is new and what OneHR still needs for each. Each step links to the page that owns it; nothing is
 * written here. The service decides who may read it; anyone else gets "not found". */
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { getSession } from '@/lib/session';
import { Badge, Card, PageHeader, btnGhost, btnPrimary } from '@/components/ui';
import { SearchIn } from '@/components/search-in';
import { readSearchField } from '@/lib/people-search';
import * as perf from '@/packs/performance/service';
import { adminPageHref } from '@/packs/performance/onehr/admin-sections';
import { joinerTabs, type JoinerGap } from '@/packs/performance/onehr/joiners-model';

const link = 'font-medium text-primary transition-colors hover:text-foreground';

export default async function JoinersPage({ searchParams }: {
  searchParams: Promise<{ tab?: string; q?: string; in?: string; page?: string }>;
}) {
  await requireOnehrAdminAccess();
  const [params, session, t, tp, ts, format] = await Promise.all([
    searchParams, getSession(), getTranslations('onehr.joiners'), getTranslations('onehr.personPage'),
    getTranslations('onehr.peopleSearch'), getFormatter(),
  ]);
  const data = await perf.readJoiners(session, { tab: params.tab, q: params.q, field: params.in, page: Number(params.page) });
  if (!data) notFound();

  const day = (iso: string) => format.dateTime(new Date(`${iso}T00:00:00+08:00`), { day: 'numeric', month: 'short', timeZone: 'Asia/Kuala_Lumpur' });
  const at = (section: string, tab: string, page?: string) => (data.cycle ? adminPageHref(data.cycle.id, section, tab, page) : null);
  const places: Record<JoinerGap, (personId: string | null) => string | null> = {
    noLm: () => '/performance/leaders?tab=lines',
    noHod: () => '/performance/leaders?tab=hod',
    noJob: (personId) => (personId ? `/admin/personnel/${personId}` : null),
    noKpi: () => at('performance', 'run', 'progress'),
    noCompetency: () => at('competency', 'run', 'assignCompetencies'),
    noPanel: () => at('feedback', 'run', 'panels'),
  };
  const address = (tab: string, page = 1) => {
    const query = new URLSearchParams({ tab, ...(params.q ? { q: params.q, in: params.in ?? 'all' } : {}), ...(page > 1 ? { page: String(page) } : {}) });
    return `/performance/people/joiners?${query}`;
  };
  const participants = at('cycle', 'participants');

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader back={{ href: '/performance/people', label: t('back') }} title={t('title')} description={t('intro')} />
      <nav className="flex flex-wrap gap-2" aria-label={t('title')}>
        {joinerTabs.map((tab) => (
          <Link key={tab} href={address(tab)} aria-current={tab === data.tab ? 'page' : undefined} className={tab === data.tab ? btnPrimary : btnGhost}>
            {t(`tab.${tab}`)} · {data.counts[tab]}
          </Link>
        ))}
      </nav>
      <Card>
        <form className="flex flex-wrap items-center justify-between gap-3 p-4">
          <input type="hidden" name="tab" value={data.tab} />
          <SearchIn fields={perf.peopleSearchExtras} defaultField={readSearchField(params.in, perf.peopleSearchExtras)} defaultQuery={params.q ?? ''} label={ts('searchPeople')} />
          <button className={btnPrimary}>{t('search')}</button>
        </form>
        {!data.rows.length ? <p className="border-t border-border p-4 text-sm text-muted-foreground">{t('empty')}</p> : (
          <ul className="divide-y divide-border border-t border-border">
            {data.rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <div className="min-w-0">
                  <Link href={`/performance/people/${r.id}`} className={link}>{r.name}</Link>
                  <p className="text-muted-foreground">{[r.code, r.title, r.grade, r.unit, r.dept].filter(Boolean).join(' · ')}</p>
                  <p className="text-muted-foreground">
                    {t('joined', { date: day(r.joinedOn) })} · {!r.confirmedOn ? t('notConfirmed')
                      : t(r.confirmedOn > data.today ? 'confirms' : 'confirmed', { date: day(r.confirmedOn) })}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-3">
                  {data.cycle && !r.takingPart && (
                    participants
                      ? <Link href={participants} className={link}>{t('notTaking', { why: tp(`why.${r.why ?? 'native_rule'}`) })}</Link>
                      : <span>{t('notTaking', { why: tp(`why.${r.why ?? 'native_rule'}`) })}</span>
                  )}
                  {r.missing.map((gap) => {
                    const href = places[gap](r.personId);
                    return href
                      ? <Link key={gap} href={href} className={link}>{t(`gap.${gap}`)}</Link>
                      : <span key={gap}>{t(`gap.${gap}`)}</span>;
                  })}
                  {r.takingPart && !r.missing.length && <Badge>{t('ready')}</Badge>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {data.pages > 1 && (
          <div className="flex items-center justify-end gap-3 border-t border-border p-4 text-sm">
            <span className="mr-auto text-muted-foreground">{t('page', { page: data.page, pages: data.pages })}</span>
            {data.page > 1 && <Link className={btnGhost} href={address(data.tab, data.page - 1)}>{t('previous')}</Link>}
            {data.page < data.pages && <Link className={btnGhost} href={address(data.tab, data.page + 1)}>{t('next')}</Link>}
          </div>
        )}
      </Card>
    </div>
  );
}
