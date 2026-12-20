import { sql } from 'drizzle-orm';
import type { Tx } from '../../db/client';
import { rewardRoles } from './model';

/** In-app notification fan-out for the shared dispatcher; payloads contain no employee pay. */
/** Pool changes concern every live approver, independently of the review's current routing stage. */
export async function rewardPoolNotificationRecipients(tx:Tx,unitId:string):Promise<string[]>{
 const rows=await tx.execute<{employmentId:string}>(sql`select app.reward_pool_notification_recipients(${unitId}::uuid) as "employmentId"`);
 return rows.map(row=>row.employmentId);
}

export async function rewardNotificationRecipients(tx: Tx, unitId: string, stage: unknown): Promise<string[]> {
  if (typeof stage !== 'string') return [];
  const role = stage === 'approved' ? 'payroll' : stage === 'draft' ? 'bu' : stage;
  if (!(rewardRoles as readonly string[]).includes(role)) return [];
  const rows = await tx.execute<{ employmentId: string }>(sql`select app.reward_notification_recipients(${unitId}::uuid, ${stage}) as "employmentId"`);
  return rows.map(r => r.employmentId);
}

export async function rewardAccessSuspensionEventRecipients(tx:Tx,eventId:string|undefined):Promise<string[]>{
 if(!eventId)return [];
 const rows=await tx.execute<{employment_id:string}>(sql`select app.reward_access_suspension_event_recipients(${eventId}::uuid) as employment_id`);
 return rows.map(row=>row.employment_id);
}
export async function rewardAccessSuspensionRecipients(tx:Tx,unitId:string):Promise<string[]>{
 const rows=await tx.execute<{employment_id:string}>(sql`select app.reward_access_suspension_recipients(${unitId}::uuid) as employment_id`);
 return rows.map(row=>row.employment_id);
}

export async function rewardUploadCheckerRecipients(tx:Tx,unitId:string){const rows=await tx.execute<{employmentId:string}>(sql`select app.reward_upload_checker_recipients(${unitId}::uuid) as "employmentId"`);return rows.map(r=>r.employmentId);}

/** Same native eligibility owners; a correction retains its prior stage while returning to preparation. */
export async function rewardPreparationNotificationRecipients(tx:Tx,unitId:string,stage:unknown,released:boolean){
 if(typeof stage!=='string')return [];
 const rows=await tx.execute<{employmentId:string}>(sql`select app.reward_preparation_notification_recipients(${unitId}::uuid,${stage},${released}) as "employmentId"`);
 return rows.map(row=>row.employmentId);
}

/** Board c0085e6b: the active Company CEOs of the company an off-cycle-opened notice names, never its opener. */
export async function rewardOffcycleOpenedRecipients(tx:Tx,eventId:string|undefined):Promise<string[]>{
 if(!eventId)return [];
 const rows=await tx.execute<{employmentId:string}>(sql`select app.reward_offcycle_opened_recipients(${eventId}::uuid) as "employmentId"`);
 return rows.map(row=>row.employmentId);
}
/** Board 60f1fdcd: the other current Rewards configuration holders for a configuration change, never its editor. */
/** Boards 182c7136 / 88e26a6f: whole-group Group Rewards for a sync run's summary, plus HR Admin for a failed night
 *  (app.reward_data_sync_recipients, migration 8270). */
export async function rewardDataSyncRecipients(tx:Tx,runId:string,hrAdmin:boolean):Promise<string[]>{
 const rows=await tx.execute<{employmentId:string}>(sql`select app.reward_data_sync_recipients(${runId}::uuid,${hrAdmin}) as "employmentId"`);
 return rows.map(row=>row.employmentId);
}

export async function rewardConfigChangeRecipients(tx:Tx,changeId:string):Promise<string[]>{
 const rows=await tx.execute<{employmentId:string}>(sql`select app.reward_config_change_recipients(${changeId}::uuid) as "employmentId"`);
 return rows.map(row=>row.employmentId);
}
