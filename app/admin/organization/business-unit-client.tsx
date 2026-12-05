'use client';
/**
 * Board bdaae643 — Organization page client islands for the Business Unit: row selection, Bulk assign, the Change
 * Business Unit dialog (docs: bdaae643-change-dialog.png, "1 · HR Admin makes the change") and Import from Excel.
 *
 * The page stays a server component: these islands sit inside its server-rendered table (a checkbox per row, a
 * Change Business Unit button per row) and share one selection through BusinessUnitWorkspace. They only collect a
 * proposal and call app/admin/organization/business-unit-actions.ts; the owner (core/company-business-unit.ts and
 * its 8230 definers) decides who may send it and re-checks every line. Nothing changes until a different person
 * confirms on /admin/organization/business-unit-changes/[batchId].
 *
 * One i18n namespace (`admin.organization`), test/i18n-coverage.test.ts check C.
 */
import {createContext,useContext,useEffect,useMemo,useRef,useState,useTransition} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {Button,inputCls} from '@/components/ui';
import {DateField} from '@/components/ui/date-field';
import {formatDmy} from '@/lib/date-display';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {previewBusinessUnitChangeAction,previewBusinessUnitImportAction,requestBusinessUnitChangeAction,type BusinessUnitPreviewResult} from './business-unit-actions';

export type BusinessUnitCompany={id:string;name:string;code:string|null;businessUnitId:string|null;businessUnitName:string|null};
export type BusinessUnitOption={companyId:string;businessUnitId:string;code:string;name:string};
type PreviewLine=Extract<BusinessUnitPreviewResult,{ok:true}>['lines'][number];
/** A refused line: the preview's, or the request's own re-read (no spreadsheet row number). */
type ProblemLine=Omit<PreviewLine,'row'>;

const STATUS_KEY={change:'change',unchanged:'unchanged','unknown-company':'unknownCompany','ambiguous-company':'ambiguousCompany','invalid-date':'invalidDate',
 'duplicate-company':'duplicateCompany','unknown-business-unit':'unknownBusinessUnit','not-available':'notAvailable',waiting:'waiting'} as const;
const IMPORT_ERROR={importHeaders:'headers',importEmpty:'empty',importTooMany:'tooMany',importFile:'file'} as const;

type Workspace={selected:ReadonlyMap<string,BusinessUnitCompany>;toggle:(company:BusinessUnitCompany,on:boolean)=>void;clear:()=>void;
 change:(companies:BusinessUnitCompany[])=>void;importFile:()=>void};
// Outside a BusinessUnitWorkspace (a row rendered on its own) the controls draw and do nothing.
const WorkspaceContext=createContext<Workspace>({selected:new Map(),toggle:()=>{},clear:()=>{},change:()=>{},importFile:()=>{}});
const useWorkspace=()=>useContext(WorkspaceContext);

function dayBefore(iso:string){const d=new Date(`${iso}T00:00:00Z`);if(Number.isNaN(d.getTime()))return iso;d.setUTCDate(d.getUTCDate()-1);return d.toISOString().slice(0,10);}
const ISO_DAY=/^\d{4}-\d{2}-\d{2}$/;

/** Holds the selection and draws the two dialogs once for the whole page. */
export function BusinessUnitWorkspace({choices,today,children}:{choices:readonly BusinessUnitOption[];today:string;children:React.ReactNode}){
 const [selected,setSelected]=useState<ReadonlyMap<string,BusinessUnitCompany>>(new Map());
 const [changing,setChanging]=useState<BusinessUnitCompany[]|null>(null),[importing,setImporting]=useState(false);
 const value=useMemo<Workspace>(()=>({selected,
  toggle:(company,on)=>setSelected(prev=>{const next=new Map(prev);if(on)next.set(company.id,company);else next.delete(company.id);return next;}),
  clear:()=>setSelected(new Map()),change:companies=>companies.length&&setChanging(companies),importFile:()=>setImporting(true)}),[selected]);
 return <WorkspaceContext.Provider value={value}>
  {children}
  {changing&&<ChangeDialog companies={changing} choices={choices} today={today} onClose={sent=>{setChanging(null);if(sent)setSelected(new Map());}}/>}
  {importing&&<ImportDialog onClose={()=>setImporting(false)}/>}
 </WorkspaceContext.Provider>;
}

export function BusinessUnitCheckbox({company}:{company:BusinessUnitCompany}){
 const t=useTranslations('admin.organization'),{selected,toggle}=useWorkspace();
 return <input type="checkbox" className="size-4 accent-primary" aria-label={t('businessUnit.selectRow',{company:company.name})}
  checked={selected.has(company.id)} onChange={e=>toggle(company,e.target.checked)}/>;
}

export function BusinessUnitSelectAll({companies}:{companies:readonly BusinessUnitCompany[]}){
 const t=useTranslations('admin.organization'),{selected,toggle}=useWorkspace();
 const all=companies.length>0&&companies.every(company=>selected.has(company.id));
 return <input type="checkbox" className="size-4 accent-primary" aria-label={t('businessUnit.selectAll')} checked={all} disabled={!companies.length}
  onChange={e=>companies.forEach(company=>toggle(company,e.target.checked))}/>;
}

/** "3 selected · Clear · Assign Business Unit…" — drawn only while something is selected. */
export function BusinessUnitSelectionBar(){
 const t=useTranslations('admin.organization'),{selected,clear,change}=useWorkspace();
 if(!selected.size)return null;
 return <div className="mx-4 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/60 px-3 py-2 text-sm">
  <span className="font-medium">{t('businessUnit.selected',{count:selected.size})}</span>
  <span className="flex gap-2">
   <Button type="button" size="sm" variant="outline" onClick={clear}>{t('businessUnit.clear')}</Button>
   <Button type="button" size="sm" onClick={()=>change([...selected.values()])}>{t('businessUnit.assign')}</Button>
  </span>
 </div>;
}

export function ChangeBusinessUnitButton({company}:{company:BusinessUnitCompany}){
 const t=useTranslations('admin.organization'),{change}=useWorkspace();
 return <button type="button" className="text-primary underline underline-offset-2" onClick={()=>change([company])}>{t('businessUnit.change')}</button>;
}

export function ImportBusinessUnitsButton({className}:{className?:string}){
 const t=useTranslations('admin.organization'),{importFile}=useWorkspace();
 return <button type="button" className={className} onClick={importFile}>{t('businessUnit.importFromExcel')}</button>;
}

function useModal(onClose:()=>void){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const dialog=ref.current;if(dialog&&!dialog.open)dialog.showModal();},[]);
 return {ref,props:{ref,onClose,onCancel:(e:React.SyntheticEvent)=>{e.preventDefault();onClose();}}};
}

function ChangeDialog({companies,choices,today,onClose}:{companies:BusinessUnitCompany[];choices:readonly BusinessUnitOption[];today:string;onClose:(sent:boolean)=>void}){
 const t=useTranslations('admin.organization'),router=useRouter(),[pending,start]=useTransition();
 const {props}=useModal(()=>onClose(false));
 const one=companies.length===1?companies[0]:null;
 // Only units available to EVERY chosen company: the owner refuses a line whose unit is not available to its company.
 const options=useMemo(()=>{
  const byCompany=new Map<string,Map<string,BusinessUnitOption>>();
  for(const choice of choices){if(!byCompany.has(choice.companyId))byCompany.set(choice.companyId,new Map());byCompany.get(choice.companyId)!.set(choice.businessUnitId,choice);}
  const first=byCompany.get(companies[0].id);
  return first?[...first.values()].filter(option=>companies.every(company=>byCompany.get(company.id)?.has(option.businessUnitId))).sort((a,b)=>a.name.localeCompare(b.name)):[];
 },[choices,companies]);
 const [unit,setUnit]=useState(''),[effectiveOn,setEffectiveOn]=useState(today),[reason,setReason]=useState('');
 const [preview,setPreview]=useState<PreviewLine[]|null>(null),[error,setError]=useState<string|null>(null),[problems,setProblems]=useState<ProblemLine[]>([]);
 const ask=useRef(0);
 const lines=useMemo(()=>unit&&ISO_DAY.test(effectiveOn)?companies.map(company=>({companyId:company.id,businessUnitId:unit,effectiveOn})):[],[companies,unit,effectiveOn]);
 useEffect(()=>{
  const n=++ask.current;setPreview(null);setProblems([]);
  if(!lines.length)return;
  void previewBusinessUnitChangeAction({lines}).then(result=>{if(n!==ask.current)return;
   if(result.ok){setError(null);setPreview(result.lines);setProblems(result.lines.filter(line=>line.status!=='change'));}
   else setError(t(`businessUnit.errors.${result.error in IMPORT_ERROR?'unavailable':result.error}` as never));});
 },[lines,t]);
 const employees=(preview??[]).filter(line=>line.status==='change').reduce((sum,line)=>sum+(line.employees??0),0);
 const sendable=lines.length>0&&reason.trim().length>=5&&!problems.length&&preview!==null&&!pending;
 const submit=()=>{setError(null);start(async()=>{
  const result=await requestBusinessUnitChangeAction({lines,reason,source:one?'single':'bulk'});
  if(result.ok){onClose(true);redrawPageKeepingFrame(router);return;}
  setError(t(`businessUnit.errors.${result.error}`));if(result.lines)setProblems(result.lines);
 });};
 const statusText=(line:ProblemLine)=>t(`businessUnit.status.${STATUS_KEY[line.status]}`);
 return <dialog {...props} aria-labelledby="bu-change-title" className="m-0 h-full max-h-none w-full max-w-none overflow-auto bg-card p-0 text-foreground backdrop:bg-black/40 sm:m-auto sm:h-auto sm:max-h-[90vh] sm:max-w-2xl sm:rounded-lg">
  <form onSubmit={e=>{e.preventDefault();if(sendable)submit();}}>
   <div className="flex items-start justify-between gap-3 border-b border-border px-6 py-4">
    <div><h2 id="bu-change-title" className="text-lg font-semibold">{one?t('businessUnit.dialog.titleOne'):t('businessUnit.dialog.titleMany')}</h2>
     <p className="text-sm text-muted-foreground">{one?[one.name,one.code].filter(Boolean).join(' · '):t('businessUnit.dialog.subtitleMany',{count:companies.length})}</p></div>
    <button type="button" aria-label={t('businessUnit.dialog.close')} onClick={()=>onClose(false)} className="text-xl leading-none text-muted-foreground hover:text-foreground">×</button>
   </div>
   <div className="space-y-4 px-6 py-4">
    <div className="grid gap-4 sm:grid-cols-2">
     <label className="grid content-start gap-1 text-sm">{t('businessUnit.dialog.current')}
      <input readOnly value={one?one.businessUnitName??t('businessUnit.notSet'):t('businessUnit.dialog.currentMany',{count:companies.length})} className={`${inputCls} bg-muted`}/></label>
     <label className="grid content-start gap-1 text-sm">{t('businessUnit.dialog.new')}
      <select value={unit} onChange={e=>setUnit(e.target.value)} required className={inputCls} disabled={!options.length}>
       <option value="">{t('businessUnit.dialog.choose')}</option>
       {options.map(option=><option key={option.businessUnitId} value={option.businessUnitId}>{option.code&&option.code!==option.name?`${option.name} (${option.code})`:option.name}</option>)}
      </select>
      <span className="text-xs text-muted-foreground">{options.length?(one?t('businessUnit.dialog.newHint'):t('businessUnit.dialog.newHintMany')):t('businessUnit.dialog.noChoices')}</span></label>
    </div>
    <label className="grid max-w-60 gap-1 text-sm">{t('businessUnit.dialog.effective')}
     <DateField value={effectiveOn} label={t('businessUnit.dialog.effective')} required className={inputCls} onChange={e=>setEffectiveOn(e.target.value)}/></label>
    <label className="grid gap-1 text-sm">{t('businessUnit.dialog.reason')}
     <textarea value={reason} onChange={e=>setReason(e.target.value)} required minLength={5} maxLength={2000} rows={3} className={inputCls} placeholder={t('businessUnit.dialog.reasonPlaceholder')}/></label>
    {lines.length>0&&<section aria-live="polite" className="rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm">
     <h3 className="mb-2 font-semibold">{t('businessUnit.dialog.preview')}</h3>
     {preview===null?<p className="text-muted-foreground">{t('businessUnit.dialog.previewLoading')}</p>:<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
      <dt className="text-muted-foreground">{t('businessUnit.dialog.employees')}</dt><dd>{t('businessUnit.dialog.employeesValue',{count:employees,date:formatDmy(effectiveOn)})}</dd>
      <dt className="text-muted-foreground">{t('businessUnit.dialog.earlier')}</dt>
      <dd>{one?(one.businessUnitName?t('businessUnit.dialog.earlierValue',{unit:one.businessUnitName,date:formatDmy(dayBefore(effectiveOn))}):t('businessUnit.dialog.earlierNotSet',{date:formatDmy(dayBefore(effectiveOn))}))
       :t('businessUnit.dialog.earlierMany',{date:formatDmy(dayBefore(effectiveOn))})}</dd>
      <dt className="text-muted-foreground">{t('businessUnit.dialog.alsoFollows')}</dt><dd>{t('businessUnit.dialog.alsoFollowsValue')}</dd>
     </dl>}
     {effectiveOn<today&&<p className="mt-2 text-amber-700 dark:text-amber-400">{t('businessUnit.dialog.backdated',{date:formatDmy(effectiveOn)})}</p>}
    </section>}
    {problems.length>0&&<ul role="alert" className="list-disc space-y-0.5 pl-6 text-sm text-destructive">
     {problems.map(line=><li key={line.line}>{line.companyName??line.companyCode??'—'}: {statusText(line)}</li>)}</ul>}
    <p className="text-xs text-muted-foreground">{t('businessUnit.dialog.checkNote')}</p>
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
   </div>
   <div className="flex justify-end gap-2 border-t border-border px-6 py-4">
    <Button type="button" variant="outline" onClick={()=>onClose(false)}>{t('businessUnit.dialog.cancel')}</Button>
    <Button type="submit" disabled={!sendable}>{t('businessUnit.dialog.submit')}</Button>
   </div>
  </form>
 </dialog>;
}

function ImportDialog({onClose}:{onClose:()=>void}){
 const t=useTranslations('admin.organization'),router=useRouter(),[pending,start]=useTransition();
 const {props}=useModal(onClose);
 const [lines,setLines]=useState<PreviewLine[]|null>(null),[reason,setReason]=useState(''),[error,setError]=useState<string|null>(null);
 const ready=(lines??[]).filter(line=>line.status==='change'&&line.companyId&&line.businessUnitId&&line.effectiveOn);
 const fail=(code:string)=>setError(code in IMPORT_ERROR?t(`businessUnit.import.errors.${IMPORT_ERROR[code as keyof typeof IMPORT_ERROR]}`):t(`businessUnit.errors.${code}` as never));
 const check=(data:FormData)=>{setError(null);setLines(null);start(async()=>{const result=await previewBusinessUnitImportAction(data);if(result.ok)setLines(result.lines);else fail(result.error);});};
 const submit=()=>{setError(null);start(async()=>{
  const result=await requestBusinessUnitChangeAction({lines:ready.map(line=>({companyId:line.companyId!,businessUnitId:line.businessUnitId!,effectiveOn:line.effectiveOn!})),reason,source:'import'});
  if(result.ok){onClose();redrawPageKeepingFrame(router);return;}
  fail(result.error);
 });};
 return <dialog {...props} aria-labelledby="bu-import-title" className="m-0 h-full max-h-none w-full max-w-none overflow-auto bg-card p-0 text-foreground backdrop:bg-black/40 sm:m-auto sm:h-auto sm:max-h-[90vh] sm:max-w-4xl sm:rounded-lg">
  <div className="space-y-4 p-6">
   <div className="flex items-start justify-between gap-3">
    <h2 id="bu-import-title" className="text-lg font-semibold">{t('businessUnit.import.title')}</h2>
    <button type="button" aria-label={t('businessUnit.dialog.close')} onClick={onClose} className="text-xl leading-none text-muted-foreground hover:text-foreground">×</button>
   </div>
   <p className="text-sm text-muted-foreground">{t('businessUnit.import.help')}</p>
   <a href="/admin/organization/business-unit-template" className="inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-2">{t('businessUnit.import.template')}</a>
   <form action={check} className="flex flex-wrap items-end gap-3">
    <label className="grid gap-1 text-sm">{t('businessUnit.import.file')}
     <input type="file" name="file" required accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="text-sm"/></label>
    <Button type="submit" variant="outline" disabled={pending}>{t('businessUnit.import.check')}</Button>
   </form>
   {lines&&<>
    <div className="max-h-80 overflow-auto rounded-md border border-border">
     <table className="w-full text-sm">
      <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground"><tr>
       <th className="px-3 py-2">{t('businessUnit.import.colRow')}</th><th className="px-3 py-2">{t('businessUnit.import.colCompany')}</th>
       <th className="px-3 py-2">{t('businessUnit.import.colChange')}</th><th className="px-3 py-2">{t('businessUnit.import.colDate')}</th>
       <th className="px-3 py-2 text-right">{t('businessUnit.import.colEmployees')}</th><th className="px-3 py-2">{t('businessUnit.import.colResult')}</th></tr></thead>
      <tbody className="divide-y divide-border">{lines.map(line=><tr key={line.line}>
       <td className="px-3 py-2 tabular-nums text-muted-foreground">{line.row}</td>
       <td className="px-3 py-2">{line.companyName??line.companyCode??'—'}</td>
       <td className="px-3 py-2">{(line.beforeBusinessUnitName??t('businessUnit.notSet'))} → {line.businessUnitName??'—'}</td>
       <td className="whitespace-nowrap px-3 py-2">{line.effectiveOn?formatDmy(line.effectiveOn):'—'}</td>
       <td className="px-3 py-2 text-right tabular-nums">{line.employees??'—'}</td>
       <td className={line.status==='change'?'px-3 py-2 text-emerald-700 dark:text-emerald-400':'px-3 py-2 text-destructive'}>{t(`businessUnit.status.${STATUS_KEY[line.status]}`)}</td>
      </tr>)}</tbody>
     </table>
    </div>
    <p className="text-sm">{ready.length?t('businessUnit.import.summary',{ready:ready.length,total:lines.length}):t('businessUnit.import.nothingToSend')}</p>
    {ready.length>0&&<label className="grid gap-1 text-sm">{t('businessUnit.dialog.reason')}
     <textarea value={reason} onChange={e=>setReason(e.target.value)} required minLength={5} maxLength={2000} rows={3} className={inputCls} placeholder={t('businessUnit.dialog.reasonPlaceholder')}/></label>}
    <p className="text-xs text-muted-foreground">{t('businessUnit.dialog.checkNote')}</p>
   </>}
   {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
   <div className="flex justify-end gap-2">
    <Button type="button" variant="outline" onClick={onClose}>{t('businessUnit.dialog.cancel')}</Button>
    {lines&&ready.length>0&&<Button type="button" disabled={pending||reason.trim().length<5} onClick={submit}>{t('businessUnit.import.submit',{count:ready.length})}</Button>}
   </div>
  </div>
 </dialog>;
}
