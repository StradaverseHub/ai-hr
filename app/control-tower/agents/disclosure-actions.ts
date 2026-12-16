'use server';

import {redirect} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {getBrowserCommandSession} from '@/lib/session';
import {isGroupAdmin} from '@/lib/authz-model';
import {setAiStrictDisclosure} from '@/core/ai-sensitivity';
import {requestsClientNavigation,type ActionNavigation} from '@/lib/action-navigation';

const PAGE='/control-tower/agents/features';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * AI-native S6b — one company's strict disclosure switch ("send no names to the AI") beside the AI Centre controls,
 * under the same authority: a group administrator, as a person (never an agent). The database definer repeats the
 * check and that the company is the tenant's (app.ai_strict_disclosure_set, migration 9500), and the service appends the
 * audit event in the same transaction.
 *
 * Saves without drawing the app frame again (ADR 0181 decision 4): <ActionNavigateForm> gets the next address back and
 * navigates in-app, so nothing is revalidated. A plain form submission is redirected instead.
 */
export async function setAiStrictDisclosureAction(form:FormData):Promise<ActionNavigation|void>{
 const client=requestsClientNavigation(form);
 const go=(href:string):ActionNavigation=>{if(client)return{navigate:href};redirect(href);};
 const ctx=await getBrowserCommandSession();
 const value=form.get('strict'),companyId=form.get('companyId');
 let saved=false;
 if(ctx.userId&&!ctx.agent&&isGroupAdmin(ctx)&&(value==='true'||value==='false')&&typeof companyId==='string'&&UUID.test(companyId)){
  try{await setAiStrictDisclosure(ctx,companyId,value==='true');saved=true;}catch{saved=false;}
 }
 if(!saved){
  const t=await getTranslations('aiCentre.controls');
  return go(PAGE+'?error='+encodeURIComponent(t('saveFailed'))+'#ai-strict-disclosure');
 }
 return go(PAGE+'?toast=saved#ai-strict-disclosure');
}
