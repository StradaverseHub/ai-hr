import 'server-only';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import type {SessionContext,Tx} from '../../db/client';
import {withRewardsTenant} from '../../core/module-gate';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {recordRewardConfigChangeTx,rewardConfigLines,rewardConfigSummary,type RewardConfigAffected} from './config-change';
import {previewRewardPatBatch,saveRewardPatBatch,saveRewardPatBatchTx} from './pat-inputs';
import {lockAccessConfigurationWriteTx} from '../../core/access-configuration-lock';
import {rewardPageRowSql} from './page-rows';
import {rewardOffcycleSectionFrom,type RewardOffcycleSection,type RewardOffcycleSectionRaw} from './offcycle-section';
import {rewardTimelineFrom,rewardTimelineSql,type RewardTimelineRead} from './timeline';
import {REWARD_DATES_ROUTE_ROWS,REWARD_ROUTE_STEPS,REWARD_SETTING_DATE_KEYS,rewardCycleSettingsSchema,rewardEffectiveSettings,rewardSettingsIssues,
 type RewardCycleSettings,type RewardDerivedSettings,type RewardOrgChange,type RewardOrgChanges,type RewardOrgReadinessFacts,type RewardSettingsIssue} from './organisation-model';
import {ORGANISATION_NAME_DEFAULTS} from '../../lib/organisation-names';
/** Board 3c752416: the head of the business_unit level, as the default organisation names call it (BG CEO). */
const BG_CEO=ORGANISATION_NAME_DEFAULTS.en['role.businessGroupCeo'];
export * from './organisation-model';

/** Boards ae15b9d4 (Organisation & route) and 08405a0f (Eligibility & dates)
 * (docs/adr/2026-11-30-reward-desk-organisation-eligibility.md).
 *
 * Authority. Viewing either page: whole-group Group Rewards configuration, or the CTRO or Executive Chairman role
 * (app.reward_org_view_allowed, migration 7960: app.reward_actor_holds_role, a whole-group grant, setup grant or seat); others read null. PAT figures are part of that view, so only Group
 * Rewards, CTRO and the Executive Chairman see them. Every command: Group Rewards configuration
 * (app.reward_org_edit_allowed = app.reward_cycle_readiness_allowed and not viewing as someone else), re-checked by the
 * definer in its transaction.
 *
 * One owner per fact: named seats in reward_org_seat; cycle settings in reward_cycle_setting; per-company route dates in
 * reward_calendar; PAT in reward_pat_version through the PAT Inputs owner (saveRewardPatBatch, the same versions, checks
 * and change log); bonus structure per company and reward year in reward_company_bonus_structure (board 27025296,
 * migration 8870: absent = the Standard matrix; a company with a review keeps its bound library's structure); business
 * unit mapping in the review and Employee Core's Group structure (read only here); Access names in reward_member.
 *
 * Board 3ce28eef: the companies are the reward year's one list (app.reward_year_companies, migration 8170: the Group
 * structure through app.company_business_unit_facts and System Labels), with or without a review, all in the year's
 * one cycle; organisation changes found by the background sync (reward_org_change) are flagged until Group Rewards marks
 * them reviewed, and a review past Draft waits for Group Rewards to Apply or Keep a move, with a reason.
 *
 * Reads: the whole page is one statement (app.reward_org_route) for the cycle, whatever the number of companies.
 * Writes: one definer call and one change-log row (area "preparation", shown in Activity) per save. */
export type RewardOrgSeat={employmentId:string;name:string;grade:string|null;company:string|null;active:boolean;moved?:boolean;
 /** 27025296: employee code, today's position and the seat's revision (the grid's optimistic check). */
 code?:string|null;position?:string|null;revision?:string|null};
export type RewardOrgCompany={companyId:string;company:string;unitId:string|null;status:string|null;businessUnitId:string|null;businessUnit:string|null;reviewBusinessUnitId?:string|null;
 next?:{businessUnitId:string;businessUnit:string|null;effectiveOn:string}|null;flags?:RewardOrgChange[];
 coreStatus:string|null;coreBusinessUnitId:string|null;coreBusinessUnit:string|null;bonusStructure:'standard'|'branch'|null;
 /** 27025296: the review's own structure (its bound bonus library) and the recorded structure's revision (0 = none). */
 reviewStructure?:'standard'|'branch'|null;structureRevision?:number;
 seats:{bu:RewardOrgSeat|null;bg:RewardOrgSeat|null;pbp:RewardOrgSeat|null};access:{bu:string[];bg:string[]};
 pat:{revision:number;inputs:{targetCents:number|null;forecastCents:number|null;actualCents:number|null;targetMonthsBp:number}}|null;patRevision:number;
 calendar:{bu:string|null;returned:string|null;bg:string|null;gr:string|null;ctro:string|null;ec:string|null;payroll:string|null;caseDue:string|null;revision:number}|null};
export type RewardOrganisation={
 cycles:{id:string;name:string;year:number}[];cycle:{id:string;name:string;year:number};canEdit:boolean;patVisible:boolean;
 settings:RewardCycleSettings;saved:boolean;revision:number;fromDefaults:string[];updatedAt:string|null;updatedByName:string|null;
 issues:RewardSettingsIssue[];companies:RewardOrgCompany[];businessUnits:number;
 senior:{employmentId:string;name:string;grade:string|null;company:string|null}[];facts:RewardOrgReadinessFacts;
 /** Board ab2ec873: the whole-group review plans (moved from All reviews), for whole-group Rewards roles only. */
 plans:RewardWholeGroupPlanSummary[];
 /** Board 3ce28eef: the reward year, its unreviewed organisation changes and the companies not listed this year. */
 year:number;changes:RewardOrgChanges;notListed:RewardOrgNotListed[];
 /** Board c0085e6b: Eligibility & dates › Off-cycle (null on Organisation & route). */
 offcycle:RewardOffcycleSection|null;
 /** Board 0015f666: the cycle timeline (items, step names and places, company starts); null on Eligibility & dates. */
 timeline:RewardTimelineRead|null;
};
export type RewardOrgNotListed={companyId:string;company:string;reason:string;since:string|null};
export type RewardWholeGroupPlanSummary={id:string;cycle:string;year:number;snapshot:string;state:'draft'|'pending'|'approved';companies:string[]};
type Raw={cycles:{id:string;name:string;year:number}[];cycle:{id:string;name:string;year:number}|null;canEdit:boolean;patVisible:boolean;
 setting?:{settings:unknown;revision:number;updatedAt:string|null;updatedByName:string|null}|null;derived?:RewardDerivedSettings;
 companies?:RewardOrgCompany[];senior?:RewardOrganisation['senior'];facts?:Partial<RewardOrgReadinessFacts>|null;
 year?:number;changes?:Partial<RewardOrgChanges>|null;notListed?:RewardOrgNotListed[]|null};

export class RewardOrgError extends Error{
 constructor(public code:'forbidden'|'invalid'|'changed'|'inactive'|'locked'|'replacement'|'unavailable'|'structure'|'self',message:string,public issues:RewardSettingsIssue[]=[]){super(message);this.name='RewardOrgError';}
}
const uuid=z.uuid();
const num=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?v:null;

function shape(raw:Raw|null,plans:RewardWholeGroupPlanSummary[]=[],offcycle:RewardOffcycleSectionRaw|null=null,timeline:unknown=null):{allowed:boolean;value:RewardOrganisation|null}{
 if(!raw)return{allowed:false,value:null};
 if(!raw.cycle)return{allowed:true,value:null};
 const eff=rewardEffectiveSettings(raw.cycle.year,raw.setting?.settings,raw.derived);
 const companies=(raw.companies??[]).map(c=>({...c,flags:c.flags??[],next:c.next?{...c.next,effectiveOn:String(c.next.effectiveOn).slice(0,10)}:null,access:{bu:c.access?.bu??[],bg:c.access?.bg??[]},
  calendar:c.calendar?{...c.calendar,bu:c.calendar.bu?.slice(0,10)??null,returned:c.calendar.returned?.slice(0,10)??null,bg:c.calendar.bg?.slice(0,10)??null,gr:c.calendar.gr?.slice(0,10)??null,
   ctro:c.calendar.ctro?.slice(0,10)??null,ec:c.calendar.ec?.slice(0,10)??null,payroll:c.calendar.payroll?.slice(0,10)??null,caseDue:c.calendar.caseDue?.slice(0,10)??null}:null}));
 const f=raw.facts??{},ch=raw.changes??{};
 return{allowed:true,value:{cycles:raw.cycles??[],cycle:raw.cycle,canEdit:!!raw.canEdit,patVisible:!!raw.patVisible,
  settings:eff.settings,saved:eff.saved,revision:raw.setting?.revision??0,fromDefaults:eff.fromDefaults,updatedAt:raw.setting?.updatedAt??null,updatedByName:raw.setting?.updatedByName??null,
  issues:rewardSettingsIssues(eff.settings),companies,businessUnits:new Set(companies.map(c=>c.businessUnitId).filter(Boolean)).size,senior:raw.senior??[],
  facts:{o01:num(f.o01),o02:num(f.o02),e02:num(f.e02)},plans,offcycle:rewardOffcycleSectionFrom(offcycle,eff.settings),timeline:rewardTimelineFrom(timeline),
  year:raw.year??raw.cycle.year,changes:{since:ch.since?String(ch.since):null,total:num(ch.total)??0,counts:ch.counts??{},pending:num(ch.pending)??0,items:ch.items??[]},
  notListed:(raw.notListed??[]).map(n=>({...n,since:n.since?String(n.since).slice(0,10):null}))}};
}
async function readTx(tx:Tx,cycleId:string|null,page:'organisation'|'eligibility'='organisation'){
 // Board ab2ec873: Eligibility & dates also follows its own row in Access (eligibility.manage), in the same statement.
 // Organisation & route also carries the whole-group review plans summary (formerly on All reviews) beside its Review
 // Plans link, read in the same statement (app.reward_whole_group_plan_catalogue returns rows to whole-group roles only).
 const gate=page==='eligibility'?rewardPageRowSql('eligibility.manage'):sql`true`;
 const plans=page==='organisation'?sql`(select coalesce(jsonb_agg(jsonb_build_object('id',p.plan_id,'cycle',p.cycle_name,'year',p.year,'snapshot',p.snapshot_date::text,
   'state',p.state,'companies',to_jsonb(p.companies)) order by p.year desc,p.cycle_name,p.plan_id),'[]'::jsonb) from app.reward_whole_group_plan_catalogue() p)`:sql`'[]'::jsonb`;
 // Board c0085e6b: Eligibility & dates also carries its Off-cycle section (app.reward_offcycle_section) for the cycle the
 // page shows, in the same statement (the page read is materialized once, so the route read is not repeated).
 const offcycle=page==='eligibility'?sql`case when v.value->'cycle'->>'id' is not null then app.reward_offcycle_section((v.value->'cycle'->>'id')::uuid) end`:sql`null::jsonb`;
 // Board 0015f666: Organisation & route also carries the cycle timeline (app.reward_timeline_items), same statement.
 const timeline=page==='organisation'?sql`case when v.value->'cycle'->>'id' is not null then ${rewardTimelineSql(sql`(v.value->'cycle'->>'id')`)} end`:sql`null::jsonb`;
 const [row]=await tx.execute<{value:Raw|null;plans:RewardWholeGroupPlanSummary[]|null;offcycle:RewardOffcycleSectionRaw|null;timeline:unknown}>(sql`with v as materialized (
  select case when ${gate} then app.reward_org_route(${cycleId}::uuid,${todayInKualaLumpur()}::date) end as value)
  select v.value,${offcycle} as offcycle,${plans} as plans,${timeline} as timeline from v`);
 return {raw:row?.value??null,plans:row?.plans??[],offcycle:row?.offcycle??null,timeline:row?.timeline??null};
}
/** Both pages' read. `allowed` false without the view authority (and, for Eligibility & dates, its Access row); `value`
 *  null when there is no annual cycle yet. `cycleId` picks a cycle with an annual review; anything else falls back to the
 *  latest year's cycle. */
export async function rewardOrganisation(ctx:SessionContext,cycleId?:string|null,page:'organisation'|'eligibility'='organisation'){
 const id=cycleId&&uuid.safeParse(cycleId).success?cycleId:null;
 return withRewardsTenant(ctx,async tx=>{const read=await readTx(tx,id,page);return shape(read.raw,read.plans,read.offcycle,read.timeline);});
}

function pgCode(error:unknown){return String((error as {code?:unknown})?.code??(error as {cause?:{code?:unknown}})?.cause?.code??'');}
function pgMessage(error:unknown){return String((error as {message?:unknown})?.message??'')+' '+String((error as {cause?:{message?:unknown}})?.cause?.message??'');}
function mapError(error:unknown):never{
 const code=pgCode(error),message=pgMessage(error);
 if(code==='42501')throw new RewardOrgError('forbidden','Group Rewards configuration authority is required.');
 if(code==='55000')throw new RewardOrgError('changed','These settings changed in another session. Reload before saving.');
 // b47378d2: clearing or changing a Company CEO / BU CEO would leave an open review without one (8120).
 if(code==='23514'&&/last-holder: (bu|bg)/.test(message))throw new RewardOrgError('replacement','Add a replacement first.');
 if(code==='23514'){
  const issue:RewardSettingsIssue=message.includes('company-case-after-bu')?{field:'caseDecisionBy',key:'caseAfterBu'}:message.includes('start-after-end')?{field:'start',key:'startAfterEnd'}:message.includes('company-route-order')||message.includes('route-order')?{field:'due.bu',key:'routeOrder'}
   :message.includes('snapshotDate')?{field:'snapshotDate',key:'missing'}:{field:'settings',key:'missing'};
  throw new RewardOrgError('invalid','A date check failed; nothing was saved.',[{...issue,values:{scope:message.includes('company-')?'company':'cycle'}}]);
 }
 // b47378d2: a named Company CEO / BU CEO becomes their Reward Desk access, so nobody names themselves.
 if(code==='22023'&&message.includes('self-seat'))throw new RewardOrgError('self','You cannot name yourself. Ask another Group Rewards administrator.');
 // 27025296: a company with a review keeps the structure of its bound bonus library (Review Plans).
 if(code==='22023'&&message.includes('structure-library'))throw new RewardOrgError('structure','This company\'s review uses its bonus library\'s structure. Change the library on Review Plans first.');
 if(code==='22023')throw new RewardOrgError(message.includes('inactive-employee')?'inactive':'invalid','Choose an active employee and a company of this cycle.');
 throw error;
}
const AUTO_REASON={grid:'Organisation & route: companies table changes saved.',seat:'Organisation & route: named person changed.',dates:'Eligibility & dates: cycle dates changed.',route:'Organisation & route: approval route due date changed.',grade:'Organisation & route: off-cycle Executive Chairman threshold changed.',pat:'Organisation & route: PAT target or achieved changed.',reviewed:'Organisation & route: organisation changes marked reviewed.'} as const;
const SEAT_LABEL={bu:'Company CEO',bg:BG_CEO,pbp:'PBP'} as const;

// 6b85f06a: Access › Users changes the same seat record and passes the person's own reason for Activity.
const seatSchema=z.object({cycleId:uuid,seat:z.enum(['bu','bg','pbp']),scopeId:uuid,employmentId:uuid.nullable(),reason:z.string().trim().min(10).max(2000).optional()}).strict();
/** Name (or clear) the Company CEO or PBP of a company, or the BU CEO of a business unit, for the cycle. Never creates,
 *  links or changes a sign-in account or an Access seat. One change-log row per change; an unchanged pick writes nothing. */
export async function setRewardOrgSeat(ctx:SessionContext,raw:unknown){
 const p=seatSchema.safeParse(raw);if(!p.success)throw new RewardOrgError('invalid','Choose a seat and an employee.');
 const {cycleId,seat,scopeId,employmentId,reason}=p.data;
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{r:{changed:boolean;label:string|null;companies:string[];before:string|null;after:string|null};name:string|null}>(sql`select app.reward_org_seat_set(${cycleId}::uuid,${seat},${scopeId}::uuid,${employmentId}::uuid,${todayInKualaLumpur()}::date) as r,
   c.name from (select 1) one left join reward_cycle c on c.id=${cycleId}::uuid and c.tenant_id=app.current_tenant_id()`).catch(mapError);
  if(!row?.r?.changed)return{changed:false};
  const itemLabel=`Organisation & route · ${row.name??''} · ${row.r.label??''}`;
  await recordRewardConfigChangeTx(tx,ctx,{area:'preparation',action:'changed',itemId:cycleId,itemLabel,companyIds:row.r.companies??[],reason:reason??AUTO_REASON.seat,
   summary:rewardConfigSummary({area:'preparation',itemLabel,lines:[{key:`${seat}:${scopeId}`,label:`${SEAT_LABEL[seat]} · ${row.r.label??''}`,before:row.r.before,after:row.r.after}]})});
  return{changed:true};
 });
}

/** Active employees for the pickers (at most 20), editors only. */
export async function searchRewardOrgEmployees(ctx:SessionContext,query:string){
 const q=String(query??'').slice(0,80);
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{value:{employmentId:string;name:string;code:string|null;grade:string|null;company:string|null;position?:string|null}[]}>(sql`select app.reward_org_employee_search(${q},${todayInKualaLumpur()}::date) as value`).catch(mapError);
  return row?.value??[];
 });
}

const DATE_LABELS:Record<string,string>={joinedBefore:'Joiner cut-off',confirmedBy:'Confirmation cut-off',confirmationPayChangeFrom:'Confirmation with pay change',
 blockedFrom:'Salary increase exclusion window from',blockedTo:'Salary increase exclusion window to',offcycleBlockedFrom:'Off-cycle blocked window from',offcycleBlockedTo:'Off-cycle blocked window to',
 performanceYearFrom:'Performance year from',performanceYearTo:'Performance year to',snapshotDate:'Review snapshot date',caseDecisionBy:'PIP and IR / ER cases decided by',
 'due.bu':'Company CEO submits','due.returned':'Company CEO resubmits after a return','due.bg':`${BG_CEO} approves`,'due.gr':'Group Rewards sends on','due.ctro':'CTRO sends on',
 'due.ec':'Executive Chairman approves','due.payroll':'Payroll date',
 'start.bu':'Company CEO starts','start.bg':`${BG_CEO} starts`,'start.gr':'Group Rewards starts','start.ctro':'CTRO starts','start.ec':'Executive Chairman starts','start.payroll':'Payroll starts',offcycleEcGrade:'Off-cycle: Executive Chairman approves from',windowOpens:'Window opens'};
const flat=(s:RewardCycleSettings|null):Record<string,string|null>|null=>s?{...Object.fromEntries(REWARD_SETTING_DATE_KEYS.map(k=>[k,s[k]])),
 ...Object.fromEntries(REWARD_DATES_ROUTE_ROWS.map(k=>[`due.${k}`,s.due[k]??null])),offcycleEcGrade:`JG ${s.offcycleEcGrade}`,windowOpens:s.windowOpens??null,
 // 0015f666: each step's planned start (the timeline bar's left end).
 ...Object.fromEntries(REWARD_ROUTE_STEPS.map(k=>[`start.${k}`,s.start?.[k]??null]))}:null;

const settingsSchema=z.object({cycleId:uuid,expectedRevision:z.number().int().nonnegative(),settings:z.unknown(),source:z.enum(['dates','route','grade'])}).strict();
/** Save the cycle's settings (Eligibility & dates, the route timeline's cycle dates, the EC threshold). Checked here
 *  (rewardSettingsIssues: nothing is saved while a check fails) and again by app.reward_cycle_setting_save, which also
 *  moves each company's calendar dates that still follow the cycle and re-projects the dates into every review not yet
 *  finally approved. One change-log row with the old and new values and the reviews it reached. */
export async function saveRewardCycleSettings(ctx:SessionContext,raw:unknown){
 const p=settingsSchema.safeParse(raw);if(!p.success)throw new RewardOrgError('invalid','Unknown settings.');
 const parsed=rewardCycleSettingsSchema.safeParse(p.data.settings);
 const issues=rewardSettingsIssues((parsed.success?parsed.data:p.data.settings??{}) as Parameters<typeof rewardSettingsIssues>[0]);
 if(!parsed.success||issues.length)throw new RewardOrgError('invalid','A date check failed; nothing was saved.',issues.length?issues:[{field:'settings',key:'missing'}]);
 const settings={...parsed.data,due:{...parsed.data.due,returned:parsed.data.due.returned??null}};
 // Board ab2ec873: a save from Eligibility & dates also needs that page's row in Access (same statement).
 const gate=p.data.source==='dates'?rewardPageRowSql('eligibility.manage'):sql`true`;
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{r:{revision:number;previous:RewardCycleSettings|null;units:{id:string;companyId:string;company:string|null;stage:string}[];calendars:number}|null;name:string|null}>(sql`select case when ${gate} then app.reward_cycle_setting_save(${p.data.cycleId}::uuid,${p.data.expectedRevision},${JSON.stringify(settings)}::jsonb,${todayInKualaLumpur()}::date) end as r,
   c.name from (select 1) one left join reward_cycle c on c.id=${p.data.cycleId}::uuid and c.tenant_id=app.current_tenant_id()`).catch(mapError);
  if(!row?.r)throw new RewardOrgError('forbidden','Eligibility & dates is not open to your role.');
  const r=row.r,page=p.data.source==='dates'?'Eligibility & dates':'Organisation & route',itemLabel=`${page} · ${row?.name??''}`;
  const lines=rewardConfigLines(flat(r.previous),flat(settings)!,key=>DATE_LABELS[key]??key);
  const affected:RewardConfigAffected[]=(r.units??[]).map(u=>({reviewId:u.id,label:`${u.company??'Review'} ${row?.name??''}`.trim(),stage:u.stage,consequence:u.stage==='draft'?'repriced':'recalculation-required'}));
  await recordRewardConfigChangeTx(tx,ctx,{area:'preparation',action:'saved',itemId:p.data.cycleId,itemLabel,companyIds:[],versionRef:String(r.revision),
   reason:AUTO_REASON[p.data.source],summary:rewardConfigSummary({area:'preparation',itemLabel,lines,affected})});
  return{revision:r.revision,reviews:affected.length,calendars:r.calendars};
 });
}

const stepStart=z.object({bu:z.iso.date().nullable(),bg:z.iso.date().nullable(),gr:z.iso.date().nullable(),ctro:z.iso.date().nullable(),ec:z.iso.date().nullable(),payroll:z.iso.date().nullable()}).partial().strict();
const companyDueSchema=z.object({cycleId:uuid,companyId:uuid,expectedRevision:z.number().int().nonnegative(),
 due:z.object({bu:z.iso.date(),bg:z.iso.date(),gr:z.iso.date(),ctro:z.iso.date(),ec:z.iso.date(),payroll:z.iso.date(),start:stepStart.optional()}).strict()}).strict();
/** One company's route dates (the timeline with a company picked), after the company's PIP / ER date; the cycle default
 *  is unchanged. 0015f666: steps may overlap or run out of order (a warning on the timeline, not a block); a planned
 *  start sent (a date or null = back to the cycle's) is on or before its step's due date. One change-log row. */
export async function saveRewardCompanyRoute(ctx:SessionContext,raw:unknown){
 const p=companyDueSchema.safeParse(raw);if(!p.success)throw new RewardOrgError('invalid','Unknown route dates.');
 const late=REWARD_ROUTE_STEPS.find(k=>{const st=p.data.due.start?.[k];return st!=null&&st>p.data.due[k];});
 if(late)throw new RewardOrgError('invalid','A step cannot start after it ends.',[{field:`start.${late}`,key:'startAfterEnd',values:{date:p.data.due[late]}}]);
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{r:{label:string;revision:number;before:Record<string,string|null>|null;after:Record<string,string|null>};name:string|null}>(sql`select app.reward_route_company_due_save(${p.data.cycleId}::uuid,${p.data.companyId}::uuid,${p.data.expectedRevision},${JSON.stringify(p.data.due)}::jsonb) as r,
   c.name from (select 1) one left join reward_cycle c on c.id=${p.data.cycleId}::uuid and c.tenant_id=app.current_tenant_id()`).catch(mapError);
  const r=row!.r,itemLabel=`Organisation & route · ${row?.name??''} · ${r.label}`;
  const lines=rewardConfigLines(r.before,r.after,key=>`${DATE_LABELS[key.endsWith('_start')?`start.${key.slice(0,-6)}`:`due.${key}`]??key} · ${r.label}`);
  await recordRewardConfigChangeTx(tx,ctx,{area:'preparation',action:'changed',itemId:p.data.cycleId,itemLabel,companyIds:[p.data.companyId],versionRef:String(r.revision),
   reason:AUTO_REASON.route,summary:rewardConfigSummary({area:'preparation',itemLabel,lines})});
  return{revision:r.revision};
 });
}

const patSchema=z.object({year:z.number().int().min(2000).max(2200),companyId:uuid,expectedRevision:z.number().int().nonnegative(),
 targetCents:z.number().int().positive().nullable(),achievedCents:z.number().int().nullable(),forecastCents:z.number().int().nullable(),targetMonthsBp:z.number().int().min(0).max(1_000_000),
 reason:z.string().trim().max(4000).optional(),summaryDigest:z.string().nullable().optional()}).strict();
/** PAT target and achieved for one company, saved and made active through the PAT Inputs owner (one version, its locks
 *  and checks, its change log). "Achieved" is the Actual PAT; the 9+3 forecast and target months stay as they were. A
 *  change that reaches a review beyond the BU CEO is high impact: the first call returns its summary and digest for the
 *  editor to confirm with a reason, as on PAT Inputs. */
export async function saveRewardOrgPat(ctx:SessionContext,raw:unknown):Promise<{saved:true}|{review:{digest:string;lines:{label:string;before:string|null;after:string|null}[];affected:number}}>{
 const p=patSchema.safeParse(raw);if(!p.success)throw new RewardOrgError('invalid','Enter PAT in whole ringgit.');
 const d=p.data,batch={year:d.year,mode:'active' as const,reason:d.summaryDigest?d.reason??'':AUTO_REASON.pat,
  rows:[{companyId:d.companyId,expectedRevision:d.expectedRevision,inputs:{targetCents:d.targetCents,forecastCents:d.forecastCents,actualCents:d.achievedCents,targetMonthsBp:d.targetMonthsBp}}]};
 try{
  if(!d.summaryDigest){
   const preview=await previewRewardPatBatch(ctx,batch);
   if(preview.summary.highImpact.length)return{review:{digest:preview.digest,lines:preview.summary.lines.map(l=>({label:l.label,before:l.before,after:l.after})),affected:preview.summary.affected.length}};
   await saveRewardPatBatch(ctx,{...batch,summaryDigest:preview.digest});
  }else await saveRewardPatBatch(ctx,{...batch,summaryDigest:d.summaryDigest});
 }catch(error){
  patError(error);
 }
 return{saved:true};
}

function patError(error:unknown):never{
 const name=(error as {name?:string})?.name,code=(error as {code?:string})?.code;
 if(name==='RewardSetupError'||name==='RewardConfigReviewError'||error instanceof z.ZodError)throw new RewardOrgError(code==='locked'?'locked':code==='changed'?'changed':code==='forbidden'?'forbidden':'invalid',(error as Error).message);
 return mapError(error);
}

const gridSchema=z.object({cycleId:uuid,year:z.number().int().min(2000).max(2200),
 seats:z.array(z.object({seat:z.enum(['bu','bg']),scopeId:uuid,employmentId:uuid.nullable(),expected:z.string().max(40).nullable()}).strict()).max(500),
 structures:z.array(z.object({companyId:uuid,structure:z.enum(['standard','branch']),expectedRevision:z.number().int().nonnegative()}).strict()).max(500),
 pat:z.array(z.object({companyId:uuid,expectedRevision:z.number().int().nonnegative(),targetCents:z.number().int().positive().nullable(),achievedCents:z.number().int().nullable(),
  forecastCents:z.number().int().nullable(),targetMonthsBp:z.number().int().min(0).max(1_000_000)}).strict()).max(500),
 reason:z.string().trim().max(4000).optional(),summaryDigest:z.string().max(200).nullable().optional()}).strict()
 .refine(p=>{const n=p.seats.length+p.structures.length+p.pat.length;return n>=1&&n<=500;});
export type RewardOrgGridReview={digest:string;lines:{label:string;before:string|null;after:string|null}[];affected:{label:string;stage:string}[]};
/** Board 27025296: the Companies grid's "Save changes (n)": every changed Company CEO, BU CEO, bonus structure and PAT
 *  figure together, all or nothing. Seats and structures through app.reward_org_grid_save (authority, revisions, the
 *  self and last-holder rules, the access projection, set-wise); PAT through the PAT Inputs owner in the same
 *  transaction. A PAT change that reaches a review already on its approval route comes back first with its summary and
 *  digest, for the editor to confirm with a reason (those reviews are then recalculated and their current holders told,
 *  through the PAT owner's change log). One change-log row (area preparation) carries every old and new value. */
export async function saveRewardOrgGrid(ctx:SessionContext,raw:unknown):Promise<{saved:true;changed:number}|{review:RewardOrgGridReview}>{
 const p=gridSchema.safeParse(raw);if(!p.success)throw new RewardOrgError('invalid','Nothing to save, or a value is not valid.');
 const d=p.data,confirmed=!!d.summaryDigest;
 if(confirmed&&!(d.reason&&d.reason.length>=10))throw new RewardOrgError('invalid','Give a reason of at least 10 characters.');
 const reason=confirmed?d.reason!:AUTO_REASON.grid;
 const batch=d.pat.length?{year:d.year,mode:'active' as const,reason,
  rows:d.pat.map(r=>({companyId:r.companyId,expectedRevision:r.expectedRevision,inputs:{targetCents:r.targetCents,forecastCents:r.forecastCents,actualCents:r.achievedCents,targetMonthsBp:r.targetMonthsBp}}))}:null;
 let digest=d.summaryDigest??null;
 if(batch&&!digest){
  const preview=await previewRewardPatBatch(ctx,batch).catch(patError);
  if(preview.summary.highImpact.length)return{review:{digest:preview.digest,lines:preview.summary.lines.map(l=>({label:l.label,before:l.before,after:l.after})),
   affected:preview.summary.affected.filter(a=>a.stage!=='draft').map(a=>({label:a.label,stage:a.stage}))}};
  digest=preview.digest;
 }
 return withRewardsTenant(ctx,async tx=>{
  // The PAT owner's lock order (setupTenant): the Access configuration write lock before any other lock.
  if(batch)await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
  const [row]=await tx.execute<{r:{year:number;seats:number;structures:number;companies:string[];lines:{key:string;label:string;before:string|null;after:string|null}[]};name:string|null}>(
   sql`select app.reward_org_grid_save(${d.cycleId}::uuid,${JSON.stringify({seats:d.seats,structures:d.structures})}::jsonb,${todayInKualaLumpur()}::date) as r,
    c.name from (select 1) one left join reward_cycle c on c.id=${d.cycleId}::uuid and c.tenant_id=app.current_tenant_id()`).catch(mapError);
  const r=row!.r;
  if(batch&&r.year!==d.year)throw new RewardOrgError('invalid','PAT belongs to the cycle\'s reward year.');
  if(batch)await saveRewardPatBatchTx(tx,ctx,{...batch,summaryDigest:digest}).catch(patError);
  // PAT's own lines are in the PAT owner's change-log row (area pat), written above in this transaction.
  const lines=r.lines??[];
  const itemLabel=`Organisation & route · ${row?.name??''}`;
  if(lines.length)await recordRewardConfigChangeTx(tx,ctx,{area:'preparation',action:'changed',itemId:d.cycleId,itemLabel,companyIds:r.companies??[],reason,
   summary:rewardConfigSummary({area:'preparation',itemLabel,lines})});
  return{saved:true as const,changed:r.seats+r.structures+d.pat.length};
 });
}

const reviewedSchema=z.object({year:z.number().int().min(2000).max(2200),ids:z.array(uuid).min(1).max(500).nullable()}).strict();
/** Board 3ce28eef: mark the year's organisation changes reviewed (all of them, or the ones named) for the whole team.
 *  Group Rewards only (re-checked by app.reward_org_changes_reviewed); one change-log row. */
export async function markRewardOrgChangesReviewed(ctx:SessionContext,raw:unknown){
 const p=reviewedSchema.safeParse(raw);if(!p.success)throw new RewardOrgError('invalid','Choose the changes to mark reviewed.');
 return withRewardsTenant(ctx,async tx=>{
  const ids=p.data.ids?sql`ARRAY[${sql.join(p.data.ids.map(id=>sql`${id}::uuid`),sql`, `)}]::uuid[]`:sql`null::uuid[]`;
  const [row]=await tx.execute<{r:{count:number;cycleId:string|null;companies:string[];kinds:string[]}}>(sql`select app.reward_org_changes_reviewed(${p.data.year},${ids}) as r`).catch(mapError);
  const r=row!.r;if(!r.count)return{count:0};
  const itemLabel=`Organisation & route · ${p.data.year}`;
  await recordRewardConfigChangeTx(tx,ctx,{area:'preparation',action:'org-reviewed',itemId:r.cycleId,itemLabel,companyIds:r.companies??[],reason:AUTO_REASON.reviewed,
   summary:rewardConfigSummary({area:'preparation',itemLabel,lines:[{key:'reviewed',label:'Organisation changes marked reviewed',before:null,after:String(r.count)}]})});
  return{count:r.count};
 });
}

const decideSchema=z.object({changeId:uuid,decision:z.enum(['apply','keep']),reason:z.string().trim().min(10).max(2000)}).strict();
/** Board 3ce28eef: "Organisation changed after release – apply to this review?" Group Rewards applies the move to a
 *  review past Draft (it moves to the new Business Unit and its BU CEO) or keeps it, with a reason. Re-checked by
 *  app.reward_org_change_decide (unit locked, still open, Business Unit usable); one change-log row. */
export async function decideRewardOrgChange(ctx:SessionContext,raw:unknown){
 const p=decideSchema.safeParse(raw);if(!p.success)throw new RewardOrgError('invalid','Choose Apply or Keep and give a reason of at least 10 characters.');
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{r:{changeId:string;unitId:string;cycleId:string|null;companyId:string;company:string|null;before:string|null;after:string|null;decision:'apply'|'keep';moved:boolean;stage:string|null;year:number}}>(
   sql`select app.reward_org_change_decide(${p.data.changeId}::uuid,${p.data.decision},${p.data.reason}) as r`).catch(error=>{
    const code=pgCode(error),message=pgMessage(error);
    if(code==='22023'&&message.includes('unit-unavailable'))throw new RewardOrgError('unavailable','This review can no longer move to the new Business Unit.');
    if(code==='22023')throw new RewardOrgError('invalid','Choose Apply or Keep and give a reason of at least 10 characters.');
    return mapError(error);
   });
  const r=row!.r,itemLabel=`Organisation & route · ${r.year} · ${r.company??''}`;
  await recordRewardConfigChangeTx(tx,ctx,{area:'preparation',action:r.decision==='apply'?'org-applied':'org-kept',itemId:r.cycleId,itemLabel,companyIds:[r.companyId],reason:p.data.reason,
   subjectUnitId:r.unitId,summary:rewardConfigSummary({area:'preparation',itemLabel,lines:[{key:`bu:${r.unitId}`,label:`Business Unit · ${r.company??''}`,before:r.before,after:r.decision==='apply'?r.after:r.before}],
    affected:r.decision==='apply'?[{reviewId:r.unitId,label:r.company??'Review',stage:r.stage??'',consequence:'recalculation-required'}]:[]})});
  return{decision:r.decision,moved:r.moved};
 });
}
