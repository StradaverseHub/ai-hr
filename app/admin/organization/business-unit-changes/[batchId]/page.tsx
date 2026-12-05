import Link from 'next/link';
import {notFound} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {getSession} from '@/lib/session';
import {businessUnitBatch,type BusinessUnitBatchLine,type BusinessUnitErrorCode} from '@/core/company-business-unit';
import {formatDmy,formatDmyTime} from '@/lib/date-display';
import {Badge,Card,ErrorBanner,PageHeader,btnGhost,btnPrimary,inputCls,pageWideCls,tableWrapCls,tbodyCls,thCls,theadCls} from '@/components/ui';
import {ActionButton} from '@/components/ui/action-button';
import {cn} from '@/lib/utils';
import {decideBusinessUnitChangeAction,withdrawBusinessUnitChangeAction} from '../../business-unit-actions';

/**
 * Board bdaae643 — one Business Unit change (a batch of 1–500 companies) for its checker and its doer
 * (bdaae643-change-dialog.png, "2 · A second HR Admin or Group Rewards user confirms").
 *
 * Deliberately NOT behind scopedAdmin, like the removed Group structure review page it replaces: a whole-group Group
 * Rewards checker who is not an HR Admin opens it from the bell notice. Admission is in SQL
 * (app.company_business_unit_batch, migration 8230): the doer, an HR Admin of every company in it, or an independent
 * checker. Anyone else gets 404. The decision and the withdrawal are re-admitted by their own definers.
 *
 * One i18n namespace (`admin.organization`), test/i18n-coverage.test.ts check C.
 */
const ERRORS=['reason','lines','scope','lineProblems','footprint','oneDate','notWaiting','samePerson','checker','sendBackReason','withdraw','unavailable','retag','retagRunning'] as const satisfies readonly BusinessUnitErrorCode[];
const DONE=['confirmed','owed','sentBack','withdrawn','stale','started'] as const;
const TONE:Record<BusinessUnitBatchLine['state'],'accent'|'success'|'warning'|'danger'|'default'>={prepared:'accent',published:'success',stale:'warning',rejected:'danger',closed:'default'};

export default async function BusinessUnitChangePage({params,searchParams}:{params:Promise<{batchId:string}>;searchParams:Promise<{error?:string;done?:string}>}){
 const [{batchId},sp,s]=await Promise.all([params,searchParams,getSession()]);
 const batch=await businessUnitBatch(s,batchId);
 if(!batch)notFound();
 const t=await getTranslations('admin.organization');
 const error=ERRORS.find(code=>code===sp.error),done=DONE.find(code=>code===sp.done);
 const waiting=batch.lines.some(line=>line.state==='prepared');
 const one=batch.lines.length===1?batch.lines[0]:null;
 const unitChange=(line:BusinessUnitBatchLine)=><>{line.before??t('businessUnit.notSet')} → <strong>{line.after??'—'}</strong></>;
 const rows:{label:string;value:React.ReactNode}[]=[
  ...(one?[{label:t('businessUnit.check.company'),value:<strong>{one.company}</strong>},{label:t('businessUnit.check.businessUnit'),value:unitChange(one)},
   {label:t('businessUnit.check.effective'),value:formatDmy(one.effectiveOn)},{label:t('businessUnit.check.employees'),value:one.employees.toLocaleString('en')}]:[]),
  {label:t('businessUnit.check.requestedBy'),value:t('businessUnit.check.requestedValue',{name:batch.requestedBy,time:formatDmyTime(batch.requestedAt)})},
  {label:t('businessUnit.check.reason'),value:batch.reason},
  ...(batch.checkedBy?[{label:t('businessUnit.check.checkedBy'),value:batch.checkedBy}]:[]),
  ...(batch.note?[{label:t('businessUnit.check.note'),value:batch.note}]:[]),
 ];
 return <div className={pageWideCls}>
  <PageHeader title={waiting?t('businessUnit.check.title'):t('businessUnit.check.titleDone')} back={{href:'/admin/organization',label:t('businessUnit.check.back')}}/>
  <ErrorBanner message={error?t(`businessUnit.errors.${error}`):undefined}/>
  {done&&<p role="status" className="rounded-md border border-border bg-card px-4 py-3 text-sm">{t(`businessUnit.check.done.${done}`)}</p>}
  <Card className="space-y-4 p-5">
   <div className="flex items-center justify-end">{one&&<Badge variant={TONE[one.state]}>{t(`businessUnit.check.state.${one.state}`)}</Badge>}</div>
   <dl className="divide-y divide-border border-y border-border text-sm">
    {rows.map(row=><div key={row.label} className="grid grid-cols-[minmax(8rem,12rem)_1fr] gap-4 px-3 py-2.5">
     <dt className="text-muted-foreground">{row.label}</dt><dd className="[overflow-wrap:anywhere]">{row.value}</dd></div>)}
   </dl>
   {one?.failure&&<p className="text-sm text-amber-700 dark:text-amber-400">{one.failure}</p>}
   {!one&&<div className={tableWrapCls}>
    <table className="w-full text-sm" data-business-unit-batch-lines>
     <thead className={theadCls}><tr>
      <th className={thCls}>{t('businessUnit.check.company')}</th><th className={thCls}>{t('businessUnit.check.businessUnit')}</th>
      <th className={thCls}>{t('businessUnit.check.effective')}</th><th className={cn(thCls,'text-right')}>{t('businessUnit.check.employees')}</th><th className={thCls}>{t('businessUnit.check.colResult')}</th></tr></thead>
     <tbody className={tbodyCls}>{batch.lines.map(line=><tr key={line.runId}>
      <td className="px-3 py-2"><span className="font-medium">{line.company}</span>{line.code&&<span className="ml-2 font-mono text-xs text-muted-foreground">{line.code}</span>}</td>
      <td className="px-3 py-2">{unitChange(line)}</td>
      <td className="whitespace-nowrap px-3 py-2">{formatDmy(line.effectiveOn)}</td>
      <td className="px-3 py-2 text-right tabular-nums">{line.employees.toLocaleString('en')}</td>
      <td className="px-3 py-2"><Badge variant={TONE[line.state]}>{t(`businessUnit.check.state.${line.state}`)}</Badge>
       {line.failure&&<p className="mt-1 text-xs text-amber-700 dark:text-amber-400">{line.failure}</p>}</td>
     </tr>)}</tbody>
    </table>
   </div>}
   {batch.canDecide&&<form action={decideBusinessUnitChangeAction} className="space-y-3">
    <input type="hidden" name="batchId" value={batch.batchId}/>
    <label className="grid gap-1 text-sm">{t('businessUnit.check.yourNote')}
     <textarea name="note" rows={3} maxLength={2000} className={inputCls} placeholder={t('businessUnit.check.notePlaceholder')}/></label>
    <div className="flex flex-wrap justify-end gap-2">
     <ActionButton type="submit" name="decision" value="sendBack" className={btnGhost}>{t('businessUnit.check.sendBack')}</ActionButton>
     <ActionButton type="submit" name="decision" value="confirm" className={btnPrimary}>{t('businessUnit.check.confirm')}</ActionButton>
    </div>
   </form>}
   {batch.canWithdraw&&<div className="space-y-2">
    <p className="text-sm text-muted-foreground">{t('businessUnit.check.ownChange')}</p>
    <form action={withdrawBusinessUnitChangeAction} className="flex justify-end">
     <input type="hidden" name="batchId" value={batch.batchId}/>
     <ActionButton type="submit" className={btnGhost}>{t('businessUnit.check.withdraw')}</ActionButton>
    </form>
   </div>}
   {waiting&&!batch.canDecide&&!batch.canWithdraw&&<p className="text-sm text-muted-foreground">{t('businessUnit.errors.checker')}</p>}
  </Card>
  <Link href="/admin/organization" className="inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-2">{t('businessUnit.check.back')}</Link>
 </div>;
}
