'use client';

import {useState, useTransition} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {Button} from '@/components/ui';
import {ConfirmDialog} from '@/components/ui/confirm-submit';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {cancelIndividualImportAction} from '../../../../import-excel/individual-actions';

/**
 * Board 3da1419c — Stop Import. Offered to the batch's creator while it waits or runs; asks first, because rows
 * already imported stay in payroll and the rest will not be imported. Once asked, the page says the batch is
 * stopping until the worker stops it before its next write step.
 */
export function ImportStopControl({id, requested}: {id: string; requested: boolean}) {
  const router = useRouter();
  const t = useTranslations('payroll.individualImport');
  const [asking, setAsking] = useState(false);
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  if (requested || sent) return <p role="status" className="text-sm text-amber-700 dark:text-amber-400">{t('stopping')}</p>;
  return <div className="space-y-2">
    <Button variant="outline" disabled={busy} onClick={() => setAsking(true)}>{t('stopImport')}</Button>
    {error && <p role="alert" className="text-destructive">{t.has(error) ? t(error as never) : t('stopUnavailable')}</p>}
    {asking && <ConfirmDialog
      title={t('stopTitle')}
      description={t('stopConfirm')}
      confirmLabel={t('stopImport')}
      cancelLabel={t('keepImporting')}
      onCancel={() => setAsking(false)}
      onConfirm={() => {
        setAsking(false);
        start(async () => {
          setError(null);
          const result = await cancelIndividualImportAction(id);
          if (result.ok) setSent(true);
          else setError(result.error === 'cancelUnavailable' ? 'stopUnavailable' : result.error);
          redrawPageKeepingFrame(router);
        });
      }}
    />}
  </div>;
}
