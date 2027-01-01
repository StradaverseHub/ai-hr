import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { Button, Card, Field, PageHeader, btnPrimary, inputCls } from '@/components/ui';
import { isOnehrOnlyPerformanceAdmin, requireOnehrAdminAccess } from '@/lib/authz';
import type { LpRanked } from '@/packs/performance/onehr/leadership-principles-model';
import { isOnehrAdminCycle, readLeadershipPrinciples } from '@/packs/performance/service';
import { PerformanceAdminShell } from '../../onehr/admin-shell';
import { PrinciplePeople } from './people';

type Query = { bg?: string; company?: string; grade?: string };

/** Everything here comes from the one reader, already cut to what this admin may read; the PDF draws the same thing. */
export default async function LeadershipPrinciplesPage({ params, searchParams }: { params: Promise<{ cycleId: string }>; searchParams: Promise<Query> }) {
  const s = await requireOnehrAdminAccess(), { cycleId } = await params, q = await searchParams;
  if (isOnehrOnlyPerformanceAdmin(s) && !await isOnehrAdminCycle(s, cycleId)) notFound();
  const r = await readLeadershipPrinciples(s, cycleId, { bg: q.bg, company: q.company, grade: q.grade });
  if (!r) notFound();
  const t = await getTranslations('performanceAdmin.leadershipPrinciples');
  const picks = [
    { key: 'bg', label: t('group'), all: t('allGroups'), value: r.chosen.group, options: r.groups },
    { key: 'company', label: t('company'), all: t('allCompanies'), value: r.chosen.company, options: r.companies },
    { key: 'grade', label: t('grade'), all: t('allGrades'), value: r.chosen.grade, options: r.grades.map((g) => ({ id: g, name: g })) },
  ];
  const carried = new URLSearchParams(picks.filter((p) => p.value).map((p) => [p.key, p.value]));
  const ranking = (title: string, items: LpRanked[]) => (
    <Card className="p-5">
      <h2 className="font-semibold">{title}</h2>
      <p className="text-xs text-muted-foreground">{t('rankNote', { count: r.scored })}</p>
      <ol className="mt-3 space-y-3">
        {items.map((x) => (
          <li key={x.name} className="flex items-start gap-3">
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold tabular-nums">{x.rank}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{x.name}</span>
              {x.tagline && <span className="block text-xs text-muted-foreground">{x.tagline}</span>}
            </span>
            <span className="whitespace-nowrap text-sm tabular-nums">{t('outOf', { score: x.mean.toFixed(2), max: x.max.toFixed(2) })}</span>
            <span className="w-11 whitespace-nowrap text-right text-sm tabular-nums text-muted-foreground">{t('percent', { pct: x.pct })}</span>
          </li>
        ))}
      </ol>
    </Card>
  );
  return (
    <PerformanceAdminShell cycleId={cycleId} section="reports" tab="reports" page="downloads">
      <div className="space-y-6">
        <PageHeader title={t('title')} description={t('description')} />
        {!r.groups.length ? <Card className="p-5 text-sm text-muted-foreground">{t('empty')}</Card> : <>
          <Card className="p-5">
            <form className="flex flex-wrap items-end gap-3">
              {picks.map((p) => (
                <div key={p.key} className="min-w-44 flex-1">
                  <Field label={p.label}>
                    <select className={inputCls} name={p.key} defaultValue={p.value} key={p.value}>
                      <option value="">{p.all}</option>
                      {p.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                    </select>
                  </Field>
                </div>
              ))}
              <Button type="submit" variant="outline">{t('show')}</Button>
              <a className={btnPrimary} href={`/performance/onehr/leadership-principles/${cycleId}${carried.size ? `?${carried}` : ''}`}>{t('download')}</a>
            </form>
          </Card>
          {r.scored ? (
            <div className="grid gap-4 md:grid-cols-2">
              {ranking(t('strongest'), r.strongest)}
              {ranking(t('weakest'), r.weakest)}
            </div>
          ) : <Card className="p-5 text-sm text-muted-foreground">{t('noRank')}</Card>}
          <PrinciplePeople people={r.people} namesRaters={r.namesRaters} />
          <details className="fold text-sm text-muted-foreground">
            <summary className="cursor-pointer">{t('notesTitle')}</summary>
            <div className="mt-2 max-w-4xl space-y-2">
              <p>{t('noteNumbers')}</p>
              <p>{t('noteBands', { low: r.lowMaxPct, mid: r.midMaxPct })}</p>
              <p>{t('noteScope')}</p>
            </div>
          </details>
        </>}
      </div>
    </PerformanceAdminShell>
  );
}
