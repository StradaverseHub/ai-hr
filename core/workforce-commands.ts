import {withProfileFollowTx} from '../packs/performance/onehr/profile-change-store';
import {probationDateAuthorityTx} from './probation-effect-authority';
import {lockAccessConfigurationTx} from './access-configuration-lock';
import {lockEmploymentLeaveDependenciesTx} from './workforce-lock-mode';
/** HR Workforce entry points compose the capability owner with existing canonical writers.
 * Independent approval/posting services keep importing their existing owner, never a manufactured HR role.
 */
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {assertWorkforceEmploymentTx,assertWorkforcePersonTx} from './workforce-access';
import * as org from './org';
import {setPersonComplianceFields as writeComplianceFields} from './profile';
import {employment} from '../db/schema';
import {eq} from 'drizzle-orm';
const captureCommandContext=(ctx:SessionContext):SessionContext=>({...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))});
/** Reader/writer lock: a command whose canonical writer runs under the shared Access lock joins it before the
 * Workforce check, so the check never takes the exclusive lock first. Every other command keeps the exclusive
 * lock the check takes, and its writer is unchanged. The mode is decided before any lock is taken. */
type CommandAccess='shared'|'exclusive';
async function maintain<T>(ctx:SessionContext,employmentId:string,write:(tx:Tx)=>Promise<T>,outerTx?:Tx,access:CommandAccess='exclusive'){
 const run=async(tx:Tx)=>{if(access==='shared')await lockAccessConfigurationTx(tx,ctx.tenantId);await assertWorkforceEmploymentTx(tx,ctx,employmentId,'maintain');return write(tx);};
 return outerTx?run(outerTx):withTenant(ctx,run);
}
export function hireEmployee(ctx:SessionContext,p:Parameters<typeof org.hireEmployee>[1],outerTx?:Tx){
 // The canonical hire owner now admits every caller before its first Criteria/data lock.
 return org.hireEmployee(ctx,p,outerTx);
}
export async function setEmploymentInfo(ctx:SessionContext,p:Parameters<typeof org.setEmploymentInfo>[1],outerTx?:Tx){ctx=captureCommandContext(ctx);p=structuredClone(p);return outerTx&&probationDateAuthorityTx(outerTx,p as unknown as Record<string,unknown>)?org.setEmploymentInfo(ctx,p,outerTx):maintain(ctx,p.employmentId,tx=>org.setEmploymentInfo(ctx,p,tx),outerTx,'shared');}
export function setEmploymentGrade(ctx:SessionContext,p:Parameters<typeof org.setEmploymentGrade>[1],outerTx?:Tx){return maintain(ctx,p.employmentId,tx=>withProfileFollowTx(tx,ctx,p.employmentId,()=>org.setEmploymentGrade(ctx,p,tx)),outerTx,'shared');}
export async function setEmploymentAssignment(ctx:SessionContext,p:Parameters<typeof org.setEmploymentAssignment>[1],outerTx?:Tx){ctx=captureCommandContext(ctx);p=structuredClone(p);return maintain(ctx,p.employmentId,tx=>withProfileFollowTx(tx,ctx,p.employmentId,()=>org.setEmploymentAssignment(ctx,p,tx)),outerTx,p.companyId===undefined?'shared':'exclusive');}
export function setEmploymentBlacklist(ctx:SessionContext,p:Parameters<typeof org.setEmploymentBlacklist>[1],outerTx?:Tx){return maintain(ctx,p.employmentId,tx=>org.setEmploymentBlacklist(ctx,p,tx),outerTx);}
export async function transferEmployee(ctx:SessionContext,p:Parameters<typeof org.transferEmployee>[1],outerTx?:Tx){ctx=captureCommandContext(ctx);p=structuredClone(p);return maintain(ctx,p.employmentId,tx=>withProfileFollowTx(tx,ctx,p.employmentId,()=>org.transferEmployee(ctx,p,tx)),outerTx);}
export async function setReportingLine(ctx:SessionContext,p:Parameters<typeof org.setReportingLine>[1],outerTx?:Tx){
 ctx=captureCommandContext(ctx);p=structuredClone(p);
 // Delegation is its own relationship owner; structural reporting is a Workforce mutation.
 if(p.lineType==='delegate')return org.setReportingLine(ctx,p,outerTx);
 return maintain(ctx,p.subordinateEmploymentId,tx=>org.setReportingLine(ctx,p,tx),outerTx,'shared');
}

/** Direct HR compliance edits are distinct from an approved ESS proposal. Check both the selected
 * employment and the shared person before reusing the canonical validation/event writer. */
export function setPersonComplianceFields(ctx:SessionContext,p:Parameters<typeof writeComplianceFields>[1],outerTx?:Tx){
 ctx=captureCommandContext(ctx);p=structuredClone(p);
 // Shared Access. This command keeps the exclusive leave configuration lock it always took (waiting, bounded,
 // under the shared Access lock), then the canonical writer locks the person's employments and profile subject.
 return maintain(ctx,p.employmentId,async tx=>{
  await lockEmploymentLeaveDependenciesTx(tx,ctx.tenantId,[],{configuration:true});
  const [subject]=await tx.select({personId:employment.personId}).from(employment).where(eq(employment.id,p.employmentId)).limit(1);
  if(!subject)throw new Error('Employment not found (or not visible).');
  await assertWorkforcePersonTx(tx,ctx,subject.personId,'maintain');
  return writeComplianceFields(ctx,p,tx);
 },outerTx,'shared');
}

/** Assistant reviewed structural source uses the same public Workforce owner. No fake HR role or
 * target-person session is constructed; source callers must supply the actual transaction principal. */
import {assertAiPrincipalTx} from './ai-principal';
export async function prepareReviewedReportingLineTx(tx:Tx,ctx:SessionContext,p:org.ReviewedReportingLineSelection){ctx=captureCommandContext(ctx);p=structuredClone(p);await assertAiPrincipalTx(tx,ctx);return org.prepareReviewedReportingLineTx(tx,ctx,p);}
export async function setReviewedReportingLineTx(tx:Tx,ctx:SessionContext,p:org.ReviewedReportingLineSelection,expectedReviewedDigest:string){ctx=captureCommandContext(ctx);p=structuredClone(p);const expected=expectedReviewedDigest;await assertAiPrincipalTx(tx,ctx);return org.setReviewedReportingLineTx(tx,ctx,p,expected);}
export async function readReviewedReportingLineReferenceTx(tx:Tx,ctx:SessionContext,p:{reportingLineId:string;setEventId:string;subordinateEmploymentId:string}){ctx=captureCommandContext(ctx);p={...p};await assertAiPrincipalTx(tx,ctx);return org.readReviewedReportingLineReferenceTx(tx,ctx,p);}

/** Minimal structural-choice readers remain on the actual Workforce principal/transaction. */
export async function searchReviewedReportingLineChoicesTx(tx:Tx,ctx:SessionContext,p:Parameters<typeof org.searchReviewedReportingLineChoicesTx>[2]){ctx=captureCommandContext(ctx);p={...p};await assertAiPrincipalTx(tx,ctx);return org.searchReviewedReportingLineChoicesTx(tx,ctx,p);}
export async function reviewedReportingLineLabelsTx(tx:Tx,ctx:SessionContext,p:Parameters<typeof org.reviewedReportingLineLabelsTx>[2]){ctx=captureCommandContext(ctx);p={...p};await assertAiPrincipalTx(tx,ctx);return org.reviewedReportingLineLabelsTx(tx,ctx,p);}
