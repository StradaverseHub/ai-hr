import Link from 'next/link';
import {notFound} from 'next/navigation';
import {getFormatter,getLocale,getTranslations} from 'next-intl/server';
import {requireAdmin} from '@/lib/authz';
import {payrollHistoryImportGroup,HISTORY_GROUP_RUN_LIMIT,HISTORY_GROUP_EMPLOYEE_LIMIT} from '@/packs/payroll/service';
import {PageHeader,pageWideCls} from '@/components/ui';
import {formatPayPeriodMonth} from '@/lib/hr-date';
import {formatMoney} from '@/lib/money';
import {formatImportActor} from '@/lib/import-reference';
// Back returns the Payroll Process list EXACTLY as it was left (9066bd6c): `from` is whitelisted by shape, never echoed raw.
import {payrollListReturnTo} from '@/lib/return-to';
import {GroupRevertControl} from './group-revert-control';

/**
 * 02e2e6f6 — VIEW of one combined "By Import" row of Payroll Process: the imports of one company, payroll period and
 * pay cycle, and every employee they hold now, once each (the import holding the effective result). The Revert section
 * (#revert) reverts all of this row's imports, or any of them, for this company, period and pay cycle, in one reviewed
 * removal; the service decides everything (scope, permission for this company, once only per import and scope, all or
 * nothing in one job and one transaction). Imports already reverted here are not offered. One bounded read: payrollHistoryImportGroup.
 */
const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TH='px-3 py-2 text-left text-xs font-medium text-muted-foreground';
const TD='px-3 py-2 text-sm';

export default async function PayrollHistoryImportGroupPage({params,searchParams}:{params:Promise<{batchId:string}>;searchParams:Promise<{from?:string}>}){
 const ctx=await requireAdmin();
 const {batchId}=await params;if(!UUID_RE.test(batchId))notFound();
 const sp=await searchParams,back=payrollListReturnTo(sp.from);
 const [t,tl,labels,format,locale]=await Promise.all([getTranslations('payroll.historyGroup'),getTranslations('payroll.list'),getTranslations('importLog'),getFormatter(),getLocale()]);
 const group=await payrollHistoryImportGroup(ctx,batchId);if(!group)notFound();
 const month=formatPayPeriodMonth(group.payPeriod,locale),cycle=group.cycleName??t('noCycle');
 const importedOn=(at:Date)=>format.dateTime(at,{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuala_Lumpur'});
 const runOf=new Map(group.runs.map(run=>[run.batchId,run]));
 const revertable=group.runs.filter(run=>!run.reverted&&!run.revertedHere);
 return <div className={pageWideCls}>
  <PageHeader back={{href:back,label:t('back')}} title={t('title')} description={t('description',{month,company:group.companyName,cycle})}/>
  <section className="space-y-3 rounded-xl border p-5" aria-labelledby="history-group-imports">
   <h2 id="history-group-imports" className="font-semibold">{t('importsHeading')}</h2>
   <p className="text-sm text-muted-foreground">{t('importsHelp')}</p>
   <div className="relative overflow-x-auto"><table className="w-full" data-history-group-imports>
    <thead><tr><th className={TH}>{t('colImportedAt')}</th><th className={TH}>{t('colImportedBy')}</th><th className={TH}>{t('colFile')}</th><th className={`${TH} text-right`}>{tl('colEmployees')}</th><th className={TH}>{tl('colStatus')}</th><th className={TH}><span className="sr-only">{t('openLog')}</span></th></tr></thead>
    <tbody className="divide-y">{group.runs.map(run=><tr key={run.batchId} data-history-group-run={run.batchId}>
     <td className={TD}>{importedOn(run.importedAt)}</td>
     <td className={`${TD} break-words`}>{formatImportActor(labels,run.importer)}</td>
     <td className={`${TD} break-all`}>{run.sourceName}</td>
     <td className={`${TD} text-right tabular-nums`}>{run.employeeCount}</td>
     <td className={TD}>{run.reverted?t('statusReverted'):run.revertedHere?t('statusRevertedHere'):t('statusCurrent')}</td>
     <td className={TD}><Link className="underline" href={`/payroll/history-import/logs/${run.attemptId}`}>{t('openLog')}</Link></td>
    </tr>)}</tbody>
   </table></div>
   {group.runsCapped&&<p className="text-xs text-muted-foreground">{t('runsCapped',{n:HISTORY_GROUP_RUN_LIMIT})}</p>}
  </section>
  <section className="space-y-3 rounded-xl border p-5" aria-labelledby="history-group-employees">
   <h2 id="history-group-employees" className="font-semibold">{t('employeesHeading')}</h2>
   <p className="text-sm text-muted-foreground">{t('employeesHelp')}</p>
   {group.employees.length===0?<p className="text-sm" role="status">{t('employeesEmpty')}</p>:<div className="overflow-x-auto"><table className="w-full" data-history-group-employees>
    <thead><tr><th className={TH}>{t('colEmployeeCode')}</th><th className={TH}>{t('colEmployee')}</th><th className={`${TH} text-right`}>{tl('colNetPay')}</th><th className={TH}>{t('colImportedAt')}</th></tr></thead>
    <tbody className="divide-y">{group.employees.map(row=>{const run=runOf.get(row.batchId);return <tr key={row.employmentId} data-history-group-employee={row.employmentId}>
     <td className={`${TD} tabular-nums`}>{row.employeeCode??'—'}</td><td className={TD}>{row.fullName}</td>
     <td className={`${TD} text-right tabular-nums`}>{formatMoney(row.netPay,group.currency)}</td><td className={TD}>{run?importedOn(run.importedAt):'—'}</td></tr>;})}</tbody>
   </table></div>}
   {group.employeesCapped&&<p className="text-xs text-muted-foreground">{t.rich('employeesCapped',{n:HISTORY_GROUP_EMPLOYEE_LIMIT,link:chunks=><Link className="underline" href="/payroll/history-import/records">{chunks}</Link>})}</p>}
  </section>
  <section id="revert" className="space-y-3 rounded-xl border p-5" aria-labelledby="history-group-revert">
   <h2 id="history-group-revert" className="font-semibold">{t('revertHeading')}</h2>
   {!group.payrollCycleId?<p className="text-sm">{t('revertNoCycle')}</p>
    :!group.canRevert?<p className="text-sm">{t('revertNoPermission')}</p>
    :revertable.length===0?<p className="text-sm" role="status">{t('revertNothing')}</p>
    :<GroupRevertControl scope={{companyId:group.companyId,period:group.payPeriod,cycleId:group.payrollCycleId}}
      imports={revertable.map(run=>({attemptId:run.attemptId,label:t('importOption',{date:importedOn(run.importedAt),user:formatImportActor(labels,run.importer),count:run.employeeCount})}))}/>}
  </section>
 </div>;
}
