'use server';

import {redirect} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {getBrowserCommandSession} from '@/lib/session';
import {isGroupAdmin} from '@/lib/authz-model';
import {setAiStrictDisclosure} from '@/core/ai-sensitivity';
import {requestsClientNavigation,type ActionNavigation} from '@/lib/action-navigation';

const PAGE='/control-tower/agents/features';

/**
 * AI-native S6b — the strict disclosure switch ("send no names to the AI") beside the AI Centre controls, under the
 * same authority: a group administrator, as a person (never an agent). The database definer repeats the check
 * (app.ai_strict_disclosure_set, migration 9500), and the service appends the audit event in the same transaction.
 *
 * Saves without drawing the app frame again (ADR 0181 decision 4): <ActionNavigateForm> gets the next address back and
 * navigates in-app, so nothing is revalidated. A plain form submission is redirected instead.
 */
export async function setAiStrictDisclosureAction(form:FormData):Promise<ActionNavigation|void>{
 const client=requestsClientNavigation(form);
 const go=(href:string):ActionNavigation=>{if(client)return{navigate:href};redirect(href);};
 const ctx=await getBrowserCommandSession();
 const value=form.get('strict');
 let saved=false;
 if(ctx.userId&&!ctx.agent&&isGroupAdmin(ctx)&&(value==='true'||value==='false')){
  try{await setAiStrictDisclosure(ctx,value==='true');saved=true;}catch{saved=false;}
 }
 if(!saved){
  const t=await getTranslations('aiCentre.controls');
  return go(PAGE+'?error='+encodeURIComponent(t('saveFailed'))+'#ai-strict-disclosure');
 }
 return go(PAGE+'?toast=saved#ai-strict-disclosure');
}
