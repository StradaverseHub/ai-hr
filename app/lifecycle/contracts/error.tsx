'use client';
import {ErrorIdLine} from '@/components/error-id-line';
import {useTranslations} from 'next-intl';
export default function ErrorPage({error,reset}:{error:Error&{digest?:string};reset:()=>void}){const t=useTranslations('contractManagement');return <section className="space-y-4 rounded-xl border p-6" role="alert"><h1 className="text-xl font-semibold">{t('title')}</h1><p>{t('failed')}</p><ErrorIdLine digest={error.digest}/><button type="button" className="v9-button" onClick={reset}>{t('retry')}</button></section>;}
