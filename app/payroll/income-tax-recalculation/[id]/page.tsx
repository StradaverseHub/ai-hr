import Link from 'next/link';
import {notFound} from 'next/navigation';
import {getFormatter,getTranslations} from 'next-intl/server';
import {requirePayrollAccess} from '@/lib/authz';
import {getTaxBasisBatch,taxBasisOptions} from '@/packs/payroll/service';
import {PageHeader,pageWideCls} from '@/components/ui';
import {formatMoney} from '@/lib/money';
import {TaxBasisResults} from '../results';
import {TaxBasisProgress} from '../progress';

export default async function TaxBasisBatchPage({params}:{params:Promise<{id:string}>}){
  const ctx=await requirePayrollAccess(),{id}=await params,t=await getTranslations('payrollTaxBasis'),format=await getFormatter();
  if(!/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id))notFound();
  const batch=await getTaxBasisBatch(ctx,id);if(!batch)notFound();
  const options=await taxBasisOptions(ctx);
  const canRecalculate=options.companies.find(company=>company.id===batch.companyId)?.canRecalculate??options.canRecalculate;
  const unfinished=batch.status==='processing'||batch.status==='pending';
  const outdated=batch.outdatedCount??0;
  return <div className={pageWideCls}>
    <PageHeader title={t('batchTitle',{reference:batch.reference})} description={batch.companyName} back={{href:'/payroll/income-tax-recalculation',label:t('backRecalculation')}}/>
    <section className="space-y-5 rounded-xl border border-border p-5"><dl className="grid gap-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
      <div><dt className="text-muted-foreground">{t('period')}</dt><dd className="mt-1 font-medium">{t('periodRange',{year:batch.year,month:t(`months.${batch.upToMonth}`)})}</dd></div>
      <div><dt className="text-muted-foreground">{t('selection')}</dt><dd className="mt-1 font-medium">{t(batch.selection==='all'?'allEmployees':'selectedEmployees')}</dd></div>
      <div><dt className="text-muted-foreground">{t('status')}</dt><dd className="mt-1 font-medium" role="status">{t(batch.recoverable?'interruptedStatus':`batchStates.${batch.displayStatus??batch.status}`)}</dd></div>
      <div><dt className="text-muted-foreground">{t('employees')}</dt><dd className="mt-1 font-medium tabular-nums">{batch.employeeCount}</dd></div>
      <div><dt className="text-muted-foreground">{t('actor')}</dt><dd className="mt-1 font-medium">{batch.actorName}</dd></div>
      <div><dt className="text-muted-foreground">{t('date')}</dt><dd className="mt-1 font-medium">{format.dateTime(new Date(batch.createdAt),{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuala_Lumpur'})}</dd></div>
      {unfinished&&batch.lastProgressAt&&<div><dt className="text-muted-foreground">{t('lastProgress')}</dt><dd className="mt-1 font-medium">{format.dateTime(new Date(batch.lastProgressAt),{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuala_Lumpur'})}</dd></div>}
      <div><dt className="text-muted-foreground">{t('outcomes')}</dt><dd className="mt-1 font-medium">{t('resultCounts',{completed:batch.completedCount,failed:batch.failedCount})}{outdated>0&&' · '+t('outdatedCount',{count:outdated})}</dd></div>
      <div><dt className="text-muted-foreground">{t('records')}</dt><dd className="mt-1 font-medium tabular-nums">{batch.recordCount}</dd></div>
    </dl><p className="border-t border-border pt-4 text-xs text-muted-foreground">{t('preserved')}</p>
      {batch.failedCount>0&&!unfinished&&<div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-amber-300 bg-amber-50/40 p-4 dark:border-amber-700 dark:bg-amber-950/10"><p className="max-w-3xl text-sm">{t('partialHint')}</p>{canRecalculate&&<Link className="rounded-lg border border-border bg-background px-4 py-2 text-sm font-medium" href={'/payroll/income-tax-recalculation?retry='+batch.id}>{t('retryFailed')}</Link>}</div>}
      {outdated>0&&!unfinished&&<div role="note" className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-amber-300 bg-amber-50/40 p-4 dark:border-amber-700 dark:bg-amber-950/10"><p className="max-w-3xl text-sm">{t('outdatedHint')}</p>{canRecalculate&&<Link className="rounded-lg border border-primary bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" href={'/payroll/income-tax-recalculation?retry='+batch.id+'&refresh=1'}>{t('refreshPreview')}</Link>}</div>}
      {unfinished&&<TaxBasisProgress batchId={batch.id} recoverable={batch.recoverable===true} workerManaged={batch.workerManaged===true} canRecalculate={canRecalculate}/>}
    </section>
    {batch.completedCount>0&&<Link className="inline-block rounded-lg border border-border px-4 py-2 text-sm font-medium text-primary" href={'/payroll?year='+batch.year+'&m='+batch.upToMonth}>{t('reviewPayrollProcess')}</Link>}
    {/* 2431c098 — each month kept as processed in this confirmation: employee, month, figures used, who confirmed and when. */}
    {batch.keptMonths&&batch.keptMonths.length>0&&<section aria-labelledby="tax-kept-months" className="space-y-3">
      <h2 id="tax-kept-months" className="font-semibold">{t('keptMonthsTitle')}</h2>
      <p className="text-sm text-muted-foreground">{t('keptMonthsHint')}</p>
      <div className="overflow-x-auto rounded-xl border border-border"><table className="w-full text-left text-sm"><thead className="bg-muted/50"><tr>
        {(['employee','month','treatment','taxable','exempt','confirmedBy','confirmedAt'] as const).map(key=><th key={key} className="p-3 font-medium">{t(`keptMonthColumns.${key}`)}</th>)}
      </tr></thead><tbody>{batch.keptMonths.map(row=><tr key={row.employmentId+':'+row.period} className="border-t border-border">
        <td className="p-3">{row.employeeNo} · {row.name}</td>
        <td className="p-3 whitespace-nowrap">{/^\d{4}-(0[1-9]|1[0-2])$/.test(row.period)?t(`months.${Number(row.period.slice(5))}`)+' '+row.period.slice(0,4):row.period}</td>
        <td className="p-3">{t('monthProvenance.kept_as_processed')}</td>
        <td className="p-3 tabular-nums whitespace-nowrap">{formatMoney(row.taxable,'MYR')}</td>
        <td className="p-3 tabular-nums whitespace-nowrap">{formatMoney(row.exempt,'MYR')}</td>
        <td className="p-3">{batch.actorName}</td>
        <td className="p-3 whitespace-nowrap">{format.dateTime(new Date(row.confirmedAt),{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuala_Lumpur'})}</td>
      </tr>)}</tbody></table></div>
    </section>}
    <section className="space-y-4"><h2 className="font-semibold">{t('employeeOutcomes')}</h2><TaxBasisResults employees={batch.employees}/></section>
  </div>;
}
