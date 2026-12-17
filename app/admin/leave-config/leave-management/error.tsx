'use client';
import { ErrorIdLine } from '@/components/error-id-line';
import { useTranslations } from 'next-intl';
import { Button, Card } from '@/components/ui';

/** 73772a36 — the workspace could not be read (the list or the selected employee): a clear message and Retry. */
export default function LeaveManagementError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useTranslations('admin.leaveManagement');
  return (
    <Card role="alert" className="space-y-4 p-6" data-testid="leave-management-error">
      <h2 className="font-semibold">{t('errorTitle')}</h2>
      <p className="text-sm text-muted-foreground">{t('errorHint')}</p>
      <ErrorIdLine digest={error.digest} />
      <Button type="button" onClick={reset}>{t('retry')}</Button>
    </Card>
  );
}
