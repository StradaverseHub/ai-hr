'use client';
/** Board a9cfdca9 — one reviewed access change: preview with the canonical owner, then confirm that exact preview.
 * The component supplies no authority; the preview/save actions repeat the fresh SQL checks and grant ceiling. */
import {useRef,useState} from 'react';
import {useTranslations} from 'next-intl';
import {Button,Card} from '@/components/ui';
import type {AccessConfigurationCommand} from '@/lib/access-configuration-command';
import type {AccessConfigurationPreview} from '@/core/access-configuration';
import type {AccessEditorFailure,AccessEditorResult} from '@/lib/access-editor-result';
import type {AccessResolution} from '@/lib/access-permission-model';

export type AccessChangeActions={
 previewAction:(p:{expectedRevision:string;command:AccessConfigurationCommand})=>Promise<AccessEditorResult<AccessConfigurationPreview>>;
 saveAction:(p:{expectedRevision:string;command:AccessConfigurationCommand;previewFingerprint:string})=>Promise<AccessEditorResult<{revision:string}>>;
};
type Choice={id:string;label:string};

export function useAccessChange(revision:string,{previewAction,saveAction}:AccessChangeActions,onSaved:(command:AccessConfigurationCommand)=>void){
 const [preview,setPreview]=useState<{command:AccessConfigurationCommand;result:AccessConfigurationPreview}|null>(null);
 const [pending,setPending]=useState<'preview'|'save'|null>(null),[error,setError]=useState<AccessEditorFailure|null>(null),[saved,setSaved]=useState(false);
 const generation=useRef(0),saving=useRef(false);
 const reset=()=>{generation.current+=1;setPreview(null);setError(null);};
 async function review(command:AccessConfigurationCommand){
  if(saving.current)return;
  const current=++generation.current;setPreview(null);setError(null);setPending('preview');
  try{
   const result=await previewAction({expectedRevision:revision,command});
   if(generation.current!==current)return;
   if(result.ok)setPreview({command,result:result.value});else setError(result.code);
  }catch{if(generation.current===current)setError('system');}
  finally{if(generation.current===current)setPending(null);}
 }
 async function confirm(){
  if(!preview||saving.current)return;
  saving.current=true;setPending('save');setError(null);
  try{
   const result=await saveAction({expectedRevision:revision,command:preview.command,previewFingerprint:preview.result.fingerprint});
   if(result.ok){setSaved(true);setPreview(null);onSaved(preview.command);}else{setPreview(null);setError(result.code);}
  }catch{setPreview(null);setError('system');}
  finally{saving.current=false;setPending(null);}
 }
 return {preview,pending,error,saved,review,confirm,reset};
}

export function AccessChangeStatus({error,saved,pending}:{error:AccessEditorFailure|null;saved:boolean;pending:'preview'|'save'|null}){
 const t=useTranslations('accessConfiguration'),r=useTranslations('accessRoles');
 return <div aria-live="polite" className="space-y-2">
  {error&&<p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">{error==='assigned'||error==='builtIn'||error==='requiresView'?r(`errors.${error}`):t(`errors.${error}`)}</p>}
  {saved&&<p role="status" className="rounded-md border p-3 text-sm">{r('saved')}</p>}
  {pending==='preview'&&<p role="status" className="text-sm text-muted-foreground">{t('preparing')}</p>}
 </div>;
}

export function AccessChangeReview({preview,title,pending,saved,onConfirm,onBack,users,companies,capabilityLabel,groupName}:{
 preview:{command:AccessConfigurationCommand;result:AccessConfigurationPreview};title:string;pending:'preview'|'save'|null;saved:boolean;
 onConfirm:()=>void;onBack:()=>void;users:readonly Choice[];companies:readonly Choice[];capabilityLabel:(id:string)=>string;groupName:(id:string)=>string;
}){
 const t=useTranslations('accessConfiguration');
 const userLabel=(id:string)=>users.find(user=>user.id===id)?.label??t('unavailable');
 const companyLabel=(id:string|null)=>id===null?t('allCompanies'):companies.find(company=>company.id===id)?.label??t('unavailable');
 const resolution=(value:AccessResolution)=>value.reason==='allowed'?t('allowed'):value.reason==='denied'?t('denied'):value.reason==='unassigned'?t('noGrant'):t('unavailable');
 const sources=(value:AccessResolution)=><ul className="mt-1 space-y-1 text-xs text-muted-foreground">{value.sources.map((source,index)=><li key={source.kind+source.id+index}>{source.kind==='individual'?t('individual'):groupName(source.id)}{' · '}{companyLabel(source.companyId)}{source.membershipDerived&&<span>{' · '}{t('fromRoles')}</span>}{source.effect==='deny'&&<span>{' · '}{t('deny')}</span>}</li>)}</ul>;
 return <Card className="space-y-4 p-4 sm:p-6" role="region" aria-label={t('reviewTitle')}>
  <h3 className="font-semibold">{t('reviewTitle')}</h3>
  <p className="text-sm font-medium">{title}</p>
  <p className="text-sm text-muted-foreground">{t('safeguards')}</p>
  {preview.result.changesUnrestrictedScope&&<p className="rounded-md border border-amber-400/50 bg-amber-50/10 p-3 text-sm">{t('futureScope')}</p>}
  {!preview.result.changes.length&&<p className="text-sm text-muted-foreground">{t('noCurrentChanges')}</p>}
  <div className="space-y-3">{preview.result.changes.map((change,index)=><section key={change.userId+change.capabilityId+String(change.companyId)+index} className="rounded-md border p-3">
   <h4 className="text-sm font-medium">{userLabel(change.userId)} · {capabilityLabel(change.capabilityId)} · {companyLabel(change.companyId)}</h4>
   <div className="mt-2 grid gap-3 sm:grid-cols-2"><div className="text-sm"><p>{t('before')}: {resolution(change.before)}</p>{sources(change.before)}</div><div className="text-sm"><p>{t('after')}: {resolution(change.after)}</p>{sources(change.after)}</div></div>
  </section>)}</div>
  <div className="flex flex-wrap gap-3"><Button type="button" disabled={pending!==null||saved} onClick={onConfirm}>{pending==='save'?t('saving'):t('confirm')}</Button><Button type="button" variant="outline" disabled={pending==='save'} onClick={onBack}>{t('back')}</Button></div>
 </Card>;
}
