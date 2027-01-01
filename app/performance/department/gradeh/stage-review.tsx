'use client';
/** One stage: the spread against the curve, everyone's band, and the submit. */
import { Fragment, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button, Card, inputCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import type { GradehHodStage } from '@/packs/performance/onehr/gradeh-hod-service';
import type { HelperTurn } from '@/packs/performance/onehr/gradeh-agent-model';
import { askGradehHodHelperAction } from '../../gradeh-helper/actions';
import { GradehHelperBox } from '../../gradeh-helper/helper-box';
import { agreeGradehHodAction, moveGradehHodAction, signGradehHodAction } from './actions';

export function HodStageReview({ cycleId, stage, signedOn, helperOn, kept }: { cycleId: string; stage: GradehHodStage; signedOn: string | null; helperOn: boolean; kept: HelperTurn[] }) {
  const t = useTranslations('gradehHod'), router = useRouter(), help = useTranslations('gradehHelper');
  const [moving, setMoving] = useState<string | null>(null), [band, setBand] = useState(''), [remark, setRemark] = useState('');
  const [asking, setAsking] = useState(false), [error, setError] = useState<{ at: string; text: string } | null>(null);
  const [pending, start] = useTransition();
  const final = signedOn !== null, spread = stage.spread;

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
  const openMove = (employmentId: string, to = '') => { setMoving(employmentId); setBand(to); setRemark(''); setError(null); };
  const target = { cycleId, stage: stage.key };
  const refusal = (at: string) => error?.at === at && <p role="alert" className="text-sm font-medium">{error.text}</p>;

  return (
    <div className="space-y-3">
      {spread && (
        <div className={tableWrapCls}>
          <table className="w-full text-sm">
            <thead className={theadCls}>
              <tr>{[t('band'), t('people'), t('expected'), t('difference')].map((h) => <th key={h} className={thCls}>{h}</th>)}</tr>
            </thead>
            <tbody className={tbodyCls}>
              {spread.rows.map((r) => (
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
      )}
      <div className={tableWrapCls}>
        <table className="w-full text-sm">
          <thead className={theadCls}>
            <tr>
              {[t('person'), t('route'), t('manager'), t('yours')].map((h) => <th key={h} className={thCls}>{h}</th>)}
              {!final && <th className={thCls}><span className="sr-only">{t('move')}</span></th>}
            </tr>
          </thead>
          <tbody className={tbodyCls}>
            {stage.people.map((p) => (
              <Fragment key={p.employmentId}>
                <tr>
                  <td className="px-4 py-3"><div className="font-medium">{p.name}</div><div className="opacity-70">{p.department}</div></td>
                  <td className="px-4 py-3">{p.route === 'A' ? t('routeA') : t('routeB')}</td>
                  <td className="px-4 py-3">{p.lm === null ? t('noRating') : p.figure === null ? p.lm : `${p.figure} · ${p.lm}`}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium">{p.hod === null && p.lm === null ? t('byDefault', { band: p.shown }) : p.shown}</div>
                    {p.moved && <div className="opacity-70">{p.remark}</div>}
                    {p.agreed && <div className="opacity-70">{t('agreed')}</div>}
                  </td>
                  {!final && (
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center justify-end gap-3">
                        {moving !== p.employmentId && refusal(p.employmentId)}
                        {!p.moved && (
                          <Button type="button" variant="outline" disabled={pending}
                            onClick={() => run(p.employmentId, () => agreeGradehHodAction({ ...target, employmentId: p.employmentId, on: !p.agreed }))}>
                            {p.agreed ? t('undo') : t('agree')}
                          </Button>
                        )}
                        <Button type="button" variant="outline" disabled={pending} onClick={() => openMove(p.employmentId)}>{t('move')}</Button>
                      </div>
                    </td>
                  )}
                </tr>
                {!final && moving === p.employmentId && (
                  <tr>
                    <td colSpan={5} className="px-4 py-3">
                      <div className="space-y-3">
                        <label className="block text-sm">
                          {t('newBand')}
                          <select className={inputCls} value={band} onChange={(e) => setBand(e.target.value)}>
                            <option value="">{t('pick')}</option>
                            {spread?.rows.filter((r) => r.band !== (p.hod ?? p.lm)).map((r) => <option key={r.band} value={r.band}>{r.band}</option>)}
                          </select>
                        </label>
                        <label className="block text-sm">
                          {t('remark')}
                          <textarea className={inputCls} rows={3} value={remark} onChange={(e) => setRemark(e.target.value)} />
                        </label>
                        <div className="flex flex-wrap items-center justify-end gap-3">
                          {refusal(p.employmentId)}
                          <Button type="button" variant="outline" disabled={pending} onClick={() => setMoving(null)}>{t('cancel')}</Button>
                          <Button type="button" disabled={pending || !band || !remark.trim()}
                            onClick={() => run(p.employmentId, () => moveGradehHodAction({ ...target, employmentId: p.employmentId, band, remark }))}>
                            {t('save')}
                          </Button>
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <GradehHelperBox
        on={helperOn} kept={kept} locked={final && stage.over !== null} chips={final ? [help('chipNoManager')] : [help('chipNoManager'), help('chipBeforeSubmit')]}
        ask={(message) => askGradehHodHelperAction({ message, stage: stage.key })}
        onCard={(card) => (card.type === 'move' ? openMove(card.employmentId, card.bands[stage.key]) : setAsking(true))}
      />
      <Card>
        {final ? <p className="text-sm font-medium">{t('submittedOn', { date: signedOn })}</p> : (
          <div className="flex flex-wrap items-center justify-end gap-3">
            {stage.block && <p className="text-sm">{stage.block}</p>}
            {refusal('submit')}
            <Button type="button" disabled={pending || stage.block !== null} onClick={() => setAsking(true)}>{t('submit')}</Button>
          </div>
        )}
      </Card>
      {asking && (
        <ConfirmDialog
          title={t('submit')} description={t('submitConfirm', { stage: t(stage.key), n: stage.people.length })}
          confirmLabel={t('submit')} cancelLabel={t('cancel')} variant="default"
          onConfirm={() => run('submit', () => signGradehHodAction(target))} onCancel={() => setAsking(false)}
        />
      )}
    </div>
  );
}
