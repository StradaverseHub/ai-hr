'use client';
/** The super admin's final change to one person's bands: what stands, what was changed and why, then either band or both with a remark. */
import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Card, Field, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { GRADEH_PERF_BANDS } from '@/packs/performance/onehr/gradeh-model';
import type { GradehFinalForm } from '@/packs/performance/onehr/release-service';
import { changeGradehFinalAction, type GradehActionState } from '../actions';

const POT_BANDS = ['Low', 'Mid', 'High'] as const;

export function FinalBand({ employmentId, form }: { employmentId: string; form: GradehFinalForm | null }) {
  const t = useTranslations('gradehRelease');
  const [state, action, pending] = useActionState<GradehActionState, FormData>(changeGradehFinalAction, {});
  if (!form) return null;
  return (
    <Card className="space-y-4 p-5">
      <div>
        <h2 className="text-base font-semibold">{t('final')}</h2>
        <p className="text-sm text-muted-foreground">{t(form.released ? 'finalFixed' : 'finalIntro')}</p>
      </div>
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      {state.message && <p role="status" className="text-sm">{state.message}</p>}
      {form.moves.length > 0 && (
        <ul className="space-y-2 text-sm">
          {form.moves.map((m, i) => <li key={i}>{t('moved', { axis: t(m.axis), from: m.from, to: m.to, on: m.on })}<p className="text-muted-foreground">{m.remark}</p></li>)}
        </ul>
      )}
      {form.released
        ? <p className="text-sm font-medium">{t('perf')}: {form.bands.perf} · {t('pot')}: {form.bands.pot}</p>
        : <Change key={form.seen} {...{ employmentId, form, action, pending }} />}
    </Card>
  );
}

function Change({ employmentId, form, action, pending }: { employmentId: string; form: GradehFinalForm; action: (data: FormData) => void; pending: boolean }) {
  const t = useTranslations('gradehRelease');
  const [perf, setPerf] = useState(form.bands.perf), [pot, setPot] = useState(form.bands.pot), [remark, setRemark] = useState('');
  const changes = [
    ...(perf !== form.bands.perf ? [t('change', { axis: t('perf'), from: form.bands.perf, to: perf })] : []),
    ...(pot !== form.bands.pot ? [t('change', { axis: t('pot'), from: form.bands.pot, to: pot })] : []),
  ];
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="cycleId" value={form.cycleId} />
      <input type="hidden" name="employmentId" value={employmentId} />
      <input type="hidden" name="seen" value={form.seen} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('perf')}><select name="perf" value={perf} onChange={(e) => setPerf(e.target.value)} className={inputCls}>{GRADEH_PERF_BANDS.map((b) => <option key={b}>{b}</option>)}</select></Field>
        <Field label={t('pot')}><select name="pot" value={pot} onChange={(e) => setPot(e.target.value)} className={inputCls}>{POT_BANDS.map((b) => <option key={b}>{b}</option>)}</select></Field>
      </div>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">{t('remark')}</span>
        <textarea name="remark" rows={2} maxLength={5000} required value={remark} onChange={(e) => setRemark(e.target.value)}
          className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm" />
      </label>
      <div className="flex justify-end">
        <ConfirmSubmit size="sm" disableWhilePending disabled={pending || !changes.length || !remark.trim()} title={t('finalAsk', { name: form.person })}
          subtitle={form.cycleName} confirmLabel={t('changeBand')} description={t('finalConfirm', { changes: changes.join(', '), remark: remark.trim() })}>
          {t('changeBand')}
        </ConfirmSubmit>
      </div>
    </form>
  );
}
