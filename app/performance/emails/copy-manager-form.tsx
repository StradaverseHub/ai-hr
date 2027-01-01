'use client';
/** Whether the staff reminder copies the line manager. The super admin's. */
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Save } from 'lucide-react';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { saveCopyManagerAction } from './actions';

export function CopyManagerForm({ on }: { on: boolean }) {
  const t = useTranslations('onehr.emailPage');
  const [copy, setCopy] = useState(on);
  const [error, setError] = useState('');
  return (
    <form className="space-y-3" action={async () => {
      const result = await saveCopyManagerAction({ on: copy, was: on });
      setError('error' in result ? result.error : '');
    }}>
      <h2 className="text-base font-semibold">{t('ccTitle')}</h2>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} />{t('ccLabel')}
      </label>
      <p className="text-sm text-muted-foreground">{t('ccHelp')}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end">
        <ConfirmSubmit size="sm" className="h-8 w-28 gap-1" disabled={copy === on} disableWhilePending
          title={t(copy ? 'ccOnTitle' : 'ccOffTitle')} description={t(copy ? 'ccOnConfirm' : 'ccOffConfirm')}
          confirmLabel={t('save')} confirmVariant="default">
          <Save className="size-3.5" aria-hidden />{t('save')}
        </ConfirmSubmit>
      </div>
    </form>
  );
}
