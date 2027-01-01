'use client';
/** One unit: the ratio, the two spreads, everyone's bands, and the sign-off. */
import { Fragment, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button, Card, inputCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import type { HelperTurn } from '@/packs/performance/onehr/gradeh-agent-model';
import type { GradehBuReview } from '@/packs/performance/onehr/gradeh-buceo-service';
import { askGradehBuHelperAction } from '../../gradeh-helper/actions';
import { GradehHelperBox } from '../../gradeh-helper/helper-box';
import { moveGradehBuAction, signGradehBuAction } from './actions';

type Person = GradehBuReview['people'][number];

type Pair = { pot: string; perf: string };

export function UnitReview({ cycleId, companyId, unitName, review, signedOn, helperOn, kept, over }: {
  cycleId: string; companyId: string; unitName: string; review: GradehBuReview; signedOn: string | null; helperOn: boolean; kept: HelperTurn[]; over: boolean;
}) {
  const t = useTranslations('gradehBuceo'), router = useRouter(), help = useTranslations('gradehHelper');
  const [moving, setMoving] = useState<string | null>(null), [next, setNext] = useState({ pot: '', perf: '' }), [remark, setRemark] = useState('');
  const [asking, setAsking] = useState(false), [error, setError] = useState<{ at: string; text: string } | null>(null);
  const [pending, start] = useTransition();
  const final = signedOn !== null, target = { cycleId, companyId };

  const run = (at: string, write: () => Promise<{ error?: string }>) => start(async () => {
    setAsking(false);
    setError(null);
    try {
      const done = await write();
      if (done.error !== undefined) { setError({ at, text: done.error }); return; }
      setMoving(null);
      router.refresh();
    } catch {
      setError({ at, text: t('failed') });
    }
  });
  const shown = (p: Person, axis: 'pot' | 'perf') => p.bands.find((b) => b.axis === axis)?.shown ?? '';
  const openMove = (employmentId: string, now: Pair) => { setMoving(employmentId); setNext(now); setRemark(''); setError(null); };
  const setBy = (by: 'final' | 'moved' | null) => by && <div className="text-xs font-medium">{t(by === 'final' ? 'finalByGroup' : 'byGroup')}</div>;
  const refusal = (at: string) => error?.at === at && <p role="alert" className="text-sm font-medium">{error.text}</p>;
  const moveForm = (employmentId: string, now: Pair) => !final && moving === employmentId && (
    <tr>
      <td colSpan={8} className="px-4 py-3">
        <div className="space-y-3">
          {review.spreads.map((s) => (
            <label key={s.axis} className="block text-sm">
              {t(s.axis)}
              <select className={inputCls} value={next[s.axis]} onChange={(e) => setNext({ ...next, [s.axis]: e.target.value })}>
                {s.rows.map((r) => <option key={r.band} value={r.band}>{r.band}</option>)}
              </select>
            </label>
          ))}
          <label className="block text-sm">
            {t('remark')}
            <textarea className={inputCls} rows={3} value={remark} onChange={(e) => setRemark(e.target.value)} />
          </label>
          <div className="flex flex-wrap items-center justify-end gap-3">
            {refusal(employmentId)}
            <Button type="button" variant="outline" disabled={pending} onClick={() => setMoving(null)}>{t('cancel')}</Button>
            <Button type="button" disabled={pending || (next.pot === now.pot && next.perf === now.perf)}
              onClick={() => run(employmentId, () => moveGradehBuAction({ ...target, employmentId, ...next, remark }))}>
              {t('save')}
            </Button>
          </div>
        </div>
      </td>
    </tr>
  );

  return (
    <div className="space-y-6">
      {review.ratio && (
        <section className="space-y-3">
          <h2 className="font-semibold">{t('ratio')}</h2>
          <div className={tableWrapCls}>
            <table className="w-full text-sm">
              <thead className={theadCls}>
                <tr>{[t('status'), t('people'), t('target'), t('now')].map((h) => <th key={h} className={thCls}>{h}</th>)}</tr>
              </thead>
              <tbody className={tbodyCls}>
                {review.ratio.map((r) => (
                  <tr key={r.status}>
                    <td className="px-4 py-3 font-medium">{r.status}</td>
                    <td className="px-4 py-3">{r.count}</td>
                    <td className="px-4 py-3">{`${r.target} ± ${r.allow}`}</td>
                    <td className={r.fits ? 'px-4 py-3' : 'px-4 py-3 font-medium'}>{r.word}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {review.spreads.map((s) => (
        <section key={s.axis} className="space-y-3">
          <h2 className="font-semibold">{t(s.axis)}</h2>
          <div className={tableWrapCls}>
            <table className="w-full text-sm">
              <thead className={theadCls}>
                <tr>{[t('band'), t('people'), t('expected'), t('difference')].map((h) => <th key={h} className={thCls}>{h}</th>)}</tr>
              </thead>
              <tbody className={tbodyCls}>
                {s.rows.map((r) => (
                  <tr key={r.band}>
                    <td className="px-4 py-3 font-medium">{r.band}</td>
                    <td className="px-4 py-3">{r.count}</td>
                    <td className="px-4 py-3">{`${r.target}%`}</td>
                    <td className={r.off ? 'px-4 py-3 font-medium' : 'px-4 py-3'}>
                      {r.gap === 0 ? t('asExpected') : r.gap > 0 ? t('under', { n: r.gap }) : t('over', { n: -r.gap })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      <section className="space-y-3">
        <h2 className="font-semibold">{t('everyone')}</h2>
        <div className={tableWrapCls}>
          <table className="w-full text-sm">
            <thead className={theadCls}>
              <tr>
                {[t('person'), t('route'), t('part'), t('manager'), t('hod'), t('yours'), t('status')].map((h) => <th key={h} className={thCls}>{h}</th>)}
                {!final && <th className={thCls}><span className="sr-only">{t('move')}</span></th>}
              </tr>
            </thead>
            <tbody className={tbodyCls}>
              {review.people.map((p) => (
                <Fragment key={p.employmentId}>
                  {p.bands.map((b, i) => (
                    <tr key={b.axis}>
                      {i === 0 && (
                        <>
                          <td rowSpan={2} className="px-4 py-3">
                            <div className="font-medium">{p.name}</div>
                            <div className="opacity-70">{p.department}</div>
                            {setBy(p.setBy)}
                          </td>
                          <td rowSpan={2} className="px-4 py-3">{p.route === 'A' ? t('routeA') : t('routeB')}</td>
                        </>
                      )}
                      <td className="px-4 py-3">{t(b.axis)}</td>
                      <td className="px-4 py-3">{b.lm === null ? t('noRating') : b.figure === null ? b.lm : `${b.figure} · ${b.lm}`}</td>
                      <td className="px-4 py-3">
                        <div>{b.hod ?? '-'}</div>
                        {p.sharedHods && <div className="opacity-70">{p.sharedHods}</div>}
                        {b.hodOpen && <div className="opacity-70">{t('waiting')}</div>}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium">{b.isDefault ? t('byDefault', { band: b.shown }) : b.shown}</div>
                        {b.moved && b.remark && <div className="opacity-70">{b.remark}</div>}
                      </td>
                      {i === 0 && (
                        <>
                          <td rowSpan={2} className="px-4 py-3">{p.status}</td>
                          {!final && (
                            <td rowSpan={2} className="px-4 py-3">
                              <div className="flex justify-end">
                                {p.self ? <span title={t('youTitle')}>{t('you')}</span> : (
                                  <Button type="button" variant="outline" disabled={pending || p.block !== null} title={p.block ?? undefined}
                                    onClick={() => openMove(p.employmentId, { pot: shown(p, 'pot'), perf: shown(p, 'perf') })}>{t('move')}</Button>
                                )}
                              </div>
                            </td>
                          )}
                        </>
                      )}
                    </tr>
                  ))}
                  {moveForm(p.employmentId, { pot: shown(p, 'pot'), perf: shown(p, 'perf') })}
                </Fragment>
              ))}
              {review.offline.map((p) => (
                <Fragment key={p.employmentId}>
                  {(['pot', 'perf'] as const).map((axis, i) => (
                    <tr key={axis}>
                      {i === 0 && (
                        <>
                          <td rowSpan={2} className="px-4 py-3">
                            <div className="font-medium">{p.name}</div>
                            <div className="opacity-70">{p.department}</div>
                            {setBy(p.setBy)}
                          </td>
                          <td rowSpan={2} className="px-4 py-3"><span title={t('offlineTitle')}>{t('offline')}</span></td>
                        </>
                      )}
                      <td className="px-4 py-3">{t(axis)}</td>
                      <td className="px-4 py-3">-</td>
                      <td className="px-4 py-3">-</td>
                      <td className="px-4 py-3">
                        <div className="font-medium">{p.bands?.[axis] ?? '-'}</div>
                        {p.remarks[axis] && <div className="opacity-70">{p.remarks[axis]}</div>}
                      </td>
                      {i === 0 && <td rowSpan={2} className="px-4 py-3">{p.status ?? t('you')}</td>}
                      {i === 0 && !final && (
                        <td rowSpan={2} className="px-4 py-3">
                          {p.bands && (
                            <div className="flex justify-end">
                              <Button type="button" variant="outline" disabled={pending || p.block !== null} title={p.block ?? undefined}
                                onClick={() => p.bands && openMove(p.employmentId, p.bands)}>{t('move')}</Button>
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                  {p.bands && moveForm(p.employmentId, p.bands)}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <GradehHelperBox
        on={helperOn} kept={kept} locked={final && over} chips={[help('chipPip'), ...(final ? [] : [help('chipHods')])]}
        ask={(message) => askGradehBuHelperAction({ message, companyId })}
        onCard={(card) => {
          if (card.type === 'sign') setAsking(true);
          else openMove(card.employmentId, { pot: card.bands.pot ?? '', perf: card.bands.perf ?? '' });
        }}
      />
      {/* Nobody on the list: the unit is here to read, with nothing to sign. */}
      {(final || review.people.length > 0) && <Card>
        {final ? <p className="text-sm font-medium">{t('signedOn', { date: signedOn })}</p> : (
          <div className="flex flex-wrap items-center justify-end gap-3">
            {review.block && <p className="text-sm">{review.block}</p>}
            {refusal('sign')}
            <Button type="button" disabled={pending || review.block !== null} onClick={() => setAsking(true)}>{t('sign')}</Button>
          </div>
        )}
      </Card>}
      {asking && (
        <ConfirmDialog
          title={t('sign')} description={[
            review.openHods.length > 0 && t('signOpen', { names: review.openHods.join(', ') }), t('signConfirm', { unit: unitName, n: review.people.length }),
          ].filter(Boolean).join(' ')}
          confirmLabel={t('sign')} cancelLabel={t('cancel')} variant="default"
          onConfirm={() => run('sign', () => signGradehBuAction(target))} onCancel={() => setAsking(false)}
        />
      )}
    </div>
  );
}
