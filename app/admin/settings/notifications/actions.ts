'use server';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getSession } from '@/lib/session';
import { saveNotificationEmailPolicy, retryNotificationEmail } from '@/core/notification-email';
import {retryAccountEmail} from '@/core/auth';
import {getTranslations} from 'next-intl/server';
import {requireIdentityEmailAdmin} from '@/lib/identity/email-settings';
import {requestsClientNavigation,type ActionNavigation} from '@/lib/action-navigation';
export async function saveWorkflowEmailPolicy(form:FormData) {
  const session=await getSession();
  try{await saveNotificationEmailPolicy(session,form.getAll('category').map(String));}catch{redirect('/admin/settings/notifications?error=save');}
  revalidatePath('/admin/settings/notifications');redirect('/admin/settings/notifications?saved=1');
}
export async function retryWorkflowEmail(form:FormData) {
  const session=await getSession();
  try{await retryNotificationEmail(session,String(form.get('deliveryId')??''),form.get('acknowledged')==='true');}catch{redirect('/admin/settings/notifications?error=retry');}
  revalidatePath('/admin/settings/notifications');redirect('/admin/settings/notifications?saved=1');
}
/**
 * Resend or reissue an account email. Board 0735d1b7: Resend on a pending person's activation page returns to that page.
 *
 * The activation page posts through <ActionNavigateForm> (ADR 0181 rule 4, lib/action-navigation.ts): the action then
 * answers with the page's address and its feedback, revalidates nothing, and the client navigates in-app, so the app
 * frame is not drawn again. The settings pages still post a plain form, which revalidates and redirects as before.
 */
export async function retryAccountEmailAction(form:FormData):Promise<ActionNavigation|void>{
  const client=requestsClientNavigation(form);
  const go=(href:string):ActionNavigation=>{if(client)return{navigate:href};redirect(href);};
  const returnTo=String(form.get('returnTo')??'');
  const activation=/^\/admin\/users\/activation\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(returnTo)?returnTo:null;
  const path=activation??(returnTo==='/admin/settings/email'?'/admin/settings/email':'/admin/settings/notifications');
  // A form kind selects the stronger guard; it grants no capability. Core/RLS refuse recovery
  // without the verified installation actor, even if a caller claims this is an invitation.
  const identity=form.get('kind')==='recovery'?await requireIdentityEmailAdmin():null;
  const session=identity?.session??await getSession();
  try{
    await retryAccountEmail(session,String(form.get('deliveryId')??''),form.get('acknowledged')==='true',identity?.actor);
  }catch{
    if(activation)return go(`${activation}?error=${encodeURIComponent((await getTranslations('admin.users.activation'))('resendFailed'))}`);
    return go(`${path}?error=account-retry`);
  }
  if(!client){revalidatePath('/admin/users');revalidatePath('/admin/settings/email');revalidatePath('/admin/settings/notifications');}
  if(activation)return go(`${activation}?toast=${encodeURIComponent((await getTranslations('admin.users.activation'))('resent'))}`);
  return go(`${path}?accountRetry=1`);
}
