import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { formatDate } from '@/lib/utils';
import { getKpiPlan } from '@/packs/performance/onehr/setting27-plan';

/** The plan once KPI setting is Done, for the person and their line manager. The reader decides who and when. */
export default async function KpiPlanPage({ searchParams }: { searchParams: Promise<{ person?: string }> }) {
  await requireModule('performance');
  const { s } = await scopedSession();
  const { person } = await searchParams;
  const plan = person ? await getKpiPlan(s, person) : null;
  if (!plan) notFound();
  const t = await getTranslations('onehr.setting27');
  const { year } = plan;

  if (!plan.done) {
    return (
      <div className="mx-auto max-w-4xl space-y-3">
        <h1 className="text-lg font-semibold">{t('planHead', { year })}</h1>
        <p className="rounded-lg border border-border p-6 text-muted-foreground">{t('planWaiting', { year })}</p>
      </div>
    );
  }

  const target = (n: number | null, unit: string) => n === null ? '—' : unit === '%' ? `${n}%` : `${n} ${unit}`.trim();
  const total = plan.totalBp / 100;
  const date = plan.setOn ? formatDate(plan.setOn) : null;
  return (
    <div className="mx-auto max-w-4xl space-y-3">
      <h1 className="text-lg font-semibold">{plan.own ? t('planHead', { year }) : t('head', { name: plan.name, year })}</h1>
      <div className="max-h-[55vh] overflow-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-muted text-left">
            <tr className="[&>th]:whitespace-nowrap [&>th]:px-3 [&>th]:py-2">
              <th>{t('kpi')}</th><th>{t('planWeight')}</th><th>{t('planMid')}</th><th>{t('planYearEnd')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {plan.lines.map(k => (
              <tr key={k.id} className="align-top [&>td]:px-3 [&>td]:py-2">
                <td>{k.title}</td>
                <td className="whitespace-nowrap">{k.weightBp / 100}%</td>
                <td>{target(k.midTarget, k.unit)}</td>
                <td>{target(k.yearEndTarget, k.unit)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-muted-foreground">
        {plan.own
          ? date ? t('planFinal', { date, total }) : t('planFinalNoDate', { total })
          : date ? t('planFinalManager', { date, total }) : t('planFinalManagerNoDate', { total })}
      </p>
      {plan.remark && (
        <section className="space-y-1">
          <h2 className="font-semibold">{plan.own ? t('planRemark', { year }) : t('remark', { name: plan.name })}</h2>
          <blockquote className="max-h-[20vh] overflow-auto whitespace-pre-wrap border-l-2 border-border pl-3">{plan.remark}</blockquote>
        </section>
      )}
    </div>
  );
}
