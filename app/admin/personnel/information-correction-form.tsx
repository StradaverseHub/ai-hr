'use client';
import {DerivedOrganisationFields,useDerivedOrganisation} from '@/components/derived-organisation-fields';
import {useEffect,useState,type ReactNode} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations,useFormatter} from 'next-intl';
import {informationContextAction,previewInformationAction,saveInformationAction} from './information-correction-actions';
import {personnelWorkflowControl,personnelWorkflowInput} from '@/lib/personnel-form-contract';
import {INFORMATION_SCREEN_FIELDS,INFORMATION_FIELD_IDS,type InformationPreview,type InformationChanges} from '@/lib/information-correction';
import {Drawer} from '@/components/ui/drawer';
import {ChoiceSelect,type ChoiceSelectOption} from '@/components/ui/choice-select';
const control='w-full rounded-md border border-input bg-card px-3 py-2 text-sm';
const button='rounded-md border px-4 py-2 text-sm font-medium disabled:opacity-50 active:scale-[.98]';
type CorrectionContext = Exclude<Awaited<ReturnType<typeof informationContextAction>>, { correctionError: string }>;

function correctionValue<T extends object>(result: T | { correctionError: string }): T {
  if ('correctionError' in result && typeof result.correctionError === 'string') {
    throw new Error(result.correctionError);
  }
  return result as T;
}

export function InformationChangesTable({preview}:{preview:InformationPreview}){
 const t=useTranslations('people.informationCorrection'),all=useTranslations();
 const fieldLabel=(field:string)=>t.has(`fields.${field}`)?t(`fields.${field}`):all(field==='extendedConfirmationDate'?'people.import.movement.currentFields.extendedConfirmationDate':`people.detail.employmentInfo.${field}`);
 return <div className="overflow-x-auto rounded-md border"><table className="w-full text-left text-sm"><thead className="bg-muted/50 text-muted-foreground"><tr><th className="p-3">{t('field')}</th><th className="p-3">{t('before')}</th><th className="p-3">{t('after')}</th></tr></thead><tbody>{preview.changed.map(field=><tr key={field} className="border-t"><th className="p-3 font-normal">{fieldLabel(field)}</th><td className="p-3">{preview.beforeLabels?.[field]??'—'}</td><td className="p-3 font-semibold">{preview.afterLabels?.[field]??'—'}</td></tr>)}</tbody></table></div>;
}
/** The same audit presentation serves correction entry and read-only movement details. */
/** Board f3d30999 — a deleted correction stays listed, marked with who deleted it, when and why; `actions` carries the
 *  Edit and Delete of each correction the page allows (keyed by event id). */
export function InformationCorrectionAudit({history,actions,labels}:{history:CorrectionContext['history'];actions?:Record<string,ReactNode>;labels?:{deleted:string}}){
 const t=useTranslations('people.informationCorrection'),format=useFormatter();
 const when=(at:string|Date)=>format.dateTime(new Date(at),{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuala_Lumpur'});
 return <details id="information-correction-history" className="rounded-lg border p-3"><summary className="cursor-pointer text-sm font-medium">{t('history')}</summary>{history.length?history.map(event=>{const p=event.payload as {beforeLabels:InformationPreview['beforeLabels'];afterLabels:InformationPreview['afterLabels'];fields:InformationPreview['changed'];reason:string;method:string;filename?:string;batchId?:string;effectiveOn:string;employeeCode?:string;employeeName?:string;closedPayrollPeriods?:string[]};return <article className="space-y-2 border-t py-3 text-sm" key={event.id} data-correction-deleted={event.withdrawn?'1':undefined}><p>{when(event.at)} · {event.actorName??event.actorId} · {p.method}</p>{event.withdrawn&&<p className="text-xs text-destructive"><span className="mr-2 rounded border border-red-300 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide">{labels?.deleted??t('deletedBadge')}</span>{t('deletedBy',{name:event.withdrawn.actorName??'—',date:when(event.withdrawn.at),reason:event.withdrawn.reason??'—'})}</p>}{actions?.[event.id]}{p.employeeCode&&<p>{p.employeeCode}{p.employeeName?' · '+p.employeeName:''}</p>}<p data-correction-reason="">{t('reason')}: {p.reason}</p>{p.effectiveOn&&<p>{t('effectiveDate')}: <span className="tabular-nums">{p.effectiveOn}</span></p>}{!!p.closedPayrollPeriods?.length&&<p className="text-xs text-muted-foreground">{t('historyClosedPayroll',{periods:p.closedPayrollPeriods.join(', ')})}</p>}{p.filename&&<p>{p.filename} · {p.batchId}</p>}<InformationChangesTable preview={{effectiveOn:p.effectiveOn,changed:p.fields,beforeLabels:p.beforeLabels,afterLabels:p.afterLabels} as InformationPreview}/></article>;}):<p className="pt-3 text-sm text-muted-foreground">{t('noHistory')}</p>}</details>;
}
/** Board 4604dccc — the dated records in Effective Date order and what this correction does to each (the approved sketch). */
export function InformationTimeline({preview}:{preview:InformationPreview}){
 const t=useTranslations('people.informationCorrection');
 const kind=(record:NonNullable<InformationPreview['timeline']>[number])=>['hired','thisCorrection','informationCorrection','record'].includes(record.kind)?t(`timeline.kinds.${record.kind as 'hired'|'thisCorrection'|'informationCorrection'|'record'}`):record.label??record.kind;
 const tone={corrected:'border-amber-300 bg-amber-50 text-amber-950 dark:bg-amber-950 dark:text-amber-100',unchanged:'border-border text-muted-foreground',conflict:'border-destructive/40 bg-destructive/10 text-destructive'} as const;
 if(!preview.timeline?.length)return null;
 return <section aria-label={t('timeline.title')} className="space-y-2"><h3 className="text-sm font-semibold">{t('timeline.title')}</h3><p className="text-sm text-muted-foreground">{t('timeline.intro',{date:preview.effectiveOn})}</p>
  <div className="overflow-x-auto rounded-md border"><table className="w-full text-left text-sm"><thead className="bg-muted/50 text-muted-foreground"><tr><th className="p-3">{t('timeline.date')}</th><th className="p-3">{t('timeline.record')}</th><th className="p-3">{t('timeline.company')}</th><th className="p-3">{t('timeline.status')}</th></tr></thead>
  <tbody>{preview.timeline.map((record,index)=><tr key={record.date+record.kind+index} className="border-t" data-timeline-status={record.status}><td className="p-3 font-medium tabular-nums">{record.date}</td><td className="p-3">{kind(record)}</td><td className="p-3">{record.company??'—'}</td><td className="p-3"><span className={'inline-flex rounded-full border px-2 py-0.5 text-xs '+tone[record.status]}>{t(`timeline.statuses.${record.status}`)}</span></td></tr>)}</tbody></table></div></section>;
}
/** Board 4604dccc r4 — the earlier corrections this one replaces from its Effective Date. Information only: they stay
 * in the correction history and nothing blocks the save. */
export function InformationReplacedCorrections({preview}:{preview:InformationPreview}){
 const t=useTranslations('people.informationCorrection'),format=useFormatter();
 if(!preview.replacedCorrections?.length)return null;
 return <section aria-label={t('replaced.title')} className="space-y-1 rounded-lg border p-3 text-sm"><p className="font-semibold">{t('replaced.title')}</p><p className="text-muted-foreground">{t('replaced.intro',{date:preview.effectiveOn})}</p><ul className="list-disc space-y-1 pl-5">{preview.replacedCorrections.map(c=><li key={c.sequence} data-replaced-correction={c.effectiveOn}>{t('replaced.item',{date:c.effectiveOn,fields:c.fields.map(f=>t(`fields.${f}`)).join(', '),saved:format.dateTime(new Date(c.savedAt),{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuala_Lumpur'}),actor:c.actor??'—'})}</li>)}</ul></section>;
}
/** Board 4604dccc — later movements whose recorded "from" values this correction contradicts. Nothing is saved. */
export function InformationConflicts({preview}:{preview:InformationPreview}){
 const t=useTranslations('people.informationCorrection');
 if(!preview.conflicts?.length)return null;
 return <div role="alert" className="space-y-1 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"><p className="font-semibold">{t('conflictTitle')}</p><ul className="list-disc space-y-1 pl-5">{preview.conflicts.map(c=><li key={c.movementId+c.field}>{t('conflict',{record:c.label??c.kind,date:c.date,field:t(`fields.${c.field}`),id:c.movementId})}</li>)}</ul></div>;
}
const ORGANISATION_KIND:Record<string,'business_unit'|'department'|'position'|undefined>={businessUnitId:'business_unit',departmentId:'department',positionId:'position'};
/** Board f3d30999 — `editsEventId`: Edit on an Information corrected line. The form opens on that correction's Effective
 *  Date (which an edit keeps) with the record as that correction left it, and the save names the edited correction. */
function InformationForm({employmentId,onPendingChange,returnHref,initialEffectiveOn,editsEventId}:{employmentId:string;onPendingChange:(pending:boolean)=>void;returnHref?:string;initialEffectiveOn?:string;editsEventId?:string}){
 const t=useTranslations('people.informationCorrection'),router=useRouter();
 const [context,setContext]=useState<CorrectionContext|null>(null),[changes,setChanges]=useState<InformationChanges>({}),[reason,setReason]=useState(''),[review,setReview]=useState<InformationPreview|null>(null),[pending,setPending]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(false),[effectiveOn,setEffectiveOn]=useState(initialEffectiveOn??''),[acknowledged,setAcknowledged]=useState(false);
 useEffect(()=>{onPendingChange(pending);return()=>onPendingChange(false);},[pending,onPendingChange]);
 // Board eb01800b — opened from a record's line, the form starts on that record's Effective Date (still editable).
 useEffect(()=>{let active=true;informationContextAction(employmentId,initialEffectiveOn).then(data=>{if(active)setContext(correctionValue<CorrectionContext>(data));}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[employmentId,initialEffectiveOn]);
 // Board 4604dccc r2 — the earliest Effective Date follows the Group Join Date entered in this form, so the
 // three dates can move earlier together in one save. The server check (the corrected Group Join Date) stays the authority.
 const enteredStart=typeof changes.hiredOn==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(changes.hiredOn)?changes.hiredOn:'';
 const today=context?.preview.today??'',earliest=enteredStart||(context?.preview.earliestEffectiveOn??''),chosen=effectiveOn||context?.preview.effectiveOn||today;
 // Board 4604dccc — the fields show the record on the chosen Effective Date, so a correction compares with that record.
 async function chooseDate(date:string){setSaved(false);setEffectiveOn(date);if(!date)return;try{setContext(correctionValue<CorrectionContext>(await informationContextAction(employmentId,date)));setError('');}catch(e){setError(e instanceof Error?e.message:String(e));}}
 const derivedOrganisation=useDerivedOrganisation({companyId:changes.companyId??context?.preview.before.companyId??undefined,asOf:chosen||undefined});
 // Board 4604dccc r3 — Business Unit, Department and Position on the screen: the options usable by the company in the form.
 const organisationOptions=(field:string)=>{const kind=ORGANISATION_KIND[field],companyId=changes.companyId??context?.preview.before.companyId;return (context?.options.organisation??[]).filter(o=>o.kind===kind&&o.companyId===companyId);};
 // 2260a06b — an end date typed for a type the employee no longer has is not sent.
 const applicable=(all:InformationChanges):InformationChanges=>{const type=all.employmentType??context?.preview.before.employmentType;const next={...all};if(type!=='contract')delete next.contractEndDate;if(type!=='intern')delete next.internshipEndDate;return next;};
 async function submit(){setPending(true);setError('');setAcknowledged(false);try{const result=await previewInformationAction({employmentId,changes:applicable(changes),reason,effectiveOn:chosen,...(editsEventId?{editsEventId}:{})});setReview(correctionValue<InformationPreview>(result));}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setPending(false);}}
 async function confirm(){if(!review)return;setPending(true);setError('');try{correctionValue(await saveInformationAction({employmentId,changes:applicable(changes),reason,fingerprint:review.fingerprint,effectiveOn:review.effectiveOn,acknowledgeClosedPayroll:acknowledged,...(editsEventId?{editsEventId}:{})}));setSaved(true);if(returnHref){document.querySelector('[data-personnel-movement-page]')?.dispatchEvent(new Event('personnel-movement-saved'));router.push(returnHref);router.refresh();return;}setReview(null);setChanges({});setReason('');setEffectiveOn('');setAcknowledged(false);setContext(correctionValue<CorrectionContext>(await informationContextAction(employmentId)));router.refresh();}catch(e){setError(e instanceof Error?e.message:String(e));setReview(null);}finally{setPending(false);}}
 // 9d152a92 — one field's rows, in the order the native select always had: the disabled "—" row, the stored value no
 // longer offered (labelled as stored), then the offered choices. The first two are not choices, so only the offered
 // ones count toward the 5-choice rule. The organisation lists are keyed by company so a company change decides again.
 const informationChoices=(field:(typeof INFORMATION_SCREEN_FIELDS)[number],value:string):ChoiceSelectOption[]=>{
  if(!context)return [];
  const offered:ChoiceSelectOption[]=field==='companyId'?context.options.companies.map(c=>({value:c.id,label:`${c.code} · ${c.name}`})):field==='gradeId'?context.options.grades.map(g=>({value:g.id,label:`${g.code} · ${g.name}`})):ORGANISATION_KIND[field]?organisationOptions(field).map(o=>({value:o.id,label:`${o.code} · ${o.name}`})):context.options.employmentTypes.map(type=>({value:type,label:type}));
  const stored=field==='gradeId'&&value&&!context.options.grades.some(g=>g.id===value)||!!ORGANISATION_KIND[field]&&value&&!organisationOptions(field).some(o=>o.id===value);
  return [{value:'',label:'—',disabled:true,uncounted:true},...(stored?[{value,label:context.preview.beforeLabels[field]??'',uncounted:true}]:[]),...offered];
 };
 const blocked=!!review?.conflicts?.length||(!!review?.closedPayrollPeriods?.length&&!acknowledged);
 return <section className="space-y-4 p-4" aria-label={t('title')}>
  <p className="rounded-lg bg-muted p-3 text-sm">{t('protection')}</p>
  <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">{t('warning')}</p>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{saved&&<p role="status" className="text-sm text-green-700 dark:text-green-300">{t('saved')}</p>}
  {!context&&!error&&<p role="status">{t('loading')}</p>}
  {context&&(review?<><p className="text-sm font-medium">{t('effectiveDate')}: <span className="tabular-nums">{review.effectiveOn}</span></p><InformationChangesTable preview={review}/>{!!review.warnings?.length&&<ul className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">{review.warnings.map(w=><li key={w.code}>{w.code==='companyFrom'?(w.to?t('warnings.companyFromUntil',{date:w.date,to:w.to}):t('warnings.companyFrom',{date:w.date})):w.code==='salaryStartKept'?t('warnings.salaryStartKept',{date:w.date}):t('warnings.historyStartAligned',{date:w.date,from:w.from??''})}</li>)}</ul>}<InformationTimeline preview={review}/><InformationReplacedCorrections preview={review}/><InformationConflicts preview={review}/>
   {!!review.closedPayrollPeriods?.length&&<div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100"><p>{t('closedPayroll',{periods:review.closedPayrollPeriods.join(', ')})}</p><label className="flex items-start gap-2"><input name="informationCorrectionClosedPayroll" className="mt-1" type="checkbox" checked={acknowledged} disabled={pending} onChange={e=>setAcknowledged(e.target.checked)}/><span>{t('closedPayrollAcknowledge')}</span></label></div>}
   <p className="text-sm">{t('reason')}: {review.reason}</p>{!review.changed.length&&!review.alignStart&&<p role="status">{t('effectiveDateOnly',{date:review.before.hiredOn??''})}</p>}<div className="flex justify-end gap-2"><button aria-busy={pending} className={button} disabled={pending} onClick={()=>setReview(null)}>{t('back')}</button><button aria-busy={pending} className={button+' bg-primary text-primary-foreground'} disabled={pending||blocked||(!review.changed.length&&!review.alignStart)} onClick={confirm}>{pending?t('saving'):t('confirm')}</button></div></>:<form onSubmit={e=>{e.preventDefault();void submit();}} className="space-y-4">
   <fieldset disabled={pending} className="grid gap-4 rounded-lg border p-3 sm:grid-cols-2"><legend className="px-1 text-sm font-semibold">{t('effectiveTitle')}</legend><label htmlFor="information-effectiveOn" className="space-y-1 text-sm"><span className="block font-medium">{t('effectiveDate')}</span><input id="information-effectiveOn" name="informationCorrectionEffectiveOn" type="date" required readOnly={!!editsEventId} aria-readonly={!!editsEventId||undefined} className={control} value={chosen} min={earliest||undefined} max={today||undefined} onChange={e=>{if(!editsEventId)void chooseDate(e.target.value);}}/><span className="block text-xs text-muted-foreground">{editsEventId?t('editKeepsEffectiveDate'):t('effectiveDateHint',{start:earliest,today})}</span>{enteredStart&&enteredStart!==context.preview.earliestEffectiveOn&&<span role="status" className="block text-xs text-muted-foreground">{t('effectiveDateFollowsJoin',{start:enteredStart})}</span>}</label><p className="self-end text-xs text-muted-foreground">{t('effectiveDateJoin',{start:earliest})}</p></fieldset>
   <fieldset disabled={pending} className="grid gap-4 sm:grid-cols-2">{INFORMATION_SCREEN_FIELDS.map(field=>{const type=changes.employmentType??context.preview.before.employmentType;if(field==='contractEndDate'&&type!=='contract'||field==='internshipEndDate'&&type!=='intern')return null;const value=changes[field]??context.preview.before[field]??'',id='information-'+field;return <label htmlFor={id} key={field} className="space-y-1 text-sm"><span className="block font-medium">{t(`fields.${field}`)}</span>{field==='hiredOn'||field==='joinDate'||field==='contractEndDate'||field==='internshipEndDate'?<input {...personnelWorkflowInput(INFORMATION_FIELD_IDS[field],'informationCorrection')} id={id} value={value} className={control} onChange={e=>{setSaved(false);setChanges(v=>({...v,[field]:e.target.value}));}}/>:<ChoiceSelect {...personnelWorkflowControl(INFORMATION_FIELD_IDS[field],'informationCorrection')} key={ORGANISATION_KIND[field]?`${field}:${changes.companyId??context.preview.before.companyId??''}`:field} id={id} className={control} value={value} onChange={next=>{setSaved(false);setChanges(v=>({...v,[field]:next}));}} options={informationChoices(field,value)}/>}</label>;})}</fieldset><label className="block space-y-1 text-sm"><span className="block font-medium">{t('reason')}</span><textarea name="informationCorrectionReason" className={control} value={reason} required minLength={3} maxLength={1000} disabled={pending} onChange={e=>setReason(e.target.value)}/></label><div className="flex justify-end"><button aria-busy={pending} className={button+' bg-primary text-primary-foreground'} disabled={pending||reason.trim().length<3} type="submit">{pending?t('loading'):t('review')}</button></div></form>)}
  {context&&<DerivedOrganisationFields state={derivedOrganisation}/>}
  {context&&<InformationCorrectionAudit history={context.history}/>}
 </section>;
}
/** Board eb01800b — Correct on an Employment History record line: the same Information-Only Correction (same server
 *  actions, same maintain authority in core/information-correction.ts), opened on that record's Effective Date. */
export function InformationCorrectionDrawer({employmentId,effectiveOn,label,editsEventId,initialOpen=false}:{employmentId:string;effectiveOn:string;label:string;editsEventId?:string;initialOpen?:boolean}){
 // Board 87938611 — `initialOpen`: a refusal linked straight to this correction's Edit.
 const t=useTranslations('people.informationCorrection'),[open,setOpen]=useState(initialOpen),[busy,setBusy]=useState(false);
 return <><button type="button" data-record-correct={effectiveOn} {...(editsEventId?{'data-record-edit':editsEventId}:{})} className="text-primary hover:underline" onClick={()=>setOpen(true)}>{label}</button>
  <Drawer open={open} onOpenChange={next=>{if(!busy)setOpen(next);}} title={t('title')}>{open&&<InformationForm employmentId={employmentId} onPendingChange={setBusy} initialEffectiveOn={effectiveOn} editsEventId={editsEventId}/>}</Drawer></>;
}
/** Explicit mode selection keeps the existing operational correction form intact. */
export function HireCorrectionModes({employmentId,children,returnHref}:{employmentId:string;children:ReactNode;returnHref?:string}){
 const t=useTranslations('people.informationCorrection'),[mode,setMode]=useState<'existing'|'information'>('existing'),[busy,setBusy]=useState(false);
 useEffect(()=>{if(window.location.hash==='#information-correction-history')setMode('information');},[]);
 return <><fieldset disabled={busy} className="flex flex-wrap gap-4 border-b p-4 text-sm"><legend className="sr-only">{t('mode')}</legend><label className="flex items-center gap-2"><input type="radio" name="correction-mode" checked={mode==='existing'} onChange={()=>setMode('existing')}/>{t('existing')}</label><label className="flex items-center gap-2"><input type="radio" name="correction-mode" checked={mode==='information'} onChange={()=>setMode('information')}/>{t('title')}</label></fieldset>{mode==='existing'?children:<InformationForm employmentId={employmentId} onPendingChange={setBusy} returnHref={returnHref}/>}</>;
}
