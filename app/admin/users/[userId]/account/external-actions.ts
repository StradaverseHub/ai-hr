'use server';
/** Board 15c75a96 — Edit sign-in details and Delete account of an External User (Security Center > Users > View/Edit).
 * Each keeps the app frame (ADR 0181 decision 4): from an <ActionNavigateForm> it returns where to go, with a toast or
 * an error; from a plain form it redirects without revalidating the layout. The session is the server's own; the
 * owner (core/account-management.ts) and the database re-check group administration, the External target, every
 * guard and the typed confirmation in one transaction. No form field names the actor or the tenant. */
import {redirect} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {getSession} from '@/lib/session';
import {requestsClientNavigation,type ActionNavigation} from '@/lib/action-navigation';
import {changeExternalAccountDetails,deleteExternalAccount,ExternalAccountError} from '@/core/account-management';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const go=(data:FormData,href:string):ActionNavigation=>{if(requestsClientNavigation(data))return{navigate:href};redirect(href);};
const errorKey=(error:unknown)=>error instanceof ExternalAccountError?error.code:'failed';
const text=(data:FormData,name:string)=>{const value=data.get(name);return typeof value==='string'?value:'';};

export async function changeExternalAccountDetailsAction(data:FormData):Promise<ActionNavigation>{
 const t=await getTranslations('accountManagement.external');
 const userId=text(data,'userId'),page=UUID.test(userId)?`/admin/users/${userId}/account`:'/admin/users';
 try{
  await changeExternalAccountDetails(await getSession(),userId,{username:text(data,'username'),email:text(data,'email'),reason:text(data,'reason')});
 }catch(error){return go(data,`${page}?error=${encodeURIComponent(t(`error.${errorKey(error)}`))}`);}
 return go(data,`${page}?toast=${encodeURIComponent(t('saved'))}`);
}

export async function deleteExternalAccountAction(data:FormData):Promise<ActionNavigation>{
 const t=await getTranslations('accountManagement.external');
 const userId=text(data,'userId'),page=UUID.test(userId)?`/admin/users/${userId}/account`:'/admin/users';
 try{
  await deleteExternalAccount(await getSession(),userId,{reason:text(data,'reason'),confirmation:text(data,'confirmation')});
 }catch(error){return go(data,`${page}?error=${encodeURIComponent(t(`error.${errorKey(error)}`))}`);}
 return go(data,`/admin/users?toast=${encodeURIComponent(t('deleted'))}`);
}
