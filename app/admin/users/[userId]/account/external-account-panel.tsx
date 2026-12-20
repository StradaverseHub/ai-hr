'use client';
/** Board 15c75a96 — the External User's sign-in details and Danger zone on Security Center > Users > View/Edit.
 * Shown by the account page only to a group administrator, with the embedded HR login selected, for an External
 * login (no employment) that is not merged away, not the administrator's own and ranked below them. Every rule is
 * enforced again by the owner and the database; this file only collects the input.
 *
 * Edit sign-in details: Username, Email Address and a Reason. Saving signs the person out everywhere; the password
 * and authenticator stay the same. Delete account sits apart in a red Danger zone and opens a confirmation that names
 * the account, shows the warning, asks for a reason and for the username to be typed. Cancel changes nothing. */
import {useId,useState} from 'react';
import {useFormStatus} from 'react-dom';
import {useTranslations} from 'next-intl';
import {TriangleAlert} from 'lucide-react';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button,inputCls} from '@/components/ui';
import {Shell} from './account-dialogs';
import {changeExternalAccountDetailsAction,deleteExternalAccountAction} from './external-actions';

function Submit({children,variant='outline',disabled}:{children:string;variant?:'outline'|'destructive';disabled?:boolean}){
 const {pending}=useFormStatus(),t=useTranslations('accountManagement.external');
 return <Button type="submit" variant={variant} className="min-h-11 whitespace-normal" disabled={disabled||pending} aria-busy={pending}>{pending?t('working'):children}</Button>;
}

export type ExternalAccountPanelProps={userId:string;name:string;username:string;email:string;
 /** Why Delete is unavailable here (a master of merged logins must undo those merges first), or null. */
 deleteBlocked:'merge-master'|null};
export function ExternalAccountPanel({userId,name,username,email,deleteBlocked}:ExternalAccountPanelProps){
 const t=useTranslations('accountManagement.external'),id=useId();
 return <>
  <section aria-labelledby={`${id}-details`} className="space-y-3">
   <h2 id={`${id}-details`} className="font-medium">{t('detailsTitle')}</h2>
   <ActionNavigateForm action={changeExternalAccountDetailsAction} className="space-y-4 rounded-lg border border-border p-5">
    <p className="text-sm text-muted-foreground">{t('detailsHelp')}</p>
    <input type="hidden" name="userId" value={userId}/>
    <div className="grid gap-4 sm:grid-cols-2">
     <label className="block space-y-1 text-sm"><span className="font-medium">{t('username')}</span>
      <input name="username" required defaultValue={username} minLength={3} maxLength={64} autoComplete="off" spellCheck={false} className={`${inputCls} min-h-11 font-mono`}/>
      <span className="block text-xs text-muted-foreground">{t('usernameHelp')}</span></label>
     <label className="block space-y-1 text-sm"><span className="font-medium">{t('email')}</span>
      <input name="email" type="email" required defaultValue={email} maxLength={255} autoComplete="off" className={`${inputCls} min-h-11`}/>
      <span className="block text-xs text-muted-foreground">{t('emailHelp')}</span></label>
    </div>
    <label className="block space-y-1 text-sm"><span className="font-medium">{t('reason')}</span>
     <textarea name="reason" required minLength={5} maxLength={500} className={`${inputCls} min-h-20`}/></label>
    <p className="text-sm text-muted-foreground">{t('signOutNote')}</p>
    <Submit>{t('save')}</Submit>
   </ActionNavigateForm>
  </section>
  <section aria-labelledby={`${id}-danger`} className="space-y-3">
   <h2 id={`${id}-danger`} className="font-medium text-destructive">{t('dangerTitle')}</h2>
   <div className="space-y-3 rounded-lg border-2 border-destructive/60 bg-destructive/5 p-5">
    <p className="text-sm">{t('dangerHelp')}</p>
    {deleteBlocked?<p className="text-sm text-muted-foreground">{t(`blocked.${deleteBlocked}`)}</p>
     :<DeleteAccountDialog userId={userId} name={name} username={username} email={email}/>}
   </div>
  </section>
 </>;
}

export function DeleteAccountDialog({userId,name,username,email}:{userId:string;name:string;username:string;email:string}){
 const t=useTranslations('accountManagement.external'),[open,setOpen]=useState(false);
 return <Shell open={open} onOpenChange={setOpen} trigger={t('delete')} title={t('deleteTitle')}
  triggerClassName="ui-control inline-flex min-h-11 items-center justify-center gap-2 whitespace-normal rounded-md bg-destructive px-4 py-2 text-sm font-medium text-destructive-foreground hover:bg-destructive/90 focus-visible:outline-2 focus-visible:outline-ring">
  {/* Mounted only while open: each opening starts empty, and Cancel discards what was typed. */}
  <DeleteAccountForm userId={userId} name={name} username={username} email={email} close={()=>setOpen(false)}/>
 </Shell>;
}
function DeleteAccountForm({userId,name,username,email,close}:{userId:string;name:string;username:string;email:string;close:()=>void}){
 const t=useTranslations('accountManagement.external'),id=useId(),[typed,setTyped]=useState('');
 const matches=typed.trim().toLowerCase()===username.toLowerCase();
 return <ActionNavigateForm action={deleteExternalAccountAction} className="space-y-4">
  <input type="hidden" name="userId" value={userId}/>
  <div role="alert" className="flex gap-3 rounded-md border border-destructive/60 bg-destructive/10 p-3 text-sm">
   <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive"/><p>{t('warning')}</p></div>
  <dl className="grid gap-3 rounded-md border border-border p-3 text-sm sm:grid-cols-3">
   <div><dt className="text-xs text-muted-foreground">{t('accountName')}</dt><dd className="break-words font-medium">{name}</dd></div>
   <div><dt className="text-xs text-muted-foreground">{t('username')}</dt><dd className="break-all font-mono">{username}</dd></div>
   <div><dt className="text-xs text-muted-foreground">{t('email')}</dt><dd className="break-all">{email}</dd></div>
  </dl>
  <p className="text-sm text-muted-foreground">{t('keepsHistory')}</p>
  <label className="block space-y-1 text-sm"><span className="font-medium">{t('reason')}</span>
   <textarea name="reason" required minLength={5} maxLength={500} className={`${inputCls} min-h-20`}/></label>
  <label htmlFor={`${id}-confirm`} className="block text-sm font-medium">{t('typeUsername',{username})}</label>
  <input id={`${id}-confirm`} name="confirmation" required autoComplete="off" spellCheck={false} value={typed} onChange={event=>setTyped(event.target.value)}
   aria-describedby={`${id}-confirm-help`} className={`${inputCls} min-h-11 font-mono`}/>
  <p id={`${id}-confirm-help`} className="text-xs text-muted-foreground">{t('typeUsernameHelp')}</p>
  <div className="flex flex-wrap justify-end gap-2">
   <Button type="button" variant="outline" className="min-h-11" onClick={close}>{t('cancel')}</Button>
   <Submit variant="destructive" disabled={!matches}>{t('confirmDelete')}</Submit>
  </div>
 </ActionNavigateForm>;
}
