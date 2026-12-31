'use client';
import { useState, type InputHTMLAttributes } from 'react';
import { Save } from 'lucide-react';
import { Field, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { saveTimingAction } from './email-calendar-actions';

type Keys = 'timing' | 'sendTime' | 'daysBefore' | 'daysHelp' | 'every' | 'everyFrom' | 'everyTo' | 'everyHelp' | 'bgaSendTime'
  | 'save' | 'saveTitle' | 'saveConfirm';
type Values = { sendTime: string; daysBefore: string; everyDays: string; everyFrom: string; everyTo: string; bgaSendTime: string };

/** Everyone's reminder's timing and the BG admin status email's send time. */
export function EmailTimingForm({ saved, was, labels }: { saved: Values; was: string; labels: Record<Keys, string> }) {
  const [values, setValues] = useState(saved);
  const [error, setError] = useState('');
  const field = (name: keyof Values, label: Keys, extra: InputHTMLAttributes<HTMLInputElement>) => (
    <Field label={labels[label]}>
      <input {...extra} className={inputCls} value={values[name]} onChange={(e) => setValues({ ...values, [name]: e.target.value })} />
    </Field>
  );
  return (
    <form className="space-y-3 border-t pt-3" action={async () => {
      const result = await saveTimingAction({ ...values, was });
      setError('error' in result ? result.error : '');
    }}>
      <h3 className="text-sm font-semibold">{labels.timing}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        {field('sendTime', 'sendTime', { type: 'time', required: true })}
        {field('daysBefore', 'daysBefore', { inputMode: 'numeric' })}
      </div>
      <p className="text-xs text-muted-foreground">{labels.daysHelp}</p>
      <div className="grid gap-3 sm:grid-cols-3">
        {field('everyDays', 'every', { type: 'number', min: 0, max: 30 })}
        {field('everyFrom', 'everyFrom', { type: 'date' })}
        {field('everyTo', 'everyTo', { type: 'date' })}
      </div>
      <p className="text-xs text-muted-foreground">{labels.everyHelp}</p>
      <div className="grid gap-3 sm:grid-cols-2">{field('bgaSendTime', 'bgaSendTime', { type: 'time', required: true })}</div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end">
        <ConfirmSubmit size="sm" className="h-8 w-24 gap-1" disableWhilePending title={labels.saveTitle}
          description={labels.saveConfirm.replace('{time}', values.sendTime).replace('{days}', values.daysBefore || '-')
            .replace('{every}', values.everyDays || '0').replace('{from}', values.everyFrom || '-')
            .replace('{to}', values.everyTo || '-').replace('{bga}', values.bgaSendTime)}
          confirmLabel={labels.save} confirmVariant="default">
          <Save className="size-3.5" aria-hidden />{labels.save}
        </ConfirmSubmit>
      </div>
    </form>
  );
}
