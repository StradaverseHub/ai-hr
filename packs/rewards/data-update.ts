/** Boards 182c7136 + 88e26a6f — one rule for what a review's data update writes, shared by the nightly / 31 December sync
 * (data-sync-job.ts, the system, one review per held owner step) and the late "Refresh 31 Dec data" correction by Group
 * Rewards (service.ts applyRewardDataCorrection, one review in the person's own transaction). Both read the same roster
 * (app.reward_source_roster, migration 8270) and pass this plan to the same recorder (app.reward_data_sync_record), which
 * re-checks the review's stage and revision under its lock. Pure: no database access and no money worked out here — the
 * budget snapshot of a review at an approver's step is the engine's (governance-projection.ts). */
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {governanceProjection} from './governance-projection';
import type {RewardGovernance,RewardPublicGovernance} from './governance-model';
import {emptyRecommendation,rewardRecommendationEntered,type RewardEntry,type RewardPolicy,type RewardSource} from './model';
import {rewardRefreshedFacts,rewardSourceChangeCounts,rewardSourceChanges,type RewardSourceChange,type RewardSourceChangeEntry,type RewardSourceLeaver} from './source-changes';

/** The roster as at a date, or the data reason the review keeps its data for (with up to 50 people to fix at source). */
export const rewardSourceRosterSchema=z.union([
 z.object({blocked:z.enum(['structure_pending','overlapping_assignment','review_changed']),people:z.array(z.object({employeeCode:z.string(),name:z.string(),reason:z.string()})).optional()}),
 z.object({roster:z.record(z.string(),z.custom<RewardSource>(value=>!!value&&typeof value==='object')),
  left:z.record(z.string(),z.object({terminatedOn:z.string().nullable(),movedOn:z.string().nullable(),deletedOn:z.string().nullable().optional()}))})]);
export type RewardSourceRoster=z.infer<typeof rewardSourceRosterSchema>;

/** Where a review stands for a data update: 'open' (an unreleased draft still being prepared: updated, verification
 *  cleared), 'route' (released, or with an approver: updated, facts kept and marked, an approver at bg..ec accepts it),
 *  'settled' (approved for payroll or posted: never changed, differences listed). Null: not updated at all. */
export type RewardDataStage='open'|'route'|'settled';
export function rewardDataStage(unit:{kind:string;status:string;preparationRequired:boolean},preparation:{released?:boolean;uploaded?:boolean}|null):RewardDataStage|null{
 if(unit.kind!=='annual'||preparation?.uploaded)return null;
 if(unit.status==='approved'||unit.status==='posted')return 'settled';
 if(!['draft','bg','gr','ctro','ec'].includes(unit.status))return null;
 return unit.status==='draft'&&unit.preparationRequired&&!preparation?.released?'open':'route';
}

/** fc1ce5ce: the reviews the nightly, catch-up and requested runs update: at draft (being prepared or with the Company
 *  CEO) or with the BU CEO. Group Rewards, the CTRO, the Executive Chairman and approved reviews are left to the final
 *  run and to a correction with a reason. Mirrors app.reward_data_sync_begin / _record (migration 8560). */
export const rewardDataSyncInScope=(status:string)=>status==='draft'||status==='bg';

type PlanEntry=RewardSourceChangeEntry&Pick<RewardEntry,'recommendation'>;
export type RewardDataPlanChange={entry_id:string;fresh:boolean;employment_id:string;source:RewardSource;facts:RewardEntry['facts'];recommendation:RewardEntry['recommendation']|null;categories:string[]};
export type RewardDataPlan<E extends PlanEntry=PlanEntry>={changes:RewardSourceChange<E>[];payload:RewardDataPlanChange[];counts:Record<string,number>;
 projection:{snapshot:RewardPublicGovernance;standardPayrollCents:number;hPayrollCents:number}|null;after:RewardEntry[]};

/** The changes from the stored entries to the roster and what the recorder writes for them in this stage. A joiner gets
 *  its entry id here, so the engine's budget basis of the updated review can be worked out before it is stored. */
export function planRewardDataUpdate<E extends PlanEntry>(input:{entries:readonly E[];roster:Extract<RewardSourceRoster,{roster:unknown}>;asOf:string;policy:RewardPolicy;
 stage:RewardDataStage;runId:string;governance?:{state:RewardGovernance|null;publicState:RewardPublicGovernance|null}}):RewardDataPlan<E>{
 const roster=new Map(Object.entries(input.roster.roster));
 const leaver=(employmentId:string):RewardSourceLeaver=>input.roster.left[employmentId]??{terminatedOn:null,movedOn:null};
 const changes=rewardSourceChanges(input.entries,roster,input.asOf,leaver,input.policy);
 const payload=changes.map((change):RewardDataPlanChange=>{
  const base=rewardRefreshedFacts(change);
  // On a review already released or with an approver the facts (and verification) are kept, marked "Changed in 31 Dec data".
  // fc1ce5ce: it also notes whether the person already had a recommendation (DATA-06 asks the reviewer to check it).
  const facts=input.stage==='route'&&change.categories.length?{...(change.entry?change.entry.facts:base),dataUpdate:{runId:input.runId,asOf:input.asOf,categories:[...change.categories],
   ...(change.entry&&rewardRecommendationEntered(change.entry.recommendation)?{recommended:true}:{})}}:base;
  return {entry_id:change.entry?.id??randomUUID(),fresh:!change.entry,employment_id:change.employmentId,source:change.source,facts,recommendation:change.entry?null:emptyRecommendation(),categories:[...change.categories]};
 });
 const byId=new Map(payload.map(p=>[p.employment_id,p]));
 const after:RewardEntry[]=[...input.entries.map(entry=>{const p=byId.get(entry.employmentId);return p?{id:entry.id,source:p.source,facts:p.facts,recommendation:entry.recommendation}:{id:entry.id,source:entry.source,facts:entry.facts,recommendation:entry.recommendation};}),
  ...payload.filter(p=>p.fresh).map(p=>({id:p.entry_id,source:p.source,facts:p.facts,recommendation:p.recommendation??emptyRecommendation()}))];
 const g=input.governance;
 const projection=input.stage==='route'&&changes.length&&g?.state&&g.publicState?governanceProjection(input.policy,after,g.state):null;
 return {changes,payload,counts:rewardSourceChangeCounts(changes),projection,after};
}

/** The refusal of a per-review refresh whose roster has a data reason (fixed English, like the other RewardError texts). */
export function rewardRosterBlockedMessage(blocked:Extract<RewardSourceRoster,{blocked:unknown}>):string{
 if(blocked.blocked==='structure_pending')return 'Business Unit tagging is pending (set the company\'s Business Unit on the Organization page): '+(blocked.people??[]).map(p=>`${p.employeeCode} · ${p.name} (${p.reason})`).join('; ');
 if(blocked.blocked==='overlapping_assignment')return 'An employee has overlapping assignments. Correct Personnel before importing.';
 return 'The review changed while its roster was read. Try again.';
}
