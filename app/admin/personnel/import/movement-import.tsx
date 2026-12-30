'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {useTranslations} from 'next-intl';
import Link from 'next/link';
import {movementPageHref} from '@/lib/personnel-movement-navigation';
import {Button,Card,Field,inputCls} from '@/components/ui';
import {SteadyButton} from './steady-button';
import {movementImportFieldLabel,movementImportIsDetail,movementImportIssueText,movementIssueDate} from '@/lib/movement-import-issues';
import {movementEmployeeKey,type MovementImportEmployee,type MovementImportPayrollEffect,type MovementImportPreview,type MovementImportResult,type MovementImportRow,type MovementReplaceSummary} from '@/lib/movement-import-contract';
import {formatMoney} from '@/lib/money';
import {isPaymentMethod} from '@/lib/payment-methods';
import {MOVEMENT_CHECK_ALREADY_RUNNING,MOVEMENT_IMPORT_ALREADY_RUNNING,movementCheckJobActive,movementImportJobActive,type MovementCheckJobProgress,type MovementCheckJobResult,type MovementImportJobProgress} from '@/lib/movement-import-job';
import {MovementImportJobPanel} from './movement-import-progress';
import {ImportProblems} from './import-error-log';
import {MovementHistoricalReview} from './movement-historical-review';
import {MovementOverwriteReview} from './movement-overwrite-review';
import {ImportPerformanceMoves} from './import-performance-moves';
import {movementOverwriteState} from '@/lib/movement-overwrite-view';
import {movementPreviewProblemLines,movementResultProblemLines} from '@/lib/movement-import-problems';
function download(data:BlobPart,type:string,name:string){const url=URL.createObjectURL(new Blob([data],{type}));const anchor=document.createElement('a');anchor.href=url;anchor.download=name;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
const HISTORY='/admin/personnel/import/history';
/**
 * ac6645ec — one template for every company and movement type: no company or type is chosen first. The
 * upload is recorded in Import History; confirming names only the checked attempt and the chosen employees.
 * Checking and confirming each start a background job; the screen follows it (and rejoins a running one after
 * navigation) and then shows the same preview or result the request used to return.
 */
/** Board 3d0e6c77 — the closed payroll months the chosen employees' Hired rows reach, on an ordinary (not replace) check. */
function hireClosedOf(preview:MovementImportPreview|null,selected:readonly string[]){
 if(!preview||preview.replaceHistory)return [];
 return [...new Set(preview.employees.filter(e=>selected.includes(movementEmployeeKey(e))).flatMap(e=>e.rows.filter(r=>r.eventType==='hired').flatMap(r=>r.closedPayrollPeriods??[])))].sort();
}
export function MovementImport({onCommitPendingChange,companies=[],defaultCompanyId,oneHrCheck}:{oneHrCheck?:boolean;onCommitPendingChange?:(pending:boolean)=>void;companies?:{id:string;name:string}[];defaultCompanyId?:string}){
 const t=useTranslations('people.import.movement'),j=useTranslations('people.import.movementJob'),c=useTranslations('people.import.movementCheckJob'),labels=useTranslations(),tl=useTranslations('importErrorLogEmployee');
 const word=(key:string,fallback:string)=>t.has(`sheet.${key}`)?t(`sheet.${key}`):fallback;
 const [file,setFile]=useState<File|null>(null),[preview,setPreview]=useState<MovementImportPreview|null>(null),[result,setResult]=useState<MovementImportResult|null>(null);
 const [attempt,setAttempt]=useState<{attemptId:string;previewHash:string}|null>(null);
 const [selected,setSelected]=useState<string[]>([]),[acknowledge,setAcknowledge]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null);
 const [job,setJob]=useState<MovementImportJobProgress|null>(null),[check,setCheck]=useState<MovementCheckJobProgress|null>(null);
 // Board 0fa3eb53 — which layout to download ("New events" is the default) and the companies its Reference lists.
 const [template,setTemplate]=useState<'new'|'correct'>('new');
 // Board 7117b03e — the pick only chooses whose detailed values the Reference lists: every company is always in the
 // Company drop-down and the Company ID table. All are ticked when there are 10 or fewer; otherwise the current company.
 const [referenceCompanies,setReferenceCompanies]=useState<string[]>(()=>companies.length<=10?companies.map(co=>co.id):companies.some(co=>co.id===defaultCompanyId)?[defaultCompanyId!]:companies.slice(0,1).map(co=>co.id));
 // Board 0fa3eb53 step 1 — "Overwrite All Existing Movement Records" (unticked = today's behaviour). The tick
 // only asks the check to do it; what the screen shows and the save does come from the check's own result
 // (preview.replaceHistory), never from this box. `checkedReplace` is the tick as the last check was asked.
 const [replaceHistory,setReplaceHistory]=useState(false),[checkedReplace,setCheckedReplace]=useState(false);
 // Board 8753bcbc — what the file is for. As with the tick above, the choice only asks the check: what the screen shows
 // and the save does come from the check's own result (preview.historicalRecords). `askedHistorical` is what it was asked.
 const [historicalChoice,setHistoricalChoice]=useState(false),[askedHistorical,setAskedHistorical]=useState(false);
 const [closedAck,setClosedAck]=useState(false);
 const revision=useRef(0),pending=useRef(false),input=useRef<HTMLInputElement>(null),summary=useRef<HTMLDivElement>(null);
 const resolver=(key:string,fallback:string)=>labels.has(key)?labels(key):fallback;
 const fieldLabel=(key:string)=>movementImportFieldLabel(key,resolver);
 const eventLabel=(code:string)=>resolver('people.detail.movement.eventType.'+code,code);
 const issueText=(issue:string|readonly string[])=>movementImportIssueText(issue,resolver);
 // Board 0fa3eb53 — the Payroll effect column: what reaches Payroll > Basic Salary and Payment Method, and from when.
 // The same label key the Payment Method choice uses everywhere (lib/personnel-import-contract.ts personnelFieldChoices).
 const paymentMethodLabel=(value:string|null)=>!value?'—':isPaymentMethod(value)?resolver(`people.detail.paymentMethod_${value}`,value):value;
 const payrollEffectText=(effect:MovementImportPayrollEffect)=>{
  if('historyOnly' in effect)return t('payrollEffectHistory');
  const date=movementIssueDate(effect.from),parts:string[]=[];
  if(effect.basicSalary!==undefined)parts.push(t('payrollEffectSalary',{amount:formatMoney(effect.basicSalary,effect.currency),date}));
  // Board 3d0e6c77 — the per-day / per-hour rate the new salary record carries.
  if(effect.rateAmount!=null)parts.push(t('payrollEffectRate',{amount:formatMoney(effect.rateAmount,effect.currency),date}));
  if(effect.paymentMethod!==undefined)parts.push(t('payrollEffectPaymentMethod',{method:paymentMethodLabel(effect.paymentMethod),date}));
  return parts.length?parts.join('; '):t('payrollEffectNone');
 };
 // Board 0eb763ed — the Direct Superior in force on the row's date: the file's value, or the one kept with its own date.
 const superiorText=(superior:NonNullable<MovementImportRow['superior']>)=>!superior.since?t('superiorOnDateNone')
  :superior.fromRow?t('superiorOnDateFromRow',{name:superior.name??t('superiorOnDateHidden')})
  :t('superiorOnDateKept',{name:superior.name??t('superiorOnDateHidden'),date:movementIssueDate(superior.since)});
 const reachesPayroll=(row:MovementImportRow)=>!!row.payrollEffect&&!('historyOnly' in row.payrollEffect)&&(row.payrollEffect.basicSalary!==undefined||row.payrollEffect.paymentMethod!==undefined);
 const reset=()=>{revision.current++;setPreview(null);setResult(null);setAttempt(null);setSelected([]);setAcknowledge(false);setError(null);setClosedAck(false);};
 useEffect(()=>()=>{revision.current++;},[]);
 // A check or a confirmation running in the background keeps running after navigation: rejoin the newest active one.
 // A check that finished while its creator was away is shown again, from its own recorded result, while its attempt is
 // still open for review (the server says so); a running confirmation takes precedence.
 useEffect(()=>{
  let alive=true;const started=revision.current;
  const list=(path:string)=>fetch(path,{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null);
  void(async()=>{
   const imports=await list('/admin/personnel/import/movement/jobs');if(!alive)return;
   const running=(imports?.jobs as MovementImportJobProgress[]|undefined)?.find(found=>movementImportJobActive(found.state));
   if(running){setJob(running);return;}
   const checks=await list('/admin/personnel/import/movement/checks');if(!alive||!checks?.jobs)return;
   const jobs=checks.jobs as MovementCheckJobProgress[];
   const active=jobs.find(found=>movementCheckJobActive(found.state));
   if(active){setCheck(active);return;}
   const newest=jobs[0];
   if(newest?.state==='completed'&&newest.result&&newest.reviewOpen&&revision.current===started)showPreview(newest.result);
  })();
  return()=>{alive=false;};
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[]);
 const showPreview=useCallback((value:MovementCheckJobResult,asked=false)=>{
  const historical=value.preview.historicalRecords===true;setAskedHistorical(asked);if(asked||historical){setHistoricalChoice(true);setReplaceHistory(false);setTemplate('new');}
  setPreview(value.preview);setAttempt({attemptId:value.attemptId,previewHash:value.previewHash});setSelected(value.preview.employees.filter(e=>value.preview.replaceHistory?movementOverwriteState(e)==='ready':e.fingerprint&&(historical?e.rows.some(r=>r.status==='valid'):e.rows.every(r=>r.status==='valid'))).map(movementEmployeeKey));setAcknowledge(false);setClosedAck(false);requestAnimationFrame(()=>summary.current?.focus());
 },[]);
 const checked=useCallback((done:MovementCheckJobProgress)=>{
  setCheck(null);
  // What the job was asked is known while it runs: a finished job keeps only its result.
  if(done.state==='completed'&&done.result)showPreview(done.result,check?.historicalRecords===true);
  else setError(done.error??t('checkFailed'));
 },[t,showPreview,check]);
 const finished=useCallback((done:MovementImportJobProgress)=>{
  setJob(null);
  if(done.state==='completed'&&done.result){setResult(done.result);requestAnimationFrame(()=>summary.current?.focus());}
  else setError(done.error??t('applyFailed'));
 },[t]);
 const run=async(operation:'preview'|'apply'|'download',overwrite?:{typed:string;closed:boolean})=>{
  if(pending.current)return;pending.current=true;setBusy(true);setError(null);const current=revision.current;
  if(operation==='apply')onCommitPendingChange?.(true);
  if(operation==='preview'){setPreview(null);setResult(null);setAttempt(null);setSelected([]);setAcknowledge(false);setClosedAck(false);setCheckedReplace(replaceHistory);}
  try{
   const body=new FormData();body.set('operation',operation);
   if(operation==='preview'){if(!file)return;body.set('file',file);body.set('operationKey',crypto.randomUUID());if(historicalChoice)body.set('historicalRecords','true');else if(replaceHistory)body.set('replaceHistory','true');}
   if(operation==='download'){body.set('template',template);for(const id of referenceCompanies)body.append('companyIds',id);}
   if(operation==='apply'&&attempt){body.set('attemptId',attempt.attemptId);body.set('previewHash',attempt.previewHash);body.set('employees',JSON.stringify(selected));body.set('acknowledgeExcluded',String(acknowledge||!!overwrite));body.set('operationKey',crypto.randomUUID());
    // Board af21d85f — the overwrite's own confirmation names the employees left out, so typing the word covers them.
    if(preview?.replaceHistory){body.set('confirmReplace',overwrite?.typed??'');if(overwrite?.closed)body.set('acknowledgeClosedPayroll','true');}
    // Board 3d0e6c77 — an ordinary import whose Hired row corrects the hire across closed payroll: the box below.
    else if(closedAck&&hireClosedOf(preview,selected).length)body.set('acknowledgeClosedPayroll','true');}
   const response=await fetch('/admin/personnel/import/movement',{method:'POST',body});
   if(current!==revision.current)return;
   if(response.ok&&response.headers.get('content-type')?.includes('spreadsheetml')){download(await response.arrayBuffer(),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',template==='new'?'movement-import-new-events.xlsx':'movement-import-correct-events.xlsx');return;}
   const value=await response.json();
   if(!response.ok||!value.ok){setError(value.error===MOVEMENT_IMPORT_ALREADY_RUNNING?j('otherRunning'):value.error===MOVEMENT_CHECK_ALREADY_RUNNING?c('otherRunning'):value.message??issueText(value.error??'change_refused'));return;}
   if(value.job){if(operation==='preview')setCheck(value.job);else setJob(value.job);return;}
   if(value.preview)showPreview(value,historicalChoice);
   if(value.result){setResult(value.result);requestAnimationFrame(()=>summary.current?.focus());}
  }catch{if(current===revision.current)setError(operation==='apply'?t('applyFailed'):operation==='download'?word('templateFailed','The template could not be downloaded.'):t('checkFailed'));}
  finally{pending.current=false;setBusy(false);if(operation==='apply')onCommitPendingChange?.(false);}
 };
 const employees=result?.employees??preview?.employees??[];
 const excludedEmployees=preview?.employees.filter(e=>!selected.includes(movementEmployeeKey(e))).length??0;
 // 646355e5 slice C — the closed months behind the chosen employees' Update and Delete rows.
 const closedPeriods=[...new Set((preview?.employees??[]).filter(e=>selected.includes(movementEmployeeKey(e))).flatMap(e=>e.rows.flatMap(r=>r.closedPayrollPeriods??[])))].sort();
 const actionLabel=(row:MovementImportRow)=>row.action&&row.action!=='create'?word('action.'+row.action,row.action)+' · ':'';
 // Board 8753bcbc — a check asked for historical records that a worker of an earlier release took: that worker refuses the
 // file (core/movement-import-history.ts movementCheckJobName), so nothing can be saved, and this says why.
 const historical=!!(preview?.historicalRecords||result?.historicalRecords),historicalMissed=!!preview&&!result&&askedHistorical&&!preview.historicalRecords;
 const canOverwrite=!!preview&&!!attempt&&!result&&!job&&!check&&!historicalMissed&&!preview.fileErrors.length&&selected.length>0,canCommit=canOverwrite&&(historical||!excludedEmployees||acknowledge);
 // Board 3d0e6c77 — the closed months a chosen employee's Hired row reaches (an ordinary import corrects the hire).
 const hireClosed=hireClosedOf(preview,selected);
 // Board af21d85f — an overwrite has its own check, confirmation and result; an ordinary import whose Hired row corrected
 // the hire (its result also carries `replace`) keeps the list below.
 const overwriting=!historical&&(!!preview?.replaceHistory||!!result?.employees.some(e=>e.replace?.today||e.replace?.blocked));
 // What a running save and a refusal say. Under an overwrite's list, so that nothing in the list moves when they appear.
 const overwriteListed=overwriting&&!!employees.length,saving=<>{job&&!result&&<MovementImportJobPanel job={job} onFinished={finished}/>}{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}</>;
 const shownDate=(value:string|null)=>value?movementIssueDate(value):'—';
 const hireChanges=(hire:NonNullable<MovementReplaceSummary['hire']>)=>Object.keys(hire.after).map(key=>t('replace.fieldChange',{field:fieldLabel(key),before:shownDate(hire.before[key]??null),after:shownDate(hire.after[key]??null)})).join('; ');
 const replaceSummary=(employee:MovementImportEmployee)=>{const r=employee.replace;if(!r)return null;return <div className="space-y-1 rounded-md border border-dashed border-amber-500/60 p-2 text-xs" data-testid="movement-replace-summary">
   <p>{t('replace.removed',{count:r.removed})}{r.withdrawn?' · '+t('replace.withdrawn',{count:r.withdrawn}):''}</p>
   <p>{r.hire?r.hire.changed?t('replace.hireChanged',{changes:hireChanges(r.hire)}):t('replace.hireUnchanged'):t('replace.hireKept')}</p>
   {r.hire?.payrollEffect&&<p><span className="font-medium">{t('payrollEffect')}:</span> {payrollEffectText(r.hire.payrollEffect)}</p>}
   <p>{t('replace.newEvents',{count:employee.rows.filter(row=>row.eventType!=='hired').length})}</p>
   {r.closedPayrollPeriods.length>0&&<p className="text-amber-700 dark:text-amber-400">{t('sheet.closedPayrollRow',{periods:r.closedPayrollPeriods.join(', ')})}</p>}
 </div>;};
 const compare=(row:MovementImportRow)=>{const fields=[...new Set([...Object.keys(row.before??{}),...Object.keys(row.proposed??{})])].filter(key=>key!=='companyName'&&movementImportIsDetail(key)&&row.before?.[key]!==row.proposed?.[key]);return <dl className="space-y-1 text-xs">{fields.map(key=><div key={key} className="grid gap-1 sm:grid-cols-[minmax(8rem,1fr)_1fr_1fr]"><dt className="font-medium">{fieldLabel(key)}</dt><dd className="break-words">{row.before?.[key]??'—'}</dd><dd className="break-words">{row.proposed?.[key]??'—'}</dd></div>)}</dl>;};
 const sheetRows=(row:MovementImportRow)=>(row.sourceRows??[row.source?.row??row.row]).join(', ');
 // d9e33556 — name the worksheet with its original Excel rows so a correction can be found in the file.
 const sheetPlace=(row:MovementImportRow)=>(row.source?.sheet?row.source.sheet+' · ':'')+word('rows','Rows')+' '+sheetRows(row);
 const rowDetails=(row:MovementImportRow)=><><p className="text-sm font-medium">{actionLabel(row)}{eventLabel(row.eventType)} · {row.effectiveDate} · {sheetPlace(row)} · {t(`rowStatus.${row.status}`)}</p>
     {row.history&&<p className="text-xs text-sky-700 dark:text-sky-400">{t('historyRow',{from:row.history.from,to:row.history.to,date:row.effectiveDate})}</p>}
     {row.errors.length>0&&<p className="text-xs text-destructive">{issueText(row.errors)}</p>}
     {!!row.closedPayrollPeriods?.length&&<p className="text-xs text-amber-700 dark:text-amber-400">{t('sheet.closedPayrollRow',{periods:row.closedPayrollPeriods.join(', ')})}</p>}
     {!!row.warnings?.length&&<p className="text-xs text-amber-700 dark:text-amber-400">{issueText(row.warnings)}</p>}
     {row.companyOnDate&&<p className="text-xs" data-testid="movement-company-on-date">{t('companyOnDate',{name:row.companyOnDate})}</p>}
     {row.superior&&<p className="text-xs" data-testid="movement-superior-on-date">{superiorText(row.superior)}</p>}
     {row.payrollEffect&&<p className="text-xs" data-testid="movement-payroll-effect"><span className="font-medium">{t('payrollEffect')}:</span> {payrollEffectText(row.payrollEffect)}</p>}
     {row.proposed&&<><div className="grid grid-cols-3 text-xs font-medium"><span>{t('field')}</span><span>{t('current')}</span><span>{t('proposed')}</span></div>{compare(row)}</>}</>;
 // Board d3ba1e9f — the problem table and the Error Log (.xlsx) are drawn from the SAME lines (one adapter), so the
 // screen and the downloaded file say the same thing. File-level problems are whole-file lines.
 const problemLines=result?movementResultProblemLines(result,preview,resolver):preview?movementPreviewProblemLines(preview,resolver):[];
 return <section aria-label={t('title')} className="space-y-5" aria-busy={busy}>
  <Card className="space-y-4 p-5"><h2 className="font-medium">{t('title')}</h2>
   <p className="text-sm text-muted-foreground">{word('screenHintEvents','Download Movements to record new and historical movements, one row per movement, or Correct existing movements to update or roll back recorded ones.')}</p>
   {/* Board 8753bcbc — asked first. The box below the choice holds either what historical records leave alone or the
       option that removes existing events (never offered with them); both keep their place, so nothing moves. */}
   <fieldset className="space-y-2 text-sm" data-testid="movement-import-purpose"><legend className="mb-1 font-medium">{t('historical.question')}</legend>
    {([false,true] as const).map(choice=><label key={String(choice)} className={'flex items-start gap-3 rounded-lg border p-3 '+(historicalChoice===choice?'border-primary bg-primary/5':'')}><input className="mt-1" type="radio" name="movement-import-purpose" disabled={busy||!!result||!!job||!!check} checked={historicalChoice===choice} onChange={()=>{reset();setAskedHistorical(false);setHistoricalChoice(choice);if(choice){setReplaceHistory(false);setTemplate('new');}}}/><span><span className="font-medium">{t(choice?'historical.choiceRecords':'historical.choiceMovements')}</span><span className="block text-xs text-muted-foreground">{t(choice?'historical.choiceRecordsHint':'historical.choiceMovementsHint')}</span></span></label>)}
   </fieldset>
   <div className="grid text-sm">
    <p className={'col-start-1 row-start-1 rounded-lg border border-primary/30 bg-primary/5 p-3'+(historicalChoice?'':' invisible')} aria-hidden={!historicalChoice} data-testid="movement-historical-info"><span className="font-medium">{t('historical.infoTitle')}</span> {t('historical.info')}</p>
    <label className={'col-start-1 row-start-1 flex items-start gap-2 rounded-lg border border-destructive/40 p-3'+(historicalChoice?' invisible':'')} aria-hidden={historicalChoice} data-testid="movement-replace-option"><input className="mt-1" type="checkbox" disabled={busy||historicalChoice||!!result||!!job||!!check} checked={replaceHistory} onChange={e=>{reset();setReplaceHistory(e.target.checked);}}/><span><span className="font-medium">{t('replace.option')}</span><span className="block text-xs text-muted-foreground">{t('replace.optionHint')}</span></span></label>
   </div>
   <fieldset className="space-y-1 text-sm"><legend className="font-medium">{word('templateChoice','Template')}</legend>
    <label className="flex items-start gap-2"><input className="mt-1" type="radio" name="movement-template" disabled={busy} checked={template==='new'} onChange={()=>setTemplate('new')}/><span>{word('templateEvents','Movements (one row per movement)')}<span className="block text-xs text-muted-foreground">{word('templateEventsHint','One row for each movement: Employee ID, Effective Date, Movement Type and a column for each field. A blank cell means no change. Hired rows update the first hire.')}</span></span></label>
    <label className="flex items-start gap-2"><input className="mt-1" type="radio" name="movement-template" disabled={busy||historicalChoice} checked={template==='correct'} onChange={()=>setTemplate('correct')}/><span>{word('templateCorrect','Correct existing movements')}<span className="block text-xs text-muted-foreground">{word('templateCorrectHint','The full layout with Company ID, Before, Action, Movement ID and Reason, to update or roll back recorded movements.')}</span></span></label>
   </fieldset>
   {companies.length>1&&<details open className="text-sm" data-testid="movement-reference-companies"><summary className="cursor-pointer">{word('referenceDetailCompanies','Show detailed values (departments, positions…) for these companies')} ({referenceCompanies.length}/{companies.length})</summary>
    <p className="mt-1 text-xs text-muted-foreground">{word('referenceDetailHint','The Company drop-down and the Company ID table list every company you may import for. Detailed values are listed for the ticked companies only. Rows for any company are still accepted.')}</p>
    <div className="mt-2 flex gap-3 text-xs"><button type="button" className="text-primary underline" disabled={busy} onClick={()=>setReferenceCompanies(companies.map(co=>co.id))}>{word('selectAllCompanies','Select all')}</button><button type="button" className="text-primary underline" disabled={busy} onClick={()=>setReferenceCompanies([])}>{word('clearCompanies','Clear')}</button></div>
    <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto">{companies.map(co=><li key={co.id}><label className="flex items-center gap-2"><input type="checkbox" disabled={busy} checked={referenceCompanies.includes(co.id)} onChange={e=>setReferenceCompanies(current=>e.target.checked?[...current,co.id]:current.filter(id=>id!==co.id))}/>{co.name}</label></li>)}</ul>
   </details>}
   <div className="flex flex-wrap items-center gap-2"><SteadyButton aria-busy={busy} type="button" disabled={busy||companies.length>1&&!referenceCompanies.length} onClick={()=>void run('download')} label={word('downloadTemplate','Download template')}/><Link className="text-sm text-primary underline" href={`${HISTORY}?kind=movement`}>{word('history','Import history')}</Link></div>
   <Field label={t('file')}><input ref={input} type="file" accept=".xlsx,.csv" disabled={busy||!!result||!!job||!!check} className={inputCls} onChange={e=>{reset();setFile(e.target.files?.[0]??null);}}/></Field>
   {/* Board af21d85f — the form holds still: the file name and the busy text keep their place before they are shown. */}
   <p className="truncate text-xs text-muted-foreground" title={file?.name}>{file?.name??'\u00a0'}</p>
   <div className="flex flex-wrap items-center gap-3"><SteadyButton aria-busy={busy} type="button" disabled={busy||!file||!!result||!!job||!!check} onClick={()=>void run('preview')} label={t('check')}/><span aria-live="polite" aria-hidden={!busy} className={'text-sm text-muted-foreground'+(busy?'':' invisible')}>{t('working')}</span></div>
  </Card>
  {check&&!preview&&<MovementImportJobPanel kind="check" job={check} onFinished={checked}/>}
  {!overwriteListed&&saving}
  {!!preview?.fileErrors.length&&!historicalMissed&&<div role="alert" className="rounded-lg border border-destructive p-4"><p>{t('fileRefused')}</p><ul>{preview.fileErrors.map((issue,i)=><li key={i} className="text-sm">{issueText(issue)}</li>)}</ul></div>}
  {historicalMissed&&<p role="alert" className="text-sm text-destructive">{t('historical.notApplied')}</p>}
  {problemLines.length>0&&!historicalMissed&&!((historical||overwriting)&&employees.length)&&<Card className="overflow-hidden p-0"><ImportProblems lines={problemLines} fileName={file?.name} title={tl('problemsTitle')}/></Card>}
  {result&&oneHrCheck&&<p className="text-sm"><Link href="/performance/onehr/imports/check" className="text-primary hover:underline">{labels('people.import.viewOneHrCheck')}</Link></p>}
  {!!employees.length&&historical&&<MovementHistoricalReview key={attempt?.attemptId??result?.attemptId} preview={preview} result={result} selected={selected} onSelect={setSelected} acknowledge={acknowledge} onAcknowledge={setAcknowledge} busy={busy} ready={canCommit} lines={problemLines} fileName={file?.name} onImport={()=>void run('apply')} onStartAgain={()=>{reset();setFile(null);if(input.current)input.current.value='';}} focusRef={summary}/>}
  {overwriteListed&&preview&&!result&&<ImportPerformanceMoves employees={preview.employees} selected={selected}/>}
  {overwriteListed&&<MovementOverwriteReview key={attempt?.attemptId??result?.attemptId} preview={preview} result={result} selected={selected} onSelect={setSelected} busy={busy||!!job} ready={canOverwrite} lines={problemLines} fileName={file?.name} rowDetails={rowDetails} onImport={confirmation=>void run('apply',confirmation)} onStartAgain={()=>{reset();setFile(null);if(input.current)input.current.value='';}} focusRef={summary}/>}
  {overwriteListed&&saving}
  {!!employees.length&&!historical&&!overwriting&&<Card className="space-y-4 p-5"><div ref={summary} tabIndex={-1} className="outline-none"><h2 className="font-medium">{result?t('resultTitle'):t('previewTitle')}</h2><p role="status" className="text-sm">{result?t('resultCounts',{imported:result.imported,failed:result.failed,excluded:result.excluded}):t('previewCounts',{valid:preview!.valid,excluded:preview!.excluded})}</p></div>
   <p className="text-sm text-muted-foreground">{word('wholeEmployee','Each employee’s movements are imported together or not at all. Other employees still go through.')}</p>
   {preview&&checkedReplace&&!result&&<p role="status" className="text-sm text-amber-700 dark:text-amber-400">{t('replace.notApplied')}</p>}
   {employees.map(employee=>{const key=movementEmployeeKey(employee);return <section key={key} className="space-y-2 rounded-lg border p-3"><h3 className="text-sm font-medium">{employee.employeeCode} · {employee.name??t('notFound')}{employee.companyName?` · ${employee.companyName}`:''}</h3>
    {!result&&<label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={busy||!employee.fingerprint||employee.rows.some(r=>r.status!=='valid')} checked={selected.includes(key)} onChange={e=>{setSelected(current=>e.target.checked?[...current,key]:current.filter(c=>c!==key));setAcknowledge(false);}}/>{word('included','Include employee')}</label>}
    {result&&replaceSummary(employee)}
    <ul className="space-y-2">{employee.rows.map(row=><li key={row.row} className="space-y-1 border-t pt-2">{rowDetails(row)}</li>)}</ul>
    {result&&employee.employmentId&&<div className="flex flex-wrap gap-3"><Link className="text-sm underline" href={movementPageHref(employee.employmentId,'history')}>{t('viewHistory')}</Link>
     {employee.rows.some(row=>row.status==='imported'&&reachesPayroll(row))&&<Link className="text-sm underline" href={`/admin/personnel/${encodeURIComponent(employee.employmentId)}?tab=payroll`}>{t('viewPayroll')}</Link>}</div>}
   </section>;})}
   {result?<>{result.attemptId&&<Link className="block text-sm text-primary underline" href={`${HISTORY}/${result.attemptId}`}>{word('viewImport','View this import in Import History')}</Link>}<Button type="button" variant="secondary" onClick={()=>{reset();setFile(null);if(input.current)input.current.value='';}}>{t('startAgain')}</Button></>:<>
    {excludedEmployees>0&&<label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" disabled={busy} checked={acknowledge} onChange={e=>setAcknowledge(e.target.checked)}/>{t('excludeConfirmation',{count:preview!.employees.filter(e=>!selected.includes(movementEmployeeKey(e))).reduce((n,e)=>n+e.rows.length,0)})}</label>}
    {closedPeriods.length>0&&<div className="space-y-1 rounded-lg border border-amber-500/60 p-3 text-sm"><p className="font-medium">{t('sheet.closedPayrollTitle',{periods:closedPeriods.join(', ')})}</p><p className="text-muted-foreground">{t('sheet.closedPayrollBody')}</p>
    </div>}
    {hireClosed.length>0&&<label className="flex items-start gap-2 text-sm" data-testid="movement-hire-closed"><input className="mt-1" type="checkbox" disabled={busy} checked={closedAck} onChange={e=>setClosedAck(e.target.checked)}/>{t('wide.hireClosedAcknowledge',{periods:hireClosed.join(', ')})}</label>}
    {preview&&<ImportPerformanceMoves employees={preview.employees} selected={selected}/>}
    <Button aria-busy={busy} type="button" disabled={busy||!canCommit||hireClosed.length>0&&!closedAck} onClick={()=>void run('apply')}>{busy?t('working'):t('confirm')}</Button>
   </>}
  </Card>}
 </section>;
}
