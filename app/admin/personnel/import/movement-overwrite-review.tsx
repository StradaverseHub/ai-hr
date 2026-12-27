'use client';
import {useState,type ReactNode,type Ref} from 'react';
import {useFormatter,useTranslations} from 'next-intl';
import Link from 'next/link';
import {Badge,Button,Card,Field,inputCls,tableWrapCls,theadCls} from '@/components/ui';
import {movementImportFieldLabel,movementImportIssueText,movementIssueDate} from '@/lib/movement-import-issues';
import {movementEmployeeKey,type MovementEmploymentToday,type MovementImportEmployee,type MovementImportPreview,type MovementImportResult,type MovementImportRow,type MovementPreviousRecordView,type MovementRecordedBy,type MovementReplaceSummary} from '@/lib/movement-import-contract';
import {movementKindLabel} from '@/lib/movement-kind-label';
import {movementPageHref} from '@/lib/personnel-movement-navigation';
import {movementEarlyConfirmation,movementMonthRanges,movementOverwriteMoney,movementOverwriteState,movementRecordDetail,movementRowDetail,movementTodayLines,type MovementOverwriteState,type MovementTodayLine} from '@/lib/movement-overwrite-view';
import type {ImportProblemLine} from '@/lib/import-problem-lines';
import {ImportErrorLogButton} from './import-error-log';
import {SteadyButton} from './steady-button';

const HISTORY='/admin/personnel/import/history';
/** The word HR types; the server compares it again (core/movement-import-replace.ts MOVEMENT_REPLACE_CONFIRMATION). */
export const OVERWRITE_WORD='REPLACE';
const TONE={ready:'success',decide:'warning',left:'danger',replaced:'success',failed:'danger'} as const satisfies Record<MovementOverwriteState,string>;
const cell='px-3 py-2',head='px-3 py-2 text-left text-xs font-medium';

/**
 * Board af21d85f — the check, the confirmation and the result of an "Overwrite All Existing Movement Records" import. One
 * card for each employee: the records now and after, today's details, and why an employee waits for HR or is left out. The
 * confirmation opens below the list, so opening it moves nothing above it; choosing other employees closes it, because it
 * describes the ones chosen before.
 */
export function MovementOverwriteReview({preview,result,selected,onSelect,busy,ready,lines,fileName,rowDetails,onImport,onStartAgain,focusRef}:{
 preview:MovementImportPreview|null;result:MovementImportResult|null;selected:readonly string[];onSelect:(keys:string[])=>void;busy:boolean;ready:boolean;
 lines:readonly ImportProblemLine[];fileName?:string;rowDetails:(row:MovementImportRow)=>ReactNode;onImport:(confirmation:{typed:string;closed:boolean})=>void;onStartAgain:()=>void;focusRef:Ref<HTMLDivElement>;
}){
 const t=useTranslations('people.import.movement.replace'),m=useTranslations('people.import.movement'),d=useTranslations('people.detail'),status=useTranslations('people.employeeStatus'),labels=useTranslations(),format=useFormatter();
 const resolve=(key:string,fallback:string)=>labels.has(key)?labels(key):fallback;
 const [confirming,setConfirming]=useState(false),[typed,setTyped]=useState(''),[closed,setClosed]=useState(false);
 const close=()=>{setConfirming(false);setTyped('');setClosed(false);};
 // The saved employees come back without the check's own words for the ones left out: what the check said still holds.
 const checked=new Map((preview?.employees??[]).map(employee=>[movementEmployeeKey(employee),employee] as const));
 const employees=(result?.employees??preview?.employees??[]).map((employee):MovementImportEmployee=>{const before=checked.get(movementEmployeeKey(employee));return{...employee,name:employee.name??before?.name??null,companyName:employee.companyName??before?.companyName,replace:employee.replace??before?.replace};});
 const stateOf=(employee:MovementImportEmployee)=>movementOverwriteState(employee,!!result),count=(state:MovementOverwriteState)=>employees.filter(employee=>stateOf(employee)===state).length;
 const chosen=employees.filter(employee=>selected.includes(movementEmployeeKey(employee))),leftOut=employees.length-chosen.length;
 const named=(employee:MovementImportEmployee)=>`${employee.employeeCode} ${employee.name??m('notFound')}`;
 const month=(period:string)=>format.dateTime(new Date(period+'-01T00:00:00Z'),{month:'long',year:'numeric',timeZone:'UTC'});
 const months=(periods:readonly string[])=>movementMonthRanges(periods).map(range=>range.from===range.to?month(range.from):t('range',{from:month(range.from),to:month(range.to)})).join(', ');
 const closedPeriods=[...new Set(chosen.flatMap(employee=>employee.replace?.closedPayrollPeriods??[]))].sort();
 const kind=(code:string,label?:string)=>code==='informationCorrected'?d('movement.informationCorrected'):movementKindLabel(code,label,d as never);
 const company=(name:string)=>t('toCompany',{company:name});
 const by=(who:MovementRecordedBy)=>who.source==='person'&&who.name?who.name:t(`by.${who.source}`);
 const date=(value:string|null|undefined)=>value?movementIssueDate(value):'—';
 const payMode=(value:string|null|undefined)=>value?resolve('people.detail.payMode_'+value,value):'—';
 const money=(value:string|null|undefined,currency:string|null|undefined)=>value?movementOverwriteMoney(value,currency):'—';
 const statusLabel=(value:string)=>status.has(value as never)?status(value as never):value;
 const label=(field:MovementTodayLine)=>field==='company'?movementImportFieldLabel('companyId',resolve):field==='status'?d('employmentInfo.employeeStatus'):field==='firstHired'?kind('hired'):field==='years'?t('years')
  :movementImportFieldLabel({department:'departmentId',position:'positionId',grade:'gradeId',superior:'managerEmploymentId'}[field as 'department']??field,resolve);
 const value=(side:MovementEmploymentToday,field:MovementTodayLine)=>field==='basicSalary'?money(side.basicSalary,side.currency):field==='rateAmount'?money(side.rateAmount,side.currency):field==='payMode'?payMode(side.payMode)
  :field==='status'?statusLabel(side.status):field==='firstHired'||field==='confirmationDate'?date(side[field]):side[field]===null||side[field]===undefined?'—':String(side[field]);
 /** Why HR must tick the employee, and what to do instead. */
 const decision=(replace:MovementReplaceSummary)=>{
  const {before,after}=replace.today!,shown=replace.needsDecision!;
  if(replace.payHidden)return <>{shown.some(field=>field!=='status')&&<p>{t('decide.payHidden')}</p>}{shown.includes('status')&&<p>{t('decide.status',{before:statusLabel(before.status),after:statusLabel(after.status)})}</p>}<p>{t('decide.hint')}</p></>;
  return <>{shown.map(field=><p key={field}>{field==='basicSalary'?t('decide.basicSalary',{before:value(before,field),after:value(after,field),date:date(after.basicSalaryFrom)}):t(`decide.${field}`,{before:value(before,field),after:value(after,field)})}</p>)}
   <p>{shown.length===1&&shown[0]==='basicSalary'?t('decide.salaryHint',{after:value(after,'basicSalary')}):t('decide.hint')}</p></>;
 };
 /** Why the employee is left out, in one sentence where the check knows it, else what is wrong with each row. */
 const reason=(employee:MovementImportEmployee)=>{
  const block=employee.replace?.blocked;
  if(block?.reason==='finalCompany'&&block.company&&block.currentCompany)return <p>{t('blocked.finalCompany',{company:block.company,currentCompany:block.currentCompany})}</p>;
  if(block?.reason==='waitingDecision'&&block.kind&&block.source){const values={event:kind(block.kind),source:t(`by.${block.source}`)};return <p>{block.effectiveDate?t('blocked.waitingDate',{...values,date:date(block.effectiveDate)}):t('blocked.waitingDecision',values)}</p>;}
  if(block&&block.reason!=='refused')return <p>{movementImportIssueText(`movement_replace_blocked_${block.reason}${block.detail?':'+block.detail:''}`,resolve)}</p>;
  const rows=employee.rows.filter(row=>row.errors.some(error=>error!=='employee_sequence_invalid')),texts=[...new Set(rows.map(row=>movementImportIssueText(row.errors.filter(error=>error!=='employee_sequence_invalid'),resolve)))];
  if(!texts.length)return employee.rows.some(row=>row.errors.length)?<p>{movementImportIssueText('employee_sequence_invalid',resolve)}</p>:null;
  if(texts.length===1&&rows.length===employee.rows.length)return <p>{texts[0]}</p>;
  return <ul className="space-y-1">{rows.map(row=><li key={row.row}><span className="font-medium">{t('colRow')} {place(row)}:</span> {movementImportIssueText(row.errors.filter(error=>error!=='employee_sequence_invalid'),resolve)}</li>)}</ul>;
 };
 const place=(row:MovementImportRow)=>(row.sourceRows??[row.source?.row??row.row]).join(', ');
 const line=(name:ReactNode,detail:string,extra?:ReactNode)=><><span className="font-medium">{name}</span>{detail&&<span className="block break-words text-xs text-muted-foreground">{detail}</span>}{extra}</>;
 const nowTable=(records:readonly MovementPreviousRecordView[])=><div className="min-w-0 space-y-2"><h4 className="text-sm font-semibold text-destructive">{t('now',{count:records.length})}</h4>
  <div className={tableWrapCls}><table className="w-full text-sm"><thead className={theadCls}><tr>{[t('colDate'),t('colRecord'),t('colBy')].map(text=><th key={text} scope="col" className={head}>{text}</th>)}</tr></thead>
   <tbody>{records.map((record,index)=><tr key={index} className="border-t align-top text-muted-foreground"><td className={cell+' whitespace-nowrap tabular-nums'}>{date(record.effectiveDate)}</td>
    <td className={cell}>{line(kind(record.kind,record.label),movementRecordDetail(record,resolve,company),record.pending&&<span className="block text-xs">{t('pending')}</span>)}</td><td className={cell}>{by(record.recordedBy)}</td></tr>)}</tbody></table></div></div>;
 const afterTable=(employee:MovementImportEmployee)=>{const rows=[...employee.rows].sort((a,b)=>a.effectiveDate.localeCompare(b.effectiveDate)||a.row-b.row);return <div className="min-w-0 space-y-2"><h4 className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">{t('after',{count:rows.length})}</h4>
  <div className={tableWrapCls}><table className="w-full text-sm"><thead className={theadCls}><tr>{[t('colDate'),t('colRecord'),t('colRow')].map(text=><th key={text} scope="col" className={head}>{text}</th>)}</tr></thead>
   <tbody>{rows.map(row=>{const early=movementEarlyConfirmation(row);return <tr key={row.row} className="border-t align-top"><td className={cell+' whitespace-nowrap tabular-nums'}>{date(row.effectiveDate)}</td>
    <td className={cell}>{line(kind(row.eventType,row.typeLabel),movementRowDetail(row,resolve,company),early&&<Badge variant="warning" className="mt-1 normal-case">{t('early',{date:early})}</Badge>)}</td><td className={cell+' tabular-nums'}>{place(row)}</td></tr>;})}</tbody></table></div>
  {employee.replace?.confirmationKept&&<p className="text-xs text-muted-foreground">{t('confirmationKept',{date:date(employee.replace.confirmationKept)})}</p>}</div>;};
 const todayTable=(replace:MovementReplaceSummary)=>{const today=replace.today!;return <div className="space-y-2"><h4 className="text-sm font-semibold">{t('today')}</h4>
  <div className={tableWrapCls}><table className="w-full min-w-[34rem] text-sm"><thead className={theadCls}><tr>{[t('colDetail'),t('colNow'),t('colAfter')].map(text=><th key={text} scope="col" className={head}>{text}</th>)}<th scope="col" className={head}><span className="sr-only">{t('changes')}</span></th></tr></thead>
   <tbody>{movementTodayLines(today,replace.payHidden===true).map(({field,changes})=><tr key={field} className="border-t align-top" data-field={field} data-changes={changes}><th scope="row" className={cell+' text-left font-normal text-muted-foreground'}>{label(field)}</th><td className={cell}>{value(today.before,field)}</td>
    <td className={cell+(changes?' font-semibold':'')}>{value(today.after,field)}{field==='years'&&today.before.firstHired!==today.after.firstHired&&<span className="block text-xs font-normal text-muted-foreground">{t('leaveAgain')}</span>}</td>
    <td className={cell+' whitespace-nowrap text-right'}>{changes?<Badge variant="warning" className="normal-case">{t('changes')}</Badge>:<span className="text-xs text-muted-foreground">{t('noChange')}</span>}</td></tr>)}</tbody></table></div>
  {replace.payHidden&&<p className="text-xs text-muted-foreground">{t('payHidden')}</p>}</div>;};
 const records=(employee:MovementImportEmployee)=>{const replace=employee.replace;return <div className="space-y-4">
  <div className="grid gap-4 lg:grid-cols-2">{replace?.previous&&nowTable(replace.previous)}{afterTable(employee)}</div>
  {replace?.today&&todayTable(replace)}
  {!!replace?.closedPayrollPeriods.length&&<p className="rounded-lg border border-amber-500/60 bg-amber-50 p-3 text-sm dark:bg-amber-500/10">{t('closed',{periods:months(replace.closedPayrollPeriods)})} {t('open')}</p>}
  <details className="text-sm"><summary className="cursor-pointer text-primary">{t('showFields')}</summary><ul className="mt-2 space-y-2">{employee.rows.map(row=><li key={row.row} className="space-y-1 border-t pt-2">{rowDetails(row)}</li>)}</ul></details>
 </div>;};
 const removed=chosen.reduce((total,employee)=>total+(employee.replace?.previous?.length??employee.replace?.removed??0),0),added=chosen.reduce((total,employee)=>total+employee.rows.length,0);
 const deciding=chosen.filter(employee=>employee.replace?.needsDecision?.length);
 const canImport=ready&&chosen.length>0&&typed.trim()===OVERWRITE_WORD&&(!closedPeriods.length||closed);
 return <div className="space-y-4" data-testid="movement-overwrite-review">
  <Card className="space-y-1 p-5"><div className="flex flex-wrap items-center justify-between gap-2">
    <div ref={focusRef} tabIndex={-1} className="outline-none"><h2 className="font-medium">{result?m('resultTitle'):t('title')}</h2></div>
    <div className="flex flex-wrap items-center gap-2"><ImportErrorLogButton lines={lines} fileName={fileName}/><Badge variant="danger" className="normal-case" data-testid="movement-replace-on">{t('checked')}</Badge></div></div>
   <p role="status" className="text-sm">{result?m('resultCounts',{imported:result.imported,failed:result.failed,excluded:result.excluded}):t('summary',{ready:count('ready'),decide:count('decide'),left:count('left')})} {t('whole')}</p>
  </Card>
  {employees.map(employee=>{const key=movementEmployeeKey(employee),state=stateOf(employee),replace=employee.replace,known=!!replace?.today;
   return <Card key={key} className={'space-y-3 p-4'+(state==='decide'?' border-amber-500/70!':'')} data-testid="movement-overwrite-employee" data-state={state}>
    <div className="flex flex-wrap items-center justify-between gap-2">
     <label className="flex min-w-0 items-center gap-3 text-sm">{!result&&<input type="checkbox" disabled={busy||state==='left'} checked={selected.includes(key)} aria-label={t('include',{employee:named(employee)})} onChange={event=>{onSelect(event.target.checked?[...selected,key]:selected.filter(other=>other!==key));close();}}/>}
      <span className="min-w-0 break-words font-semibold">{employee.employeeCode} · {employee.name??m('notFound')}{employee.companyName?` · ${employee.companyName}`:''}</span></label>
     <Badge variant={TONE[state]} className="normal-case">{t(`state.${state}`)}</Badge></div>
    {!result&&state==='decide'&&<div className="space-y-1 text-sm">{decision(replace!)}</div>}
    {(state==='left'||state==='failed')&&<div className="text-sm">{reason(employee)}</div>}
    {known&&state==='ready'?records(employee):known&&(state==='decide'||state==='replaced')?<details className="text-sm"><summary className="cursor-pointer text-primary">{t('showRecords')}</summary><div className="mt-3">{records(employee)}</div></details>:null}
    {result&&employee.employmentId&&<Link className="text-sm underline" href={movementPageHref(employee.employmentId,'history')}>{m('viewHistory')}</Link>}
   </Card>;})}
  {result?<Card className="flex flex-wrap items-center justify-between gap-3 p-4">{result.attemptId?<Link className="text-sm text-primary underline" href={`${HISTORY}/${result.attemptId}`}>{m('sheet.viewImport')}</Link>:<span/>}<Button type="button" variant="secondary" onClick={onStartAgain}>{m('startAgain')}</Button></Card>
  :confirming?<div role="dialog" aria-labelledby="movement-replace-title" className="space-y-4 rounded-xl border border-destructive/60! bg-card p-5" data-testid="movement-replace-dialog">
    <h3 id="movement-replace-title" className="font-semibold">{t('dialogTitle',{count:chosen.length})}</h3>
    <ul className="list-disc space-y-1 pl-5 text-sm">
     <li>{chosen.length===1?t('dialogOne',{removed,added,employee:named(chosen[0])}):t('dialogMany',{removed,added,count:chosen.length})}</li>
     {deciding.length>0&&<li className="font-medium text-amber-700 dark:text-amber-400">{t('dialogDecision',{employees:deciding.map(named).join(', ')})}</li>}
     {leftOut>0&&<li>{t('dialogExcluded',{count:leftOut})}</li>}
     <li>{t('dialogKept')}</li><li>{t('dialogUnchanged')}</li><li>{t('dialogRevert')}</li>
    </ul>
    {closedPeriods.length>0&&<label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" disabled={busy} checked={closed} onChange={event=>setClosed(event.target.checked)}/>{t('dialogClosed',{periods:months(closedPeriods)})}</label>}
    <div className="max-w-xs"><Field label={t('typeLabel',{word:OVERWRITE_WORD})}><input className={inputCls} value={typed} disabled={busy} autoComplete="off" spellCheck={false} onChange={event=>setTyped(event.target.value)}/></Field></div>
    <div className="flex flex-wrap gap-2"><Button type="button" variant="secondary" disabled={busy} onClick={close}>{t('cancel')}</Button>
     <SteadyButton aria-busy={busy} type="button" variant="destructive" disabled={busy||!canImport} onClick={()=>onImport({typed:typed.trim(),closed})} label={t('confirm')}/></div>
   </div>
  :<Card className="flex justify-end p-4"><Button type="button" variant="destructive" disabled={busy||!ready||!chosen.length} onClick={()=>{setTyped('');setClosed(false);setConfirming(true);}}>{t('review')}</Button></Card>}
 </div>;
}
