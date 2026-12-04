/** Boards 182c7136 + 88e26a6f — the Rewards nightly employee-data sync and the 31 December final data, as the second
 * native worker system kind (owner decision 4 December 2026; migration 8270; docs/adr/2026-11-30-reward-desk-data-centre-matrices.md).
 *
 * The worker admits one run per tenant, reward year and Kuala Lumpur day from 02:00 (app.reward_data_sync_admit). The
 * job never captures a human and has no application-role step: every unit is one short owner transaction that passes the
 * private held proof (core/bulk-job-worker.ts SYSTEM_JOB_KINDS) and handles exactly one review:
 *  - the review row is locked NOWAIT (a busy review is a transient retry, so a person's edit always wins);
 *  - the roster as at the run's date comes from one owner statement (app.reward_data_sync_roster: the review creator's
 *    source plus its OneHR, architecture and confidentiality enrichment), or a data reason (the review keeps its data);
 *  - the changes are the manual refresh's own rule (source-changes.ts); a review still being prepared is updated
 *    (app.reward_data_sync_record keeps the prior sources), an opened review is only compared (final run), and nothing
 *    is ever calculated in money here.
 * The last unit closes the run (done or partial), records the 31 December final data for a final run and writes one
 * Activity row by the system. A failed job is re-admitted an hour later, up to four attempts a night. */
import 'server-only';
import {z} from 'zod';
import type postgres from 'postgres';
import type {BulkJobHandler,BulkJobDiscardUnit} from '../../core/bulk-job-worker';
import {isTransientBulkJobError} from '../../core/bulk-job-worker';
import type {BulkJobRow} from '../../core/bulk-job';
import {emptyRecommendation,type RewardFacts,type RewardSource} from './model';
import {rewardRefreshedFacts,rewardSourceChangeCounts,rewardSourceChanges,type RewardSourceLeaver} from './source-changes';

export const REWARD_DATA_SYNC_KIND='reward_data_sync';
const inputSchema=z.object({runId:z.uuid()}).strict();
const planSchema=z.object({runId:z.uuid(),year:z.number().int(),mode:z.enum(['nightly','final']),asOf:z.iso.date(),
 units:z.array(z.object({unitId:z.uuid(),companyId:z.uuid(),apply:z.boolean()})),index:z.number().int().min(0).default(0)});
type Plan=z.infer<typeof planSchema>;
const rosterSchema=z.union([z.object({blocked:z.enum(['structure_pending','overlapping_assignment','review_changed'])}),
 z.object({roster:z.record(z.string(),z.custom<RewardSource>(value=>!!value&&typeof value==='object')),left:z.record(z.string(),z.object({terminatedOn:z.string().nullable(),movedOn:z.string().nullable()}))})]);
const forbidden=async():Promise<never>=>{throw new Error('This fixed system kind never captures a human or uses application-role steps.');};

type EntryRow={id:string;employmentId:string;source:RewardSource;facts:RewardFacts};
type UnitRow={id:string;revision:number;policy:{year?:number;blockedFrom?:string|null;blockedTo?:string|null}};

/** One review of the run, inside the held owner transaction. Returns the counters this review adds. */
export async function syncRewardReviewOwner(owner:postgres.ReservedSql,tenantId:string,plan:Plan,target:Plan['units'][number]):Promise<Record<string,number>>{
 const [unit]=await owner<UnitRow[]>`select id,revision,policy from reward_unit where id=${target.unitId}::uuid and tenant_id=${tenantId}::uuid and deleted_at is null for update nowait`;
 if(!unit)return{reviews:1};
 const record=(outcome:'applied'|'pending'|'failed'|'unchanged',reason:string|null,changes:unknown[],counts:Record<string,number>)=>
  owner`select app.reward_data_sync_record(${plan.runId}::uuid,${unit.id}::uuid,${unit.revision}::integer,${outcome},${reason},${JSON.stringify(changes)}::text::jsonb,${JSON.stringify(counts)}::text::jsonb) as n`;
 const [read]=await owner<{value:unknown}[]>`select app.reward_data_sync_roster(${unit.id}::uuid,${plan.asOf}::date) as value`;
 const parsed=rosterSchema.parse(read?.value);
 if('blocked' in parsed){await record('failed',parsed.blocked,[],{});return{reviews:1,failed:1};}
 const entries=await owner<EntryRow[]>`select id,employment_id::text as "employmentId",source,facts from reward_entry where unit_id=${unit.id}::uuid and tenant_id=${tenantId}::uuid order by id`;
 const roster=new Map(Object.entries(parsed.roster));
 const leaver=(employmentId:string):RewardSourceLeaver=>parsed.left[employmentId]??{terminatedOn:null,movedOn:null};
 const changes=rewardSourceChanges(entries,roster,plan.asOf,leaver,unit.policy);
 const counts=rewardSourceChangeCounts(changes);
 if(!changes.length){if(target.apply)await record('unchanged',null,[],{});return{reviews:1};}
 if(!target.apply){
  // An opened, approved or posted review keeps its data: its differences are listed for Group Rewards (final run).
  await record('pending',null,changes.map(change=>({employmentId:change.employmentId,categories:change.categories})),counts);
  return{reviews:1,pending:1};
 }
 await record('applied',null,changes.map(change=>({entry_id:change.entry?.id??null,employment_id:change.employmentId,source:change.source,facts:rewardRefreshedFacts(change),
  recommendation:change.entry?null:emptyRecommendation(),categories:change.categories})),counts);
 return{reviews:1,changed:1,records:changes.length};
}

async function finalizeUnit(job:BulkJobRow,unit:BulkJobDiscardUnit){
 await unit.verifySeal();
 const plan=planSchema.parse(job.plan);
 if(plan.index>=plan.units.length){
  const value=await unit.ownerTx(async owner=>(await owner<{value:Record<string,unknown>}[]>`select app.reward_data_sync_finish(${plan.runId}::uuid,${plan.units.length}::integer) as value`)[0]?.value??{});
  return{result:{runId:plan.runId,year:plan.year,mode:plan.mode,asOf:plan.asOf,reviews:plan.units.length,actorType:'system',...value}};
 }
 const target=plan.units[plan.index];
 await unit.ownerTx(async owner=>{
  const counters=await syncRewardReviewOwner(owner,job.tenant_id,plan,target);
  await unit.set(owner,{planMerge:{index:plan.index+1},countersAdd:counters});
 });
 return 'more' as const;
}

export const rewardDataSyncJobHandler:BulkJobHandler<never>={kind:REWARD_DATA_SYNC_KIND,mode:'per-step',finalizeOwner:true,prepare:forbidden,applyStepTx:forbidden,
 quietNotice:()=>true,isTransient:isTransientBulkJobError,
 systemOwner:{
  async prepare(job,unit){
   const {runId}=inputSchema.parse(job.input);
   const value=await unit.ownerTx(async owner=>(await owner<{value:unknown}[]>`select app.reward_data_sync_begin(${runId}::uuid) as value`)[0]?.value);
   return planSchema.parse({...(value as object),index:0});
  },
  finalize:finalizeUnit,
 },
};
