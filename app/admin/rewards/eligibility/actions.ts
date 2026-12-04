'use server';
/** Board 08405a0f — Eligibility & dates saves. Each keeps the app frame (ADR 0181 decision 4). A change saves the whole
 * settings (the page's values with the one changed date) through packs/rewards/organisation.ts, which runs the checks
 * (nothing is saved while one fails) and the 7960 definer, which checks again, moves the companies' calendar dates that
 * follow the cycle and re-projects the dates into the reviews not yet finally approved. A failed check comes back to the
 * page with the field, the date tried and why. */
import {redirect} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {getBrowserCommandSession} from '@/lib/session';
import {requestsClientNavigation,type ActionNavigation} from '@/lib/action-navigation';
import {RewardOrgError,rewardCycleSettingsDefaults,rewardCycleSettingsSchema,saveRewardCycleSettings,type RewardCycleSettings} from '@/packs/rewards/organisation';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE=/^\d{4}-\d{2}-\d{2}$/;
const FIELD=/^(joinedBefore|confirmedBy|confirmationPayChangeFrom|blockedFrom|blockedTo|offcycleBlockedFrom|offcycleBlockedTo|performanceYearFrom|performanceYearTo|snapshotDate|caseDecisionBy|windowOpens|due\.(bu|returned|bg|gr|ctro|ec|payroll))$/;
/** Dates that may be cleared: the resubmission date and (c0d8f827) the window opening date. */
const CLEARABLE=new Set(['due.returned','windowOpens']);
const str=(data:FormData,key:string)=>String(data.get(key)??'');
const go=(data:FormData,href:string):ActionNavigation=>{if(requestsClientNavigation(data))return{navigate:href};redirect(href);};
function page(data:FormData,extra:Record<string,string>={},hash=''){
 const cycle=str(data,'cycleId');
 // `v` changes on every save so the navigation always fetches the page (a hash-only change would not).
 const q=new URLSearchParams({...(UUID.test(cycle)?{cycle}:{}),...extra,v:Date.now().toString(36)}).toString();
 return `/admin/rewards/eligibility${q?`?${q}`:''}${hash}`;
}
async function save(data:FormData,settings:RewardCycleSettings,field:string,value:string){
 const t=await getTranslations('rewardEligibility');
 try{
  await saveRewardCycleSettings(await getBrowserCommandSession(),{cycleId:str(data,'cycleId'),expectedRevision:Number(str(data,'revision'))||0,settings,source:'dates'});
 }catch(error){
  if(!(error instanceof RewardOrgError))console.error('Eligibility & dates save failed',error);
  if(error instanceof RewardOrgError&&error.code==='invalid'&&error.issues.length){
   const issue=error.issues.find(i=>i.field===field)??error.issues[0];
   return go(data,page(data,{field:issue.field,value,issue:issue.key,...(issue.values?.date?{at:issue.values.date}:{})},`#ed-${issue.field.replace('.','-')}`));
  }
  return go(data,page(data,{error:t(`errors.${error instanceof RewardOrgError?error.code:'failed'}`)}));
 }
 return go(data,page(data,{toast:t('saved')},field?`#ed-${field.replace('.','-')}`:''));
}

/** One date changed on the page (v42 data-chg "sysd|dates.*"); an empty window opening date clears it. */
export async function saveEligibilityDateAction(data:FormData):Promise<ActionNavigation>{
 const field=str(data,'field'),value=str(data,'value');
 let settings:RewardCycleSettings;
 try{settings=rewardCycleSettingsSchema.parse(JSON.parse(str(data,'settings')));}catch{return go(data,page(data,{error:(await getTranslations('rewardEligibility'))('errors.invalid')}));}
 if(!FIELD.test(field)||!(DATE.test(value)||(CLEARABLE.has(field)&&value==='')))return go(data,page(data,{field,value,issue:'missing'},`#ed-${field.replace('.','-')}`));
 const next:RewardCycleSettings=field.startsWith('due.')
  ?{...settings,due:{...settings.due,[field.slice(4)]:value===''?null:value} as RewardCycleSettings['due']}
  :field==='windowOpens'&&value===''?{...settings,windowOpens:undefined}
  :{...settings,[field]:value} as RewardCycleSettings;
 return save(data,next,field,value);
}

/** "Reset eligibility and dates to default": v42's defaults in the cycle's year (the engine's defaults for the dates it
 *  already had), keeping the off-cycle Executive Chairman threshold. The window opening date has no default and is
 *  cleared (c0d8f827). */
export async function resetEligibilityAction(data:FormData):Promise<ActionNavigation>{
 const year=Number(str(data,'year')),grade=Number(str(data,'grade'))||22;
 if(!Number.isInteger(year)||year<2000||year>2200)return go(data,page(data,{error:(await getTranslations('rewardEligibility'))('errors.invalid')}));
 return save(data,{...rewardCycleSettingsDefaults(year),offcycleEcGrade:grade},'','');
}
