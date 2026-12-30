import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import { LabelValue, LabelValueList, SectionCard } from '@/components/ui/section-card';
import { requireModule } from '@/lib/authz';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { scopedSession } from '@/lib/scope';
import { formatDate } from '@/lib/utils';
import { KIND_LABEL } from '@/packs/performance/onehr/idp27-plan-model';
import { kpiFigure } from '@/packs/performance/onehr/setting27-model';
import {
  TALENT_POOL_STATUS_WORD, TALENT_POOL_VIEWS, talentPoolYears, type TalentPoolKpi, type TalentPoolPlanItem,
} from '@/packs/performance/onehr/talent-pool-model';
import { loadTalentPoolPerson } from '@/packs/performance/onehr/talent-pool-service';

const th = 'px-3 py-2 text-left font-medium', td = 'px-3 py-2 align-top';

/** One person of the reader's talent pool. Anyone outside it, or not released yet, gets not found. */
export default async function TalentPoolPersonPage({ params, searchParams }: {
  params: Promise<{ person: string }>; searchParams: Promise<{ view?: string | string[] }>;
}) {
  await requireModule('performance');
  const { s } = await scopedSession();
  const [{ person: id }, { view: asked }] = await Promise.all([params, searchParams]);
  const view = TALENT_POOL_VIEWS.find((v) => v === asked) ?? null;
  const r = /^\d{1,10}$/.test(id) ? await loadTalentPoolPerson(s, Number(id), view) : null;
  if (!r) notFound();
  const t = await getTranslations('onehr.talentPool');
  const { person: p } = r;
  const year = String(r.year), next = String(r.year + 1);
  const years = talentPoolYears(r.joinedOn, todayInKualaLumpur());
  const tabs = { year: t('report', { year }), plan: t('plan', { year: next }), kpis: t('kpis', { year: next }) };
  const waiting = (words: string) => <p className="text-sm text-muted-foreground">{words}</p>;

  const facts = (which: 'strengths' | 'gaps') => {
    const rows = [...r[which].competency.map((name) => ({ name, from: t('competency') })), ...r[which].principle.map((name) => ({ name, from: t('three60') }))];
    return <SectionCard title={t(which)}>
      {rows.length === 0 ? waiting(t('nothingYet')) : <ul className="divide-y divide-border text-sm">
        {rows.map((x) => <li key={`${x.from} ${x.name}`} className="flex justify-between gap-4 py-2"><span className="min-w-0">{x.name}</span><span className="shrink-0 text-muted-foreground">{x.from}</span></li>)}
      </ul>}
    </SectionCard>;
  };

  const kpiTable = (lines: readonly (TalentPoolKpi & { result?: number | null })[], withResult: boolean) => <div className="max-h-[32rem] overflow-auto">
    <table className="w-full text-sm">
      <thead className="sticky top-0 bg-card"><tr>
        <th scope="col" className={th}>{t('kpi')}</th><th scope="col" className={`${th} w-24`}>{t('weight')}</th>
        <th scope="col" className={`${th} w-40`}>{t('target')}</th>{withResult && <th scope="col" className={`${th} w-40`}>{t('result')}</th>}
      </tr></thead>
      <tbody>{lines.map((k, i) => <tr key={i} className="border-t border-border">
        <td className={td}>{k.title}</td><td className={td}>{k.weightBp / 100}%</td><td className={td}>{kpiFigure(k.target, k.unit)}</td>
        {withResult && <td className={td}>{kpiFigure(k.result ?? null, k.unit)}</td>}
      </tr>)}</tbody>
    </table>
  </div>;

  const planLine = (i: TalentPoolPlanItem) => {
    const when = [i.from, i.to].filter((d): d is string => !!d).map(formatDate).join(' – ');
    const title = i.title || i.person || KIND_LABEL[i.kind];
    const small = [title === KIND_LABEL[i.kind] ? '' : KIND_LABEL[i.kind], title === i.person ? '' : i.person, when, i.frequency].filter(Boolean).join(' · ');
    return <>
      <span className="font-medium">{title}</span>
      {small && <span className="block text-xs text-muted-foreground">{small}</span>}
      {i.details && <span className="mt-1 block whitespace-pre-wrap">{i.details}</span>}
      {i.metric && <span className="mt-1 block whitespace-pre-wrap">{t('metric', { words: i.metric })}</span>}
    </>;
  };

  return <div className="mx-auto max-w-6xl space-y-6">
    <PageHeader back={{ href: '/performance/yearend/talent-pool', label: t('title') }} title={p.name}
      description={[p.title, p.department, p.unit].filter(Boolean).join(' · ') || undefined} />
    <SectionCard title={t('year', { year })}>
      <LabelValueList columns={2}>
        <LabelValue label={t('status')} value={t(TALENT_POOL_STATUS_WORD[p.status])} />
        <LabelValue label={t('grade')} value={p.grade || '—'} />
        <LabelValue label={t('performance')} value={p.performance ?? t('notReleased')} />
        <LabelValue label={t('manager')} value={r.manager ?? '—'} />
        <LabelValue label={t('potential')} value={p.potential ?? t('notReleased')} />
        <LabelValue label={t('service')} value={years === null ? '—' : t('serviceYears', { years })} />
      </LabelValueList>
    </SectionCard>
    <div className="grid gap-6 lg:grid-cols-2">{facts('strengths')}{facts('gaps')}</div>
    {r.three60 !== 'shown' && waiting(r.three60 === 'too_few' ? t('three60TooFew') : t('three60Waiting'))}
    <nav aria-label={t('more')} className="flex flex-wrap items-center gap-2">
      {TALENT_POOL_VIEWS.map((v) => <Link key={v} href={`/performance/yearend/talent-pool/${p.id}?view=${v}`} scroll={false} prefetch={false} aria-current={view === v ? 'page' : undefined}
        className={`rounded-full border px-3 py-1 text-xs ${view === v ? 'border-primary bg-primary/10 text-primary' : 'border-border'}`}>{tabs[v]}</Link>)}
    </nav>
    {view === 'year' && <SectionCard title={tabs.year}>{r.yearKpis?.length ? kpiTable(r.yearKpis, true) : waiting(t('yearKpisNone', { year }))}</SectionCard>}
    {view === 'kpis' && <SectionCard title={tabs.kpis}>{r.nextKpis.state === 'final' ? kpiTable(r.nextKpis.lines, false)
      : waiting(t(r.nextKpis.state === 'draft' ? 'kpisDraft' : 'kpisNone', { year: next }))}</SectionCard>}
    {view === 'plan' && <SectionCard title={tabs.plan}>{r.plan.state !== 'set'
      ? waiting(t(r.plan.state === 'draft' ? 'planDraft' : 'planNone', { year: next }))
      : <LabelValueList>{([70, 20, 10] as const).map((part) => {
        const items = r.plan.items.filter((i) => i.part === part);
        return <LabelValue key={part} label={t(`part${part}`)} value={items.length === 0 ? '—' : <ul className="space-y-3">{items.map((i, n) => <li key={n}>{planLine(i)}</li>)}</ul>} />;
      })}</LabelValueList>}</SectionCard>}
  </div>;
}
