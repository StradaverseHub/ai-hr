import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { lastAppliedPromotionOnTx } from '../../../core/movement';
import { emptyTalentActions, type TalentActions } from './talent-model';

/** A scoped projection: calibration users receive decisions, never the employee's private drafts or an earlier year's
 * talent status. A locked BG, calibration group or final list also learns whether a standing rule puts the person forward. */
export async function talentContext(tx:Tx,tenantId:string,session:{id:string;tier:string;lockedAt:Date|null},reviewId:string,employmentId:string) {
 const [record]=await tx.execute<{value:{actions:TalentActions;revision:number}|null}>(sql`select app.assessment_talent_context(${reviewId}::uuid) as value`);
 if(!record?.value)throw Error('Talent decisions are outside your review scope.');
 const promotion=await lastAppliedPromotionOnTx(tx,tenantId,employmentId);
 const actions={...emptyTalentActions(),...record.value.actions};
 let standing=false;
 if(promotion.known&&session.lockedAt&&['bg','group','final'].includes(session.tier)){
  const [answer]=await tx.execute<{standing:boolean}>(sql`select app.assessment_promotion_standing(${session.id}::uuid,${reviewId}::uuid,${promotion.date}::date) as standing`);
  standing=answer.standing;
 }
 return {actions,revision:record.value.revision,lastPromotionOn:promotion.date,promotionHistoryKnown:promotion.known,promotionEligible:actions.nominations.length>0||standing};
}
export async function writeTalentAction(tx:Tx,sessionId:string,reviewId:string,kind:'pip'|'promotion'|'specialReward'|'nomination',selected:boolean,reason:string,grade='',title='',revision=0) {
 await tx.execute(sql`select app.assessment_talent_write(${sessionId}::uuid,${reviewId}::uuid,${kind},${selected},${reason},${grade},${title},${revision})`);
}
