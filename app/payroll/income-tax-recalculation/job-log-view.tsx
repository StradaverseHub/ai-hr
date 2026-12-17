import Link from 'next/link';
import {getFormatter,getTranslations} from 'next-intl/server';
import type {SessionContext} from '@/db/client';
import {listTaxBasisJobs} from '@/packs/payroll/service';
import {PageHeader,pageWideCls} from '@/components/ui';
import {TaxProgressBar,TaxStatePill} from './progress-bar';

/** Board 8a648e1b — the Preview Recalculation Log, shown as the `view=log` view of Recalculate Income Tax (same route,
 * guard and function-access key, like Recalculation history): the preview and recalculation jobs of the companies the
 * caller may view, whoever submitted them, newest first. Server rendered on every visit, so status and progress are
 * current when the user returns. Opening a job goes to the page's existing job view (`group`), which only reads it;
 * jobs stay with their submitter, so only the caller's own jobs link there. */
export const TAX_BASIS_JOB_LOG_HREF='/payroll/income-tax-recalculation?view=log';
const RECALCULATION_HREF='/payroll/income-tax-recalculation';
const link='font-medium text-primary underline underline-offset-2';

export async function TaxBasisJobLogView({ctx,after,pageKey}:{ctx:SessionContext;after?:string;pageKey?:string}){
  const t=await getTranslations('payrollTaxBasis'),format=await getFormatter();
  const cursor=after&&pageKey?{createdAt:after,id:pageKey}:null;
  const page=await listTaxBasisJobs(ctx,{cursor});
  const next=page.next?TAX_BASIS_JOB_LOG_HREF+'&'+new URLSearchParams({after:page.next.createdAt,key:page.next.id}).toString():null;
  const when=(value:string)=>format.dateTime(new Date(value),{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuala_Lumpur'});
  const open=(row:{id:string;phase:'preview'|'confirmation'})=>RECALCULATION_HREF+'?'+new URLSearchParams({group:row.id,phase:row.phase==='preview'?'preview':'confirm'}).toString();
  return <div className={pageWideCls}>
    <PageHeader title={t('jobLog')} description={t('jobLogDescription')} back={{href:RECALCULATION_HREF,label:t('backRecalculation')}}/>
    {page.rows.length===0?<section className="rounded-xl border border-border p-5"><p className="text-sm text-muted-foreground">{t('noJobs')}</p></section>
    :<section className="overflow-x-auto rounded-xl border border-border" aria-label={t('jobLog')}>
      <table className="w-full text-left text-sm"><thead className="bg-muted/50"><tr>
        {['reference','jobType','companies','period','scope','submittedBy','submittedAt','progressLabel','employeesColumn','status','completedAt','details'].map(key=><th key={key} className="p-3 font-medium">{t(key)}</th>)}
      </tr></thead><tbody>{page.rows.map(row=><tr key={row.id} className="border-t border-border align-top">
        <td className="p-3 whitespace-nowrap font-mono text-xs">{row.reference}</td>
        <td className="p-3 whitespace-nowrap">{t(`jobPhases.${row.phase}`)}</td>
        <td className="p-3">{row.companies.length<=3?row.companies.map(company=>company.name).join(', ')
          :<details><summary className="cursor-pointer">{t('companyCount',{count:row.companies.length})}</summary>
            <ul className="mt-2 space-y-1 text-xs">{row.companies.map(company=><li key={company.id}>{company.name}</li>)}</ul></details>}</td>
        <td className="p-3 whitespace-nowrap">{row.year&&row.upToMonth?t('periodRange',{year:row.year,month:t(`months.${row.upToMonth}`)}):'—'}</td>
        <td className="p-3 whitespace-nowrap">{row.selection==='all'?t('allEmployees'):row.selection==='selected'?(row.selectedCount===null?t('selectedEmployees'):t('scopeSelected',{count:row.selectedCount})):'—'}</td>
        <td className="p-3">{row.submittedBy}</td>
        <td className="p-3 whitespace-nowrap">{when(row.submittedAt)}</td>
        <td className="min-w-40 p-3"><TaxProgressBar percent={row.percent} state={row.status} label={t('jobProgressFor',{reference:row.reference})}/></td>
        <td className="p-3 whitespace-nowrap">{row.counts?<>
          <span className="tabular-nums">{t('processedOfTotal',{processed:row.counts.done+row.counts.failed+row.counts.attention,total:row.counts.total})}</span>
          <p className="mt-1 text-xs text-muted-foreground">{t('jobCounts',{done:row.counts.done,failed:row.counts.failed,attention:row.counts.attention})}</p>
        </>:<span className="text-muted-foreground">{row.status==='pending'?t('waitingToStart'):'—'}</span>}</td>
        <td className="p-3"><TaxStatePill state={row.status} label={t(`jobStates.${row.status}`)}/></td>
        <td className="p-3 whitespace-nowrap">{row.finishedAt?when(row.finishedAt):'—'}</td>
        <td className="p-3"><div className="flex flex-col gap-1">
          {row.mine&&<Link className={link} href={open(row)}>{t(row.review==='open'?'reviewAndConfirm':'openJob')}</Link>}
          {row.review==='open'&&row.confirmUntil&&<span className="text-xs text-muted-foreground">{t('confirmUntil',{time:when(row.confirmUntil)})}</span>}
          {row.review==='expired'&&<><span className="text-xs text-muted-foreground">{t('previewExpired')}</span>
            <Link className={link} href={RECALCULATION_HREF+'?'+new URLSearchParams({refreshJob:row.id}).toString()}>{t('refreshPreview')}</Link></>}
          {row.review==='confirmed'&&<span className="text-xs text-muted-foreground">{t('previewConfirmed')}</span>}
        </div></td>
      </tr>)}</tbody></table>
    </section>}
    {(cursor||next)&&<nav aria-label={t('jobLogPagination')} className="flex flex-wrap justify-end gap-3 text-sm">
      {cursor&&<Link className="rounded-lg border border-border px-4 py-2 font-medium" href={TAX_BASIS_JOB_LOG_HREF}>{t('historyFirstPage')}</Link>}
      {next&&<Link className="rounded-lg border border-border px-4 py-2 font-medium" href={next}>{t('historyNextPage')}</Link>}
    </nav>}
  </div>;
}
