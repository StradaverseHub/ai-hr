'use server';
/** Boards ae15b9d4 — Organisation & route saves. Each keeps the app frame (ADR 0181 decision 4): from an
 * <ActionNavigateForm> it returns where to go; from a plain form it redirects without revalidating the layout. The
 * owner (packs/rewards/organisation.ts and the 7960 definers, PAT through the PAT Inputs owner) re-checks the Group
 * Rewards authority, the cycle, the person and the dates in its transaction. */
import {redirect} from 'next/navigation';
import {getLocale,getTranslations} from 'next-intl/server';
import {getBrowserCommandSession} from '@/lib/session';
import {requestsClientNavigation,type ActionNavigation} from '@/lib/action-navigation';
import {RewardOrgError,decideRewardOrgChange,markRewardOrgChangesReviewed,rewardCycleSettingsSchema,rewardShiftRouteDue,saveRewardCompanyRoute,saveRewardCycleSettings,saveRewardOrgGrid,saveRewardOrgPat,searchRewardOrgEmployees,setRewardOrgSeat,
 type RewardOrgGridReview,
 REWARD_ROUTE_STEPS,type RewardRouteStepKey} from '@/packs/rewards/organisation';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE=/^\d{4}-\d{2}-\d{2}$/;
const str=(data:FormData,key:string)=>String(data.get(key)??'');
const go=(data:FormData,href:string):ActionNavigation=>{if(requestsClientNavigation(data))return{navigate:href};redirect(href);};
function page(data:FormData,extra:Record<string,string>={},hash=''){
 const cycle=str(data,'cycleId'),route=str(data,'routeCompany');
 // `v` changes on every save: a navigation that changed only the #anchor would keep the page as it was (Next draws a
 // hash-only change without fetching), so the saved values would not show.
 const q=new URLSearchParams({...(UUID.test(cycle)?{cycle}:{}),...(UUID.test(route)?{route}:{}),...extra,v:Date.now().toString(36)}).toString();
 return `/admin/rewards/organisation${q?`?${q}`:''}${hash}`;
}
async function failed(data:FormData,error:unknown,hash=''){
 if(!(error instanceof RewardOrgError))console.error('Organisation & route save failed',error);
 const t=await getTranslations('rewardOrganisation');
 const key=error instanceof RewardOrgError?error.code:'failed';
 const issue=error instanceof RewardOrgError?error.issues[0]:undefined;
 const locale=await getLocale(),at=issue?.values?.date&&/^\d{4}-\d{2}-\d{2}$/.test(issue.values.date)?', '+new Intl.DateTimeFormat(locale==='en'?'en-GB':locale,{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${issue.values.date}T00:00:00Z`)):'';
 return go(data,page(data,{error:issue&&issue.key!=='missing'?t(`issues.${issue.key}`,{date:at}):t(`errors.${key}`)},hash));
}

/** Name or clear the Company CEO, BU CEO or PBP. */
export async function setOrgSeatAction(data:FormData):Promise<ActionNavigation>{
 const scope=str(data,'scopeId'),hash=`#org-${str(data,'companyId')}`;
 try{
  const employment=str(data,'employmentId');
  await setRewardOrgSeat(await getBrowserCommandSession(),{cycleId:str(data,'cycleId'),seat:str(data,'seat'),scopeId:scope,employmentId:UUID.test(employment)?employment:null});
 }catch(error){return failed(data,error,hash);}
 return go(data,page(data,{},hash));
}

/** Active employees for a picker (name or employee code; at most 20). Editors only; others get nothing. */
export async function searchOrgEmployeesAction(query:string){
 try{return await searchRewardOrgEmployees(await getBrowserCommandSession(),String(query??'').slice(0,80));}
 catch(error){if(!(error instanceof RewardOrgError))console.error('Organisation & route search failed',error);return [];}
}

function settingsFrom(data:FormData){
 try{return rewardCycleSettingsSchema.parse(JSON.parse(str(data,'settings')));}catch{throw new RewardOrgError('invalid','Unknown settings.');}
}
/** Move one route due date: the cycle's dates, or one company's when a company is picked on the timeline. The date is
 *  kept after the step ahead of it and before the step after it (v42 gShift); the owner checks the order again. */
export async function moveRouteDueAction(data:FormData):Promise<ActionNavigation>{
 try{
  const step=str(data,'step') as RewardRouteStepKey,target=str(data,'date'),company=str(data,'routeCompany');
  if(!REWARD_ROUTE_STEPS.includes(step)||!DATE.test(target))throw new RewardOrgError('invalid','Pick a date.');
  const windowStart=str(data,'windowStart'),session=await getBrowserCommandSession();
  if(UUID.test(company)){
   const due=JSON.parse(str(data,'due')) as Record<RewardRouteStepKey,string>;
   const next=rewardShiftRouteDue(due,DATE.test(windowStart)?windowStart:due.bu,step,target);
   if(next)await saveRewardCompanyRoute(session,{cycleId:str(data,'cycleId'),companyId:company,expectedRevision:Number(str(data,'revision'))||0,due:{...due,[step]:next} as Record<RewardRouteStepKey,string>});
  }else{
   const settings=settingsFrom(data),next=rewardShiftRouteDue(settings.due,settings.offcycleBlockedFrom,step,target);
   if(next){
    const due={...settings.due,[step]:next} as typeof settings.due;
    // v42 gShift: moving the Company CEO date past the resubmission date moves that one day after it.
    if(step==='bu'&&due.returned&&due.returned<=next)due.returned=new Date(Date.parse(`${next}T00:00:00Z`)+86_400_000).toISOString().slice(0,10);
    await saveRewardCycleSettings(session,{cycleId:str(data,'cycleId'),expectedRevision:Number(str(data,'revision'))||0,settings:{...settings,due},source:'route'});
   }
  }
 }catch(error){return failed(data,error,'#org-route');}
 return go(data,page(data,{},'#org-route'));
}

/** Off-cycle: Executive Chairman approves from JG n (cycle setting). */
export async function setEcGradeAction(data:FormData):Promise<ActionNavigation>{
 try{
  const grade=Number(str(data,'grade'));
  await saveRewardCycleSettings(await getBrowserCommandSession(),{cycleId:str(data,'cycleId'),expectedRevision:Number(str(data,'revision'))||0,settings:{...settingsFrom(data),offcycleEcGrade:grade},source:'grade'});
 }catch(error){return failed(data,error,'#org-grades');}
 return go(data,page(data,{},'#org-grades'));
}

const cents=(value:string)=>{const v=value.replace(/[,\s]/g,'');if(v==='')return null;if(!/^-?\d+(\.\d{1,2})?$/.test(v))throw new RewardOrgError('invalid','Enter PAT in ringgit.');return Math.round(Number(v)*100);};
/** PAT target or achieved for one company (through the PAT Inputs owner). A change reaching a review beyond the BU CEO
 *  comes back for confirmation with a reason, as on PAT Inputs. */
export async function savePatAction(data:FormData):Promise<ActionNavigation>{
 const company=str(data,'companyId'),hash=`#org-${company}`;
 try{
  const target=cents(str(data,'target')),achieved=cents(str(data,'achieved')),forecast=str(data,'forecast')===''?null:Number(str(data,'forecast'));
  const result=await saveRewardOrgPat(await getBrowserCommandSession(),{year:Number(str(data,'year')),companyId:company,expectedRevision:Number(str(data,'revision'))||0,
   targetCents:target,achievedCents:achieved,forecastCents:Number.isSafeInteger(forecast)?forecast:null,targetMonthsBp:Number(str(data,'targetMonthsBp'))||20000,
   ...(str(data,'digest')?{summaryDigest:str(data,'digest'),reason:str(data,'reason')}:{})});
  if('review' in result)return go(data,page(data,{pat:company,target:str(data,'target'),achieved:str(data,'achieved'),digest:result.review.digest,reach:String(result.review.affected)},hash));
 }catch(error){return failed(data,error,hash);}
 const t=await getTranslations('rewardOrganisation');
 return go(data,page(data,{toast:t('toast.saved')},hash));
}

/** Board 3ce28eef: mark the year's organisation changes reviewed (all, or the one named) for the whole team. */
export async function markOrgChangesReviewedAction(data:FormData):Promise<ActionNavigation>{
 const id=str(data,'changeId'),year=Number(str(data,'year'));
 try{await markRewardOrgChangesReviewed(await getBrowserCommandSession(),{year,ids:UUID.test(id)?[id]:null});}
 catch(error){return failed(data,error,'#org-changes');}
 return go(data,page(data,{},'#org-changes'));
}

/** Board 3ce28eef: Apply or Keep an organisation change for a review past Draft, with a reason. */
export async function decideOrgChangeAction(data:FormData):Promise<ActionNavigation>{
 const hash=`#org-${str(data,'companyId')}`;
 try{await decideRewardOrgChange(await getBrowserCommandSession(),{changeId:str(data,'changeId'),decision:str(data,'decision'),reason:str(data,'reason')});}
 catch(error){return failed(data,error,hash);}
 return go(data,page(data,{},hash));
}

/** Board 27025296: the Companies grid's "Save changes (n)" (an island action that answers with a value; the grid then
 *  redraws the page keeping the frame). `review` asks for a reason before a PAT change that reaches a review already on
 *  its approval route; `error` is the message to show (nothing was saved). */
export async function saveOrgGridAction(payload:unknown):Promise<{saved:true;changed:number}|{review:RewardOrgGridReview}|{error:string}>{
 try{return await saveRewardOrgGrid(await getBrowserCommandSession(),payload);}
 catch(error){
  if(!(error instanceof RewardOrgError))console.error('Organisation & route grid save failed',error);
  const t=await getTranslations('rewardOrganisation');
  return{error:t(`errors.${error instanceof RewardOrgError?error.code:'failed'}`)};
 }
}
