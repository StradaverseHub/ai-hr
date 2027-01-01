import { notFound } from 'next/navigation';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { Card, PageHeader, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { GRADEH_ATTRIBUTES, GRADEH_PERF_BANDS } from '@/packs/performance/onehr/gradeh-model';
import { gradehSelf } from '@/packs/performance/onehr/gradeh-self-service';
import { OfflineResult } from './offline-result';
import { Acknowledge, Ask, KpiForm } from './self-form';

/** A Grade H staff member's own appraisal. Nothing the line manager wrote is in the data until they submit it. */
export default async function MyGradehPage() {
  await requireModule('performance');
  const { s } = await scopedSession();
  const v = await gradehSelf(s, await getLocale()).catch((error: unknown) => {
    if (error instanceof Error && error.message === 'Not found.') notFound();
    throw error;
  });
  if (v.offline) return <OfflineResult v={v} />;
  const t = await getTranslations('gradehSelf'), format = await getFormatter();
  const day = (at: string | null) => (at ? format.dateTime(new Date(at), { dateStyle: 'medium', timeZone: 'Asia/Kuala_Lumpur' }) : '');
  const { self, step } = v, r = self.result, words = v.text ?? {};
  const order = ['kpi', 'wait', 'ack', 'done'], at = order.indexOf(step);
  const steps = [...(self.route === 'A' ? [['kpi', t('stepKpi')] as const] : []), ['wait', t('stepWait')] as const, ['ack', t('stepAck')] as const];
  const level = r ? r.perfRating ?? (r.perfBand ? (GRADEH_PERF_BANDS as readonly string[]).indexOf(r.perfBand) + 1 : 0) : 0;
  const perf = r ? [r.perfValue, words[`level.${level}`] ?? r.perfBand].filter((x) => x !== null && x !== undefined).join(' · ') || '–' : '';
  const comments = r ? ([['achievements', r.achievements], ['strengths', r.strengths], ['development', r.development]] as const).filter(([, body]) => body) : [];
  const rows = v.lines.map((l) => ({
    ...l, mine: l.shared ? l.buPct ?? l.buRating : l.staffPct, unit: l.shared && l.buPct === null ? '' : '%',
  }));
  const figures = (theirs: boolean) => (
    <div className={tableWrapCls}>
      <table className="w-full text-sm">
        <thead className={theadCls}><tr>
          <th className={thCls}>{t('kpi')}</th><th className={thCls}>{t('weight')}</th><th className={thCls}>{t('achievement')}</th>
          {theirs && <th className={thCls}>{t('theirs')}</th>}
        </tr></thead>
        <tbody className={tbodyCls}>
          {rows.map((l) => {
            const changed = l.lmRating ?? l.lmPct ?? null;
            return (
              <tr key={l.id}>
                <td className="px-4 py-2">{l.kpiName}</td><td className="px-4 py-2">{l.weight}%</td>
                <td className="px-4 py-2">{l.mine === null ? '–' : `${l.mine}${l.unit}`}</td>
                {theirs && <td className="px-4 py-2">{changed === null ? '–' : `${changed}${l.lmRating ? '' : '%'}`}{l.lmReason && <p className="text-xs">{l.lmReason}</p>}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
  return (
    <div className={`mx-auto max-w-6xl gap-4 ${v.questions.length ? 'lg:grid lg:grid-cols-[18rem_minmax(0,1fr)]' : ''}`}>
      {v.questions.length > 0 && <Ask questions={v.questions} />}
      <div className="space-y-4">
        <PageHeader back={{ href: '/me/performance', label: t('link') }} title={t('title')} description={v.past ? t('pastLine', { cycle: v.cycleName }) : v.cycleName} />
        {!v.past && (
          <Card>
            <ol aria-label={t('steps')} className="flex flex-wrap gap-4 text-sm">
              {steps.map(([key, label], i) => {
                const now = key === step, past = order.indexOf(key) < at;
                return <li key={key} aria-current={now ? 'step' : undefined} className={now ? 'font-semibold' : 'opacity-70'}>{past ? '✓' : i + 1} {label}</li>;
              })}
            </ol>
          </Card>
        )}
        {step === 'kpi' && (v.lines.length
          ? <KpiForm cycleId={v.cycleId} lines={v.lines} note={self.note ?? ''} weighted={v.weighted} shut={v.shut} closes={day(v.closesAt)} />
          : <Card><p className="text-sm">{t('noLines')}</p></Card>)}
        {step === 'wait' && <Card><h2 className="font-semibold">{t('waitTitle')}</h2><p className="mt-2 text-sm">{t('waitHelp')}</p></Card>}
        {step === 'wait' && self.sentAt && (
          <Card>
            <div className="space-y-3">
              <h2 className="font-semibold">{t('sentTitle')}</h2>
              <p className="text-sm">{t('sentOn', { date: day(self.sentAt) })}</p>
              {figures(false)}
              {self.note && <p className="whitespace-pre-line text-sm">{self.note}</p>}
            </div>
          </Card>
        )}
        {step === 'done' && !v.past && (
          <Card>
            <h2 className="font-semibold">{t('doneTitle')}</h2>
            <p className="mt-2 text-sm">
              {v.kind === 'self' ? t('doneSelf', { date: day(self.acknowledgedAt) }) : v.kind === 'person' ? t('donePerson', { date: day(self.talkedOn) }) : t('doneDeemed')}
            </p>
          </Card>
        )}
        {r && (
          <Card>
            <div className="space-y-3">
              <h2 className="font-semibold">{t('resultTitle')}</h2>
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div className="rounded-lg border p-3"><dt>{t('perf')}</dt><dd className="font-semibold">{perf}</dd></div>
                <div className="rounded-lg border p-3"><dt>{t('potential')}</dt><dd className="font-semibold">{t('statements', { yes: r.yes, all: v.statements })}</dd></div>
                {self.final && (
                  <>
                    <div className="rounded-lg border p-3"><dt>{t('finalPerf')}</dt><dd className="font-semibold">{words[`level.${(GRADEH_PERF_BANDS as readonly string[]).indexOf(self.final.perf) + 1}`] ?? self.final.perf}</dd></div>
                    <div className="rounded-lg border p-3"><dt>{t('finalPot')}</dt><dd className="font-semibold">{t(`pot.${self.final.pot}`)}</dd></div>
                  </>
                )}
              </dl>
              <details className="text-sm">
                <summary className="cursor-pointer font-medium">{t('details')}</summary>
                <div className="mt-3">
                  {self.route === 'A' ? figures(true) : (
                    <dl className="space-y-2">
                      {GRADEH_ATTRIBUTES.filter((k) => r.ratings[k]).map((k) => (
                        <div key={k} className="flex justify-between gap-4"><dt>{words[`attribute.${k}.title`]}</dt><dd>{r.ratings[k]} · {words[`level.${r.ratings[k]}`]}</dd></div>
                      ))}
                    </dl>
                  )}
                </div>
              </details>
              {!self.final && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">{t('notFinal')}</p>}
            </div>
          </Card>
        )}
        {comments.length > 0 && (
          <Card>
            <h2 className="font-semibold">{t('comments')}</h2>
            <dl className="mt-3 space-y-3 text-sm">
              {comments.map(([key, body]) => <div key={key}><dt className="font-medium">{words[`comment.${key}`]}</dt><dd className="whitespace-pre-line">{body}</dd></div>)}
            </dl>
          </Card>
        )}
        {step === 'ack' && <Acknowledge cycleId={v.cycleId} perf={perf} shut={v.shut} deadline={day(v.deadline)} />}
      </div>
    </div>
  );
}
