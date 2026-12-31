'use client';
/** Grade H on the release page: a unit at a time, one step. The server decides every unit again, so what is drawn here is a preview. */
import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Card, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import type { GradehReleaseCard as CardData } from '@/packs/performance/onehr/release-service';
import { gradehReleaseAction, type GradehActionState } from '../gradeh/actions';

export function GradehReleaseCard({ card }: { card: CardData }) {
  const t = useTranslations('gradehRelease');
  const [state, action, pending] = useActionState<GradehActionState, FormData>(gradehReleaseAction, {});
  const [email, setEmail] = useState(false);
  const ready = card.units.filter((u) => u.stand === 'ready'), people = ready.reduce((n, u) => n + u.people, 0), offline = ready.reduce((n, u) => n + u.offline, 0);
  const facts = [
    [t('signed'), t('of', { n: card.signed, all: card.toSign })], [t('submitted'), t('of', { n: card.submitted, all: card.people })],
    [t('acknowledged'), t('of', { n: card.acknowledged, all: card.people })], [t('changed'), String(card.changed)],
    [t('released'), t('of', { n: card.released, all: card.units.length })],
    ...(card.offline ? [[t('offline'), String(card.offline)]] : []),
  ];
  return (
    <Card className="space-y-4 p-5">
      <div>
        <h2 className="text-base font-semibold">{t('title')}</h2>
        <p className="max-w-3xl text-sm text-muted-foreground">{t('intro')}</p>
      </div>
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      {state.message && <p role="status" className="text-sm">{state.message}</p>}
      {card.units.length === 0 ? <p className="text-sm text-muted-foreground">{t('empty')}</p> : (
        <>
          <dl className="grid gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
            {facts.map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="font-semibold">{value}</dd></div>)}
          </dl>
          <div className={tableWrapCls}>
            <table className="w-full text-sm">
              <thead className={theadCls}><tr>{(['unit', 'people', 'submitted', 'signedOff', 'where'] as const).map((k) => <th key={k} className={thCls}>{t(k)}</th>)}<th className={thCls}><span className="sr-only">{t('revoke')}</span></th></tr></thead>
              <tbody className={tbodyCls}>
                {card.units.map((u) => (
                  <tr key={u.companyId}>
                    <td className="px-4 py-2">{u.name}</td><td className="px-4 py-2">{u.people}</td><td className="px-4 py-2">{u.submitted}</td>
                    <td className="px-4 py-2">{u.noSignOff ? t('noSignOff') : u.signedOn ?? t(u.stand === 'noCeo' ? 'cannot' : 'notYet')}</td>
                    <td className="px-4 py-2">{t(`stand.${u.stand}`, { on: u.releasedOn ?? '', n: u.missing, all: u.people })}</td>
                    <td className="px-4 py-2 text-right">
                      {u.stand === 'released' && (
                        <form action={action}>
                          <input type="hidden" name="cycleId" value={card.cycleId} />
                          <input type="hidden" name="revoke" value={u.companyId} />
                          <ConfirmSubmit variant="destructive" size="sm" disableWhilePending disabled={pending} title={t('revokeAsk', { unit: u.name })} subtitle={card.cycleName}
                            confirmLabel={t('revoke')} description={t('revokeConfirm', { count: u.people })}>{t('revoke')}</ConfirmSubmit>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {ready.length > 0 && (
        <form action={action} className="flex flex-wrap items-center justify-end gap-4">
          <input type="hidden" name="cycleId" value={card.cycleId} />
          <input type="hidden" name="expect" value={people} />
          {ready.map((u) => <input key={u.companyId} type="hidden" name="unit" value={u.companyId} />)}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="email" value="1" checked={email} onChange={(e) => setEmail(e.target.checked)} />{t('email')}</label>
          <ConfirmSubmit size="sm" disableWhilePending disabled={pending} title={t('releaseAsk', { count: ready.length })} subtitle={card.cycleName}
            confirmLabel={t('release', { count: ready.length })}
            description={`${t('releaseConfirm', { units: ready.map((u) => u.name).join(', '), count: people })} ${t(email ? 'emailOn' : 'emailOff')}${email && offline ? ` ${t('offlineNoEmail', { count: offline })}` : ''}`}>
            {t('release', { count: ready.length })}
          </ConfirmSubmit>
        </form>
      )}
    </Card>
  );
}
