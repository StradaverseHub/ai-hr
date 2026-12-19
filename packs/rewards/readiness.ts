import 'server-only';
import {rewardTimelineItemsFrom,type RewardTimelineItem} from './timeline-model';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import type {SessionContext,Tx} from '../../db/client';
import {withRewardsTenant} from '../../core/module-gate';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {appendEvents,actorOf} from '../../db/events';
import {recordRewardConfigChangeTx,rewardConfigSummary} from './config-change';
import {REWARD_READINESS_CODES,isRewardReadinessCode,isRewardCompanyCheck,rewardCompanyRows,rewardReadinessChecks,rewardReadinessRatingsYear,rewardReadinessSummary,rewardReadinessTask,
 type RewardCompanyCheck,type RewardCompanyRow,type RewardReadinessCheck,type RewardReadinessFacts,type RewardReadinessLiveCode} from './readiness-model';
import {ORGANISATION_NAME_DEFAULTS} from '../../lib/organisation-names';
/** Board 3c752416: the head of the business_unit level, as the default organisation names call it (BG CEO). */
const BG_CEO=ORGANISATION_NAME_DEFAULTS.en['role.businessGroupCeo'];
export * from './readiness-model';

/** Board 343ae9cf — Cycle readiness (docs/adr/2026-11-30-reward-desk-cycle-readiness.md).
 *
 * Authority, for the page, the Home card and every command: whole-group Group Rewards configuration,
 * `app.reward_setup_allowed(NULL,'manage') and app.reward_actor_holds_role('gr')` (app.reward_cycle_readiness_allowed,
 * the predicate the Rewards menu uses for Group Rewards configuration). Others read null and cannot tick or open.
 *
 * Reads cost one statement for the whole cycle whatever the number of companies or people: app.reward_cycle_readiness
 * (migration 7630) returns the cycles, the open stamp, the sign-offs and the facts of the 17 live checks. Where each
 * check's facts come from (one owner per fact; all counted set-wise over the cycle's live annual reviews):
 *
 * | Check | Source |
 * |-------|--------|
 * | C01 route dates in order | reward_calendar per company: Company CEO < BU CEO < Group Rewards < CTRO < EC < payroll due dates |
 * | C02 snapshot and PIP / ER date | reward_calendar.case_due before bu_due per company (each review always has its snapshot date) |
 * | C04 users, roles and scopes | reward_member seats valid today held by active users (login not archived, active employment): every review's Company CEO and BU CEO seat; Group Rewards, CTRO and EC held through reward_group_role_grant, reward_setup_grant or a seat |
 * | O02 Company CEO, BU CEO and PBP | reward_member bu, bg and pbp seats held by active employees, per company |
 * | O04 senior plan list | reward_entry facts.seniorPlan (the saved named membership); inactive when left, serving notice or employment ended |
 * | D02 mandatory fields | reward_entry source grade, basic, hire and confirmation dates; the dated assignment on the snapshot date (department, cost centre) and the branch (employment org branch or assignment location) |
 * | D03 ratings | eligible entries (present, not serving notice, confirmed by the cut-off, not senior or EC plan) without talent or performance |
 * | D05 YER Branch and segment | eligible entries of branch-structure reviews without a live YER Branch and a bonus segment in Data Centre (reward_yer_branch, 8290) |
 * | D06 nominations | entries with a promoted grade and a business case under 30 characters (engine PRO-02); AIHR has no successor field yet |
 * | D07 data blockers | the Data check owner (app.reward_data_certification_state, 7970): every data blocker of the cycle and the certification of its current data; without it, entries failing DATA-01, DATA-02 or ELIG-02 |
 * | M01 salary ranges | grades in use (outside the EC plan) missing from the review's salary ranges (engine DATA-03) |
 * | M05 branch ratings | live rows of the year's Branch performance rating table (reward_branch_rating, 8290) with employees and no rating |
 * | B02 PAT | companies without a confirmed reward_pat_version for the cycle year with a target and an actual or 9+3 forecast |
 * | B06 exemptions | governance exemptions with no reason or not confirmed |
 * | E01 cut-offs | reviews whose joiner and confirmation cut-offs are missing or outside the review year |
 * | E02 window and year | reviews whose off-cycle window is missing, reversed or outside the review year (the performance year is the review year) |
 * | G01 budgets | checked-preparation reviews whose budget inputs are missing or not set, or whose pool needs recalculation |
 *
 * Board c0d8f827 (migration 8190, docs/adr/2026-11-30-reward-desk-cycle-readiness.md amended 4 December 2026): the page
 * is one reward year on board 3ce28eef's model (migration 8170): one cycle per year (app.reward_year_cycle_of, the
 * cycle Eligibility & dates and Organisation & route open) and one company list per year (app.reward_year_companies).
 * Its companies are the year's listed companies plus every company with a live annual review of the year; a company
 * without a review counts in C01, C02, O02 and B02 (Organisation & route seats, the cycle's route dates, PAT) and the
 * staff-data checks say how many companies they covered. Every count comes with what it counted; nothing to count is
 * "Not applicable". The window opening date is Eligibility &
 * dates' windowOpens (reward_cycle_setting); C01 also counts companies whose Company CEO due date is before it. D03
 * names the performance year's end year (normally the reward year).
 */
export type RewardCycleReadinessCycle={id:string;name:string;year:number;openedAt:string|null;openedByName:string|null;openReason:string|null;releasedReview:boolean};
export type RewardCycleReadiness={
 cycles:{id:string;name:string;year:number}[];
 cycle:RewardCycleReadinessCycle;
 companies:number;reviews:number;reviewedCompanies:number;companyCeoDue:string|null;windowOpens:string|null;
 /** c0d8f827: the year D03 names (the performance year's end, else the reward year) and today's Kuala Lumpur date, for
  *  the dated timing and what is overdue. */
 ratingsYear:number;today:string;
 signoffs:Record<string,{at:string;byName:string|null}>;
 checks:Record<RewardReadinessLiveCode,RewardReadinessCheck>;
 summary:ReturnType<typeof rewardReadinessSummary>;
 /** Opened, or treated as opened because a review of the cycle was already released before the gate existed. */
 open:boolean;
 /** Board 0015f666: the cycle timeline's activities and milestones (Organisation & route), in timeline order. */
 timeline:RewardTimelineItem[];
};
type Raw={cycles:{id:string;name:string;year:number}[];cycle:RewardCycleReadinessCycle|null;companies?:number;reviews?:number;reviewedCompanies?:number;companyCeoDue?:string|null;windowOpens?:string|null;
 performanceYearTo?:string|null;signoffs?:{code:string;at:string;byName:string|null}[];facts?:Partial<RewardReadinessFacts>;timeline?:{items?:unknown}|null};
const uuid=z.uuid();
export class RewardReadinessError extends Error{constructor(public code:'forbidden'|'invalid'|'reason'|'opened'|'notFound'|'cycleClosed',message:string){super(message);this.name='RewardReadinessError';}}

async function readTx(tx:Tx,cycleId:string|null,today:string){
 // e19d105a: the same statement also reads the cycle's Data check certification (migration 7970) for D07.
 // fc1ce5ce: and D01, each review's headcount at its last sync check against Employee Core (migration 8860).
 // 0015f666: and the cycle timeline (app.reward_timeline_items) for the Timeline items section. One statement for all.
 const [row]=await tx.execute<{value:Raw|null;cert:{blockers:number;certified:boolean}|null;headcount:{d01:number;d01Total:number}|null;timeline:{items?:unknown}|null}>(sql`select x.v as value,
  case when x.v->'cycle'->>'id' is not null then app.reward_data_certification_state((x.v->'cycle'->>'id')::uuid) end as cert,
  case when x.v->'cycle'->>'id' is not null then app.reward_cycle_headcount_check((x.v->'cycle'->>'id')::uuid) end as headcount,
  case when x.v->'cycle'->>'id' is not null then app.reward_timeline_items((x.v->'cycle'->>'id')::uuid) end as timeline
  from (select app.reward_cycle_readiness(${cycleId}::uuid,${today}::date) as v) x`);
 const value=row?.value??null;
 if(value&&row?.cert)value.facts={...value.facts,d07Blockers:row.cert.blockers,d07Certified:row.cert.certified};
 if(value&&row?.headcount)value.facts={...value.facts,d01:row.headcount.d01,d01Total:row.headcount.d01Total};
 if(value)value.timeline=row?.timeline??null;
 return value;
}
const isoDay=(v:unknown)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}/.test(v)?v.slice(0,10):null;
function shape(raw:Raw|null,today:string):{allowed:boolean;value:RewardCycleReadiness|null}{
 if(!raw)return{allowed:false,value:null};
 if(!raw.cycle)return{allowed:true,value:null};
 const ratingsYear=rewardReadinessRatingsYear(isoDay(raw.performanceYearTo),raw.cycle.year);
 const windowOpens=isoDay(raw.windowOpens);
 const checks=rewardReadinessChecks(raw.facts?{...raw.facts,c01Window:isoDay(raw.facts.c01Window)}:null,ratingsYear);
 const signoffs=Object.fromEntries((raw.signoffs??[]).filter(s=>isRewardReadinessCode(s.code)).map(s=>[s.code,{at:s.at,byName:s.byName}]));
 return{allowed:true,value:{cycles:raw.cycles??[],cycle:raw.cycle,companies:raw.companies??0,reviews:raw.reviews??0,reviewedCompanies:raw.reviewedCompanies??raw.companies??0,
  companyCeoDue:isoDay(raw.companyCeoDue),windowOpens,ratingsYear,today,
  signoffs,checks,summary:rewardReadinessSummary(new Set(Object.keys(signoffs)),checks),open:!!raw.cycle.openedAt||raw.cycle.releasedReview,
  timeline:rewardTimelineItemsFrom(raw.timeline?.items).filter(i=>i.kind!=='step')}};
}

/** The page read: `allowed` false for anyone without the authority; `value` null when there is no annual cycle yet.
 *  `cycleId` picks that cycle's reward year (c0d8f827: the year's one cycle, app.reward_year_cycle_of through
 *  app.reward_readiness_cycles); anything else falls back to the latest reward year. */
export async function rewardCycleReadiness(ctx:SessionContext,cycleId?:string|null){
 const id=cycleId&&uuid.safeParse(cycleId).success?cycleId:null,today=todayInKualaLumpur();
 return withRewardsTenant(ctx,async tx=>shape(await readTx(tx,id,today),today));
}

/** The Cycle readiness card on Group Rewards' Home (board 2a0572ae consumes it). Null without the authority or a cycle.
 *  One statement, the same read as the page. */
export async function rewardCycleReadinessCard(ctx:SessionContext):Promise<{href:string;signedOff:number;total:number;liveIssues:number;open:number}|null>{
 if(!ctx.userId)return null;
 const today=todayInKualaLumpur();
 const read=await withRewardsTenant(ctx,async tx=>shape(await readTx(tx,null,today),today));
 if(!read.value)return null;
 const s=read.value.summary;
 return{href:'/admin/rewards/cycle-readiness',signedOff:s.signedOff,total:s.total,liveIssues:s.liveIssues,open:s.open};
}

function forbidden(error:unknown):never{
 const code=(error as {code?:unknown})?.code??(error as {cause?:{code?:unknown}})?.cause?.code;
 if(code==='42501')throw new RewardReadinessError('forbidden','Group Rewards cycle readiness authority is required.');
 if(code==='23505')throw new RewardReadinessError('opened','The cycle is already open.');
 if(code==='23514')throw new RewardReadinessError('reason','Give a reason of at least 10 characters to open the cycle while items are open.');
 throw error;
}

const signSchema=z.object({cycleId:uuid,code:z.string().refine(isRewardReadinessCode,'Unknown readiness item'),signed:z.boolean()}).strict();
/** Tick or untick one item. Only Group Rewards (the authority above). Each change appends one history row and one
 *  change-log row (area "preparation", shown on Configuration › Change log) in the same transaction; an unchanged
 *  state writes nothing. */
export async function signRewardReadinessItem(ctx:SessionContext,raw:unknown){
 const p=signSchema.safeParse(raw);if(!p.success)throw new RewardReadinessError('invalid','Unknown readiness item.');
 const {cycleId,code,signed}=p.data;
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{changed:boolean;name:string|null;year:number|null}>(sql`select app.reward_cycle_readiness_sign(${cycleId}::uuid,${code},${signed}) as changed,
   c.name,c.year from (select 1) one left join reward_cycle c on c.id=${cycleId}::uuid and c.tenant_id=app.current_tenant_id()`).catch(forbidden);
  if(!row?.changed)return{changed:false};
  const label=`${code} ${rewardReadinessTask(code,row.year??0)}`,itemLabel=`Cycle readiness · ${row.name??''} · ${label}`;
  const [before,after]=signed?['Open','Signed off']:['Signed off','Open'];
  await recordRewardConfigChangeTx(tx,ctx,{area:'preparation',action:signed?'saved':'changed',itemId:cycleId,itemLabel,companyIds:[],
   reason:signed?`Cycle readiness: ${code} signed off.`:`Cycle readiness: ${code} sign-off removed.`,
   summary:rewardConfigSummary({area:'preparation',itemLabel,lines:[{key:code,label,before,after}]})});
  return{changed:true};
 });
}

const openSchema=z.object({cycleId:uuid,reason:z.string().trim().max(2000).optional()}).strict();
/** "Open the cycle" to Company CEOs, once. With every item signed off no reason is needed; while any is open, a
 *  written reason of at least 10 characters is required and recorded. Logged in the history and the change log. */
export async function openRewardCycle(ctx:SessionContext,raw:unknown){
 const p=openSchema.safeParse(raw);if(!p.success)throw new RewardReadinessError('invalid','Choose a cycle and give a reason of at most 2,000 characters.');
 const reason=p.data.reason?.trim()||null;
 if(reason!==null&&reason.length<10)throw new RewardReadinessError('reason','Give a reason of at least 10 characters.');
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{open:number;name:string|null}>(sql`select app.reward_cycle_open(${p.data.cycleId}::uuid,ARRAY[${sql.join(REWARD_READINESS_CODES.map(c=>sql`${c}`),sql`, `)}]::text[],${reason}) as open,
   c.name from (select 1) one left join reward_cycle c on c.id=${p.data.cycleId}::uuid and c.tenant_id=app.current_tenant_id()`).catch(forbidden);
  const openItems=Number(row?.open??0),itemLabel=`Cycle readiness · ${row?.name??''} · Open the cycle`;
  await recordRewardConfigChangeTx(tx,ctx,{area:'preparation',action:'released',itemId:p.data.cycleId,itemLabel,companyIds:[],
   reason:reason??'Cycle opened to Company CEOs with every readiness item signed off.',
   summary:rewardConfigSummary({area:'preparation',itemLabel,lines:[{key:'open',label:'Cycle',before:'Not open',after:'Open to Company CEOs'},{key:'openItems',label:'Items not signed off',before:null,after:String(openItems)}]})});
  return{openItems};
 });
}

/* Boards 3d3b46d4 + 7662ab33 — Cycle readiness › Companies (docs/adr/2026-11-30-reward-desk-cycle-readiness.md, amended
 * 1 December 2026).
 *
 * Who: whole-group Group Rewards (every company of the cycle, beside the Checklist), and any Rewards configuration
 * editor (Group Rewards, CTRO or HR Admin with authority over a company, app.reward_config_editor) for the companies
 * they configure. Read: one statement, app.reward_cycle_companies (migration 8010), whatever the number of companies.
 * Open to Company CEO: app.reward_companies_open in the command transaction, then the reward-unit.preparation-released
 * notices (one multi-row insert) and ONE Activity row naming every company opened, the reason and the failing checks. */
export type RewardCycleCompanies={cycles:{id:string;name:string;year:number}[];cycle:{id:string;name:string;year:number;open:boolean};checklist:boolean;rows:RewardCompanyRow[]};
type RawCompanies={cycles?:{id:string;name:string;year:number}[];cycle:{id:string;name:string;year:number;open:boolean}|null;checklist?:boolean;rows?:unknown};
export async function rewardCycleCompanies(ctx:SessionContext,cycleId?:string|null):Promise<{allowed:boolean;checklist:boolean;value:RewardCycleCompanies|null}>{
 const id=cycleId&&uuid.safeParse(cycleId).success?cycleId:null;
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{value:RawCompanies|null}>(sql`select app.reward_cycle_companies(${id}::uuid,${todayInKualaLumpur()}::date) as value`);
  const raw=row?.value??null;
  if(!raw)return{allowed:false,checklist:false,value:null};
  if(!raw.cycle)return{allowed:true,checklist:!!raw.checklist,value:null};
  return{allowed:true,checklist:!!raw.checklist,value:{cycles:raw.cycles??[],cycle:{...raw.cycle,open:!!raw.cycle.open},checklist:!!raw.checklist,rows:rewardCompanyRows(raw.rows)}};
 });
}

export type RewardCompanyOpenOutcome={unitId:string;companyId:string;company:string;outcome:'opened'|'reason-required'|'already-open'|'uploaded';failing:RewardCompanyCheck[];missingRoles:string[];dataBlockers:number};
const openCompaniesSchema=z.object({cycleId:uuid,unitIds:z.array(uuid).min(1).max(500),reason:z.string().trim().max(2000).optional()}).strict();
const CHECK_LABEL:Record<RewardCompanyCheck,string>={pat:'PAT',salaryStructure:'Salary structure',bonusMatrix:'Bonus matrix',companyCeo:'Company CEO',buCeo:BG_CEO,pbp:'PBP',
 approvalRoles:'Approval roles',dataCertified:'Data certified',dataBlockers:'No data blockers'};
function openRefused(error:unknown):never{
 const code=(error as {code?:unknown})?.code??(error as {cause?:{code?:unknown}})?.cause?.code;
 if(code==='42501')throw new RewardReadinessError('forbidden','You can open only companies you configure, as Group Rewards, CTRO or HR Admin.');
 if(code==='55000')throw new RewardReadinessError('cycleClosed','Open the cycle on the Checklist tab before opening companies.');
 if(code==='23514')throw new RewardReadinessError('reason','Give a reason of 10 to 2,000 characters.');
 if(code==='22023')throw new RewardReadinessError('invalid','Choose companies of this cycle.');
 throw error;
}
/** Open to Company CEO for the chosen reviews of one cycle. A review whose nine checks pass opens without a reason; one
 *  with a failing check opens only with a reason of at least 10 characters (refused per company otherwise, listing what
 *  fails). Refused as a whole only for authority or an unopened cycle. */
export async function openRewardCompanies(ctx:SessionContext,raw:unknown):Promise<{opened:number;outcomes:RewardCompanyOpenOutcome[]}>{
 const p=openCompaniesSchema.safeParse(raw);if(!p.success)throw new RewardReadinessError('invalid','Choose companies of this cycle and give a reason of at most 2,000 characters.');
 const reason=p.data.reason?.trim()||null;
 if(reason!==null&&reason.length<10)throw new RewardReadinessError('reason','Give a reason of at least 10 characters.');
 const unitIds=[...new Set(p.data.unitIds)];
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{value:{unitId:string;companyId:string;outcome:RewardCompanyOpenOutcome['outcome'];failing:unknown;missingRoles:unknown;dataBlockers:number;written:boolean}[]|null;name:string|null}>(sql`
   select app.reward_companies_open(${p.data.cycleId}::uuid,ARRAY[${sql.join(unitIds.map(id=>sql`${id}::uuid`),sql`, `)}]::uuid[],${reason},${todayInKualaLumpur()}::date) as value,
    c.name from (select 1) one left join reward_cycle c on c.id=${p.data.cycleId}::uuid and c.tenant_id=app.current_tenant_id()`).catch(openRefused);
  const results=row?.value??[];
  const companyIds=[...new Set(results.map(r=>r.companyId))];
  const names=companyIds.length?new Map((await tx.execute<{id:string;name:string}>(sql`select id::text as id,legal_name as name from company
   where tenant_id=app.current_tenant_id() and id=any(ARRAY[${sql.join(companyIds.map(id=>sql`${id}::uuid`),sql`, `)}]::uuid[])`)).map(r=>[r.id,r.name])):new Map<string,string>();
  const outcomes:RewardCompanyOpenOutcome[]=results.map(r=>({unitId:r.unitId,companyId:r.companyId,company:names.get(r.companyId)??'',outcome:r.outcome,
   failing:Array.isArray(r.failing)?r.failing.filter(isRewardCompanyCheck):[],missingRoles:Array.isArray(r.missingRoles)?r.missingRoles.filter((v):v is string=>typeof v==='string'):[],
   dataBlockers:Number(r.dataBlockers)||0})).sort((a,b)=>a.company.localeCompare(b.company)||a.unitId.localeCompare(b.unitId));
  const opened=outcomes.filter(o=>o.outcome==='opened');
  if(opened.some(o=>!results.find(r=>r.unitId===o.unitId)?.written))throw new Error('An opening was not recorded.');
  if(!opened.length)return{opened:0,outcomes};
  // The Company CEO's notice for each opened review (core/notification-registry: reward-unit.preparation-released).
  await appendEvents(tx,opened.map(o=>({tenantId:ctx.tenantId,aggregateType:'reward-unit',aggregateId:o.unitId,eventType:'reward-unit.preparation-released',actor:actorOf(ctx),payload:{to:'draft'}})));
  const itemLabel=`Open to Company CEO · ${row?.name??'Cycle'}`;
  await recordRewardConfigChangeTx(tx,ctx,{area:'preparation',action:'released',itemId:p.data.cycleId,itemLabel,companyIds:opened.map(o=>o.companyId),
   reason:reason??'Opened to the Company CEO with every readiness check passing.',
   summary:rewardConfigSummary({area:'preparation',itemLabel,
    lines:opened.map(o=>({key:o.unitId,label:o.company||o.unitId,before:o.failing.length?`Not ready: ${o.failing.map(c=>CHECK_LABEL[c]).join(', ')}`:'Ready',after:'Opened to Company CEO'})),
    affected:opened.map(o=>({reviewId:o.unitId,label:o.company||o.unitId,stage:'draft',consequence:'released-to-bu' as const})),highImpact:['release-review']})});
  return{opened:opened.length,outcomes};
 });
}
