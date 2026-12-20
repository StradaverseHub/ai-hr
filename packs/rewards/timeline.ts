import 'server-only';
import {sql,type SQL} from 'drizzle-orm';
import {z} from 'zod';
import type {SessionContext,Tx} from '../../db/client';
import {withRewardsTenant} from '../../core/module-gate';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {recordRewardConfigChangeTx,rewardConfigLines,rewardConfigSummary} from './config-change';
import {REWARD_ROUTE_STEPS,rewardCycleSettingsSchema,rewardSettingsIssues,type RewardCycleSettings} from './organisation-model';
import {REWARD_TIMELINE_ROLES,rewardStepStarts,rewardTimelineCopySettings,rewardTimelineItemsFrom,rewardTimelineRemindersFrom,type RewardStepDates,type RewardStepStarts,
 type RewardTimelineItem,type RewardTimelineReminder} from './timeline-model';
import type {RewardRouteStepKey} from './organisation-model';
import type {RewardOrgCompany,RewardOrganisation} from './organisation';
import {ORGANISATION_NAME_DEFAULTS} from '../../lib/organisation-names';
/** Board 3c752416: the head of the business_unit level, as the default organisation names call it (BG CEO). */
const BG_CEO=ORGANISATION_NAME_DEFAULTS.en['role.businessGroupCeo'];
export * from './timeline-model';

/** Board 0015f666 — the cycle timeline's commands and reads (docs/adr/2026-12-08-reward-cycle-timeline.md).
 *
 * One owner per fact: the six approval steps' due (end) dates stay in reward_cycle_setting.settings.due (the cycle) and
 * reward_calendar (one company), their planned starts in settings.start and reward_calendar.*_start (saved through the
 * existing setting / company route owners in packs/rewards/organisation.ts); a step's display name and place, and every
 * added activity and milestone, in reward_cycle_timeline_item (migration 8880, definers only).
 *
 * Authority: reading as Organisation & route (app.reward_org_view_allowed) or Cycle readiness; every command Group
 * Rewards configuration (app.reward_org_edit_allowed: not while viewing as someone else), re-checked by the definer,
 * which locks the cycle and checks the expected revision. Each command writes one change-log row (area preparation,
 * shown in Activity) with the old and new values in the same transaction. No per-item loop: every definer is one call. */
export class RewardTimelineError extends Error{
 constructor(public code:'forbidden'|'invalid'|'changed'|'stepFixed'|'hasItems'|'noPrevious'|'tooMany'|'stepOrder',message:string){super(message);this.name='RewardTimelineError';}
}
const uuid=z.uuid();
const iso=z.iso.date();

function pgCode(error:unknown){return String((error as {code?:unknown})?.code??(error as {cause?:{code?:unknown}})?.cause?.code??'');}
function pgMessage(error:unknown){return String((error as {message?:unknown})?.message??'')+' '+String((error as {cause?:{message?:unknown}})?.cause?.message??'');}
function mapError(error:unknown):never{
 const code=pgCode(error),message=pgMessage(error);
 if(code==='42501')throw new RewardTimelineError('forbidden','Group Rewards configuration authority is required.');
 if(code==='55000')throw new RewardTimelineError('changed','The timeline changed in another session. Reload before saving.');
 if(code==='22023'&&message.includes('step-fixed'))throw new RewardTimelineError('stepFixed','An approval step cannot be deleted.');
 if(code==='22023'&&message.includes('has-items'))throw new RewardTimelineError('hasItems','This cycle already has its own items.');
 if(code==='22023'&&message.includes('no-previous'))throw new RewardTimelineError('noPrevious','There is no previous reward year to copy.');
 if(code==='22023'&&message.includes('too-many-items'))throw new RewardTimelineError('tooMany','A cycle can have at most 200 items.');
 if(code==='22023'&&message.includes('step-order'))throw new RewardTimelineError('stepOrder','The approval steps keep their route order.');
 if(code==='22023'||code==='23514')throw new RewardTimelineError('invalid','Check the item and try again.');
 throw error;
}

export type RewardTimelineRead={items:RewardTimelineItem[];starts:Record<string,RewardStepStarts>;previous:boolean};
/** The cycle's timeline (items, step names and places, each company's own planned starts, whether last year can be
 *  copied) as one SQL expression for a page statement; null without the view authority. */
export const rewardTimelineSql=(cycleId:string|SQL)=>sql`app.reward_timeline_items(${cycleId}::uuid)`;
export function rewardTimelineFrom(raw:unknown):RewardTimelineRead|null{
 if(!raw||typeof raw!=='object')return null;
 const r=raw as {items?:unknown;starts?:Record<string,Record<string,unknown>>;previous?:unknown};
 const starts=Object.fromEntries(Object.entries(r.starts??{}).map(([company,s])=>[company,Object.fromEntries(REWARD_ROUTE_STEPS.map(k=>[k,typeof s?.[k]==='string'?String(s[k]).slice(0,10):null]))]));
 return{items:rewardTimelineItemsFrom(r.items),starts,previous:!!r.previous};
}
/** Where each review is now, as the approval step it waits on (a step is overdue past its due date while a company in
 *  view is there). */
const AT_STEP:Record<string,RewardRouteStepKey>={draft:'bu',bg:'bg',gr:'gr',ctro:'ctro',ec:'ec',approved:'payroll'};
export type RewardTimelineScope={datesValue:string;company:RewardOrgCompany|null;unit:{id:string;name:string}|null;units:{id:string;name:string}[];
 due:RewardStepDates;starts:RewardStepDates;windowStart:string;revision:number;atStep:RewardRouteStepKey[];
 /** The starts actually saved for this scope (absent = the previous step's due date): kept when only an end moves. */
 ownStarts:RewardStepStarts};
/** The Dates for scope of the page and its downloads: '' (all companies, the cycle's dates), 'u:<Business Unit>' (the
 *  cycle's dates, that unit's items) or 'c:<company>' (that company's own dates and starts where set, its items). */
export function rewardTimelineScope(data:RewardOrganisation,datesParam:string):RewardTimelineScope{
 const company=datesParam.startsWith('c:')?data.companies.find(c=>c.companyId===datesParam.slice(2))??null:null;
 const units=[...new Map(data.companies.filter(c=>c.businessUnitId).map(c=>[c.businessUnitId!,{id:c.businessUnitId!,name:c.businessUnit??''}])).values()].sort((a,b)=>a.name.localeCompare(b.name));
 const unit=datesParam.startsWith('u:')?units.find(u=>u.id===datesParam.slice(2))??null:null;
 const cal=company?.calendar;
 const due=Object.fromEntries(REWARD_ROUTE_STEPS.map(k=>[k,cal&&REWARD_ROUTE_STEPS.every(x=>cal[x])?cal[k]!:data.settings.due[k]])) as RewardStepDates;
 // c0d8f827: the first step starts on the window opening date set in Eligibility & dates, when it is set.
 const windowStart=data.settings.windowOpens&&data.settings.windowOpens<=due.bu?data.settings.windowOpens:data.settings.offcycleBlockedFrom<=due.bu?data.settings.offcycleBlockedFrom:due.bu;
 const own=company?Object.fromEntries(Object.entries(data.timeline?.starts[company.companyId]??{}).filter(([,v])=>v)):{};
 const inScope=data.companies.filter(c=>company?c.companyId===company.companyId:unit?c.businessUnitId===unit.id:true);
 return{datesValue:company?`c:${company.companyId}`:unit?`u:${unit.id}`:'',company,unit,units,due,windowStart,
  starts:rewardStepStarts(due,{...data.settings.start,...own},windowStart),ownStarts:company?own:{...data.settings.start},revision:company?cal?.revision??0:data.revision,
  atStep:[...new Set(inScope.flatMap(c=>c.status&&AT_STEP[c.status]?[AT_STEP[c.status]]:[]))]};
}

/** The viewer's reminders (Rewards Home) as one SQL expression. */
export const rewardTimelineRemindersSql=()=>sql`app.reward_timeline_reminders(${todayInKualaLumpur()}::date)`;
export const rewardTimelineReminders=(raw:unknown):RewardTimelineReminder[]=>rewardTimelineRemindersFrom(raw);

const ROLE_LABEL:Record<string,string>={bu:'Company CEO',bg:BG_CEO,gr:'Group Rewards',ctro:'CTRO',ec:'Executive Chairman',pbp:'PBP',payroll:'Payroll'};
const KIND_LABEL:Record<string,string>={step:'Approval step',activity:'Activity',milestone:'Milestone'};
type ItemJson={id:string;kind:string;stepKey:string|null;name:string|null;ownerRole:string|null;start:string|null;end:string|null;applies:unknown;note:string|null;position:number;doneAt:string|null;revision:number};
const appliesText=(a:unknown)=>{const o=(a??{}) as {units?:string[];companies?:string[]};return o.units?.length?`${o.units.length} Business Unit(s)`:o.companies?.length?`${o.companies.length} company(ies)`:'All companies';};
const itemFlat=(i:ItemJson|null):Record<string,string|null>|null=>i?{name:i.name,kind:KIND_LABEL[i.kind]??i.kind,owner:i.ownerRole?ROLE_LABEL[i.ownerRole]??i.ownerRole:null,
 start:i.start?String(i.start).slice(0,10):null,end:i.end?String(i.end).slice(0,10):null,applies:appliesText(i.applies),note:i.note,done:i.doneAt?'Done':null}:null;
const ITEM_FIELD:Record<string,string>={name:'Name',kind:'Type',owner:'Owner',start:'Start',end:'End',applies:'Applies to',note:'Note',done:'Marked done'};

/** One definer call and the cycle's name, in one statement. */
async function call<R>(tx:Tx,cycleId:string,command:SQL){
 const [row]=await tx.execute<{r:R;name:string|null}>(sql`select ${command} as r,c.name from (select 1) one
  left join reward_cycle c on c.id=${cycleId}::uuid and c.tenant_id=app.current_tenant_id()`).catch(mapError);
 return{r:row!.r,name:row?.name??''};
}
async function logItem(tx:Tx,ctx:SessionContext,cycleId:string,name:string,action:string,reason:string,r:{before:ItemJson|null;after:ItemJson|null}){
 const item=r.after??r.before,label=item?.kind==='step'?(item.name??ROLE_LABEL[item.stepKey??'']??item.stepKey??''):item?.name??'';
 const itemLabel=`Organisation & route · ${name} · Timeline · ${label}`;
 const lines=rewardConfigLines(itemFlat(r.before),itemFlat(r.after)??{},key=>`${ITEM_FIELD[key]??key} · ${label}`);
 await recordRewardConfigChangeTx(tx,ctx,{area:'preparation',action,itemId:cycleId,itemLabel,companyIds:[],versionRef:item?String(item.revision+(r.after?0:1)):null,
  reason,summary:rewardConfigSummary({area:'preparation',itemLabel,lines})});
}

const appliesSchema=z.union([z.object({all:z.literal(true)}).strict(),z.object({units:z.array(uuid).min(1).max(100)}).strict(),z.object({companies:z.array(uuid).min(1).max(100)}).strict()]);
const itemSchema=z.object({cycleId:uuid,id:uuid.nullable(),expectedRevision:z.number().int().nonnegative(),
 item:z.discriminatedUnion('kind',[
  z.object({kind:z.literal('step'),stepKey:z.enum(REWARD_ROUTE_STEPS),name:z.string().trim().max(120).nullable()}).strict(),
  z.object({kind:z.enum(['activity','milestone']),name:z.string().trim().min(1).max(120),ownerRole:z.enum(REWARD_TIMELINE_ROLES).nullable(),start:iso,end:iso.nullable(),
   applies:appliesSchema,note:z.string().trim().max(500).nullable(),position:z.number().int().min(0).max(1_000_000).nullable().optional()}).strict(),
 ])}).strict();
/** Add an activity or milestone (id null, expected revision 0), change one, or rename an approval step (its name only;
 *  a blank name brings the usual step name back). An activity's end is on or after its start; a milestone is one day. */
export async function saveRewardTimelineItem(ctx:SessionContext,raw:unknown){
 const p=itemSchema.safeParse(raw);if(!p.success)throw new RewardTimelineError('invalid','Check the item and try again.');
 const {cycleId,id,expectedRevision,item}=p.data;
 if(item.kind==='activity'&&item.end&&item.end<item.start)throw new RewardTimelineError('invalid','The end date is before the start date.');
 const payload=item.kind==='step'?{...item,name:item.name||null}:{...item,end:item.kind==='milestone'?item.start:item.end??item.start};
 return withRewardsTenant(ctx,async tx=>{
  const {r,name}=await call<{before:ItemJson|null;after:ItemJson}>(tx,cycleId,sql`app.reward_timeline_item_save(${cycleId}::uuid,${id}::uuid,${expectedRevision},${JSON.stringify(payload)}::jsonb)`);
  await logItem(tx,ctx,cycleId,name,r.before?'timeline-changed':'timeline-added',r.before?'Organisation & route: timeline item changed.':'Organisation & route: timeline item added.',r);
  return{id:r.after.id,revision:r.after.revision};
 });
}

const refSchema=z.object({cycleId:uuid,id:uuid,expectedRevision:z.number().int().positive()}).strict();
/** Delete an added activity or milestone (kept as history). An approval step is never deleted. */
export async function deleteRewardTimelineItem(ctx:SessionContext,raw:unknown){
 const p=refSchema.safeParse(raw);if(!p.success)throw new RewardTimelineError('invalid','Choose an item.');
 return withRewardsTenant(ctx,async tx=>{
  const {r,name}=await call<{before:ItemJson;after:null}>(tx,p.data.cycleId,sql`app.reward_timeline_item_delete(${p.data.cycleId}::uuid,${p.data.id}::uuid,${p.data.expectedRevision})`);
  await logItem(tx,ctx,p.data.cycleId,name,'timeline-deleted','Organisation & route: timeline item deleted.',r);
  return{deleted:true};
 });
}

const doneSchema=refSchema.extend({done:z.boolean()}).strict();
/** Mark an activity or milestone done (it is no longer overdue or reminded), or not done again. */
export async function markRewardTimelineItemDone(ctx:SessionContext,raw:unknown){
 const p=doneSchema.safeParse(raw);if(!p.success)throw new RewardTimelineError('invalid','Choose an item.');
 return withRewardsTenant(ctx,async tx=>{
  const {r,name}=await call<{before:ItemJson;after:ItemJson}>(tx,p.data.cycleId,sql`app.reward_timeline_item_done(${p.data.cycleId}::uuid,${p.data.id}::uuid,${p.data.expectedRevision},${p.data.done})`);
  await logItem(tx,ctx,p.data.cycleId,name,'timeline-done',p.data.done?'Organisation & route: timeline item marked done.':'Organisation & route: timeline item marked not done.',r);
  return{revision:r.after.revision};
 });
}

const orderSchema=z.object({cycleId:uuid,order:z.array(z.string().max(40)).min(6).max(220)}).strict();
/** The order of the whole timeline (every added item's id and 'step:bu' .. 'step:payroll'; the steps in route order),
 *  rewritten in one statement. */
export async function reorderRewardTimeline(ctx:SessionContext,raw:unknown){
 const p=orderSchema.safeParse(raw);if(!p.success)throw new RewardTimelineError('invalid','Unknown order.');
 return withRewardsTenant(ctx,async tx=>{
  const {r,name}=await call<{moved:number}>(tx,p.data.cycleId,sql`app.reward_timeline_item_reorder(${p.data.cycleId}::uuid,${JSON.stringify(p.data.order)}::jsonb)`);
  const moved=r.moved;
  if(moved){
   const itemLabel=`Organisation & route · ${name} · Timeline`;
   await recordRewardConfigChangeTx(tx,ctx,{area:'preparation',action:'timeline-reordered',itemId:p.data.cycleId,itemLabel,companyIds:[],reason:'Organisation & route: timeline items reordered.',
    summary:rewardConfigSummary({area:'preparation',itemLabel,lines:[{key:'order',label:'Timeline order',before:null,after:`${moved} item(s) moved`}]})});
  }
  return{moved};
 });
}

const DUE_LABEL:Record<string,string>={'due.bu':'Company CEO submits','due.returned':'Company CEO resubmits after a return','due.bg':`${BG_CEO} approves`,'due.gr':'Group Rewards sends on',
 'due.ctro':'CTRO sends on','due.ec':'Executive Chairman approves','due.payroll':'Payroll date'};
const routeFlat=(s:RewardCycleSettings|null)=>s?{...Object.fromEntries(Object.entries(s.due).map(([k,v])=>[`due.${k}`,v??null])),
 ...Object.fromEntries(REWARD_ROUTE_STEPS.map(k=>[`start.${k}`,s.start?.[k]??null]))}:null;
const copySchema=z.object({cycleId:uuid}).strict();
/** Copy from last year: last year's added items, step names and places, and its step dates (due and planned starts),
 *  each moved on by one year (29 February becomes 28 February), in one transaction. Refused when this cycle already has
 *  added items or there is no previous reward year. The step dates go through the cycle settings owner
 *  (app.reward_cycle_setting_save, which also moves the companies' dates that follow the cycle). */
export async function copyRewardTimelineFromLastYear(ctx:SessionContext,raw:unknown){
 const p=copySchema.safeParse(raw);if(!p.success)throw new RewardTimelineError('invalid','Choose a cycle.');
 return withRewardsTenant(ctx,async tx=>{
  const {r,name}=await call<{items:number;steps:number;year:number;settings:unknown;current:{settings:unknown;revision:number}|null}>(tx,p.data.cycleId,
   sql`app.reward_timeline_copy_previous_year(${p.data.cycleId}::uuid)`);
  const itemLabel=`Organisation & route · ${name} · Timeline`;
  const current=rewardCycleSettingsSchema.safeParse(r.current?.settings);
  const copied=current.success?rewardTimelineCopySettings(current.data,r.settings):null;
  let dateLines:ReturnType<typeof rewardConfigLines>=[];
  // Last year's dates are copied only when this year's settings are saved and the moved dates pass the same checks.
  if(copied&&!rewardSettingsIssues(copied).length){
   await tx.execute(sql`select app.reward_cycle_setting_save(${p.data.cycleId}::uuid,${r.current!.revision},${JSON.stringify({...copied,due:{...copied.due,returned:copied.due.returned??null}})}::jsonb,${todayInKualaLumpur()}::date)`).catch(mapError);
   dateLines=rewardConfigLines(routeFlat(current.success?current.data:null),routeFlat(copied)!,key=>DUE_LABEL[key]??(key.startsWith('start.')?`Start · ${key.slice(6)}`:key));
  }
  await recordRewardConfigChangeTx(tx,ctx,{area:'preparation',action:'timeline-copied',itemId:p.data.cycleId,itemLabel,companyIds:[],reason:`Organisation & route: timeline copied from ${r.year}.`,
   summary:rewardConfigSummary({area:'preparation',itemLabel,lines:[{key:'copied',label:`Items copied from ${r.year}`,before:null,after:String(r.items)},...dateLines]})});
  return{items:r.items,dates:dateLines.length>0,year:r.year};
 });
}
