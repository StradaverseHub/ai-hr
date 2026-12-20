/** Board 44c00a5d: full Rewards set-up rights for Group Rewards, CTRO and HR Admin for the whole group (and group
 * administrators). docs/adr/2026-12-02-rewards-full-config-rights.md.
 *
 * The authority is the database's single predicate app.reward_full_config_admin() (migration 8050): a live, not-viewing
 * -as user with an active whole-group Group Rewards / CTRO / (Rewards-only) HR Admin grant, or a group administrator.
 * Migration 8070 ORs it into the set-up authority functions; this module is the TypeScript side for commands that need
 * it directly, and the delete / archive / restore commands for set-up items (migration 8080). Every command is one
 * transaction: authority, state change and the Rewards change-log row (Activity) commit together. */
import 'server-only';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import type {SessionContext,Tx} from '../../db/client';
import {withRewardsTenant} from '../../core/module-gate';
import {pgErrorChain} from '../../lib/db-error';
import {assertRewardWritableTx} from './access-policy';
import {REWARD_CONFIG_ITEM_KINDS,type RewardConfigItemKind,type RewardConfigItemErrorCode,type RewardRemovedConfigItem} from './full-config-model';
export {REWARD_CONFIG_ITEM_KINDS,rewardConfigItemOutcome,type RewardConfigItemKind,type RewardConfigItemErrorCode,type RewardRemovedConfigItem} from './full-config-model';

/** Whether the current principal holds the whole-group full set-up authority. Other lanes adopt this instead of
 * re-deriving the roles: one statement, read inside the caller's transaction. */
export async function rewardFullConfigAdminTx(tx:Tx):Promise<boolean>{
 const [row]=await tx.execute<{allowed:boolean}>(sql`select coalesce(app.reward_full_config_admin(),false) as allowed`);
 return row?.allowed===true;
}
export function rewardFullConfigAdmin(ctx:SessionContext){return withRewardsTenant(ctx,rewardFullConfigAdminTx);}
export async function assertRewardFullConfigAdminTx(tx:Tx){
 if(!await rewardFullConfigAdminTx(tx))throw new RewardConfigItemError('forbidden');
}

export class RewardConfigItemError extends Error{
 constructor(public code:RewardConfigItemErrorCode){super(`Rewards set-up item: ${code}`);this.name='RewardConfigItemError';}
}
const CODES:Record<string,RewardConfigItemErrorCode>={
 'reward-config-item-forbidden':'forbidden','reward-config-item-missing':'missing','reward-config-item-reason':'reason',
 'reward-config-item-already-removed':'changed','reward-config-item-not-removed':'changed',
 // 6ea6a6fc: a review plan with live reviews is removed only together with cancelling them.
 'reward-config-item-reviews':'reviews',
};
function itemError(error:unknown):never{
 if(error instanceof RewardConfigItemError)throw error;
 for(const link of pgErrorChain(error)){const key=Object.keys(CODES).find(k=>link.message?.includes(k));if(key)throw new RewardConfigItemError(CODES[key]);}
 throw error;
}

const itemInput=z.object({kind:z.enum(REWARD_CONFIG_ITEM_KINDS),itemId:z.uuid(),reason:z.string().trim().min(10).max(2000),cancelReviews:z.boolean().optional()}).strict();
/** Delete (unused) or archive (used by a review past Draft) one set-up item, with a reason. A review plan whose reviews
 * are still live (Draft to EC) is refused ('reviews') unless cancelReviews is set: then they are cancelled with the same
 * reason in the same transaction (6ea6a6fc, app.reward_config_item_remove_reviews); Approved and Posted reviews stay. */
export async function removeRewardConfigItem(ctx:SessionContext,raw:unknown){
 const parsed=itemInput.safeParse(raw);if(!parsed.success)throw new RewardConfigItemError(reasonOrMissing(raw));
 const p=parsed.data;
 return withRewardsTenant(ctx,async tx=>{
  await assertRewardWritableTx(tx);
  try{
   const [row]=await tx.execute<{value:{state:'deleted'|'archived';usedBy:number;label:string;cancelled?:number}}>(sql`select app.reward_config_item_remove_reviews(${p.kind},${p.itemId}::uuid,${p.reason},${p.cancelReviews===true}) as value`);
   return row.value;
  }catch(error){itemError(error);}
 });
}
/** Restore a deleted or archived item from its history: it lists and binds again. */
export async function restoreRewardConfigItem(ctx:SessionContext,raw:unknown){
 const parsed=itemInput.safeParse(raw);if(!parsed.success)throw new RewardConfigItemError(reasonOrMissing(raw));
 const p=parsed.data;
 return withRewardsTenant(ctx,async tx=>{
  await assertRewardWritableTx(tx);
  try{
   const [row]=await tx.execute<{value:{state:'active';before:'deleted'|'archived';label:string}}>(sql`select app.reward_config_item_restore(${p.kind},${p.itemId}::uuid,${p.reason}) as value`);
   return row.value;
  }catch(error){itemError(error);}
 });
}
function reasonOrMissing(raw:unknown):RewardConfigItemErrorCode{
 const reason=(raw as {reason?:unknown}|null)?.reason;
 return typeof reason!=='string'||reason.trim().length<10||reason.trim().length>2000?'reason':'missing';
}

/** The ids of one kind that are deleted or archived (lists hide them). One statement. */
export async function rewardRemovedConfigIdsTx(tx:Tx,kind:RewardConfigItemKind):Promise<Set<string>>{
 const [row]=await tx.execute<{ids:string[]}>(sql`select app.reward_config_removed_ids(${kind}) as ids`);
 return new Set(row?.ids??[]);
}
/** The removed items of one kind with their outcome, for the full set-up authority (empty for anyone else). Bounded. */
export async function rewardRemovedConfigItemsTx(tx:Tx,kind:RewardConfigItemKind):Promise<RewardRemovedConfigItem[]>{
 return tx.execute<RewardRemovedConfigItem>(sql`select item_id as "itemId",label,state,used_by as "usedBy",reason,changed_at::text as "changedAt",changed_by_name as "changedBy"
  from app.reward_config_removed_items(${kind})`);
}
/** One read for a set-up page: the viewer's authority, the hidden ids and the removed items (one transaction). */
export function rewardConfigItemRemoval(ctx:SessionContext,kind:RewardConfigItemKind){
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{allowed:boolean;ids:string[]}>(sql`select coalesce(app.reward_full_config_admin(),false) as allowed,app.reward_config_removed_ids(${kind}) as ids`);
  const allowed=row?.allowed===true;
  return{allowed,removedIds:row?.ids??[],removed:allowed?await rewardRemovedConfigItemsTx(tx,kind):[]};
 });
}

/** The number of live reviews past Draft bound to one item (null: not the full set-up authority, or no such item). */
/** Board 6ea6a6fc: the reviews a review plan's removal affects. cancel: the live ones (Draft to EC, Drafts included),
 * cancelled with the plan when the remover confirms; stay: Approved and Posted ones, which keep the plan's version. One
 * statement (app.reward_config_item_reviews: whole-group full set-up authority only; at most 200 of each). */
export type RewardConfigItemReview={id:string;company:string;businessUnit:string;year:number;cycle:string;status:string};
export function rewardConfigItemReviews(ctx:SessionContext,kind:RewardConfigItemKind,itemId:string){
 z.uuid().parse(itemId);
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{value:{cancel:RewardConfigItemReview[];stay:RewardConfigItemReview[];cancelCount?:number}}>(sql`select app.reward_config_item_reviews(${kind},${itemId}::uuid) as value`);
  const value=row?.value??{cancel:[],stay:[]};
  return {cancel:value.cancel??[],stay:value.stay??[],cancelCount:Number(value.cancelCount??value.cancel?.length??0)};
 });
}
export function rewardConfigItemUsage(ctx:SessionContext,kind:RewardConfigItemKind,itemId:string){
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{used:number|null}>(sql`select app.reward_config_item_usage(${kind},${itemId}::uuid) as used`);
  return row?.used??null;
 });
}

/** Draft review delete for the full set-up authority (app.reward_full_config_unit_delete, migration 8080): the existing
 * deletion checks, a reason, and the change-log row, in one transaction. */
export function deleteRewardDraftReviewAsFullConfig(ctx:SessionContext,unitId:string,revision:number,reason:string){
 z.uuid().parse(unitId);z.number().int().positive().parse(revision);
 return withRewardsTenant(ctx,async tx=>{
  await assertRewardWritableTx(tx);
  const [row]=await tx.execute<{value:{error?:string;alreadyDeleted?:boolean;cycleId?:string;revision?:number}}>(sql`select app.reward_full_config_unit_delete(${unitId}::uuid,${revision},${reason}) as value`);
  return row.value;
 });
}
