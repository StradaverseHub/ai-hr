import Link from 'next/link';
import {notFound} from 'next/navigation';
import {getFormatter,getLocale,getTranslations} from 'next-intl/server';
import {requireModule} from '@/lib/authz';
import {scopedAdmin} from '@/lib/scope';
import {payrollMonthView,PAYROLL_MONTH_RUN_LIMIT,PAYROLL_MONTH_SEARCH_MAX} from '@/packs/payroll/service';
import {PageHeader,pageWideCls} from '@/components/ui';
import {Pager} from '@/components/pager';
import {keysetPageState,parseKeysetPageQuery} from '@/lib/pagination';
import {formatPayPeriodMonth} from '@/lib/hr-date';
import {formatMoney} from '@/lib/money';
import {formatImportActor} from '@/lib/import-reference';
import {PAYROLL_MONTH_SOURCES,PAYROLL_MONTH_STATUSES} from '@/lib/payroll-month';
// Back returns the Payroll Process list EXACTLY as it was left (9066bd6c): `from` is whitelisted by shape, never echoed raw.
import {payrollListReturnTo} from '@/lib/return-to';
import {GroupRevertControl} from '../../history-import/group/[batchId]/group-revert-control';
import {MonthEmployees,type MonthEmployeeRow} from './month-employees';

/**
 * 2c3ed4c6 — VIEW of one Payroll Process row: one company, payroll month and payroll cycle, whatever the source. Every
 * employee once, with their Payroll Source (System Processed by the AIHR run, or By Import), their status (Processed,
 * Reprocess Required, Closed, Imported, or Not yet processed) and the run or import file it came from; Source and Status
 * filters and a search by name or employee ID, all applied in the one keyset-paged read (payrollMonthView). Under it:
 * the month's AIHR run, its imports, and Revert — "Revert selected" for ticked By Import employees, or the month's
 * imports as a whole (#revert), both through the reviewed history removal, which re-checks every rule.
 *
 * Access: the Payroll Process list's (payroll module, scopedAdmin, the run's company in scope); a run outside it is
 * not found. Revert is offered only with payroll.history.revert for the company, and the service re-asserts it.
 */
const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TH='px-3 py-2 text-left text-xs font-medium text-muted-foreground';
const TD='px-3 py-2 text-sm';
type MonthSearch={from?:string;q?:string;source?:string;status?:string;page?:string;size?:string;after?:string;before?:string;last?:string;count?:string};

export default async function PayrollMonthPage({params,searchParams}:{params:Promise<{batchId:string}>;searchParams:Promise<MonthSearch>}){
 await requireModule('payroll');
 const {s,scopeIds}=await scopedAdmin();
 const {batchId}=await params;if(!UUID_RE.test(batchId))notFound();
 const sp=await searchParams,back=payrollListReturnTo(sp.from);
 const source=(PAYROLL_MONTH_SOURCES as readonly string[]).includes(sp.source??'')?sp.source:undefined;
 const status=(PAYROLL_MONTH_STATUSES as readonly string[]).includes(sp.status??'')?sp.status:undefined;
 const q=(sp.q??'').trim().slice(0,PAYROLL_MONTH_SEARCH_MAX);
 const pq=parseKeysetPageQuery(sp);
 const [t,tg,labels,format,locale]=await Promise.all([getTranslations('payroll.month'),getTranslations('payroll.historyGroup'),
  getTranslations('importLog'),getFormatter(),getLocale()]);
 // The run's cycle and status labels live in payroll.list (r134). Bound by name, so each runType label call is tied to
 // the namespace it reads (test/payroll-run-type-label-namespace.test.ts checks that namespace in all six catalogues).
 const tl=await getTranslations('payroll.list');
 const view=await payrollMonthView(s,scopeIds,batchId,{source,status,search:q,page:pq});if(!view)notFound();
 const pgState=keysetPageState(pq,view.read,view.employees.map(row=>row.employmentId));
 const month=formatPayPeriodMonth(view.payPeriod,locale);
 const cycle=view.cycleName??(view.run?tl(`runType.${view.run.runType}`):t('noCycle'));
 const importedOn=(at:Date)=>format.dateTime(at,{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuala_Lumpur'});
 const importedDay=(at:Date)=>format.dateTime(at,{dateStyle:'medium',timeZone:'Asia/Kuala_Lumpur'});
 const fromQuery=sp.from?encodeURIComponent(sp.from):null,self=`/payroll/month/${batchId}`;
 const withFrom=(href:string)=>fromQuery?`${href}${href.includes('?')?'&':'?'}from=${fromQuery}`:href;
 const rows:MonthEmployeeRow[]=view.employees.map(row=>{
  const file=row.batchId?view.files[row.batchId]:undefined;
  const from=row.source==='import'?(file?t('fromImport',{file:file.sourceName,date:importedDay(file.importedAt)}):'—')
   :row.batchId&&view.run?t('fromRun',{seq:view.run.runSeq}):'—';
  const fromHref=row.source==='import'?(row.attemptId?`/payroll/history-import/logs/${row.attemptId}`:null):row.batchId?withFrom(`/payroll/${row.batchId}`):null;
  return{employmentId:row.employmentId,code:row.employeeCode??'—',name:row.fullName,source:row.source,status:row.status,from,fromHref,
   net:row.netPay!==null?formatMoney(row.netPay,view.currency):'—',attemptId:row.attemptId,cycleId:row.cycleId};
 });
 // The month's own Revert is per pay cycle (the history removal's scope): one control for each cycle of its imports.
 const revertable=view.imports.filter(run=>!run.reverted&&!run.revertedHere);
 const revertCycles=[...new Set(revertable.map(run=>run.cycleId).filter((id):id is string=>!!id))];
 const filtered=!!(source||status||q);
 return <div className={pageWideCls}>
  <PageHeader back={{href:back,label:t('back')}} title={t('title')} description={t('description',{month,company:view.companyName,cycle})}/>
  <section className="space-y-3 rounded-xl border p-5" aria-labelledby="payroll-month-employees">
   <div className="flex flex-wrap items-baseline justify-between gap-2">
    <h2 id="payroll-month-employees" className="font-semibold">{t('employeesHeading')}</h2>
    <p className="text-sm text-muted-foreground" data-payroll-month-counts>{t('counts',{system:view.counts.system,imported:view.counts.imported,pending:view.counts.pending})}</p>
   </div>
   <p className="text-sm text-muted-foreground">{t('employeesHelp')}</p>
   <form method="get" action={self} className="flex flex-wrap items-end gap-2" role="search">
    {sp.from&&<input type="hidden" name="from" value={sp.from}/>}
    <label className="flex min-w-56 flex-1 flex-col gap-1 text-xs font-medium text-muted-foreground">{t('search')}
     <input type="search" name="q" defaultValue={q} maxLength={PAYROLL_MONTH_SEARCH_MAX} placeholder={t('searchPlaceholder')} className="min-h-10 rounded-lg border px-3 text-sm text-foreground"/></label>
    <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">{t('filterSource')}
     <select name="source" defaultValue={source??''} className="min-h-10 rounded-lg border px-2 text-sm text-foreground">
      <option value="">{t('all')}</option>{PAYROLL_MONTH_SOURCES.map(value=><option key={value} value={value}>{t(`source.${value}`)}</option>)}
     </select></label>
    <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">{t('filterStatus')}
     <select name="status" defaultValue={status??''} className="min-h-10 rounded-lg border px-2 text-sm text-foreground">
      <option value="">{t('all')}</option>{PAYROLL_MONTH_STATUSES.map(value=><option key={value} value={value}>{t(`status.${value}`)}</option>)}
     </select></label>
    <button type="submit" className="min-h-10 rounded-lg border px-4 text-sm font-medium">{t('apply')}</button>
    {filtered&&<Link href={withFrom(self)} className="min-h-10 px-2 py-2 text-sm text-primary hover:underline">{t('clear')}</Link>}
   </form>
   <Pager basePath={self} params={{from:sp.from,q:q||undefined,source,status}} state={pgState}/>
   {rows.length===0?<p className="text-sm" role="status">{filtered?t('employeesEmptyFiltered'):t('employeesEmpty')}</p>
    :<MonthEmployees rows={rows} revert={view.canRevert} companyId={view.companyId} period={view.payPeriod}/>}
  </section>
  <section className="space-y-3 rounded-xl border p-5" aria-labelledby="payroll-month-run">
   <h2 id="payroll-month-run" className="font-semibold">{t('runHeading')}</h2>
   {view.run?<p className="text-sm" data-payroll-month-run={view.run.batchId}>
    <Link className="font-medium text-primary hover:underline" href={withFrom(`/payroll/${view.run.batchId}`)}>{t('fromRun',{seq:view.run.runSeq})}</Link>
    {' · '}{tl(`status.${view.run.status}`)}</p>
    :<p className="text-sm text-muted-foreground">{t('noRun')}</p>}
  </section>
  {view.imports.length>0&&<section className="space-y-3 rounded-xl border p-5" aria-labelledby="payroll-month-imports">
   <h2 id="payroll-month-imports" className="font-semibold">{t('importsHeading')}</h2>
   <p className="text-sm text-muted-foreground">{tg('importsHelp')}</p>
   <div className="relative overflow-x-auto"><table className="w-full" data-payroll-month-imports>
    <thead><tr><th className={TH}>{tg('colImportedAt')}</th><th className={TH}>{tg('colImportedBy')}</th><th className={TH}>{tg('colFile')}</th><th className={`${TH} text-right`}>{tl('colEmployees')}</th><th className={TH}>{tl('colStatus')}</th><th className={TH}><span className="sr-only">{tg('openLog')}</span></th></tr></thead>
    <tbody className="divide-y">{view.imports.map(run=><tr key={run.batchId} data-payroll-month-import={run.batchId}>
     <td className={TD}>{importedOn(run.importedAt)}</td>
     <td className={`${TD} break-words`}>{formatImportActor(labels,run.importer)}</td>
     <td className={`${TD} break-all`}>{run.sourceName}</td>
     <td className={`${TD} text-right tabular-nums`}>{run.employeeCount}</td>
     <td className={TD}>{run.reverted?tg('statusReverted'):run.revertedHere?tg('statusRevertedHere'):tg('statusCurrent')}</td>
     <td className={TD}><Link className="underline" href={`/payroll/history-import/logs/${run.attemptId}`}>{tg('openLog')}</Link></td>
    </tr>)}</tbody>
   </table></div>
   {view.importsCapped&&<p className="text-xs text-muted-foreground">{tg('runsCapped',{n:PAYROLL_MONTH_RUN_LIMIT})}</p>}
  </section>}
  {view.imports.length>0&&<section id="revert" className="space-y-3 rounded-xl border p-5" aria-labelledby="payroll-month-revert">
   <h2 id="payroll-month-revert" className="font-semibold">{tg('revertHeading')}</h2>
   {!view.canRevert?<p className="text-sm">{tg('revertNoPermission')}</p>
    :revertable.length===0?<p className="text-sm" role="status">{tg('revertNothing')}</p>
    :revertCycles.length===0?<p className="text-sm">{tg('revertNoCycle')}</p>
    :<>
     <p className="text-sm text-muted-foreground">{t('revertEmployeesHint')}</p>
     {revertCycles.map(cycleId=><GroupRevertControl key={cycleId} scope={{companyId:view.companyId,period:view.payPeriod,cycleId}}
      imports={revertable.filter(run=>run.cycleId===cycleId).map(run=>({attemptId:run.attemptId,label:tg('importOption',{date:importedOn(run.importedAt),user:formatImportActor(labels,run.importer),count:run.employeeCount})}))}/>)}
    </>}
  </section>}
 </div>;
}
