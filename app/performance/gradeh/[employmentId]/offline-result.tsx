'use client';
/** A result rated on paper: what stands, what it replaced and why, then the super admin's change with a remark. */
import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Card, Field, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { GRADEH_PERF_BANDS } from '@/packs/performance/onehr/gradeh-model';
import type { OfflineResultForm } from '@/packs/performance/onehr/offline-result-service';
import { changeOfflineResultAction, type GradehActionState } from '../actions';

const POT_BANDS = ['Low', 'Mid', 'High'] as const;
const areaCls = 'w-full rounded-md border border-input bg-card px-3 py-2 text-sm';

export function OfflineResult({ form }: { form: OfflineResultForm }) {
  const t = useTranslations('gradehOffline');
  const [state, action, pending] = useActionState<GradehActionState, FormData>(changeOfflineResultAction, {});
  const facts = [
    [t('result'), form.result], [t('ratedBy'), form.current.raterName], [t('ratedOn'), form.current.on], [t('remark'), form.current.remark],
  ] as const;
  return (
    <Card className="space-y-4 p-5">
      <h2 className="text-base font-semibold">{t('title')}</h2>
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      {state.message && <p role="status" className="text-sm">{state.message}</p>}
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        {facts.map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd>{value || t('notSet')}</dd></div>)}
      </dl>
      {form.past.length > 0 && (
        <ul className="space-y-2 text-sm">
          {form.past.map((p) => <li key={p.id}>{t('replaced', { result: p.result, on: p.on })}<p className="text-muted-foreground">{p.why}</p></li>)}
        </ul>
      )}
      {form.locked ? <p className="text-sm text-muted-foreground">{form.locked}</p> : <Change key={form.seen} {...{ form, action, pending }} />}
    </Card>
  );
}

function Change({ form, action, pending }: { form: OfflineResultForm; action: (data: FormData) => void; pending: boolean }) {
  const t = useTranslations('gradehOffline');
  const was = { perf: form.current.perf, pot: form.current.pot, rater: form.current.raterId ?? '', on: form.current.on ?? '', remark: form.current.remark ?? '' };
  const [now, setNow] = useState(was), [reason, setReason] = useState('');
  const set = (key: keyof typeof was) => (e: { target: { value: string } }) => setNow({ ...now, [key]: e.target.value });
  // Someone who has left stays readable as the rater, but the server asks for another pick.
  const raters = !was.rater || form.raters.some((r) => r.id === was.rater) ? form.raters : [{ id: was.rater, label: form.current.raterName ?? '' }, ...form.raters];
  const show = (key: keyof typeof was, v: string) => (key === 'rater' ? raters.find((r) => r.id === v)?.label : v) || t('notSet');
  const labels = { perf: t('perf'), pot: t('pot'), rater: t('ratedBy'), on: t('ratedOn'), remark: t('remark') };
  const changes = (Object.keys(labels) as (keyof typeof was)[]).filter((k) => now[k] !== was[k])
    .map((k) => (k === 'remark' ? labels[k] : t('change', { field: labels[k], from: show(k, was[k]), to: show(k, now[k]) })));
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="cycleId" value={form.cycleId} />
      <input type="hidden" name="employmentId" value={form.employmentId} />
      <input type="hidden" name="seen" value={form.seen} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={labels.perf}><select name="perf" value={now.perf} onChange={set('perf')} className={inputCls}>{GRADEH_PERF_BANDS.map((b) => <option key={b}>{b}</option>)}</select></Field>
        <Field label={labels.pot}><select name="pot" value={now.pot} onChange={set('pot')} className={inputCls}>{POT_BANDS.map((b) => <option key={b}>{b}</option>)}</select></Field>
        <Field label={labels.rater}>
          <select name="rater" value={now.rater} onChange={set('rater')} className={inputCls}>
            <option value="">{t('notSet')}</option>
            {raters.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
        </Field>
        <Field label={labels.on}><input type="date" name="on" value={now.on} onChange={set('on')} className={inputCls} /></Field>
      </div>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">{labels.remark}</span>
        <textarea name="remark" rows={2} maxLength={5000} value={now.remark} onChange={set('remark')} className={areaCls} />
      </label>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">{t('why')}</span>
        <textarea name="reason" rows={2} maxLength={5000} required value={reason} onChange={(e) => setReason(e.target.value)} className={areaCls} />
      </label>
      <div className="flex justify-end">
        <ConfirmSubmit size="sm" disableWhilePending disabled={pending || !changes.length || !reason.trim()} title={t('ask', { name: form.name })}
          subtitle={form.cycleName} confirmLabel={t('button')} description={t('confirm', { changes: changes.join(', '), reason: reason.trim() })}>
          {t('button')}
        </ConfirmSubmit>
      </div>
    </form>
  );
}
