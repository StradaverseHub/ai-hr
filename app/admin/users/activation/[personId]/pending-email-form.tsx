'use client';
/** Board 15c75a96 — Correct email for an External User still Pending Activation (no login yet). Group administrators
 * only (the page's guard; the owner and the database check again). An invitation already sent is replaced by a fresh
 * one to the corrected address. */
import {useId} from 'react';
import {useFormStatus} from 'react-dom';
import {useTranslations} from 'next-intl';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button,inputCls} from '@/components/ui';
import {changePendingActivationEmailAction} from './actions';

function Submit({children}:{children:string}){
 const {pending}=useFormStatus(),t=useTranslations('admin.users.activation.emailEdit');
 return <Button type="submit" variant="outline" className="min-h-11 whitespace-normal" disabled={pending} aria-busy={pending}>{pending?t('working'):children}</Button>;
}
export function PendingEmailForm({personId,email,invited}:{personId:string;email:string|null;invited:boolean}){
 const t=useTranslations('admin.users.activation.emailEdit'),id=useId();
 return <section aria-labelledby={`${id}-title`} className="space-y-3">
  <h2 id={`${id}-title`} className="font-medium">{t('title')}</h2>
  <ActionNavigateForm action={changePendingActivationEmailAction} className="space-y-4 rounded-lg border border-border p-5">
   <input type="hidden" name="personId" value={personId}/>
   <p className="text-sm text-muted-foreground">{t(invited?'helpInvited':'help')}</p>
   <label className="block space-y-1 text-sm"><span className="font-medium">{t('email')}</span>
    <input name="email" type="email" required defaultValue={email??''} maxLength={255} autoComplete="off" className={`${inputCls} min-h-11`}/></label>
   <label className="block space-y-1 text-sm"><span className="font-medium">{t('reason')}</span>
    <textarea name="reason" required minLength={5} maxLength={500} className={`${inputCls} min-h-20`}/></label>
   <Submit>{t('save')}</Submit>
  </ActionNavigateForm>
 </section>;
}
