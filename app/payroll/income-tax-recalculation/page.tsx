import {getTranslations} from 'next-intl/server';
import {requirePayrollAccess} from '@/lib/authz';
import Link from 'next/link';
import {taxBasisOptions,getTaxBasisBatch,readTaxBasisJobRefresh,taxBasisLinkedEmployee} from '@/packs/payroll/service';
import {PageHeader,pageWideCls} from '@/components/ui';
import type {TaxBasisSelection} from '@/lib/payroll-tax-basis';
import {TaxBasisWorkflow,type TaxBasisGroupProgressLink,type TaxBasisOptions} from './workflow';
import {TaxBasisHistoryView,TAX_BASIS_HISTORY_HREF} from './history-view';
import {TaxBasisJobLogView,TAX_BASIS_JOB_LOG_HREF} from './job-log-view';

const headerLink='inline-flex items-center rounded-lg border border-border px-4 py-2 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export default async function TaxBasisPage({searchParams}:{searchParams:Promise<{view?:string;after?:string;key?:string;retry?:string;refresh?:string;refreshJob?:string;group?:string;phase?:string;company?:string;year?:string;month?:string;employee?:string}>}){
  const ctx=await requirePayrollAccess(),t=await getTranslations('payrollTaxBasis');
  const {view,after,key,retry,refresh,refreshJob,group,phase,company,year,month,employee}=await searchParams;
  if(view==='history')return TaxBasisHistoryView({ctx,after,pageKey:key});
  if(view==='log')return TaxBasisJobLogView({ctx,after,pageKey:key});
  const initialGroup:TaxBasisGroupProgressLink|undefined=group&&/^[\da-f-]{36}$/.test(group)&&(phase==='preview'||phase==='confirm')?{id:group,phase}:undefined;
  const options=await taxBasisOptions(ctx);
  const assessmentYear=Number(year),finalMonth=Number(month);
  let initialSelection:TaxBasisSelection|undefined =
    company && options.companies.some(row=>row.id===company) && options.years.includes(assessmentYear)
      && Number.isInteger(finalMonth) && finalMonth>=1 && finalMonth<=12
      ? {companyId:company,year:assessmentYear,upToMonth:finalMonth,employmentIds:employee && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(employee) ? [employee] : null}
      : undefined;
  // 8a648e1b — no employee is preloaded: the employees a retry, a link or a refresh pre-selects get their name lines here.
  const preselected:TaxBasisOptions['employees']=[];
  if(retry&&/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(retry)){
    const batch=await getTaxBasisBatch(ctx,retry);
    // d5dca0c1 — failed employees and employees whose preview was out of date get a fresh preview together.
    const failedEmployees=batch?.employees.filter(employee=>employee.status==='failed'||employee.status==='outdated')??[];
    if(batch&&failedEmployees.length){
      initialSelection={companyId:batch.companyId,year:batch.year,upToMonth:batch.upToMonth,employmentIds:failedEmployees.map(employee=>employee.id)};
      preselected.push(...failedEmployees.map(employee=>({id:employee.id,companyId:batch.companyId,employeeNo:employee.employeeNo,name:employee.name})));
    }
  }
  if(!preselected.length&&initialSelection?.employmentIds?.length===1){
    const linked=await taxBasisLinkedEmployee(ctx,initialSelection.companyId,initialSelection.employmentIds[0]);
    if(linked)preselected.push(linked);
  }
  // "Refresh preview" starts the fresh preview at once. It is never confirmed automatically: the user reviews and confirms.
  const autoPreview=refresh==='1'&&!!initialSelection?.employmentIds&&!initialGroup;
  // 8a648e1b — Refresh from the Preview Recalculation Log: a new preview with the expired job's own choices, started at once
  // (never confirmed automatically). The key is stable per job, so a reload or second click returns the same new preview.
  const refreshing=refreshJob&&!initialGroup&&/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/.test(refreshJob)?await readTaxBasisJobRefresh(ctx,refreshJob):undefined;
  return <div className={pageWideCls}><PageHeader title={t('title')} description={t('description')} back={{href:'/payroll/setup',label:t('backSettings')}}
    actions={<div className="flex flex-wrap gap-3"><Link href={TAX_BASIS_JOB_LOG_HREF} className={headerLink}>{t('jobLog')}</Link><Link href={TAX_BASIS_HISTORY_HREF} className={headerLink}>{t('history')}</Link></div>}/>
    <TaxBasisWorkflow options={{...options,employees:[...options.employees,...preselected,...(refreshing?.employees??[])]}} initialSelection={initialSelection} initialGroup={initialGroup} autoPreview={autoPreview}
      initialRefresh={refreshing??undefined} refreshUnavailable={refreshing===null}/></div>;
}
