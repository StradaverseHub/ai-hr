/** Boards 182c7136 + 88e26a6f — the Rewards nightly employee-data sync and the 31 December final data, as the second
 * native worker system kind (owner decision 4 December 2026; migration 8270; docs/adr/2026-11-30-reward-desk-data-centre-matrices.md).
 *
 * The worker admits one run per tenant, reward year and Kuala Lumpur day from 02:00 (app.reward_data_sync_admit). The
 * job never captures a human and has no application-role step: every unit is one short owner transaction that passes the
 * private held proof (core/bulk-job-worker.ts SYSTEM_JOB_KINDS) and handles exactly one review:
 *  - the review row is locked NOWAIT (a busy review is a transient retry, so a person's edit always wins);
 *  - the roster as at the run's date comes from one owner statement (app.reward_source_roster: the review creator's
 *    source plus its OneHR, architecture and confidentiality enrichment, the same roster the per-review refresh reads),
 *    or a data reason (the review keeps its data);
 *  - what is written is the shared plan (data-update.ts, the manual refresh's change rule): a nightly, catch-up or
 *    requested run (fc1ce5ce) updates only reviews at draft or with the BU CEO (released ones keep their facts and
 *    recommendations, marked); the final run also updates reviews released or with an approver (facts kept, the
 *    engine's budget snapshot re-worked, the approver accepts before approving) and only lists the differences of
 *    reviews approved for payroll. app.reward_data_sync_record keeps every earlier source. No money is worked out here
 *    beyond the engine's own budget projection.
 * The last unit closes the run (done or partial), records the 31 December final data for a final run and writes one
 * Activity row by the system. A failed job is re-admitted an hour later, up to four attempts a night. */
import 'server-only';
import {z} from 'zod';
import type postgres from 'postgres';
import type {BulkJobHandler,BulkJobDiscardUnit} from '../../core/bulk-job-worker';
import {isTransientBulkJobError} from '../../core/bulk-job-worker';
import type {BulkJobRow} from '../../core/bulk-job';
import type {RewardEntry,RewardPolicy} from './model';
import type {RewardGovernance,RewardPublicGovernance} from './governance-model';
import {planRewardDataUpdate,rewardDataStage,rewardDataSyncInScope,rewardSourceRosterSchema} from './data-update';

export const REWARD_DATA_SYNC_KIND='reward_data_sync';
const inputSchema=z.object({runId:z.uuid()}).strict();
const planSchema=z.object({runId:z.uuid(),year:z.number().int(),mode:z.enum(['nightly','final','catchup','request']),asOf:z.iso.date(),
 units:z.array(z.object({unitId:z.uuid(),companyId:z.uuid(),apply:z.boolean()})),index:z.number().int().min(0).default(0)});
type Plan=z.infer<typeof planSchema>;
const forbidden=async():Promise<never>=>{throw new Error('This fixed system kind never captures a human or uses application-role steps.');};

type EntryRow=RewardEntry&{employmentId:string};
type UnitRow={id:string;kind:string;status:string;revision:number;preparationRequired:boolean;policy:RewardPolicy;released:boolean;uploaded:boolean;
 state:RewardGovernance|null;publicState:RewardPublicGovernance|null};

/** One review of the run, inside the held owner transaction. Returns the counters this review adds. */
export async function syncRewardReviewOwner(owner:postgres.ReservedSql,tenantId:string,plan:Plan,target:Plan['units'][number]):Promise<Record<string,number>>{
 // The review row is locked NOWAIT (a busy review is a transient retry, so a person's edit always wins). Release state,
 // upload and the governance state are read through the run's writer policies (migration 8270).
 const [unit]=await owner<UnitRow[]>`select u.id,u.kind::text,u.status::text,u.revision,u.preparation_required as "preparationRequired",u.policy,
  coalesce(g.state->'preparation'->>'state','')='released' as released,exists(select 1 from reward_uploaded_review x where x.unit_id=u.id and x.tenant_id=u.tenant_id) as uploaded,
  g.state,p.snapshot as "publicState"
  from reward_unit u left join reward_governance g on g.unit_id=u.id and g.tenant_id=u.tenant_id left join reward_governance_public p on p.unit_id=u.id and p.tenant_id=u.tenant_id
  where u.id=${target.unitId}::uuid and u.tenant_id=${tenantId}::uuid and u.deleted_at is null for update of u nowait`;
 if(!unit)return{reviews:1};
 const stage=rewardDataStage(unit,{released:unit.released,uploaded:unit.uploaded});
 // fc1ce5ce: every run but the final one updates only reviews at draft (being prepared or with the Company CEO) or
 // with the BU CEO (rewardDataSyncInScope); the final run also compares and updates the rest.
 if(!stage||plan.mode!=='final'&&!rewardDataSyncInScope(unit.status))return{reviews:1};
 const record=(reason:string|null,changes:unknown[],counts:Record<string,number>,projection:unknown)=>
  owner`select app.reward_data_sync_record(${plan.runId}::uuid,${unit.id}::uuid,${unit.revision}::integer,${stage},${reason},${JSON.stringify(changes)}::text::jsonb,${JSON.stringify(counts)}::text::jsonb,${projection===null?null:JSON.stringify(projection)}::text::jsonb) as n`;
 const [read]=await owner<{value:unknown}[]>`select app.reward_source_roster(${unit.id}::uuid,${plan.asOf}::date) as value`;
 const roster=rewardSourceRosterSchema.parse(read?.value);
 if('blocked' in roster){await record(roster.blocked,[],{},null);return{reviews:1,failed:1};}
 const entries=await owner<EntryRow[]>`select id,employment_id::text as "employmentId",source,facts,recommendation from reward_entry where unit_id=${unit.id}::uuid and tenant_id=${tenantId}::uuid order by id`;
 const update=planRewardDataUpdate({entries,roster,asOf:plan.asOf,policy:unit.policy,stage,runId:plan.runId,governance:{state:unit.state,publicState:unit.publicState}});
 // fc1ce5ce: the people Employee Core lists for the review, for its last check (Team Review sync line, readiness D01).
 await record(null,update.payload,{...update.counts,_roster:Object.keys(roster.roster).length},update.projection);
 if(!update.changes.length)return{reviews:1};
 return stage==='settled'?{reviews:1,pending:1}:{reviews:1,changed:1,records:update.changes.length};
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
