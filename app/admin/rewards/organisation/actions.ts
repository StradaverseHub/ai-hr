'use server';
/** Boards ae15b9d4 — Organisation & route saves. Each keeps the app frame (ADR 0181 decision 4): from an
 * <ActionNavigateForm> it returns where to go; from a plain form it redirects without revalidating the layout. The
 * owner (packs/rewards/organisation.ts and the 7960 definers, PAT through the PAT Inputs owner) re-checks the Group
 * Rewards authority, the cycle, the person and the dates in its transaction. */
import {redirect} from 'next/navigation';
import {getLocale,getTranslations} from 'next-intl/server';
import {getBrowserCommandSession} from '@/lib/session';
import {requestsClientNavigation,type ActionNavigation} from '@/lib/action-navigation';
import {z} from 'zod';
import {RewardTimelineError,copyRewardTimelineFromLastYear,deleteRewardTimelineItem,markRewardTimelineItemDone,reorderRewardTimeline,saveRewardTimelineItem} from '@/packs/rewards/timeline';
import {RewardOrgError,decideRewardOrgChange,markRewardOrgChangesReviewed,rewardAddDays,rewardCycleSettingsSchema,saveRewardCompanyRoute,saveRewardCycleSettings,saveRewardOrgGrid,saveRewardOrgPat,searchRewardOrgEmployees,setRewardOrgSeat,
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
type IslandResult={ok:true}|{error:string};
async function islandError(error:unknown):Promise<{error:string}>{
 if(!(error instanceof RewardOrgError)&&!(error instanceof RewardTimelineError))console.error('Organisation & route timeline save failed',error);
 const t=await getTranslations('rewardOrganisation');
 if(error instanceof RewardTimelineError)return{error:['forbidden','invalid','changed'].includes(error.code)?t(`errors.${error.code}`):t(`route.errors.${error.code}`)};
 const issue=error instanceof RewardOrgError?error.issues[0]:undefined;
 if(issue&&issue.key!=='missing')return{error:t(`issues.${issue.key}`,{date:''})};
 return{error:t(`errors.${error instanceof RewardOrgError?error.code:'failed'}`)};
}
const stepDatesSchema=z.object({cycleId:z.string(),companyId:z.string().nullable(),expectedRevision:z.number().int().nonnegative(),step:z.enum(REWARD_ROUTE_STEPS),
 start:z.string().regex(DATE).nullable(),end:z.string().regex(DATE),settings:z.unknown().optional(),due:z.record(z.string(),z.string()).optional()}).strict();
/** 0015f666: one approval step's start and end (a dragged bar end or typed dates): the cycle's dates, or one company's
 *  own when a company is picked under Dates for. Steps may overlap (a warning, not a block); the start is on or before
 *  the end. The owner (saveRewardCycleSettings / saveRewardCompanyRoute) checks everything again. An island action:
 *  it answers with a value and the timeline redraws the page keeping the frame. */
export async function moveRouteDueAction(payload:unknown):Promise<IslandResult>{
 try{
  const p=stepDatesSchema.safeParse(payload);if(!p.success)throw new RewardOrgError('invalid','Pick a date.');
  const {cycleId,companyId,expectedRevision,step,start,end}=p.data,session=await getBrowserCommandSession();
  if(start&&start>end)throw new RewardOrgError('invalid','A step cannot start after it ends.',[{field:`start.${step}`,key:'startAfterEnd',values:{date:end}}]);
  if(companyId){
   const due=Object.fromEntries(REWARD_ROUTE_STEPS.map(k=>[k,String(p.data.due?.[k]??'')])) as Record<RewardRouteStepKey,string>;
   await saveRewardCompanyRoute(session,{cycleId,companyId,expectedRevision,due:{...due,[step]:end,start:{[step]:start}}});
  }else{
   const settings=rewardCycleSettingsSchema.safeParse(p.data.settings);if(!settings.success)throw new RewardOrgError('invalid','Unknown settings.');
   const s=settings.data,due={...s.due,[step]:end} as typeof s.due;
   // v42 gShift: moving the Company CEO date past the resubmission date moves that one day after it.
   if(step==='bu'&&due.returned&&due.returned<=end)due.returned=rewardAddDays(end,1);
   await saveRewardCycleSettings(session,{cycleId,expectedRevision,settings:{...s,due,start:{...s.start,[step]:start}},source:'route'});
  }
  return{ok:true};
 }catch(error){return islandError(error);}
}

/** 0015f666: add, change or rename a timeline item (an activity, a milestone or an approval step's name). */
export async function saveTimelineItemAction(payload:unknown):Promise<IslandResult>{
 try{await saveRewardTimelineItem(await getBrowserCommandSession(),payload);return{ok:true};}catch(error){return islandError(error);}
}
/** 0015f666: delete an added activity or milestone (an approval step cannot be deleted). */
export async function deleteTimelineItemAction(payload:unknown):Promise<IslandResult>{
 try{await deleteRewardTimelineItem(await getBrowserCommandSession(),payload);return{ok:true};}catch(error){return islandError(error);}
}
/** 0015f666: Mark done (or not done again). */
export async function markTimelineItemDoneAction(payload:unknown):Promise<IslandResult>{
 try{await markRewardTimelineItemDone(await getBrowserCommandSession(),payload);return{ok:true};}catch(error){return islandError(error);}
}
/** 0015f666: the order of the whole timeline after a drag or ↑ ↓ (the steps keep their route order). */
export async function reorderTimelineAction(payload:unknown):Promise<IslandResult>{
 try{await reorderRewardTimeline(await getBrowserCommandSession(),payload);return{ok:true};}catch(error){return islandError(error);}
}
/** 0015f666: Copy from last year (items, step names and places, step dates; one year on). */
export async function copyTimelineAction(payload:unknown):Promise<IslandResult>{
 try{await copyRewardTimelineFromLastYear(await getBrowserCommandSession(),payload);return{ok:true};}catch(error){return islandError(error);}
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
