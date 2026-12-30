'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Field, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { DateField } from '@/components/ui/date-field';
import { Drawer } from '@/components/ui/drawer';
import type { PartDatesEffect } from '@/packs/performance/onehr/cycle-window-service';
import type { WindowCell } from '@/packs/performance/onehr/model';
import { previewPartDatesAction, savePartDatesAction } from '../part-date-actions';

type Props = { cycleId: string; revision: number; cell: WindowCell; name: string; opensOn: string | null; closesOn: string | null;
  min: string; max: string; labels: Record<string, string> };

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`%${k}%`, String(v)), text);

/** Pick the days, see who is affected, then confirm. Changing a day throws the check away. */
export function PartDatesDrawer({ cycleId, revision, cell, name, opensOn, closesOn, min, max, labels }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [opens, setOpens] = useState(opensOn ?? '');
  const [closes, setCloses] = useState(closesOn ?? '');
  const [reason, setReason] = useState('');
  const [effect, setEffect] = useState<PartDatesEffect | null>(null);
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  const change = { cycleId, revision, cell, opensOn: opens || null, closesOn: closes || null };
  const pick = (set: (v: string) => void) => (e: { target: { value: string } }) => { set(e.target.value); setEffect(null); setError(''); };
  const check = () => start(async () => {
    const answer = await previewPartDatesAction(change);
    setEffect(answer.effect ?? null); setError(answer.error ?? '');
  });
  const save = () => start(async () => {
    const answer = await savePartDatesAction(change, reason);
    if (answer.error) { setError(answer.error); return; }
    setOpen(false); setEffect(null); setReason(''); router.refresh();
  });
  const who = effect && fill(labels.effect ?? '', { people: effect.people, gain: effect.gain, lose: effect.lose })
    + (effect.latePass ? ` ${fill(labels.latePass ?? '', { count: effect.latePass })}` : '');
  return (
    <>
      <Button type="button" variant="secondary" onClick={() => {
        setOpens(opensOn ?? ''); setCloses(closesOn ?? ''); setReason(''); setEffect(null); setError(''); setOpen(true);
      }}>{labels.change}</Button>
      <Drawer open={open} onOpenChange={setOpen} title={name}>
        <form action={save} className="space-y-4">
          <Field label={labels.opens ?? ''}><DateField label={labels.opens} className={inputCls} min={min} max={max} value={opens} onChange={pick(setOpens)} /></Field>
          <Field label={labels.closes ?? ''}><DateField label={labels.closes} className={inputCls} min={min} max={max} value={closes} onChange={pick(setCloses)} /></Field>
          <Field label={labels.reason ?? ''}><textarea className={inputCls} maxLength={4000} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          {who && <p className="text-sm" role="status">{who}</p>}
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <div className="flex justify-end gap-2">
            {effect ? (
              <ConfirmSubmit variant="default" disabled={pending || !reason.trim()} title={fill(labels.confirmTitle ?? '', { part: name })}
                description={`${fill(labels.confirmBody ?? '', { opens: opens || '-', closes: closes || '-' })} ${who}`}
                confirmLabel={labels.save} cancelLabel={labels.cancel}>{labels.save}</ConfirmSubmit>
            ) : (
              <Button type="button" onClick={check} disabled={pending}>{labels.check}</Button>
            )}
          </div>
        </form>
      </Drawer>
    </>
  );
}
