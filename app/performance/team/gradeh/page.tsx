import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Card, PageHeader, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { requireModule } from '@/lib/authz';
import { formatDmy } from '@/lib/date-display';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { scopedSession } from '@/lib/scope';
import { gradehTeam } from '@/packs/performance/onehr/gradeh-appraisal-service';

/** When this person's appraisal opens or closes; once it has closed, the service's own words. */
async function PartDay({ shut, opens, closes }: { shut: string | null; opens: string | null; closes: string | null }) {
  const t = await getTranslations('gradehAppraisal');
  const upcoming = shut && opens && opens > todayInKualaLumpur();
  const line = upcoming ? t('opens', { date: formatDmy(opens) }) : shut ?? (closes ? t('closes', { date: formatDmy(closes) }) : null);
  return line ? <div className="opacity-70">{line}</div> : null;
}

/** The line manager's Grade H people and where each one stands. Switched off reads as not found. */
export default async function GradehTeamPage() {
  await requireModule('performance');
  const { s } = await scopedSession();
  const v = await gradehTeam(s).catch((error: unknown) => {
    if (error instanceof Error && error.message === 'Not found.') notFound();
    throw error;
  });
  const t = await getTranslations('gradehAppraisal');
  const done = v.people.filter((p) => p.status === 'Submitted').length;
  const withStaff = v.people.filter((p) => p.status.startsWith('Waiting')).length;
  const counts = [[t('ready'), v.people.length - done - withStaff], [t('withStaff'), withStaff], [t('done'), done]] as const;
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title={t('teamTitle')} description={`${v.cycleName} · ${t('teamSub')}`} />
      <dl className="flex gap-6 text-sm">
        {counts.map(([label, n]) => <div key={label}><dd className="text-xl font-semibold">{n}</dd><dt>{label}</dt></div>)}
      </dl>
      {v.people.length === 0 ? <Card className="p-5 text-sm">{t('none')}</Card> : (
        <div className={tableWrapCls}>
          <table className="w-full text-sm">
            <thead className={theadCls}>
              <tr>
                {[t('person'), t('route'), t('where'), t('rating'), t('potential')].map((h) => <th key={h} className={thCls}>{h}</th>)}
                <th className={thCls}><span className="sr-only">{t('open')}</span></th>
              </tr>
            </thead>
            <tbody className={tbodyCls}>
              {v.people.map((p) => {
                const waiting = p.status.startsWith('Waiting');
                const action = p.status === 'Submitted' || p.shut ? t('view') : p.status.startsWith('Draft') ? t('continue') : t('appraise');
                return (
                  <tr key={p.employmentId}>
                    <td className="px-4 py-3"><div className="font-medium">{p.name}</div><div className="opacity-70">{p.department}</div></td>
                    <td className="px-4 py-3">{p.route === 'A' ? t('routeA') : t('routeB')}</td>
                    <td className="px-4 py-3">
                      <div>{p.status}</div>
                      {p.status !== 'Submitted' && <PartDay shut={p.shut} opens={p.opensOn} closes={p.closesOn} />}
                    </td>
                    <td className="px-4 py-3">{p.scores.perfRating === null ? '–' : `${p.scores.perfRating} · ${p.scores.perfBand}`}</td>
                    <td className="px-4 py-3">{p.scores.potBand ?? '–'}</td>
                    <td className="px-4 py-3 text-right">
                      {waiting ? <span className="opacity-70">{t('waiting')}</span>
                        : <Link className="font-medium underline-offset-2" href={`/performance/team/gradeh/${p.employmentId}`}>{action}</Link>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
