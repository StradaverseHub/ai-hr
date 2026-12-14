'use client';
import {ErrorIdLine} from '@/components/error-id-line';
import {useTranslations} from 'next-intl';
import {Button,Card} from '@/components/ui';
export default function AttendanceCalendarError({error,reset}:{error:Error&{digest?:string};reset:()=>void}) {
 const t=useTranslations('attendance.myCalendar');
 return <Card role="alert" className="space-y-4 p-6"><h2 className="font-semibold">{t('loadError')}</h2><ErrorIdLine digest={error.digest}/><Button type="button" onClick={reset}>{t('retry')}</Button></Card>;
}
