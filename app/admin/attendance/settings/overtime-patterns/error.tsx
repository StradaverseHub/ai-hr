'use client';
import Link from 'next/link';
import {useTranslations} from 'next-intl';
import {PageHeader,Card,pageWideCls,btnPrimary} from '@/components/ui';
import {ErrorIdLine} from '@/components/error-id-line';

export default function OvertimePatternsError({error,retry}:{error:Error&{digest?:string};retry:()=>void}) {
  const t=useTranslations('overtimePatterns');
  // Board a8305c22: the Error ID replaces the bare digest reference (the same failure, searchable in Security Center).
  // Never expose a SQL error, provider payload, stack or arbitrary error text in a personnel-facing screen.
  return <div className={pageWideCls}>
    <PageHeader title={t('loadFailureTitle')} back={{href:'/admin/attendance/settings',label:t('backToSettings')}}/>
    <Card className="space-y-4 p-6">
      <p role="alert">{t('loadFailureHelp')}</p>
      <ErrorIdLine digest={error.digest}/>
      <div className="flex flex-wrap items-center gap-4"><button type="button" className={btnPrimary} onClick={retry}>{t('retryLoad')}</button><Link href="/admin/attendance/settings" className="text-sm text-primary hover:underline">{t('backToSettings')}</Link></div>
    </Card>
  </div>;
}
