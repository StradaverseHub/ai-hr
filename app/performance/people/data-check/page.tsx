/** Data check, super admin only: odd or missing people facts OneHR cares about. Each finding names its rule and links to
 * the page that fixes it; only empty panel places can be cleared from here. */
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { getSession } from '@/lib/session';
import { Card, PageHeader, btnGhost, btnPrimary } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import * as perf from '@/packs/performance/service';
import { adminPageHref } from '@/packs/performance/onehr/admin-sections';
import {
  DATA_CHECK_PAGE_SIZE, dataCheckRules, emptyPlacesKey, type DataCheckFix,
} from '@/packs/performance/onehr/data-check-model';
import { clearPanels } from './actions';

export default async function DataCheckPage({ searchParams }: {
  searchParams: Promise<{ rule?: string; page?: string; cleared?: string; error?: string }>;
}) {
  await requireOnehrAdminAccess();
  const [params, session, t] = await Promise.all([searchParams, getSession(), getTranslations('onehr.dataCheck')]);
  const data = await perf.readDataCheck(session);
  if (!data) notFound();

  const rule = dataCheckRules.find((r) => r === params.rule) ?? null;
  const rows = rule ? data.findings.filter((f) => f.rule === rule) : data.findings;
  const pages = Math.max(1, Math.ceil(rows.length / DATA_CHECK_PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(params.page)) || 1));
  const address = (next: string | null, p = 1) => {
    const query = new URLSearchParams({ ...(next ? { rule: next } : {}), ...(p > 1 ? { page: String(p) } : {}) }).toString();
    return `/performance/people/data-check${query ? `?${query}` : ''}`;
  };
  const href = (fix: DataCheckFix) => {
    if (fix === 'hod' || fix === 'lines' || fix === 'bu' || fix === 'bg') return `/performance/leaders?tab=${fix}`;
    if (!data.cycle) return null;
    if (fix === 'release') return adminPageHref(data.cycle.id, 'cycle', 'release');
    if (fix === 'buKpis') return adminPageHref(data.cycle.id, 'performance', 'run', 'buKpis');
    if (fix === 'competencies') return adminPageHref(data.cycle.id, 'competency', 'run', 'assignCompetencies');
    return adminPageHref(data.cycle.id, 'feedback', 'run', 'panels');
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader back={{ href: '/performance/people', label: t('back') }} title={t('title')} description={t('intro')} />
      {params.error && <p role="alert" className="text-sm text-destructive">{params.error}</p>}
      {params.cleared && <p role="status" className="text-sm">{t('cleared', { count: Number(params.cleared) })}</p>}
      <nav className="flex flex-wrap gap-2" aria-label={t('title')}>
        {[null, ...dataCheckRules].map((r) => (
          <Link key={r ?? 'all'} href={address(r)} aria-current={r === rule ? 'page' : undefined} className={r === rule ? btnPrimary : btnGhost}>
            {r ? t(`rule.${r}`) : t('all')} · {r ? data.findings.filter((f) => f.rule === r).length : data.findings.length}
          </Link>
        ))}
      </nav>
      <Card>
        {!rows.length ? <p className="p-4 text-sm text-muted-foreground">{t('empty')}</p> : (
          <ul className="divide-y divide-border">
            {rows.slice((page - 1) * DATA_CHECK_PAGE_SIZE, page * DATA_CHECK_PAGE_SIZE).map((f, i) => {
              const fix = href(f.fix);
              return (
                <li key={`${f.rule}-${f.employmentId}-${i}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                  <div className="min-w-0">
                    <Link href={`/performance/people/${f.employmentId}`} className="font-medium text-primary transition-colors hover:text-foreground">{f.name}</Link>
                    <p className="text-muted-foreground">{[f.code, f.unit, f.dept].filter(Boolean).join(' · ')}</p>
                    <p className="text-muted-foreground">{t(`rule.${f.rule}`)}: {t(`detail.${f.rule}`, { other: f.other ?? '', count: f.count, need: f.need, note: f.note ?? '' })}</p>
                  </div>
                  {fix && <Link href={fix} className={btnGhost}>{t('fix')}</Link>}
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border p-4 text-sm">
          {pages > 1 && <span className="mr-auto text-muted-foreground">{t('page', { page, pages })}</span>}
          {page > 1 && <Link className={btnGhost} href={address(rule, page - 1)}>{t('previous')}</Link>}
          {page < pages && <Link className={btnGhost} href={address(rule, page + 1)}>{t('next')}</Link>}
          {data.empty.length > 0 && (
            <form action={clearPanels}>
              <input type="hidden" name="shown" value={emptyPlacesKey(data.empty)} />
              <ConfirmSubmit variant="destructive" title={t('clearTitle')}
                description={t('clearConfirm', { count: data.empty.length })} confirmLabel={t('clear')}>
                {t('clear')}
              </ConfirmSubmit>
            </form>
          )}
          <a className={btnPrimary} href="/performance/people/data-check/export">{t('download')}</a>
        </div>
      </Card>
    </div>
  );
}
