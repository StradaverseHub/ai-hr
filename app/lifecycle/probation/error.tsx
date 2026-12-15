'use client';
import {ErrorIdLine} from '@/components/error-id-line';
import Link from 'next/link';
import {useTranslations} from 'next-intl';
export default function Error({error,reset}:{error:Error&{digest?:string};reset:()=>void}){const t=useTranslations('probation');return <main className="v9-panel v9-stack"><h1>{t('errors.title')}</h1><p role="alert">{t('errors.unavailable')}</p><ErrorIdLine digest={error.digest}/><div className="probation-actions"><button type="button" className="v9-button" onClick={reset}>{t('reload')}</button><Link className="v9-button" href="/lifecycle/probation">{t('backTracker')}</Link></div></main>;}
