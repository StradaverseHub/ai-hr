/** Explicit fictional fixture phase only. No import-time effects, model calls or target confirmations.
 * Parent must independently admit the complete local reservation and brand-new disposable target.
 * Every monetary value below is a fictional human input; native engines own all derived figures. */
import {randomUUID} from 'node:crypto';
import {and,eq,inArray,sql} from 'drizzle-orm';
import {aiDeliveryFixtureCalendar,type AiDeliveryFixtureContext} from './ai-delivery-fixture-context';
import * as s from '../../db/schema';
import {withTenant} from '../../db/client';
import {createBusinessUnit,createCostCenter,createJobGrade} from '../../core/admin';
import {createLocation} from '../../core/location';
import {createMovementEvent} from '../../core/movement';
import {setEmploymentAssignment,setEmploymentGrade} from '../../core/workforce-commands';
import {setCompensation} from '../../core/comp';
import {requirePackFor} from '../../localization/registry';
import {seedPayComponentCatalog,listPayComponents,setEmploymentPayComponent,upsertPayComponent,createBatch,generatePayslips,closeBatch,createAdditionalRun,upsertPayrollCycle,prepareReviewedPayrollCloseTx} from '../../packs/payroll/service';
import {createClaimType,saveClaimDraft,submitClaim} from '../../packs/claims/service';
import * as performance from '../../packs/performance/service';
import {defaultPolicy} from '../../packs/performance/onehr/model';
import framework from '../../packs/performance/onehr/framework.json';
import {getRewardUnit,saveRewardEntry,previewRewardAccessChange,saveRewardAccessChange,decideRewardUnit,getRewardUnitGovernance,previewRewardSeniorMembership,saveRewardSeniorMembership,confirmRewardGovernance,refreshRewardPatBasis,refreshRewardSources,saveRewardUnitInputs,getRewardPreparationChecklist,changeRewardPreparation} from '../../packs/rewards/service';
import {openRewardCompanies} from '../../packs/rewards/readiness';
import {REWARD_PREPARATION_STEPS} from '../../packs/rewards/preparation-model';
import {REWARD_POLICY_GRADES} from '../../packs/rewards/policy-grid-validation';
import {approvedRewardFixtures} from './reward-approved';
import {defaultPolicy as defaultRewardPolicy,emptyFacts,type RewardRole} from '../../packs/rewards/model';
const refuse=():never=>{throw Error('Fictional financial fixture prerequisites could not be confirmed. Preserve partial setup; do not retry automatically.');};
export type AiDeliveryFinancialFixture={
 releasedBatchId:string;closeBatchId:string;rewardBatchId:string;bonusCycleId:string;additionalRunPeriod:string;
 claimTypeId:string;claims:readonly{userId:string;draftId:string;pendingId:string}[];
 standardCycleId:string;onehrCycleId:string;performance:readonly{userId:string;standardReviewId:string;onehrReviewId:string;onehrPlanId:string}[];
 rewardUnitId:string;rewardRevision:number;payComponentId:string;
};
export async function populateAiDeliveryFinancial(c:AiDeliveryFixtureContext):Promise<AiDeliveryFinancialFixture>{
 const admin=c.bootstrapCtx,actors=[c.actors.operator,c.actors.self,...c.actors.reviewers,c.actors.peer,c.actors.manager],year=Number(c.today.slice(0,4)),effectiveFrom=`${year-1}-01-01`,{releasedPeriod}=aiDeliveryFixtureCalendar(c.today);
 if(c.period!==c.today.slice(0,7)||new Set(actors.map(a=>a.employmentId)).size!==actors.length)return refuse();
 const subjects=await c.owner.db.select({id:s.employment.id,personId:s.employment.personId,hiredOn:s.employment.hiredOn,companyId:s.employment.companyId}).from(s.employment).where(eq(s.employment.companyId,c.companyId));
 for(const actor of actors){const actual=subjects.find(e=>e.id===actor.employmentId);if(!actual||actual.personId!==actor.personId||actual.hiredOn>releasedPeriod+'-01')return refuse();}
 const grade=await createJobGrade(admin,{code:'JG12',name:'Fictional browser grade 12'}),unit=await createBusinessUnit(admin,{companyId:c.companyId,code:'AI_BROWSER_FIN',name:'Fictional browser financial unit'});
 // Reward Desk v42 Data check (boards e19d105a / 112d05a0, migration 7970): a review never opens to its Company CEO while
 // a person lacks a cost centre, a branch (work location) or a confirmation. The fictional cohort gets all three natively.
 const costCentre=await createCostCenter(admin,{companyId:c.companyId,code:'AI_BROWSER_CC',name:'Fictional browser cost centre'});
 const location=await createLocation(admin,{companyId:c.companyId,code:'AI_BROWSER_LOC',name:'Fictional browser branch office'});
 for(const[index,actor]of actors.entries()){
  await setEmploymentGrade(admin,{employmentId:actor.employmentId,gradeId:grade.id});
  // BU authority follows an actual current assignment. The annual review takes the checked company cohort.
  const buAuthority=[c.actors.self.employmentId,c.actors.operator.employmentId].includes(actor.employmentId);
  await setEmploymentAssignment(admin,{employmentId:actor.employmentId,effectiveDate:c.today,...(buAuthority?{departmentId:c.departmentId,businessUnitId:unit.id}:{}),costCenterId:costCentre.id,locationId:location.id});
  const [current]=await c.owner.db.select({confirmed:s.employment.confirmationDate}).from(s.employment).where(eq(s.employment.id,actor.employmentId));
  if(!current?.confirmed)await createMovementEvent(admin,{employmentId:actor.employmentId,kind:'confirmation',effectiveDate:c.today});
  // Above the statutory overtime wage ceiling: every participant is offered a Replacement Credit request (platform fixture).
  await setCompensation(admin,{employmentId:actor.employmentId,basicSalary:4500+index*100,monthlyAllowance:0,effectiveFrom});
  await requirePackFor('MY').statutory.set(admin,{personId:actor.personId,icNumber:`91070703${String(index+1).padStart(4,'0')}`,epfNumber:`FIC-EPF-${index+1}`,socsoNumber:`FIC-SOCSO-${index+1}`});
 }
 await seedPayComponentCatalog(admin);const basic=(await listPayComponents(admin)).find(item=>item.code==='BASIC');if(!basic)return refuse();
 for(const[index,actor]of actors.entries())await setEmploymentPayComponent(admin,{employmentId:actor.employmentId,componentId:basic.id,amount:4500+index*100,effectiveFrom});
 await upsertPayComponent(admin,{label:'Fictional browser stored allowance',code:'AI_BROWSER_ALLOWANCE',name:'Fictional browser stored allowance',kind:'allowance',includedInEpf:true,includedInSocsoEis:true,includedInPcb:true,includedInHrdfBase:false,isNonPayable:false,prorates:true,roundingMethod:'none'});
 const allowance=(await listPayComponents(admin)).find(item=>item.code==='AI_BROWSER_ALLOWANCE');if(!allowance)return refuse();
 for(const actor of actors)await setEmploymentPayComponent(admin,{employmentId:actor.employmentId,componentId:allowance.id,amount:100,effectiveFrom});
 const released=await createBatch(admin,{companyId:c.companyId,payPeriod:releasedPeriod});await generatePayslips(admin,{batchId:released.batchId});await closeBatch(admin,{batchId:released.batchId});
 const slips=await c.owner.db.select({id:s.payslip.id,employmentId:s.payslip.employmentId,net:s.payslip.netPay,statutory:s.payslip.statutory}).from(s.payslip).where(eq(s.payslip.batchId,released.batchId));
 for(const actor of actors)if(!slips.some(row=>row.employmentId===actor.employmentId&&row.net!==null))return refuse();
 const current=await createBatch(admin,{companyId:c.companyId,payPeriod:c.period});await generatePayslips(admin,{batchId:current.batchId});
 const bonus=await upsertPayrollCycle(admin,{companyId:c.companyId,name:'Fictional browser bonus',code:'AI_BROWSER_BONUS',runType:'bonus'});
 const rewardBatch=await createAdditionalRun(admin,{companyId:c.companyId,payPeriod:c.period,runType:'bonus',payrollCycleId:bonus.id,paymentDate:c.today});
 const claimType=await createClaimType(admin,{code:'AI_BROWSER_EXPENSE',name:'Fictional human expense',defaultTaxable:false,requiresReceipt:false,maxReceiptAgeDays:365});
 const claims:AiDeliveryFinancialFixture['claims'][number][]=[];
 for(const actor of [c.actors.operator,c.actors.self,...c.actors.reviewers]){
  const draft=await saveClaimDraft(actor.ctx,{employmentId:actor.employmentId,claimTypeId:claimType.id,amount:25,incurredOn:c.today,description:'Fictional human entered draft, not submitted.'});
  const pending=await submitClaim(actor.ctx,{employmentId:actor.employmentId,claimTypeId:claimType.id,amount:30,incurredOn:c.today,description:'Separate fictional pending expense.'});claims.push({userId:actor.userId,draftId:draft.id,pendingId:pending.id});
 }
 // Leave actual acknowledgement effects for explicit later human confirmation.
 const standard=await performance.createCycle(admin,{companyId:c.companyId,name:'Fictional released standard review',periodStart:`${year}-01-01`,periodEnd:`${year}-12-31`});await performance.openCycle(admin,{cycleId:standard.cycleId});await performance.releaseCycle(admin,{cycleId:standard.cycleId});
 const modern=await performance.createCycle(admin,{companyId:c.companyId,name:'Fictional OneHR career conversation',periodStart:`${year}-01-01`,periodEnd:`${year}-12-31`});await performance.configureOnehrCycle(admin,modern.cycleId,null,defaultPolicy(framework));await performance.openCycle(admin,{cycleId:modern.cycleId});
 const reviews=await c.owner.db.select({id:s.performanceReview.id,cycleId:s.performanceReview.cycleId,employmentId:s.performanceReview.employmentId}).from(s.performanceReview).where(inArray(s.performanceReview.cycleId,[standard.cycleId,modern.cycleId]));
 const performanceRows:AiDeliveryFinancialFixture['performance'][number][]=[];
 for(const actor of [c.actors.operator,c.actors.self,...c.actors.reviewers]){
  const old=reviews.find(r=>r.cycleId===standard.cycleId&&r.employmentId===actor.employmentId),review=reviews.find(r=>r.cycleId===modern.cycleId&&r.employmentId===actor.employmentId);if(!old||!review)return refuse();
  await performance.saveOnehrPlan(actor.ctx,review.id,null,{career:{aspiration:'Fictional facilitation development',mobility:'stay',mobilityNote:'',targetProfileId:null},goals:[{id:randomUUID(),area:'Fictional facilitation',dueOn:'',onJob:'Human fixture workshop',fromOthers:'',formalLearning:'',status:'not_started'}]},true);
  let[plan]=await c.owner.db.select().from(s.onehrPlan).where(and(eq(s.onehrPlan.employmentId,actor.employmentId),eq(s.onehrPlan.planYear,year+1)));if(!plan)return refuse();
  await performance.reviewOnehrPlan(c.actors.manager.ctx,plan.id,plan.revision,'Fictional agreed goals','Fictional recorded career conversation',true,undefined,c.today);
  [plan]=await c.owner.db.select().from(s.onehrPlan).where(eq(s.onehrPlan.id,plan.id));if(plan?.status!=='closed'||plan.acknowledgedAt!==null)return refuse();
  performanceRows.push({userId:actor.userId,standardReviewId:old.id,onehrReviewId:review.id,onehrPlanId:plan.id});
 }
 const ranges=Object.fromEntries(REWARD_POLICY_GRADES.filter(grade=>grade!=='23').map(grade=>[grade,[100000,500000,1000000] as [number,number,number]]));
 ranges['12']=[300000,500000,700000];
 const base=defaultRewardPolicy(year);
 const rewardId=await approvedRewardFixtures(c.owner).createApprovedRewardUnit(admin,{name:'Fictional approved browser reward',year,companyId:c.companyId,businessUnitId:unit.id,snapshotDate:c.today},{...base,effectiveFrom:c.today,ranges,bonusMatrix:{...base.bonusMatrix,'23':[0,5000,40000,50000,60000]},patActual:100,patTarget:100,targetMonthsBp:20000});
 const memberships:readonly[RewardRole,typeof c.actors.operator][]=[['bu',c.actors.operator],['bg',c.actors.reviewers[0]],['ctro',c.actors.reviewers[1]],['ec',c.actors.peer],['payroll',c.actors.operator]];
 // Use the actual HR Administrator exemption for fixture-only prerequisite setup.
 // The independent Group Rewards actor still confirms the subsequent governance step.
 // Board 60f1fdcd: nobody adds their own Rewards seat, so the operator's own seats are added by another tenant-wide
 // HR Administrator (the first reviewer) through the same exemption.
 const checker=c.actors.manager.ctx,accessAdmin=c.actors.operator.ctx,ownSeatAdmin=c.actors.reviewers[0].ctx;
 if(!checker.userId||checker.userId===accessAdmin.userId||checker.userId===ownSeatAdmin.userId||ownSeatAdmin.userId===accessAdmin.userId||memberships.some(([,actor])=>actor.userId===checker.userId))return refuse();
 async function addFixtureSeat(userId:string,role:RewardRole){
  const by=userId===accessAdmin.userId?ownSeatAdmin:accessAdmin;
  const input={unitId:rewardId,revision:(await getRewardUnit(admin,rewardId)).unit.revision,before:null,after:{userId,role},reason:'Fictional browser fixture seat reviewed by HR Administration'};
  const preview=await previewRewardAccessChange(by,input);
  if(preview.pending)return refuse();
  const result=await saveRewardAccessChange(by,input,preview.digest);
  if(result.pending||result.status!=='applied_no_second_approval')return refuse();
 }
 // Board 5785648f: Group Rewards is a whole-group role and can no longer be added to one review. The independent Group
 // Rewards checker holds the fixture's whole-group grant instead (fixture-only, written as the owner like the other
 // fictional prerequisites); it reaches this review through that role.
 await c.owner.db.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${c.tenantId}::uuid,${checker.userId}::uuid,'gr',true,1)
  on conflict (tenant_id,user_id,role) do update set active=true`);
 // Board 6b85f06a (9010): Security Center roles give no Rewards access. The two tenant-wide HR Administrators who add the
 // fixture's seats act through the whole-group HR Admin (Rewards) grant the one-time carry-over keeps for them (fixture-only,
 // written as the owner like the Group Rewards grant above); that grant is exempt from second-person approval.
 for(const holder of [accessAdmin,ownSeatAdmin])await c.owner.db.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${c.tenantId}::uuid,${holder.userId}::uuid,'hr_admin',true,1)
  on conflict (tenant_id,user_id,role) do update set active=true`);
 const selection={employmentIds:[],adoptLegacy:false},governance=await getRewardUnitGovernance(admin,rewardId),selectionPreview=await previewRewardSeniorMembership(admin,rewardId,governance.revision,selection);
 await saveRewardSeniorMembership(admin,rewardId,governance.revision,selection,selectionPreview.digest);
 await confirmRewardGovernance(checker,rewardId,(await getRewardUnitGovernance(checker,rewardId)).revision,'selection');
 for(const[role,actor]of memberships)await addFixtureSeat(actor.userId,role);
 await refreshRewardSources(admin,rewardId,(await getRewardUnit(admin,rewardId)).unit.revision,c.today);
 let reward=await getRewardUnit(admin,rewardId);if(!reward.rows.length)return refuse();
 for(const row of reward.rows)await saveRewardEntry(admin,rewardId,(await getRewardUnit(admin,rewardId)).unit.revision,row.id,row.recommendation,{...emptyFacts(),reviewed:true,talent:'SCORE',performance:'ME'});
 const preparedPool=await getRewardUnitGovernance(admin,rewardId);
 if(preparedPool.patBasisStale)await refreshRewardPatBasis(admin,rewardId,preparedPool.revision,'Fictional employee inputs reviewed before route submission');
 const inputs=await getRewardUnitGovernance(admin,rewardId);
 if(inputs.inputs?.multiplierBp===null)await saveRewardUnitInputs(admin,rewardId,inputs.revision,{...inputs.inputs,multiplierBp:10000},'Fictional browser unit uses its reviewed one-times multiplier');
 let preparation=await getRewardPreparationChecklist(admin,rewardId);
 await changeRewardPreparation(admin,rewardId,preparation.revision,{kind:'expected',date:c.today});
 for(const step of REWARD_PREPARATION_STEPS){preparation=await getRewardPreparationChecklist(admin,rewardId);await changeRewardPreparation(admin,rewardId,preparation.revision,{kind:'confirm',step,basis:preparation.basis});}
 // Board 343ae9cf: Group Rewards opens the cycle in Cycle readiness before the first release to Company CEOs (migration 7630).
 await c.owner.db.execute(sql`update reward_cycle set opened_at=now(),opened_by=${admin.userId!}::uuid,open_reason='Fictional browser fixture cycle opened before every readiness sign-off' where id=(select cycle_id from reward_unit where id=${rewardId}::uuid) and opened_at is null`);
 // Boards 3d3b46d4 + 7662ab33: the review opens to its Company CEO from Cycle readiness › Companies (migration 8010); the
 // fixture's checks need not all pass, so the opening carries a recorded reason.
 const [cycleRow]=await c.owner.db.execute<{cycle:string}>(sql`select cycle_id::text as cycle from reward_unit where id=${rewardId}::uuid`);
 const opening=await openRewardCompanies(admin,{cycleId:cycleRow.cycle,unitIds:[rewardId],reason:'Fictional browser review opened to its Company CEO after checking'});
 if(opening.opened!==1)return refuse();
 for(const[role,actor]of memberships)if(!(await getRewardUnit(actor.ctx,rewardId)).roles.includes(role))return refuse();
 const operatorReview=await getRewardUnit(c.actors.operator.ctx,rewardId);if(operatorReview.rows.some(row=>row.source.personId===c.actors.operator.personId))return refuse();
 reward=await getRewardUnit(admin,rewardId);const revision=reward.unit.revision;await decideRewardUnit(c.actors.operator.ctx,rewardId,revision,'submit','Fictional human fixture recommendations');
 const actorFor:Partial<Record<RewardRole,typeof c.actors.operator>>={bg:c.actors.reviewers[0],gr:{...c.actors.operator,ctx:admin},ctro:c.actors.reviewers[1],ec:c.actors.peer};
 for(const role of reward.route.slice(1)){const actor=actorFor[role];if(!actor)return refuse();await decideRewardUnit(actor.ctx,rewardId,revision,'approve','Fictional human fixture review');}
 reward=await getRewardUnit(admin,rewardId);if(reward.unit.status!=='approved')return refuse();
 return {releasedBatchId:released.batchId,closeBatchId:current.batchId,rewardBatchId:rewardBatch.batchId,bonusCycleId:bonus.id,additionalRunPeriod:c.period,claimTypeId:claimType.id,claims,standardCycleId:standard.cycleId,onehrCycleId:modern.cycleId,performance:performanceRows,rewardUnitId:rewardId,rewardRevision:reward.unit.revision,payComponentId:allowance.id};
}
/** Run AFTER later Attendance/TOIL phases, which may legitimately invalidate current payroll. */
export async function finalizeAiDeliveryFinancial(c:AiDeliveryFixtureContext,fixture:AiDeliveryFinancialFixture){
 const [batch]=await c.owner.db.select({status:s.payrollBatch.status}).from(s.payrollBatch).where(and(eq(s.payrollBatch.id,fixture.closeBatchId),eq(s.payrollBatch.companyId,c.companyId)));if(batch?.status!=='processed')return refuse();
 const ids=await c.owner.db.select({id:s.payslip.employmentId}).from(s.payslip).where(eq(s.payslip.batchId,fixture.closeBatchId));if(!ids.length)return refuse();
 await generatePayslips(c.bootstrapCtx,{batchId:fixture.closeBatchId,reprocessSubset:{employmentIds:ids.map(row=>row.id),reason:'Fictional browser fixture refresh after native attendance and TOIL setup.'}});
 const ready=await withTenant(c.bootstrapCtx,tx=>prepareReviewedPayrollCloseTx(tx,c.bootstrapCtx,fixture.closeBatchId));
 return {closeBatchId:fixture.closeBatchId,review:ready.review,state:'prepared_not_closed' as const};
}
