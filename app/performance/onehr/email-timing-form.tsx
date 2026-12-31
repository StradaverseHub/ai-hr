'use client';
import { useState } from 'react';
import { Save } from 'lucide-react';
import { Field, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { saveTimingAction } from './email-calendar-actions';

type Keys = 'timing' | 'sendTime' | 'daysBefore' | 'daysHelp' | 'save' | 'saveTitle' | 'saveConfirm';

/** Everyone's reminder's send time and days before a part closes. */
export function EmailTimingForm({ sendTime, daysBefore, was, labels }:
  { sendTime: string; daysBefore: string; was: string; labels: Record<Keys, string> }) {
  const [time, setTime] = useState(sendTime);
  const [days, setDays] = useState(daysBefore);
  const [error, setError] = useState('');
  return (
    <form className="space-y-3 border-t pt-3" action={async () => {
      const result = await saveTimingAction({ sendTime: time, daysBefore: days, was });
      setError('error' in result ? result.error : '');
    }}>
      <h3 className="text-sm font-semibold">{labels.timing}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={labels.sendTime}>
          <input type="time" required className={inputCls} value={time} onChange={(e) => setTime(e.target.value)} />
        </Field>
        <Field label={labels.daysBefore}>
          <input inputMode="numeric" className={inputCls} value={days} onChange={(e) => setDays(e.target.value)} />
        </Field>
      </div>
      <p className="text-xs text-muted-foreground">{labels.daysHelp}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end">
        <ConfirmSubmit size="sm" className="h-8 w-24 gap-1" disableWhilePending title={labels.saveTitle}
          description={labels.saveConfirm.replace('{time}', time).replace('{days}', days || '-')}
          confirmLabel={labels.save} confirmVariant="default">
          <Save className="size-3.5" aria-hidden />{labels.save}
        </ConfirmSubmit>
      </div>
    </form>
  );
}
