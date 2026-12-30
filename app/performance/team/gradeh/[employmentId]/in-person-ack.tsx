'use client';
/** For someone who cannot sign in: their line manager records the date they talked the appraisal through. */
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { Button, Card, inputCls } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { ackGradehAction } from '../actions';

export function InPersonAck({ employmentId, cycleId, name, selfAck, talkedOn, deemed }: {
  employmentId: string; cycleId: string; name: string; selfAck: string | null; talkedOn: string | null; deemed: boolean;
}) {
  const t = useTranslations('gradehAppraisal'), router = useRouter(), format = useFormatter();
  const [date, setDate] = useState(''), [asking, setAsking] = useState(false), [error, setError] = useState('');
  const [pending, start] = useTransition();
  if (selfAck) {
    const date = format.dateTime(new Date(selfAck), { dateStyle: 'medium', timeZone: 'Asia/Kuala_Lumpur' });
    return <Card><p className="text-sm font-medium">{t('ackSelf', { name, date })}</p></Card>;
  }
  if (talkedOn) return <Card><p className="text-sm font-medium">{t('ackPerson', { date: talkedOn })}</p></Card>;
  if (deemed) return <Card><p className="text-sm font-medium">{t('ackDeemed')}</p></Card>;

  const record = () => start(async () => {
    setAsking(false);
    try {
      const done = await ackGradehAction({ employmentId, cycleId, talkedOn: date });
      if (done.error !== undefined) { setError(done.error); return; }
      router.refresh();
    } catch {
      setError(t('saveFailed'));
    }
  });

  return (
    <Card>
      <div className="space-y-3">
        <h2 className="font-semibold">{t('ackTitle')}</h2>
        <p className="text-sm">{t('ackHelp', { name })}</p>
        <label className="block text-sm">
          {t('ackDate')}
          <input type="date" className={inputCls} value={date} onChange={(e) => { setError(''); setDate(e.target.value); }} />
        </label>
        <div className="flex flex-wrap items-center justify-end gap-3">
          {error && <p role="alert" className="text-sm font-medium">{error}</p>}
          <Button type="button" disabled={pending || !date} onClick={() => setAsking(true)}>{t('ackButton')}</Button>
        </div>
      </div>
      {asking && (
        <ConfirmDialog
          title={t('ackButton')} description={t('ackConfirm', { name, date })} confirmLabel={t('ackButton')} cancelLabel={t('cancel')}
          variant="default" onConfirm={record} onCancel={() => setAsking(false)}
        />
      )}
    </Card>
  );
}
