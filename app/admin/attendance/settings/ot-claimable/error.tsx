'use client';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ErrorIdLine } from '@/components/error-id-line';
import { Card, PageHeader, btnPrimary, pageWideCls } from '@/components/ui';

/** Never the error's own text: it may name a table or a value. The Error ID finds it in Security Center. */
export default function OvertimeClaimError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const t = useTranslations('overtimeClaim');
  const back = { href: '/admin/attendance/settings', label: t('back') };
  return (
    <div className={pageWideCls}>
      <PageHeader title={t('title')} back={back} />
      <Card className="space-y-4 p-6">
        <p role="alert">{t('loadFailed')}</p>
        <ErrorIdLine digest={error.digest} />
        <div className="flex flex-wrap items-center gap-4">
          <button type="button" className={btnPrimary} onClick={retry}>{t('tryAgain')}</button>
          <Link href={back.href} className="text-sm text-primary hover:underline">{back.label}</Link>
        </div>
      </Card>
    </div>
  );
}
