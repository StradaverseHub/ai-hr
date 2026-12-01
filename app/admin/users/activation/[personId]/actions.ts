'use server';
/** Board 15c75a96 — correct the work email of an External User still Pending Activation. Keeps the app frame (ADR 0181
 * decision 4). The owner (core/auth.ts changePendingActivationEmail) re-checks group administration, the person (no
 * login, no employment, no manual setup in progress) and the address under the exclusive Access lock; an open
 * invitation is replaced by a fresh one to the corrected address, emailed after the commit. */
import {redirect} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {getSession} from '@/lib/session';
import {requestsClientNavigation,type ActionNavigation} from '@/lib/action-navigation';
import {changePendingActivationEmail,PendingEmailChangeError} from '@/core/auth';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const go=(data:FormData,href:string):ActionNavigation=>{if(requestsClientNavigation(data))return{navigate:href};redirect(href);};
const text=(data:FormData,name:string)=>{const value=data.get(name);return typeof value==='string'?value:'';};

export async function changePendingActivationEmailAction(data:FormData):Promise<ActionNavigation>{
 const t=await getTranslations('admin.users.activation.emailEdit');
 const personId=text(data,'personId'),page=UUID.test(personId)?`/admin/users/activation/${personId}`:'/admin/users';
 let result:Awaited<ReturnType<typeof changePendingActivationEmail>>;
 try{
  result=await changePendingActivationEmail(await getSession(),{personId,email:text(data,'email'),reason:text(data,'reason')});
 }catch(error){return go(data,`${page}?error=${encodeURIComponent(t(`error.${error instanceof PendingEmailChangeError?error.code:'failed'}`))}`);}
 if(result.invitationReplaced&&result.outcome==='failed')return go(data,`${page}?error=${encodeURIComponent(t('savedResendFailed'))}`);
 return go(data,`${page}?toast=${encodeURIComponent(t(result.invitationReplaced?'savedResent':'saved'))}`);
}
