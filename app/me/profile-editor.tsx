'use client';
import { ActionButton } from '@/components/ui/action-button';
import {PROFILE_ATTACHMENT_MAX_BYTES,PROFILE_ATTACHMENT_MAX_FILES} from '@/lib/profile-attachment';
import {useEffect,useRef,useState,type MouseEvent as ReactMouseEvent,type ReactNode} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {ClientTabs,type PersonnelTabKey} from '@/components/personnel-tabs';
import {Button,Card,inputCls} from '@/components/ui';
import {cn} from '@/lib/utils';
import {essVisibleFields} from '@/lib/personnel-ess-contract';
import {maskedEdit,sameEssValue} from '@/lib/ess-field-edit';
import {personnelFieldLabel} from '@/lib/personnel-field-label';
import {personnelFieldChoices} from '@/lib/personnel-import-contract';
import {ESS_PROFILE_TABS,PERSONNEL_ESS_SECTION_LABEL_KEYS as sectionKeys,type EssScalar,type EssRegisterChange,type EssProfileProposal} from '@/lib/personnel-ess-model';
import {clientPackFor} from '@/localization/registry.client';
import {ENTITLEMENT_STATUS_LABEL_KEY,type EntitlementStatus} from '@/lib/entitlement-status';
import {movementKindLabel} from '@/lib/movement-kind-label';
import {dependentFieldApplies} from '@/lib/dependent-vocabulary';
import {customHolderFieldApplies} from '@/lib/custom-holder';
import {formatDmy} from '@/lib/date-display';
import type {EssWorkspace,EssRecord} from '@/core/profile-edit';
import type {ProfileEditSeed} from '@/core/own-profile-edit-seed';
import type {EssReadRecord,readOwnProfileFacts} from '@/core/profile-view';
import type {ProfileProposalLine} from '@/lib/profile-proposal-display';
import {saveMyProfileEditAction,readMyProfileMovementAction} from './profile-edit-actions';
import {FIELD_BLANK,FIELD_GRID,FIELD_LABEL,FIELD_VALUE} from './field-look';
const rowIdentity=(row:EssRecord|NewRecord)=>row.id??('clientId' in row?row.clientId:'');
const keys:PersonnelTabKey[]=['profile','family','job','careerMovement','attendance','bankStatutory','payroll','leave','documents','qualification','others'];
type History={id:string;status:string;createdAt:string;decisionReason:string|null;lines:ProfileProposalLine[]};
type NewRecord={kind:EssRegisterChange['kind'];id:null;clientId:string;values:Record<string,EssScalar>;baselines:Record<string,string>;primary:false};
/** AI v2 slice 3 follow-up: a change prepared in chat opens the form editing, filled from the server-validated seed
 * (core/own-profile-edit-seed.ts). Seeds only: every control stays live and Save goes through the owner as usual. */
const seededChanges=(seed:ProfileEditSeed|undefined):Record<string,EssScalar>=>!seed?{}:{...seed.fields,...Object.fromEntries(seed.registers.flatMap(row=>Object.entries(row.values).map(([fieldId,value])=>[`${row.kind}:${row.clientId}:${fieldId}`,value])))};
/** Words that come and go while the form is filled in, on a place that is always theirs, so that nothing on the page moves when
 * they do (board 07c1e459). `room` is the text the place is kept for; it is drawn unseen and is not part of the page's text. */
function HeldText({room,text,live=false}:{room:string;text:string|null;live?:boolean}){
 return <span data-held-text={room} className="grid before:invisible before:content-[attr(data-held-text)] before:[grid-area:1/1]"><span role={live?'status':undefined} className="[grid-area:1/1]">{text}</span></span>;
}
const seededRows=(seed:ProfileEditSeed|undefined):NewRecord[]=>(seed?.registers??[]).filter(row=>row.id===null).map(row=>({kind:row.kind,id:null,clientId:row.clientId,values:{},baselines:{},primary:false}));
export function ProfileEditor({workspace,facts,extraPanels,history,hiddenTabs=[],defaultTab='profile',seed}:{workspace:EssWorkspace;facts:Awaited<ReturnType<typeof readOwnProfileFacts>>;extraPanels:Partial<Record<PersonnelTabKey,ReactNode>>;history:History[];hiddenTabs?:readonly string[];defaultTab?:PersonnelTabKey;seed?:ProfileEditSeed}){
 const t=useTranslations('essProfile'),labels=useTranslations(),router=useRouter();
 const [editing,setEditing]=useState(Boolean(seed)),[busy,setBusy]=useState(false),[changes,setChanges]=useState<Record<string,EssScalar>>(()=>seededChanges(seed)),[newRows,setNewRows]=useState<NewRecord[]>(()=>seededRows(seed)),[error,setError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null);
 const [withheld,setWithheld]=useState<readonly string[]>(seed?.withheld??[]);
 const [comparisons,setComparisons]=useState<Record<string,EssReadRecord[]>>({}),[historyBusy,setHistoryBusy]=useState<string|null>(null);
 const [outcome,setOutcome]=useState<{saved:string[];waiting:string[]}|null>(null);
 const [supportingFiles,setSupportingFiles]=useState<File[]>([]);
 const pending=useRef(false),requestButton=useRef<HTMLButtonElement>(null),cancelButton=useRef<HTMLButtonElement>(null);
 const editable=new Set(workspace.editable),primaryEditable=new Set(workspace.legacyPrimaryEditable);
 const fields=essVisibleFields().filter(field=>!workspace.visible||workspace.visible.includes(field.id)),values={...facts.values,...workspace.values},dirty=Object.keys(changes).length>0||newRows.length>0;
 const translate=(key:string,fallback:string)=>labels.has(key)?labels(key):fallback;
 const serviceText=(value:{years:number;months:number;days:number}|null)=>!value?null:[...(value.years>0?[labels('people.detail.employmentInfo.yearsUnit',{count:value.years})]:[]),...(value.years>0||value.months>0?[labels('people.detail.employmentInfo.monthsUnit',{count:value.months})]:[]),labels('people.detail.employmentInfo.daysUnit',{count:value.days})].join(' ');
 for(const field of fields.filter(field=>field.owner==='employment')){if(['groupService','yearOfService'].includes(field.ownerField))values[field.id]=serviceText(facts.service.group);if(field.ownerField==='companyService')values[field.id]=serviceText(facts.service.company);}
 const fieldLabel=(id:string)=>{const field=fields.find(field=>field.id===id);return field?personnelFieldLabel(field,translate):t('unavailable');};
 const permitted=(id:string,row?:EssRecord|NewRecord)=>!workspace.fieldReadOnlyReasons?.[id]&&(editable.has(id)||Boolean(row?.primary&&primaryEditable.has(id)))&&Boolean(workspace.statutoryAvailable||!fields.find(field=>field.id===id)?.ess.binding||['person','compliance','dependent','qualification','emergency'].includes(fields.find(field=>field.id===id)!.ess.binding!.owner));
 const canEdit=(id:string,row?:EssRecord|NewRecord)=>editing&&permitted(id,row);
 useEffect(()=>{
  if(!editing||!dirty)return;
  const before=(event:BeforeUnloadEvent)=>{event.preventDefault();};
  const leave=(event:MouseEvent)=>{const target=event.target instanceof Element?event.target.closest('a[href]'):null;if(!target||target.hasAttribute('download')||target.hasAttribute('data-unsaved-guard-ignore'))return;const href=target.getAttribute('href');if(!href||href.startsWith('#'))return;if(!window.confirm(t('leaveUnsaved'))){event.preventDefault();event.stopImmediatePropagation();}};
  const submit=(event:SubmitEvent)=>{if(!window.confirm(t('leaveUnsaved'))){event.preventDefault();event.stopImmediatePropagation();}};
  window.addEventListener('beforeunload',before);document.addEventListener('click',leave,true);document.addEventListener('submit',submit,true);
  return()=>{window.removeEventListener('beforeunload',before);document.removeEventListener('click',leave,true);document.removeEventListener('submit',submit,true);};
 },[editing,dirty,t]);
 function cancel(){if(pending.current)return;setChanges({});setNewRows([]);setSupportingFiles([]);setEditing(false);setError(null);setWithheld([]);requestAnimationFrame(()=>requestButton.current?.focus());}
 /** Putting back what is recorded is no change any more, so its mark goes too. */
 function update(field:typeof fields[number],key:string,value:EssScalar,original:EssScalar|undefined){setChanges(previous=>{const next={...previous};if(sameEssValue(field,value,original))delete next[key];else next[key]=value;return next;});}
 async function save(){
  if(pending.current)return;
  const proposal:EssProfileProposal={v:2,fields:[],registers:[]};
  for(const field of fields){if(Object.hasOwn(changes,field.id))proposal.fields.push({fieldId:field.id,before:workspace.baselines[field.id]??null,value:changes[field.id]});}
  for(const row of [...workspace.registers,...newRows]){
   const identity=rowIdentity(row);const selected=fields.flatMap(field=>{const key=`${row.kind}:${identity}:${field.id}`;return Object.hasOwn(changes,key)?[{fieldId:field.id,before:row.baselines[field.id]??null,value:changes[key]}]:[];});
   if(selected.length)proposal.registers.push({kind:row.kind,id:row.id,clientId:rowIdentity(row),fields:selected});
  }
  if(!proposal.fields.length&&!proposal.registers.length){cancel();return;}
  pending.current=true;setBusy(true);setError(null);setNotice(null);
  try{
   const fields=proposal.fields.concat(proposal.registers.flatMap(row=>row.fields)),required=fields.filter(field=>workspace.approvals?.[field.fieldId]?.attachmentRequired).map(field=>field.fieldId);
   if(required.length&&!supportingFiles.length){setError(t('error.attachmentRequired')+' '+required.map(fieldLabel).join(', '));return;}
   if(supportingFiles.length>PROFILE_ATTACHMENT_MAX_FILES||supportingFiles.some(file=>!file.size||file.size>PROFILE_ATTACHMENT_MAX_BYTES)||supportingFiles.reduce((total,file)=>total+file.size,0)>10*1024*1024){setError(t('attachmentLimit'));return;}
   const fieldIds=fields.filter(field=>workspace.approvals?.[field.fieldId]?.required??true).map(field=>field.fieldId);
   const attachments=fieldIds.length&&supportingFiles.length?await Promise.all(supportingFiles.map(async file=>({fileName:file.name,mimeType:file.type,fieldIds,contentBase64:await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]??'');reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);})}))):[];
   const result=await saveMyProfileEditAction({employmentId:workspace.employmentId,proposal,...(attachments.length?{attachments}:{})});
   if(!result.ok){setError(t(`error.${result.code}`)+(result.fieldIds.length?' '+result.fieldIds.map(fieldLabel).join(', '):'')+('reference' in result&&result.reference?' '+t('reference',{reference:result.reference}):''));return;}
   setChanges({});setNewRows([]);setSupportingFiles([]);setEditing(false);setWithheld([]);setNotice(t('saved',{saved:result.value.saved.length,waiting:result.value.waiting.length}));setOutcome({saved:result.value.saved,waiting:result.value.waiting});router.refresh();requestAnimationFrame(()=>requestButton.current?.focus());
  }catch{setError(t('error.system'));}finally{pending.current=false;setBusy(false);}
 }
 type FieldOf=typeof fields[number];
 const fieldOf=(owner:string,name:string)=>fields.find(item=>item.ess.binding?.owner===owner&&item.ess.binding.field===name);
 const boundName=(field:FieldOf)=>field.ess.binding?.field??field.ownerField;
 /** Which fields of a dependant go with the relationship chosen now, and which holder fields with the bank options. */
 function appliesToRelationship(field:FieldOf,source:Record<string,EssScalar>,row?:EssRecord|NewRecord){
  if(!row||row.kind!=='dependent')return true;
  const relationshipField=fieldOf('dependent','relationship'),key=relationshipField?`dependent:${rowIdentity(row)}:${relationshipField.id}`:null,relationship=key&&Object.hasOwn(changes,key)?changes[key]:relationshipField?source[relationshipField.id]:null;
  return dependentFieldApplies(typeof relationship==='string'?relationship:null,boundName(field));
 }
 const relationshipCanChange=(row?:EssRecord|NewRecord)=>{const field=fieldOf('dependent','relationship');return Boolean(row?.kind==='dependent'&&field&&permitted(field.id,row));};
 function appliesToBankOption(field:FieldOf){
  const on=(name:string)=>{const descriptor=fieldOf('bank',name);return descriptor?(Object.hasOwn(changes,descriptor.id)?changes[descriptor.id]:values[descriptor.id])===true:false;};
  return field.ess.binding?.owner!=='bank'||customHolderFieldApplies({enableCustomHolderName:on('enableCustomHolderName'),enableCustomHolderId:on('enableCustomHolderId')},field.ess.binding.field);
 }
 /** Below a dependant or the bank account: how to correct a value that was entered and no longer applies. Saving is refused
  * until it is. The place is kept from the start wherever the choice that causes it can be made. */
 function correction(message:'notApplicable'|'bankNotApplicable',entered:boolean){return <p className="mt-3 text-xs text-amber-800 dark:text-amber-300"><HeldText live room={t(message)} text={entered?t(message):null}/></p>;}
 const dependantCorrection=(row:EssRecord|NewRecord)=>editing&&relationshipCanChange(row)&&correction('notApplicable',fields.some(field=>Object.hasOwn(changes,`${row.kind}:${rowIdentity(row)}:${field.id}`)&&!appliesToRelationship(field,row.values,row)));
 const bankCorrection=()=>editing&&(['Name','Id'] as const).some(part=>{const option=fieldOf('bank',`enableCustomHolder${part}`),holder=fieldOf('bank',`customHolder${part}`);return option&&holder&&permitted(option.id)&&permitted(holder.id);})&&correction('bankNotApplicable',fields.some(field=>Object.hasOwn(changes,field.id)&&!appliesToBankOption(field)));
 function control(field:typeof fields[number],source:Record<string,EssScalar>,row?:EssRecord|NewRecord){
  const original=source[field.id],key=row?`${row.kind}:${rowIdentity(row)}:${field.id}`:field.id,touched=Object.hasOwn(changes,key),value=touched?changes[key]:original;
  const dependentApplicable=appliesToRelationship(field,source,row);
  const bankApplicable=appliesToBankOption(field);
  const countryPack=clientPackFor(workspace.country),circumstance=fields.find(item=>item.owner==='statutory'&&item.ownerField==='taxCircumstance'),category=fields.find(item=>item.ess.binding?.owner==='taxLegacy'&&item.ess.binding.field==='taxCategory');
  const isNumericTax=field.ess.binding?.owner==='taxLegacy'&&field.ess.binding.field==='taxCategory',taxAvailable=!isNumericTax||Boolean(countryPack?.payroll.taxCircumstanceOf);
  const taxApplicable=!isNumericTax||!countryPack?.payroll.taxCircumstanceOf||countryPack.payroll.taxCircumstanceOf(circumstance?values[circumstance.id]:null,category?values[category.id]:null).applicable;
  const applicable=dependentApplicable&&bankApplicable&&taxApplicable;
  // While the relationship can still be chosen, what does not go with it stays in its place, greyed out: the form holds still.
  if(!dependentApplicable&&!touched&&!(editing&&relationshipCanChange(row)))return null;
  const allowed=applicable&&taxAvailable&&canEdit(field.id,row),mask=field.ess.masked&&typeof original==='string'&&original!==''?original:null,hidden=mask!==null&&!touched;
  const changed=touched&&canEdit(field.id,row)&&!sameEssValue(field,value,original);
  const choiceOptions=field.owner==='bank'&&field.ownerField==='bankName'?(countryPack?.bankNames??[]).map(value=>({value,label:value})):field.allowedValuesOwner==='countryPack.taxCircumstanceOptions'?(countryPack?.payroll.taxCircumstanceOptions??[]).map(choice=>({value:choice.value,label:labels(`people.detail.${choice.key}`)})):facts.choices[field.id]??personnelFieldChoices(field).map(choice=>({value:choice.value,label:translate(choice.labelKey,choice.value)}));
  const zakatMethod=fields.find(item=>item.owner==='zakat'&&item.ownerField==='method');
  const displayValue=field.owner==='zakat'&&field.ownerField==='rate'&&value!=null&&zakatMethod&&values[zakatMethod.id]==='percent_of_pcb'&&Number.isFinite(Number(value))?`${(Number(value)*100).toFixed(2)}%`:value===undefined?t('unavailable'):value===null||value===''?t('notRecorded'):choiceOptions.find(option=>option.value===String(value))?.label??(field.owner==='cp38'&&field.ownerField==='status'?labels(value==='closed'?'people.detail.cp38StatusClosed':'people.detail.cp38StatusActive'):field.owner==='zakat'&&field.ownerField==='status'?labels(value==='active'?'people.detail.zakatSummaryActive':'people.detail.zakatSummaryInactive'):field.owner==='zakat'&&field.ownerField==='method'?value==null?t('notRecorded'):labels(value==='fixed'?'people.detail.zakatSummaryMethodFixed':'people.detail.zakatSummaryMethodPercent'):field.owner==='employmentStatus'?translate(`people.employeeStatus.${value}`,t('unavailable')):field.owner==='movement'&&field.ownerField==='kind'?movementKindLabel(String(value),undefined,key=>translate(`people.detail.${key}`,t('unavailable'))):field.owner==='movement'&&field.ownerField==='status'?translate(`people.detail.movement.status.${value}`,t('unavailable')):field.owner==='leaveRequest'&&field.ownerField==='status'?translate(`people.detail.leaveStatus.${value}`,t('unavailable')):field.owner==='leaveBalance'&&field.ownerField==='entitlementStatus'&&Object.hasOwn(ENTITLEMENT_STATUS_LABEL_KEY,String(value))?translate(`me.leaveBalanceTable.${ENTITLEMENT_STATUS_LABEL_KEY[value as EntitlementStatus]}`,t('unavailable')):typeof value==='boolean'?labels(value?'people.import.registerYes':'people.import.registerNo'):field.type==='date'?formatDmy(String(value)):String(value));
  const inputId=`ess-${key.replace(/[^a-zA-Z0-9_-]/g,'-')}`;
  const pendingLines=history.filter(request=>request.status==='pending').flatMap(request=>request.lines).filter(line=>line.fieldId===field.id&&(!row||line.key.startsWith(`${row.kind}:${rowIdentity(row)}:`)));
  const required=Boolean(field.form?.required?.record),changedId=`${inputId}-changed`,described=changed?changedId:undefined,blank=value===undefined||value===null||value==='';
  // A hidden number is a picture of the number, not the number: it is replaced as a whole, never corrected in the middle.
  // Safari drops the selection made on focus when the button is let go, after the click itself, unless that is stopped here. A part
  // selected by dragging is left as the person made it.
  const selectHidden=(event:ReactMouseEvent<HTMLInputElement>)=>{const box=event.currentTarget,from=box.selectionStart,to=box.selectionEnd;if(from===to||from===0&&to===box.value.length){event.preventDefault();box.select();}};
  const type=(text:string,deleted:boolean)=>{
   if(mask!==null){const next=maskedEdit(mask,text,{untouched:!touched,deleted});update(field,key,next.changed?next.value:mask,original);return;}
   update(field,key,text===''?null:field.type==='number'||field.type==='currency'?Number(text):text,original);
  };
  const fileNeeded=Boolean(workspace.approvals?.[field.id]?.attachmentRequired)&&permitted(field.id,row);
  return <div key={field.id} data-profile-field={key} className="flex min-w-0 flex-col gap-1.5">
   <dt className={FIELD_LABEL}>{allowed?<label htmlFor={inputId}>{personnelFieldLabel(field,translate)}</label>:<span>{personnelFieldLabel(field,translate)}</span>}{editing&&!allowed&&<span className="sr-only"> {t('viewOnly')}</span>}<span aria-hidden="true" data-changed-dot={changed} className="ms-1.5 inline-block size-[7px] rounded-full data-[changed-dot=true]:bg-blue-600 dark:data-[changed-dot=true]:bg-blue-400"/></dt>
   {allowed?<dd>
    {field.type==='boolean'?<select id={inputId} aria-label={fieldLabel(field.id)} aria-describedby={described} aria-required={required} disabled={busy} value={value==null?'':String(value)} onChange={event=>update(field,key,event.target.value===''?null:event.target.value==='true',original)} className={inputCls}><option value="">{t('notRecorded')}</option><option value="true">{labels('people.import.registerYes')}</option><option value="false">{labels('people.import.registerNo')}</option></select>
    :field.type==='choice'?<select id={inputId} aria-label={fieldLabel(field.id)} aria-describedby={described} aria-required={required} disabled={busy} value={value==null?'':String(value)} onChange={event=>update(field,key,event.target.value||null,original)} className={inputCls}><option value="">{t('notRecorded')}</option>{value!=null&&!choiceOptions.some(option=>option.value===String(value))&&<option value={String(value)}>{String(value)} · {t('recordedValue')}</option>}{choiceOptions.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}</select>
    :<input id={inputId} aria-label={fieldLabel(field.id)} aria-describedby={described} aria-required={required} disabled={busy} type={field.type==='date'?(field.unit==='month'?'month':'date'):field.type==='number'||field.type==='currency'?'number':field.form?.widget==='email'?'email':'text'} min={field.form?.min} max={field.form?.max} step={field.form?.step??(field.type==='number'?'any':undefined)} value={value==null?'':String(value)} placeholder={t('notRecorded')} onFocus={hidden?event=>event.currentTarget.select():undefined} onMouseUp={hidden?selectHidden:undefined} onClick={hidden?selectHidden:undefined} onChange={event=>type(event.target.value,String((event.nativeEvent as Partial<InputEvent>).inputType??'').startsWith('delete'))} className={inputCls}/>}
    {changed&&<span id={changedId} className="sr-only">{t('changed')}</span>}
   </dd>:<dd className={cn(FIELD_VALUE,blank&&FIELD_BLANK)}>{applicable||!touched?displayValue:<span className="min-w-0 truncate" title={String(displayValue)}>{displayValue}</span>}</dd>}
   {workspace.fieldReadOnlyReasons?.[field.id]==='derivedChildCount'&&<dd className="text-xs text-muted-foreground">{t('childCountDerived')}</dd>}
   {!taxAvailable&&<dd className="text-xs text-muted-foreground">{t('statutoryUnavailable')}</dd>}
   {!taxApplicable&&<dd className="text-xs text-amber-800 dark:text-amber-300">{t('taxNotApplicable')}</dd>}
   {fileNeeded&&<dd className="text-xs text-muted-foreground"><HeldText room={t('requiredAttachedFile')} text={allowed?t('requiredAttachedFile'):null}/></dd>}{pendingLines.map(line=><dd key={line.key} className="text-xs text-amber-800 dark:text-amber-300">{t('pendingValue',{value:line.value})}</dd>)}
  </div>;
 }
 async function loadHistory(movementId:string){if(historyBusy)return;setHistoryBusy(movementId);try{const result=await readMyProfileMovementAction({employmentId:workspace.employmentId,movementId});if(result.ok)setComparisons(previous=>({...previous,[movementId]:result.records}));else setError(t(`error.${result.code}`));}catch{setError(t('error.system'));}finally{setHistoryBusy(null);}}
 function add(kind:EssRegisterChange['kind']){const clientId=crypto.randomUUID();setNewRows(previous=>[...previous,{kind,id:null,clientId,values:{},baselines:{},primary:false}]);}
 const activeKeys=keys.filter((_key,index)=>!hiddenTabs.includes(ESS_PROFILE_TABS[index]));
 const panels=Object.fromEntries(activeKeys.map(key=>{
  const tab=ESS_PROFILE_TABS[keys.indexOf(key)],tabFields=fields.filter(field=>field.tab===tab&&field.grain==='single'&&field.ownerField!=='photo'&&!['dependent','qualification','emergencyContact'].includes(field.owner));
  const sections=[...new Set(tabFields.map(field=>field.section))];
  const registers=([...workspace.registers,...newRows]).filter(row=>key==='family'?row.kind==='dependent':key==='qualification'?row.kind==='qualification':key==='profile'?row.kind==='emergency':false);
  const kind=key==='family'?'dependent':key==='qualification'?'qualification':key==='profile'?'emergency':null;
  return [key,<div key={key} className="space-y-4">
   {((key==='attendance'&&!facts.modules.attendance)||(key==='leave'&&!facts.modules.leave)||(key==='payroll'&&!facts.modules.payroll))&&<p className="rounded-md border border-border p-3 text-sm text-muted-foreground">{t('moduleUnavailable',{module:labels(`people.detail.tabs.${key}`)})}</p>}
   {(key==='bankStatutory'||key==='profile')&&!workspace.statutoryAvailable&&<p className="rounded-md border border-border p-3 text-sm text-muted-foreground">{t('statutoryUnavailable')}</p>}
   {sections.map((section,index)=><Card key={section} className="p-4 sm:p-5" data-tour={section==='Contact and permanent address'?'me-contact':section==='Bank Information'?'me-bank':key==='attendance'&&index===0?'me-attendance':undefined}><h2 className="mb-4 font-semibold">{section==='Identity and passport'?`${labels('people.detail.identityNricTitle')} / ${labels('people.detail.passportInfoTitle')}`:labels(`people.detail.${sectionKeys[section]??`tabs.${key}`}`)}</h2><dl className={FIELD_GRID}>{tabFields.filter(field=>field.section===section&&(!extraPanels[key]||!['compensation','document'].includes(field.owner))).map(field=>control(field,values))}</dl>{section==='Bank Information'&&bankCorrection()}</Card>)}
   {kind&&fields.some(field=>field.ess.binding?.owner===kind)&&<Card className="p-4 sm:p-5"><div className="mb-4 flex items-center justify-between gap-3"><h2 className="font-semibold">{t(`register.${kind}`)}</h2>{editing&&fields.some(field=>field.ess.binding?.owner===kind&&editable.has(field.id))&&fields.filter(field=>field.ess.binding?.owner===kind&&field.form?.required?.record).every(field=>editable.has(field.id))&&<Button aria-busy={busy} type="button" size="sm" variant="outline" disabled={busy} onClick={()=>add(kind)}>{t('addRecord')}</Button>}</div>
    {!registers.length&&<p className="text-sm text-muted-foreground">{t('noRecords')}</p>}
    <div className="space-y-5">{registers.map(row=><section key={rowIdentity(row)} className="rounded-md border border-border p-3"><div className="mb-3 flex justify-between gap-3 text-xs text-muted-foreground"><span>{row.id?row.primary?t('primaryRecord'):t('existingRecord'):t('newRecord')}</span>{row.id===null&&<ActionButton guardNavigation aria-busy={busy} type="button" disabled={busy} onClick={()=>{setNewRows(previous=>previous.filter(item=>item.clientId!==('clientId' in row?row.clientId:'')));setChanges(previous=>Object.fromEntries(Object.entries(previous).filter(([key])=>!key.startsWith(`${row.kind}:${('clientId' in row?row.clientId:'')}:`))));}} className="text-primary underline">{t('removeNew')}</ActionButton>}</div><dl className={FIELD_GRID}>{fields.filter(field=>field.owner===(row.kind==='emergency'?'emergencyContact':row.kind)).map(field=>control(field,row.values,row))}</dl>{dependantCorrection(row)}</section>)}</div>
   </Card>}
   {workspace.addressReview&&key==='profile'&&<Card className="p-4"><h2 className="font-semibold">{t('legacyAddressTitle')}</h2><p className="mt-1 text-sm text-muted-foreground">{t('legacyAddressHelp')}</p><p className="mt-3 whitespace-pre-line text-sm">{Object.values(workspace.legacyAddress).filter(Boolean).join('\n')}</p></Card>}
   {facts.records.filter(row=>row.tab===tab).map(row=><Card key={row.key} className="p-4"><h2 className="mb-3 font-semibold">{labels(`people.detail.${sectionKeys[row.section]??`tabs.${key}`}`)}</h2><dl className={FIELD_GRID}>{fields.filter(field=>Object.hasOwn(row.values,field.id)).map(field=>control(field,row.values))}</dl>{row.detailId&&<div className="mt-4"><Button type="button" size="sm" variant="outline" disabled={historyBusy!==null} onClick={()=>loadHistory(row.detailId!)}>{historyBusy===row.detailId?t('loadingHistory'):t('viewChanges')}</Button>{comparisons[row.detailId]?.map(comparison=><section key={comparison.key} className="mt-4 rounded-md border border-border p-3"><h3 className="mb-3 font-medium">{labels(`people.detail.movement.detail.${comparison.context==='before'?'beforeChanges':'afterChanges'}`)} · {formatDmy(comparison.date)}</h3><dl className={FIELD_GRID}>{fields.filter(field=>Object.hasOwn(comparison.values,field.id)).map(field=>control(field,comparison.values))}</dl></section>)}</div>}</Card>)}
   {extraPanels[key]}
   {key==='others'&&<Card className="p-4"><h2 className="font-semibold">{t('requestHistory')}</h2>{!history.length&&<p className="mt-3 text-sm text-muted-foreground">{t('noRecords')}</p>}<ul className="mt-3 divide-y divide-border">{history.map(request=><li key={request.id} className="py-3 text-sm"><p className="font-medium">{t(`status.${request.status}`)} · {formatDmy(request.createdAt)}</p>{request.lines.map(line=><p key={line.key} className="mt-1">{line.label}: {line.value}</p>)}{request.decisionReason&&<p className="mt-2 text-muted-foreground">{request.decisionReason}</p>}</li>)}</ul></Card>}
  </div>];
 }));
 return <div data-profile-mode={editing?'edit':'view'} className="group/profile space-y-4">
  <div className="flex flex-wrap items-center justify-between gap-3 sm:flex-nowrap"><p className="min-w-0 max-w-2xl text-sm text-muted-foreground">{editing?t('editHelp'):t('viewHelp')}</p><div className="flex shrink-0 gap-2">{editing?<><Button ref={cancelButton} type="button" variant="outline" disabled={busy} onClick={cancel}>{t('cancel')}</Button><Button aria-busy={busy} type="button" disabled={busy} onClick={save}>{busy?t('saving'):t('save')}</Button></>:<Button key="request-edit" ref={requestButton} type="button" disabled={!workspace.editable.length&&!workspace.legacyPrimaryEditable.length} onClick={()=>{setEditing(true);setNotice(null);setOutcome(null);requestAnimationFrame(()=>cancelButton.current?.focus());}}>{t('requestEdit')}</Button>}</div></div>
  {editing&&<div className="space-y-2 rounded-md border border-border p-4"><label className="block text-sm font-medium" htmlFor="profile-supporting-files">{t('supportingFiles')}</label><input id="profile-supporting-files" type="file" accept="application/pdf,image/png,image/jpeg" multiple disabled={busy} onChange={event=>setSupportingFiles(Array.from(event.target.files??[]))} className="text-sm"/><p className="text-xs text-muted-foreground">{t('attachmentLimit')}</p><p className="min-h-5 truncate text-sm" title={supportingFiles.map(file=>file.name).join(', ')||undefined}>{supportingFiles.map(file=>file.name).join(', ')}</p></div>}
  {editing&&withheld.length>0&&<p data-profile-seed-withheld role="note" className="rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">{t('seedWithheld',{fields:withheld.map(fieldLabel).join(', ')})}</p>}
  {error&&<p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-200">{error}</p>}{notice&&<div role="status" className="rounded-md border border-emerald-300 p-3 text-sm"><p>{notice}</p>{Boolean(outcome?.saved.length)&&<p className="mt-1">{t('savedFields',{fields:outcome!.saved.map(fieldLabel).join(', ')})}</p>}{Boolean(outcome?.waiting.length)&&<p className="mt-1">{t('waitingFields',{fields:outcome!.waiting.map(fieldLabel).join(', ')})}</p>}</div>}
  {activeKeys.length?<ClientTabs<PersonnelTabKey> key={activeKeys.join('|')} tabs={activeKeys.map(key=>({key,label:labels(`people.detail.tabs.${key}`)}))} panels={panels} emptyLabel={t('noRecords')} defaultTab={activeKeys.includes(defaultTab)?defaultTab:activeKeys[0]??defaultTab} ariaLabel={labels('me.title')} monolithTxt/>:<Card className="p-5 text-sm text-muted-foreground">{t('noVisibleSections')}</Card>}
 </div>;
}
