'use client';
import type {PersonnelPrivateCriteria} from '@/lib/personnel-list-controls';
import {PrivateCriteriaFields} from './private-filter-fields';
import {useEffect,useRef,useState} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {useTranslations} from 'next-intl';
import type {FilterField,FilterPanelLabels} from '@/components/filter-panel';
import { PersonnelFilterFeedback, usePersonnelAutoFilter } from './auto-filter';
import type {PersonnelCompanyChoice} from '@/core/read';
import {ChoiceSelect} from '@/components/ui/choice-select';
type Values=Record<string,string|string[]|undefined>;
const array=(value:Values[string])=>value===undefined?[]:Array.isArray(value)?value:value.split(',');
export function PersonnelOrganisationFilters({fields,values,companies,labels,companySearchLabel,dataTour,canInspectDuplicates=true,duplicateHint,pageSize,employmentFields=[],columnFields=[],privateCriteria={term:'',filters:[]}}:{privateCriteria?:PersonnelPrivateCriteria;columnFields?:{key:string;label:string;type:string}[];employmentFields?:{key:string;label:string;type:string}[];fields:FilterField[];values:Values;companies:PersonnelCompanyChoice[];labels:FilterPanelLabels;companySearchLabel:string;dataTour?:string;canInspectDuplicates?:boolean;duplicateHint?:string;pageSize?:string}){
 const common=useTranslations('common'),controls=useTranslations('people.list.controls');
 const [open,setOpen]=useState(false),[search,setSearch]=useState('');
 const [selected,setSelected]=useState(new Set([...array(values.companies),...array(values.company)]));
 const form = useRef<HTMLFormElement>(null);
 const filters = usePersonnelAutoFilter('personnel-organisation-filter');
 const selectedKey = [...array(values.companies), ...array(values.company)].join(',');
 useEffect(() => setSelected(new Set(selectedKey.split(',').filter(Boolean))), [selectedKey]);
 const companyNameCounts = new Map<string, number>();
 for (const company of companies) companyNameCounts.set(company.name, (companyNameCounts.get(company.name) ?? 0) + 1);
 const visibleFields=['term',...columnFields.map(field=>field.key),...employmentFields.map(field=>'employment.'+field.key)];
 // 9d152a92 — a searchable ChoiceSelect announces a pick through onChange, not a DOM change event the form's own
 // onChange would see, so a pick schedules the filter itself. On a plain select the form schedules it too; the
 // second request replaces the first before it is sent.
 const picked = () => { if (form.current) filters.schedule?.(form.current); };
 function toggle(ids: string[], checked: boolean) {
  setSelected(previous => {
   const next = new Set(previous);
   for (const id of ids) checked ? next.add(id) : next.delete(id);
   return next;
  });
  if (form.current) filters.schedule?.(form.current);
 }
 return <Dialog.Root open={open} onOpenChange={setOpen}><Dialog.Trigger asChild><button type="button" data-tour={dataTour} className="inline-flex h-9 items-center justify-center rounded-lg border border-border px-3 text-sm font-medium pointer-coarse:min-h-11">{labels.filter}</button></Dialog.Trigger><Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-50 bg-black/50"/><Dialog.Content aria-describedby={undefined} className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-lg"><div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3"><Dialog.Title className="text-base font-semibold">{labels.filter}</Dialog.Title><Dialog.Close className="min-h-11 rounded-md border border-border px-3 text-sm">{common('close')}</Dialog.Close></div><form ref={form} id="personnel-organisation-filter" method="post" action="/admin/personnel/search"
  className="min-h-0 space-y-4 overflow-y-auto p-4" onChange={filters.change} onCompositionEnd={filters.change} onSubmit={filters.submit}>
  <PersonnelFilterFeedback formId="personnel-organisation-filter"/>
  {pageSize && <input type="hidden" name="size" value={pageSize}/>}
  <PrivateCriteriaFields criteria={privateCriteria} exclude={visibleFields}/>
  {!canInspectDuplicates&&array(values.quality).includes('suspected_duplicate')&&<input type="hidden" name="quality" value="suspected_duplicate"/>}
  {values.status&&<input type="hidden" name="status" value={String(values.status)}/>}
  {['sort','direction'].map(key=>values[key]?<input key={key} type="hidden" name={key} value={String(values[key])}/>:null)}
  <fieldset className="space-y-2"><legend className="text-sm font-medium">{fields.find(field=>field.name==='companies')?.label}</legend><input type="search" aria-label={companySearchLabel} placeholder={companySearchLabel} value={search} onChange={event=>setSearch(event.target.value)} className="w-full rounded-md border border-border bg-background p-2"/>
   <button type="button" className="text-xs underline" onClick={()=>toggle(companies.map(company=>company.id),true)}>{labels.selectAll}</button>
   <div className="max-h-64 space-y-1 overflow-y-auto">{companies.filter(company=>company.name.toLocaleLowerCase().includes(search.toLocaleLowerCase())).map(company=><label key={company.id} className="flex min-h-9 items-center gap-2 py-1 text-sm pointer-coarse:min-h-11"><input type="checkbox" value={company.id} checked={selected.has(company.id)} onChange={event=>toggle([company.id],event.target.checked)}/><span className="min-w-0 break-words">{company.name}{(companyNameCounts.get(company.name) ?? 0)>1?' · '+company.id.slice(0,8):''}</span></label>)}</div>
   {[...selected].map(id=><input key={id} type="hidden" name="companies" value={id}/>)}
  </fieldset>
  <div className="grid gap-4 sm:grid-cols-2">{fields.filter(field=>!['companies','company','search','q','status'].includes(field.name)).map(field=><fieldset key={field.name} className="min-w-0 space-y-1"><legend className="text-xs font-medium">{field.label}</legend>{field.kind==='multi'?<details className="rounded-md border border-border p-2"><summary className="cursor-pointer text-sm">{field.label}{array(values[field.name]).length?' ('+array(values[field.name]).length+')':''}</summary><div className="max-h-40 overflow-y-auto">{field.options.filter(option=>field.name!=='quality'||option.value!=='suspected_duplicate'||canInspectDuplicates).map(option=><label key={option.value} className="flex min-h-9 items-start gap-2 py-1 text-sm"><input type="checkbox" name={field.name} value={option.value} defaultChecked={array(values[field.name]).includes(option.value)}/><span className="min-w-0 break-words">{option.label}</span></label>)}</div></details>:field.kind==='select'?<ChoiceSelect name={field.name} aria-label={field.ariaLabel} defaultValue={String(values[field.name]??'')} className="min-h-10 w-full rounded-md border border-border bg-background px-2" blank={field.allLabel} options={field.options.map(option=>({value:option.value,label:option.label}))} onChange={picked}/>:<input type={field.kind==='date'?'date':'text'} name={field.name} aria-label={field.ariaLabel} defaultValue={String(values[field.name]??'')} className="min-h-10 w-full rounded-md border border-border bg-background px-2"/>}{field.name==='quality'&&duplicateHint&&<p className="text-xs text-muted-foreground">{duplicateHint}</p>}</fieldset>)}</div>
  <fieldset className="space-y-3 border-t border-border pt-4"><legend className="text-sm font-medium">{controls('employmentFields')}</legend><p className="text-xs text-muted-foreground">{controls('privateHint')}</p><label className="block text-xs">{controls('employeeDetails')}<input name="term" defaultValue={privateCriteria.term} type="text" maxLength={200} autoComplete="off" className="mt-1 min-h-10 w-full rounded-md border border-input bg-background px-2"/></label><div className="grid gap-4 sm:grid-cols-2">{[...columnFields.map(field=>({...field,key:field.key})),...employmentFields.map(field=>({...field,key:'employment.'+field.key}))].map(field=><fieldset key={field.key} className="space-y-1"><legend className="text-xs font-medium">{field.label}</legend><ChoiceSelect name={'operator.'+field.key} aria-label={controls('operation',{name:field.label})} defaultValue={privateCriteria.filters.find(filter=>filter.field===field.key)?.operator??(['number','date'].includes(field.type)?'equals':'contains')} className="min-h-9 w-full rounded-md border border-input bg-background px-2 text-xs" onChange={picked} options={[
   // 9d152a92 — text fields offer 4 operations (a plain select); number and date fields 5 (a search box). The
   // disabled "contains" kept on number and date fields is shown, as before, and is not a choice.
   {value:'contains',label:controls('contains'),disabled:['number','date'].includes(field.type),uncounted:['number','date'].includes(field.type)},
   {value:'equals',label:controls('equals')},
   ...(['number','date'].includes(field.type)?[{value:'from',label:controls('from')},{value:'to',label:controls('to')}]:[]),
   {value:'blank',label:controls('blank')},
   {value:'notBlank',label:controls('notBlank')},
  ]}/><input name={'field.'+field.key} defaultValue={privateCriteria.filters.find(filter=>filter.field===field.key)?.value??''} aria-label={field.label} type={field.type==='date'?'date':field.type==='number'?'number':'text'} step={field.type==='number'?'any':undefined} maxLength={200} autoComplete="off" className="min-h-10 w-full rounded-md border border-input bg-background px-2"/></fieldset>)}</div><p className="text-xs text-muted-foreground">{controls('currentFieldsHint')}</p></fieldset>
  <div className="flex flex-wrap items-center gap-3"><a href="/admin/personnel" className="text-sm underline">{labels.clearAll}</a></div>
 </form></Dialog.Content></Dialog.Portal></Dialog.Root>;
}
export function PersonnelPrivateSearch({parameters,labels,active}:{parameters:readonly (readonly [string,string])[];labels:{label:string;placeholder:string;submit:string;privateHint:string;active:string;clear:string;share:string};active:boolean}){
 const share=new URLSearchParams(parameters.filter(([key])=>!['q','search','page'].includes(key)).map(([key,value]):[string,string]=>[key,value])).toString();
 return <div className="w-full space-y-2"><form method="post" action="/admin/personnel/search" className="flex flex-wrap gap-2">{parameters.filter(([key])=>!['q','search','page'].includes(key)).map(([key,value])=><input key={key} type="hidden" name={key} value={value}/>)}<label className="min-w-48 flex-1"><span className="sr-only">{labels.label}</span><input type="search" name="term" aria-label={labels.label} placeholder={labels.placeholder} maxLength={200} autoComplete="off" className="min-h-11 w-full rounded-md border border-border bg-background px-3" required/></label><button className="rounded-md bg-primary px-4 py-2 text-primary-foreground">{labels.submit}</button></form><p className="text-xs text-muted-foreground">{labels.privateHint} <a className="underline" href={'/admin/personnel'+(share?'?'+share:'')}>{labels.share}</a></p>{active&&<p className="text-sm">{labels.active} <a href={'/admin/personnel'+(share?'?'+share:'')} className="underline">{labels.clear}</a></p>}</div>;
}
