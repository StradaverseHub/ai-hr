'use client';
/** Board 179689a3 — the First-time login section on View/Edit for a Pending Activation account. Username (starting as
 * the Employee ID), temporary password and its confirmation with Generate, and how long it stays valid. Set Temporary
 * Password stays disabled until the two passwords match and meet the saved Password Policy. After saving, the
 * organisation code, username and temporary password can be copied once; the password exists only in this panel's
 * state (typed or generated here, never returned by the server) and is cleared when the section is closed. */
import {startTransition,useActionState,useId,useRef,useState} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {ActionButton} from '@/components/ui/action-button';
import {btnGhost,btnPrimary,inputCls} from '@/components/ui';
import {formatDmyTime} from '@/lib/date-display';
import type {PasswordRequirements} from '@/lib/password-policy';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {FIRST_LOGIN_DEFAULT_HOURS,FIRST_LOGIN_HOURS,browserRandomInt,canonicalUsername,passwordAcceptable,passwordCandidate,usernameAllowed} from '@/lib/first-login-password';
import {firstLoginPasswordAction,type FirstLoginActionState} from './first-login-actions';

const caption='text-sm font-medium';
const button=(cls:string)=>`${cls.replace('h-9','min-h-11')} whitespace-normal`;
type Copied='organization'|'username'|'password'|'failed'|null;
export type FirstLoginPanelProps={
 mode:'create'|'replace';
 /** The person (create) or the login (replace). */
 targetId:string;
 name:string;
 organization:string;
 email:string;
 requirements:PasswordRequirements|null;
 /** The Employee ID in lower case when it is a valid username (create), or the current username (replace). */
 defaultUsername:string|null;
 employeeCode?:string|null;
 invitationOpen?:boolean;
 /** replace: the current temporary password's expiry, and whether it was already used. */
 currentExpiresAt?:number|null;
 currentUsed?:boolean;
 /** create: the role and company scope the new login carries (an open invitation's, by default). */
 roles?:{value:string;label:string}[];
 companies?:{id:string;name:string}[];
 defaultRole?:string;
 defaultCompanyId?:string|null;
 /** create: an idempotency key for the underlying manual setup. */
 setupId?:string;
};

export function FirstLoginPanel(props:FirstLoginPanelProps){
 const t=useTranslations('admin.users.firstLogin'),id=useId(),router=useRouter();
 const [state,action,pending]=useActionState<FirstLoginActionState,FormData>(firstLoginPasswordAction,{status:'idle'});
 const [username,setUsername]=useState(props.defaultUsername??'');
 const [password,setPassword]=useState(''),[confirm,setConfirm]=useState('');
 const [hours,setHours]=useState<number>(FIRST_LOGIN_DEFAULT_HOURS);
 const [role,setRole]=useState(props.defaultRole??props.roles?.[0]?.value??'employee');
 const [companyId,setCompanyId]=useState(props.defaultCompanyId??'');
 const [attested,setAttested]=useState(false);
 const [note,setNote]=useState<'generateFailed'|null>(null),[copied,setCopied]=useState<Copied>(null);
 // The submitted password, for the one-time copy after a successful save; cleared with the section.
 const submitted=useRef(''),[closed,setClosed]=useState(false);
 const canonical=canonicalUsername(username),usernameOk=usernameAllowed(canonical);
 const matches=password.length>0&&password===confirm,meets=password.length>0&&passwordAcceptable(password,props.requirements,canonical,props.email);
 const created=props.mode==='create'&&state.status==='saved';
 const ready=usernameOk&&matches&&meets&&(props.mode==='replace'||attested)&&!pending&&!created;
 const saved=state.status==='saved'&&!closed;
 function generate(){
  setNote(null);
  try{const value=passwordCandidate(props.requirements,canonical,props.email,browserRandomInt);if(!value)throw Error('policy');setPassword(value);setConfirm(value);}
  catch{setNote('generateFailed');}
 }
 async function copy(kind:Exclude<Copied,'failed'|null>,value:string){
  try{if(!value||!navigator.clipboard)throw Error('unavailable');await navigator.clipboard.writeText(value);setCopied(kind);}catch{setCopied('failed');}
 }
 // Closing clears the password, then (replace) draws the account page again below the app frame, so its status, expiry
 // and history show the save. A new login's activation page is not redrawn: that person now has a login (Back to Users).
 function close(){submitted.current='';setPassword('');setConfirm('');setCopied(null);setClosed(true);if(props.mode==='replace')redrawPageKeepingFrame(router);}
 const used=props.mode==='replace'&&(props.currentUsed||(props.currentExpiresAt!=null&&props.currentExpiresAt<=Date.now()));
 return <section aria-labelledby={`${id}-title`} className="grid gap-4 lg:grid-cols-2" data-testid="first-login-panel">
  <div className="space-y-4 rounded-lg border border-border p-5">
   <div className="space-y-1"><h3 id={`${id}-title`} className="font-medium">{t('title')}</h3><p className="text-sm text-muted-foreground">{t('help')}</p></div>
   {props.mode==='replace'&&props.currentExpiresAt!=null&&<p className="text-sm" role="status">{used?t('currentUsed'):t('currentExpiry',{at:formatDmyTime(new Date(props.currentExpiresAt))})}</p>}
   <form className="space-y-4" onSubmit={event=>{
     event.preventDefault();if(!ready)return;
     const form=new FormData(event.currentTarget);submitted.current=password;setClosed(false);setCopied(null);
     startTransition(()=>action(form));
    }}>
    <input type="hidden" name="mode" value={props.mode}/><input type="hidden" name="targetId" value={props.targetId}/>
    {props.mode==='create'&&<input type="hidden" name="id" value={props.setupId??''}/>}
    <input type="hidden" name="hours" value={hours}/>
    <div className="space-y-1"><label htmlFor={`${id}-username`} className={`${caption} block`}>{t('username')}</label>
     <input id={`${id}-username`} name="username" required minLength={3} maxLength={64} autoComplete="off" autoCapitalize="none" spellCheck={false} value={username}
      onChange={event=>setUsername(event.target.value)} aria-invalid={username.length>0&&!usernameOk} aria-describedby={`${id}-username-help`} className={`${inputCls} min-h-11 font-mono`}/>
     <span id={`${id}-username-help`} className="block text-xs text-muted-foreground">
      {props.mode==='create'&&!props.defaultUsername&&props.employeeCode?t('usernameFromEmployeeIdInvalid',{code:props.employeeCode}):t('usernameHelp')}
      {username.length>0&&!usernameOk&&<span className="block text-destructive">{t('usernameInvalid')}</span>}
     </span></div>
    <div className="space-y-1"><label htmlFor={`${id}-password`} className={`${caption} block`}>{t('password')}</label>
     <div className="flex flex-col gap-2 sm:flex-row">
      <input id={`${id}-password`} name="password" type="password" required maxLength={128} autoComplete="new-password" spellCheck={false} data-1p-ignore data-lpignore="true"
       value={password} onChange={event=>{setPassword(event.target.value);setNote(null);}} className={`${inputCls} min-h-11 font-mono`}/>
      <button type="button" className={button(btnGhost)} onClick={generate}>{t('generate')}</button>
     </div></div>
    <div className="space-y-1"><label htmlFor={`${id}-confirm`} className={`${caption} block`}>{t('confirmPassword')}</label>
     <input id={`${id}-confirm`} name="confirmPassword" type="password" required maxLength={128} autoComplete="new-password" spellCheck={false} data-1p-ignore data-lpignore="true"
      value={confirm} onChange={event=>setConfirm(event.target.value)} aria-invalid={confirm.length>0&&!matches} aria-describedby={`${id}-password-state`} className={`${inputCls} min-h-11 font-mono`}/>
     <span id={`${id}-password-state`} className={`block text-xs ${matches&&meets?'text-emerald-700 dark:text-emerald-300':'text-muted-foreground'}`} aria-live="polite">
      {!password?t('policyHint'):!meets?t('policy'):confirm&&!matches?t('mismatch'):matches?t('matches'):t('confirmHint')}
     </span></div>
    {note==='generateFailed'&&<p role="alert" className="text-sm text-destructive">{t('generateFailed')}</p>}
    <fieldset className="space-y-2"><legend className={caption}>{t('validFor')}</legend>
     <div className="flex flex-wrap gap-2">{FIRST_LOGIN_HOURS.map(value=><button key={value} type="button" aria-pressed={hours===value} onClick={()=>setHours(value)}
      className={`min-h-11 rounded-full border px-4 text-sm ${hours===value?'border-primary font-medium text-primary':'border-border hover:bg-muted'}`}>{t(`hours.h${value}`)}</button>)}</div>
    </fieldset>
    {props.mode==='create'&&props.roles&&<div className="grid gap-4 sm:grid-cols-2">
     <label className="block space-y-1"><span className={caption}>{t('role')}</span>
      <select name="role" value={role} onChange={event=>{setRole(event.target.value);if(event.target.value==='super_admin')setCompanyId('');}} className={`${inputCls} min-h-11`}>
       {props.roles.map(r=><option key={r.value} value={r.value}>{r.label}</option>)}</select></label>
     <label className="block space-y-1"><span className={caption}>{t('company')}</span>
      <select name="companyId" value={companyId} disabled={role==='super_admin'} onChange={event=>setCompanyId(event.target.value)} className={`${inputCls} min-h-11`}>
       <option value="">{t('groupWide')}</option>{(props.companies??[]).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    </div>}
    {props.mode==='create'&&<label className="flex items-start gap-2 text-sm"><input type="checkbox" name="attested" value="true" checked={attested} onChange={event=>setAttested(event.target.checked)} className="mt-1 size-4"/>{t('attestation')}</label>}
    <ActionButton type="submit" disabled={!ready} aria-busy={pending} className={button(btnPrimary)}>{pending?t('working'):t('submit')}</ActionButton>
    {state.status==='failed'&&<p role="alert" className="text-sm text-destructive">{t(`error.${state.code}`)}</p>}
    <div className="space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/5 p-4 text-sm">
     <p>{t('replaceNote')}</p>{props.invitationOpen&&<p>{t('invitationNote')}</p>}
    </div>
   </form>
  </div>
  <div className="space-y-4 rounded-lg border border-border p-5" aria-live="polite">
   <div className="space-y-1"><h3 className="font-medium">{t('savedTitle')}</h3><p className="text-sm text-muted-foreground">{t('savedHelp')}</p></div>
   {saved&&state.status==='saved'?<div className="space-y-3 rounded-lg border border-emerald-500/40 bg-emerald-500/5 p-4" data-testid="first-login-saved">
    <p role="status" className="text-sm"><span className="font-medium">{t('savedStatus')}</span> {t('validUntil',{at:formatDmyTime(new Date(state.expiresAt))})}</p>
    <dl className="space-y-3 text-sm">
     {([['organization',t('organization'),state.organization,t('copy')],['username',t('username'),state.username,t('copyUsername')],
       ['password',t('password'),submitted.current,t('copyPassword')]] as const).map(([kind,label,value,copyLabel])=>
      <div key={kind} className="grid items-center gap-2 sm:grid-cols-[10rem_minmax(0,1fr)_auto]"><dt>{label}</dt>
       <dd className="break-all rounded border border-border bg-background px-3 py-2 font-mono">{value}</dd>
       <dd><button type="button" className={button(btnGhost)} onClick={()=>copy(kind,value)}>{copied===kind?t('copied'):copyLabel}</button></dd></div>)}
    </dl>
    {copied==='failed'&&<p role="alert" className="text-sm text-destructive">{t('copyFailed')}</p>}
    <p className="text-sm text-muted-foreground">{t('after',{name:props.name})}</p>
    <button type="button" className={button(btnGhost)} onClick={close}>{t('done')}</button>
   </div>:created?<div className="space-y-2"><p className="text-sm">{t('closed')}</p><Link href="/admin/users" className={button(btnGhost)}>{t('backToUsers')}</Link></div>
   :<p className="text-sm text-muted-foreground">{t('savedEmpty')}</p>}
  </div>
 </section>;
}
