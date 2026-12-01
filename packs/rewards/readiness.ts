import 'server-only';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import type {SessionContext,Tx} from '../../db/client';
import {withRewardsTenant} from '../../core/module-gate';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {recordRewardConfigChangeTx,rewardConfigSummary} from './config-change';
import {REWARD_READINESS_CODES,isRewardReadinessCode,rewardReadinessChecks,rewardReadinessSummary,rewardReadinessTask,
 type RewardReadinessCheck,type RewardReadinessFacts,type RewardReadinessLiveCode} from './readiness-model';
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
 * | D05 PPCH segment | eligible entries of branch-structure reviews without a bonus segment |
 * | D06 nominations | entries with a promoted grade and a business case under 30 characters (engine PRO-02); AIHR has no successor field yet |
 * | D07 data blockers | the Data check owner (app.reward_data_certification_state, 7660): every data blocker of the cycle and the certification of its current data; without it, entries failing DATA-01, DATA-02 or ELIG-02 |
 * | M01 salary ranges | grades in use (outside the EC plan) missing from the review's salary ranges (engine DATA-03) |
 * | M05 branch ratings | branches of branch-structure reviews without a rating in the governance inputs (else the policy) |
 * | B02 PAT | companies without a confirmed reward_pat_version for the cycle year with a target and an actual or 9+3 forecast |
 * | B06 exemptions | governance exemptions with no reason or not confirmed |
 * | E01 cut-offs | reviews whose joiner and confirmation cut-offs are missing or outside the review year |
 * | E02 window and year | reviews whose off-cycle window is missing, reversed or outside the review year (the performance year is the review year) |
 * | G01 budgets | checked-preparation reviews whose budget inputs are missing or not set, or whose pool needs recalculation |
 */
export type RewardCycleReadinessCycle={id:string;name:string;year:number;openedAt:string|null;openedByName:string|null;openReason:string|null;releasedReview:boolean};
export type RewardCycleReadiness={
 cycles:{id:string;name:string;year:number}[];
 cycle:RewardCycleReadinessCycle;
 companies:number;reviews:number;companyCeoDue:string|null;windowOpens:string|null;
 signoffs:Record<string,{at:string;byName:string|null}>;
 checks:Record<RewardReadinessLiveCode,RewardReadinessCheck>;
 summary:ReturnType<typeof rewardReadinessSummary>;
 /** Opened, or treated as opened because a review of the cycle was already released before the gate existed. */
 open:boolean;
};
type Raw={cycles:{id:string;name:string;year:number}[];cycle:RewardCycleReadinessCycle|null;companies?:number;reviews?:number;companyCeoDue?:string|null;windowOpens?:string|null;
 signoffs?:{code:string;at:string;byName:string|null}[];facts?:Partial<RewardReadinessFacts>};
const uuid=z.uuid();
export class RewardReadinessError extends Error{constructor(public code:'forbidden'|'invalid'|'reason'|'opened'|'notFound',message:string){super(message);this.name='RewardReadinessError';}}

async function readTx(tx:Tx,cycleId:string|null){
 // e19d105a: the same statement also reads the cycle's Data check certification (migration 7660) for D07.
 const [row]=await tx.execute<{value:Raw|null;cert:{blockers:number;certified:boolean}|null}>(sql`select x.v as value,
  case when x.v->'cycle'->>'id' is not null then app.reward_data_certification_state((x.v->'cycle'->>'id')::uuid) end as cert
  from (select app.reward_cycle_readiness(${cycleId}::uuid,${todayInKualaLumpur()}::date) as v) x`);
 const value=row?.value??null;
 if(value&&row?.cert)value.facts={...value.facts,d07Blockers:row.cert.blockers,d07Certified:row.cert.certified};
 return value;
}
function shape(raw:Raw|null):{allowed:boolean;value:RewardCycleReadiness|null}{
 if(!raw)return{allowed:false,value:null};
 if(!raw.cycle)return{allowed:true,value:null};
 const checks=rewardReadinessChecks(raw.facts??null,raw.cycle.year);
 const signoffs=Object.fromEntries((raw.signoffs??[]).filter(s=>isRewardReadinessCode(s.code)).map(s=>[s.code,{at:s.at,byName:s.byName}]));
 return{allowed:true,value:{cycles:raw.cycles??[],cycle:raw.cycle,companies:raw.companies??0,reviews:raw.reviews??0,companyCeoDue:raw.companyCeoDue??null,windowOpens:raw.windowOpens??null,
  signoffs,checks,summary:rewardReadinessSummary(new Set(Object.keys(signoffs)),checks),open:!!raw.cycle.openedAt||raw.cycle.releasedReview}};
}

/** The page read: `allowed` false for anyone without the authority; `value` null when there is no annual cycle yet.
 *  `cycleId` picks a cycle with an annual review; anything else falls back to the latest year's cycle. */
export async function rewardCycleReadiness(ctx:SessionContext,cycleId?:string|null){
 const id=cycleId&&uuid.safeParse(cycleId).success?cycleId:null;
 return withRewardsTenant(ctx,async tx=>shape(await readTx(tx,id)));
}

/** The Cycle readiness card on Group Rewards' Home (board 2a0572ae consumes it). Null without the authority or a cycle.
 *  One statement, the same read as the page. */
export async function rewardCycleReadinessCard(ctx:SessionContext):Promise<{href:string;signedOff:number;total:number;liveIssues:number;open:number}|null>{
 if(!ctx.userId)return null;
 const read=await withRewardsTenant(ctx,async tx=>shape(await readTx(tx,null)));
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
