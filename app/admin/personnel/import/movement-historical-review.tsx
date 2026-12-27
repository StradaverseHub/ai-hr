'use client';
import {useState,type Ref} from 'react';
import {useTranslations} from 'next-intl';
import Link from 'next/link';
import {Badge,Button,Card,tableWrapCls,theadCls,thCls} from '@/components/ui';
import {movementImportIssueText,movementIssueDate} from '@/lib/movement-import-issues';
import {movementEmployeeKey,type MovementImportEmployee,type MovementImportPreview,type MovementImportResult,type MovementImportRow} from '@/lib/movement-import-contract';
import {movementDisplayKind,movementKindLabel} from '@/lib/movement-kind-label';
import {movementWideCaption,type MovementWideColumn} from '@/lib/movement-import-wide';
import {movementPageHref} from '@/lib/personnel-movement-navigation';
import type {ImportProblemLine} from '@/lib/import-problem-lines';
import {ImportErrorLogButton} from './import-error-log';

const HISTORY='/admin/personnel/import/history';
type RowState='ready'|'recorded'|'onRecord'|'refused'|'leftOut';
/** What one row came to: it will be (or was) recorded, it is already on record, it cannot be recorded, or its employee
 * was not chosen. */
export function historicalRowState(row:MovementImportRow):RowState{
 if(row.status==='valid')return'ready';
 if(row.status==='imported')return'recorded';
 if(row.historical?.skipped)return'onRecord';
 return row.errors.length||row.status==='invalid'||row.status==='failed'?'refused':'leftOut';
}
const TONE={ready:'success',recorded:'success',onRecord:'default',refused:'warning',leftOut:'default'} as const;
const count=(rows:readonly MovementImportRow[],...states:RowState[])=>rows.filter(row=>states.includes(historicalRowState(row))).length;

/**
 * Board 8753bcbc — the check and the result of a "Historical records only" import. Each row stands alone: one that
 * cannot be recorded never stops the employee's other rows, so the screen counts and explains rows, not employees.
 */
export function MovementHistoricalReview({preview,result,selected,onSelect,acknowledge,onAcknowledge,busy,ready,lines,fileName,onImport,onStartAgain,focusRef}:{
 preview:MovementImportPreview|null;result:MovementImportResult|null;selected:readonly string[];onSelect:(keys:string[])=>void;acknowledge:boolean;onAcknowledge:(value:boolean)=>void;
 busy:boolean;ready:boolean;lines:readonly ImportProblemLine[];fileName?:string;onImport:()=>void;onStartAgain:()=>void;focusRef:Ref<HTMLDivElement>;
}){
 const t=useTranslations('people.import.movement.historical'),m=useTranslations('people.import.movement'),d=useTranslations('people.detail'),labels=useTranslations();
 const resolve=(key:string,fallback:string)=>labels.has(key)?labels(key):fallback;
 const [open,setOpen]=useState<Record<string,boolean>>({});
 // A row nobody chose comes back from the save as read: what the check said about it still holds.
 const checked=new Map((preview?.employees??[]).flatMap(employee=>employee.rows.map(row=>[row.row,row] as const)));
 const employees=(result?.employees??preview?.employees??[]).map((employee):MovementImportEmployee=>({...employee,name:employee.name??preview?.employees.find(e=>movementEmployeeKey(e)===movementEmployeeKey(employee))?.name??null,
  rows:employee.rows.map(row=>{const before=checked.get(row.row);return result&&before&&historicalRowState(row)==='leftOut'&&historicalRowState(before)!=='ready'?before:row;})}));
 const rows=employees.flatMap(employee=>employee.rows);
 const chosen=(preview?.employees??[]).filter(employee=>selected.includes(movementEmployeeKey(employee)));
 const toRecord=count(chosen.flatMap(employee=>employee.rows),'ready'),refused=count(rows,'refused'),notChosen=result?0:count(rows,'ready')-toRecord;
 const column=(key:MovementWideColumn)=>movementWideCaption(key,resolve),list=(keys:readonly MovementWideColumn[])=>keys.map(column).join(', ');
 const kind=(row:MovementImportRow)=>movementKindLabel(movementDisplayKind({kind:row.eventType}),row.historical?.typeLabel,d as never);
 const details=(row:MovementImportRow)=>{
  const h=row.historical,state=historicalRowState(row);
  if(h?.skipped)return <p>{t(`skipped.${h.skipped}`)}</p>;
  if(state==='refused')return <p>{movementImportIssueText(row.errors,resolve)}</p>;
  if(state==='leftOut')return <p>{t('notChosen')}</p>;
  const said=[h?.blank?.length,h?.given?.length,h?.payKept?.length].some(Boolean);
  return <div className="space-y-0.5">
   {h?.behaviour==='confirmation'?<p>{t('confirmationKept')}</p>:!said&&<p>{t('nothingChanges')}</p>}
   {h?.blank?.map(key=><p key={key}>{t('staysBlank',{field:column(key)})}</p>)}
   {!!h?.given?.length&&<p className="break-words">{t('kept',{details:h.given.map(({column:key,value})=>`${column(key)} "${value}"`).join(', ')})}</p>}
   {!!h?.payKept?.length&&<p>{t('payKept',{fields:list(h.payKept)})}</p>}
   {h?.payWithheld&&<p className="text-amber-700 dark:text-amber-400">{t('payWithheld')}</p>}
   {!!h?.payNotUsable?.length&&<p className="text-amber-700 dark:text-amber-400">{t('payNotUsable',{fields:list(h.payNotUsable)})}</p>}
   {h?.afterExit&&<p className="text-amber-700 dark:text-amber-400">{t('afterExit',{date:movementIssueDate(h.afterExit)})}</p>}
   {!!h?.ignored?.length&&<p className="text-xs text-muted-foreground">{t('ignored',{fields:list(h.ignored)})}</p>}
  </div>;
 };
 const figures=result?[[count(rows,'recorded'),t('recordedCount')],[count(rows,'onRecord'),t('onRecordCount')],[refused+count(rows,'leftOut'),t('leftOutCount')]] as const
  :[[count(rows,'ready'),t('readyCount')],[count(rows,'onRecord'),t('onRecordCount')],[refused,t('refusedCount')]] as const;
 const leftOut=refused+notChosen;
 return <div className="space-y-4" data-testid="movement-historical-review">
  <Card className="space-y-4 p-5"><div className="flex flex-wrap items-center justify-between gap-2">
    <div ref={focusRef} tabIndex={-1} className="flex flex-wrap items-center gap-3 outline-none"><h2 className="font-medium">{result?m('resultTitle'):t('checkTitle')}</h2><Badge variant="accent" className="normal-case">{t('badge')}</Badge></div>
    <ImportErrorLogButton lines={lines} fileName={fileName}/></div>
   <dl role="status" className="grid grid-cols-3 gap-4 sm:flex sm:gap-10">{figures.map(([value,label])=><div key={label} className="flex flex-col-reverse"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-2xl font-semibold tabular-nums">{value}</dd></div>)}</dl>
  </Card>
  {employees.map((employee,index)=>{
   const key=movementEmployeeKey(employee),can=count(employee.rows,'ready'),cannot=count(employee.rows,'refused'),shown=open[key]??(index===0||cannot>0);
   const parts=[count(employee.rows,'ready','recorded')?t(result?'partRecorded':'partReady',{count:count(employee.rows,'ready','recorded')}):'',count(employee.rows,'onRecord')?t('partOnRecord',{count:count(employee.rows,'onRecord')}):'',cannot?t('partRefused',{count:cannot}):''].filter(Boolean);
   return <Card key={key} className="space-y-3 p-4" data-testid="movement-historical-employee">
    <div className="flex flex-wrap items-center justify-between gap-2">
     <label className="flex min-w-0 items-center gap-3 text-sm">{!result&&<input type="checkbox" disabled={busy||!employee.fingerprint||!can} checked={selected.includes(key)} aria-label={t('include',{employee:employee.employeeCode})} onChange={e=>{onSelect(e.target.checked?[...selected,key]:selected.filter(k=>k!==key));onAcknowledge(false);}}/>}
      <span className="min-w-0"><span className="font-semibold">{employee.employeeCode} — {employee.name??t('notFound')}</span><span className="text-muted-foreground">{employee.companyName?` · ${employee.companyName}`:''} · {parts.join(', ')||t('partNone')}</span></span></label>
     <button type="button" className="text-sm text-primary underline" aria-expanded={shown} onClick={()=>setOpen(current=>({...current,[key]:!shown}))}>{t(shown?'hideRows':'showRows')}</button>
    </div>
    {shown&&<div className={tableWrapCls}><table className="w-full min-w-[44rem] text-sm"><thead className={theadCls}><tr>{[t('colRow'),t('colType'),t('colDate'),t('colResult'),t('colDetails')].map(label=><th key={label} scope="col" className={thCls}>{label}</th>)}</tr></thead>
     <tbody>{employee.rows.map(row=>{const state=historicalRowState(row);return <tr key={row.row} className="border-t align-top" data-row={row.source?.row??row.row} data-state={state}>
      <td className="px-3 py-2 tabular-nums">{(row.sourceRows??[row.source?.row??row.row]).join(', ')}</td><td className="px-3 py-2 font-medium">{row.eventType?kind(row):'—'}</td>
      <td className="whitespace-nowrap px-3 py-2 tabular-nums">{row.effectiveDate?movementIssueDate(row.effectiveDate):'—'}</td>
      <td className="whitespace-nowrap px-3 py-2"><Badge variant={TONE[state]} className="normal-case">{t(`state.${state}`)}</Badge></td><td className="px-3 py-2">{details(row)}</td></tr>;})}</tbody></table></div>}
    {result&&employee.employmentId&&<Link className="text-sm underline" href={movementPageHref(employee.employmentId,'history')}>{t('openHistory')}</Link>}
   </Card>;
  })}
  <Card className="flex flex-wrap items-center justify-between gap-3 p-4">{result?<>
    {result.attemptId?<Link className="text-sm text-primary underline" href={`${HISTORY}/${result.attemptId}`}>{t('viewImport')}</Link>:<span/>}
    <Button type="button" variant="secondary" onClick={onStartAgain}>{m('startAgain')}</Button></>:<>
    {/* Always in place, so ticking an employee never moves the button. */}
    <label className={'flex min-h-10 items-center gap-2 text-sm'+(leftOut?'':' text-muted-foreground')}><input type="checkbox" disabled={busy||!leftOut} checked={leftOut>0&&acknowledge} onChange={e=>onAcknowledge(e.target.checked)}/>{leftOut?notChosen?t('confirmNotChosen',{refused,notChosen}):t('confirmLeftOut',{count:refused}):t('nothingLeftOut')}</label>
    <Button aria-busy={busy} type="button" disabled={busy||!ready||!toRecord||leftOut>0&&!acknowledge} onClick={onImport}>{busy?m('working'):t('import',{count:toRecord})}</Button></>}
  </Card>
 </div>;
}
