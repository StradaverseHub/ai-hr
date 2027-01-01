'use client';
/** Who the confirmation cut-off holds off the Grade H list, for the super admin, with Confirm on each row. */
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import { Card, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import type { GradehHeldList } from '@/packs/performance/onehr/gradeh-confirm-service';
import { confirmHeldAction, type GradehActionState } from './actions';

export function HeldPeople({ list }: { list: GradehHeldList }) {
  const t = useTranslations('gradehHeld');
  // One answer for the whole table: a person who is confirmed leaves it, and the message stays.
  const [state, action, pending] = useActionState<GradehActionState, FormData>(confirmHeldAction, {});
  if (!list.rows.length && !state.message) return null;
  return (
    <Card id="held" className="space-y-4 p-5">
      <div>
        <h2 className="text-base font-semibold">{t('title', { day: list.cutoff, count: list.rows.length })}</h2>
        <p className="text-sm text-muted-foreground">{t('intro')}</p>
      </div>
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      {state.message && <p role="status" className="text-sm">{state.message}</p>}
      {list.rows.length > 0 && (
        <div className={tableWrapCls}>
          <table className="w-full text-sm">
            <thead className={theadCls}>
              <tr>{[t('eid'), t('name'), t('unit'), t('date'), t('why')].map((c) => <th key={c} className={thCls}>{c}</th>)}<th className={thCls} /></tr>
            </thead>
            <tbody className={tbodyCls}>
              {list.rows.map((r) => (
                <tr key={r.employmentId}>
                  <td className="px-3 py-2">{r.eid}</td>
                  <td className="px-3 py-2">{r.name}</td>
                  <td className="px-3 py-2">{r.company}</td>
                  <td className="px-3 py-2">{r.confirmedWords ? t('confirmed', { day: r.confirmedWords }) : t('noDate')}</td>
                  <td className="px-3 py-2">{t(r.confirmedOn ? 'after' : 'not')}</td>
                  <td className="px-3 py-2 text-right">
                    {r.canConfirm && (
                      <form action={action}>
                        <input type="hidden" name="employmentId" value={r.employmentId} />
                        <input type="hidden" name="seen" value={r.confirmedOn ?? ''} />
                        <ConfirmSubmit variant="default" size="sm" disableWhilePending disabled={pending} title={t('ask', { name: r.name })} subtitle={r.eid}
                          confirmLabel={t('save')} description={t('confirm', { name: r.name, day: list.cutoff })}
                          dateField={{ name: 'confirmedOn', label: t('date'), defaultValue: r.confirmedOn ?? '' }}>
                          <Check className="size-4 flex-none" aria-hidden />{t('save')}
                        </ConfirmSubmit>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
