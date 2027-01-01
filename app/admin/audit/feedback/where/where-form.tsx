'use client';
import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { saveFeedbackWhereAction } from './actions';

export function WhereForm({ rows, seen }: { rows: { persona: string; label: string; on: boolean }[]; seen: string }) {
  const t = useTranslations('admin.audit.feedback.where');
  const [result, action, pending] = useActionState(saveFeedbackWhereAction, null);
  const [ticked, setTicked] = useState(() => new Set(rows.filter((r) => r.on).map((r) => r.persona)));
  const changes = rows.filter((r) => ticked.has(r.persona) !== r.on)
    .map((r) => t(ticked.has(r.persona) ? 'changeOn' : 'changeOff', { persona: r.label }));
  return (
    <form action={action} onReset={(e) => e.preventDefault()} className="space-y-3">
      <input type="hidden" name="seen" value={seen} />
      <div className={tableWrapCls}>
        <table className="w-full text-sm">
          <thead className={theadCls}>
            <tr><th className={thCls}>{t('role')}</th><th className={thCls}>{t('review')}</th></tr>
          </thead>
          <tbody className={tbodyCls}>
            {rows.map((r) => (
              <tr key={r.persona}>
                <td className="px-3 py-2">{r.label}</td>
                <td className="px-3 py-2">
                  <input type="checkbox" name="where" value={r.persona} checked={ticked.has(r.persona)} aria-label={`${r.label}: ${t('review')}`}
                    onChange={(e) => setTicked((old) => {
                      const next = new Set(old);
                      if (e.target.checked) next.add(r.persona); else next.delete(r.persona);
                      return next;
                    })} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-3">
        {result && <p role="status" className={`text-sm ${result === 'saved' || result === 'same' ? 'text-muted-foreground' : 'text-destructive'}`}>{t(`result_${result}`)}</p>}
        <ConfirmSubmit size="sm" disabled={pending || !changes.length} title={t('confirmTitle')}
          description={`${changes.join('. ')}. ${t('confirmWhen')}`} confirmLabel={t('save')}>{t('save')}</ConfirmSubmit>
      </div>
    </form>
  );
}
