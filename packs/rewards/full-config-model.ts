/** Board 44c00a5d: the delete / archive / restore vocabulary for Rewards set-up items. Pure and client-safe. */
export const REWARD_CONFIG_ITEM_KINDS=['library','plan','pat'] as const;
export type RewardConfigItemKind=typeof REWARD_CONFIG_ITEM_KINDS[number];
export type RewardConfigItemErrorCode='forbidden'|'missing'|'reason'|'changed'|'reviews';
export type RewardRemovedConfigItem={itemId:string;label:string;state:'deleted'|'archived';usedBy:number;reason:string;changedAt:string;changedBy:string|null};
/** What the remove command did: an item no review past Draft uses is deleted; one used by such reviews is archived
 * (they keep the version they used). Mirrors app.reward_config_item_remove (migration 8080). */
export function rewardConfigItemOutcome(usedBy:number):'deleted'|'archived'{return usedBy>0?'archived':'deleted';}
