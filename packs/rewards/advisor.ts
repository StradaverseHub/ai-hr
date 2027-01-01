import {withAiCentreFunction} from '../../core/ai-centre-control';
import 'server-only';
import {createHash} from 'node:crypto';
import {and,eq,sql} from 'drizzle-orm';
import {z} from 'zod';
import type {SessionContext,Tx} from '../../db/client';
import {rewardEntry,rewardUnit} from '../../db/schema';
import {actorOf,appendEvent} from '../../db/events';
import {withRewardsTenant} from '../../core/module-gate';
import {resolveActiveAiConfig} from '../../core/ai-config';
import {preparePrivateAiTask} from '../../core/ai-governance';
import {generateDraft} from '../../lib/ai';
import {draftInputDigest} from '../../lib/ai/draft-input';
import {assertRewardCapabilityTx,assertRewardWritableTx,rewardSetupAuthorityTx} from './access-policy';
import {annualRewardCalculationTx,withRewardReviewExtension} from './service';
import {visibleEntry,canEditStage,isSeniorPlanMember,type RewardEntry} from './model';
import {ratio} from './engine';
import {limitNumber,rewardLimitsForUnitTx} from './limit-controls';
import {advisorPoolStatus,advisorSettingsSchema,defaultAdvisorSettings,buildRewardAdvisorCandidates,validatedAdvisorReasonOrder,validateAdvisorDecision,rewardAdvisorInsights,type AdvisorSettings,type AdvisorCandidate,type AdvisorFairnessSubject,rewardAdvisorEquity} from './advisor-model';
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
async function assertAdvisorReviewTx(tx:Tx,unit:{id:string;kind:string}){if(unit.kind!=='annual')throw Error('The advisor is available only for annual reviews under an approved plan.');const [r]=await tx.execute<{uploaded:boolean}>(sql`select exists(select 1 from reward_uploaded_review where unit_id=${unit.id}::uuid and tenant_id=app.current_tenant_id()) as uploaded`);if(r?.uploaded)throw Error('Uploaded awards use their authorized amounts and the normal adjustment route. The general-plan advisor does not apply.');const [binding]=await tx.execute<{bound:boolean}>(sql`select exists(select 1 from reward_unit_setup where unit_id=${unit.id}::uuid and tenant_id=app.current_tenant_id()) as bound`);if(!binding?.bound)throw Error('The advisor requires an independently approved plan and its confirmed libraries.');}
async function storedAdvisorSettingTx(tx:Tx,id:string){
 const [row]=await tx.execute<{settings:AdvisorSettings;revision:number;scope:'review'|'cycle'}>(sql`select s.settings,s.revision,'review' as scope from reward_advisor_setting s where s.unit_id=${id}::uuid and s.tenant_id=app.current_tenant_id()
 union all select c.settings,c.revision,'cycle' as scope from reward_advisor_cycle_setting c join reward_unit u on u.cycle_id=c.cycle_id and u.tenant_id=c.tenant_id
 where u.id=${id}::uuid and u.tenant_id=app.current_tenant_id() order by scope desc limit 1`);
 return row?{settings:advisorSettingsSchema.parse(row.settings),revision:row.revision,scope:row.scope}:{settings:defaultAdvisorSettings,revision:0,scope:'default' as const};
}
/** The advisor's settings for a review. `limitsOwned` is true when the reward year has a Limit Controls version. */
export async function rewardAdvisorSettingTx(tx:Tx,id:string){
 const found=await storedAdvisorSettingTx(tx,id);
 // Board fc804e8c: once the reward year has Limit Controls, the advisor thresholds come from them; the advisor's own
 // setting keeps only whether it is enabled and the fairness-report gap.
 const limits=await rewardLimitsForUnitTx(tx,{id});
 if(limits.source!=='version')return{...found,limitsOwned:false};
 return{...found,limitsOwned:true,settings:{...found.settings,overrideThresholdBp:limitNumber(limits,'advisor.override'),longWithoutIncreaseYears:limitNumber(limits,'advisor.longWithoutIncrease'),equityGapBp:limitNumber(limits,'advisor.peerGap')}};
}

async function advisorWorkHistoryTx(tx:Tx,id:string){return tx.execute<{entryId:string;departmentId:string|null;positionSince:string|null;lastGradeChange:string|null;ratings:unknown}>(sql`with seen as materialized(select f.id,f.result from app.onehr_frozen_results(array(select x.review_id from performance_onehr_result x join reward_entry w on w.tenant_id=x.tenant_id and w.employment_id=x.employment_id where w.unit_id=${id}::uuid and w.tenant_id=app.current_tenant_id())) f) select e.id as "entryId",a.department_id::text as "departmentId",a.valid_from::text as "positionSince",(select max(d.occurred_at)::text from domain_event d where d.tenant_id=e.tenant_id and d.aggregate_id=e.employment_id and d.event_type='employment.grade.changed' and d.occurred_at<=u.snapshot_date::date+interval '1 day') as "lastGradeChange",(select coalesce(jsonb_agg(jsonb_build_object('cycleId',r.cycle_id,'talent',r.result->'talent','performance',r.result->'performance','digest',r.digest,'frozenAt',r.frozen_at) order by r.frozen_at desc),'[]'::jsonb) from (select x.id,x.cycle_id,x.digest,x.frozen_at,s.result from performance_onehr_result x join seen s on s.id=x.id where x.tenant_id=e.tenant_id and x.employment_id=e.employment_id and x.frozen_at<=u.snapshot_date::date+interval '1 day' order by x.frozen_at desc limit 3)r) as ratings from reward_entry e join reward_unit u on u.id=e.unit_id and u.tenant_id=e.tenant_id left join lateral(select department_id,valid_from from assignment a where a.tenant_id=e.tenant_id and a.employment_id=e.employment_id and a.valid_from<=u.snapshot_date and(a.valid_to is null or a.valid_to>u.snapshot_date) and a.superseded_at is null order by a.valid_from desc,a.id desc limit 1)a on true where e.unit_id=${id}::uuid and e.tenant_id=app.current_tenant_id() order by e.id`);}

export async function advisorFingerprintTx(tx:Tx,id:string){await assertRewardCapabilityTx(tx,id,'review.view');const [unit]=await tx.select().from(rewardUnit).where(eq(rewardUnit.id,id));if(!unit||unit.deletedAt)throw Error('Review unavailable.');const rows=await tx.select().from(rewardEntry).where(eq(rewardEntry.unitId,id));const {publicState}=await annualRewardCalculationTx(tx,unit,rows);return hash({unit,rows:rows.sort((a,b)=>a.id.localeCompare(b.id)),publicState,setting:(({limitsOwned:_owned,...setting})=>setting)(await rewardAdvisorSettingTx(tx,id)),history:await advisorWorkHistoryTx(tx,id)});}
async function advisorPendingProposalTx(tx:Tx,id:string,fingerprint:string,entries:RewardEntry[],newCandidate?:{entryId:string;recommendation:NonNullable<AdvisorCandidate['recommendation']>}){
 const current=await tx.execute<{entryId:string;recommendation:NonNullable<AdvisorCandidate['recommendation']>}>(sql`select distinct on(entry_id) entry_id as "entryId",recommendation from reward_advisor_suggestion where tenant_id=app.current_tenant_id() and unit_id=${id}::uuid and source_digest=${fingerprint} and status='pending' order by entry_id,created_at desc,id desc`);
 const proposals=new Map(current.map(c=>[c.entryId,c.recommendation]));
 if(newCandidate)proposals.set(newCandidate.entryId,newCandidate.recommendation);
 return{proposals,entries:entries.map(e=>({...e,recommendation:proposals.get(e.id)??e.recommendation}))};
}
export async function rewardAdvisor(ctx:SessionContext,id:string){return withRewardReviewExtension(ctx,id,false,async(tx,{unit,roles,entries},calculated,commands)=>{
 await assertAdvisorReviewTx(tx,unit);
 const [cap]=await tx.execute<{allowed:boolean}>(sql`select app.reward_capability(${id}::uuid,'figures.edit') as allowed`);
 const [scope]=await tx.execute<{global:boolean}>(sql`select app.reward_setup_allowed(NULL,'manage') as global`);
 const settings=await rewardAdvisorSettingTx(tx,id),visible=entries.filter(e=>visibleEntry(e,roles,ctx.personId));
 const {policy,controls,entries:priced}=await annualRewardCalculationTx(tx,unit,entries);
 const source=buildRewardAdvisorCandidates(priced,policy,{...controls,poolStatus:advisorPoolStatus('poolStatus' in calculated?calculated.poolStatus:undefined)},settings.settings.longWithoutIncreaseYears);
 const history=await advisorWorkHistoryTx(tx,id);
 const fingerprint=await advisorFingerprintTx(tx,id);
 const availableSuggestions=await tx.execute<{sourceDigest:string;id:string;entryId:string;status:string;recommendation:AdvisorCandidate['recommendation'];reasonRefs:AdvisorCandidate['reasons'];unitRevision:number;createdAt:string;provider:string;model:string;decisionReason:string|null;decidedAt:string|null;finalRecommendation:AdvisorCandidate['recommendation']}>(sql`select source_digest as "sourceDigest",id,entry_id as "entryId",status,recommendation,reason_refs as "reasonRefs",unit_revision as "unitRevision",created_at::text as "createdAt",provider,model,decision_reason as "decisionReason",decided_at::text as "decidedAt",final_recommendation as "finalRecommendation" from reward_advisor_suggestion where unit_id=${id}::uuid and tenant_id=app.current_tenant_id() order by created_at desc,id desc`);
 const proposed=await advisorPendingProposalTx(tx,id,fingerprint,entries);
 const checked=proposed.proposals.size?await commands.recalculate(proposed.entries):null;
 const proposalBlocked=checked?.flags.some(f=>f.severity==='block')??false;
 const suggestions=availableSuggestions.filter(s=>s.status!=='pending'||!proposalBlocked&&s.sourceDigest===fingerprint);
 const validPending=new Set(suggestions.filter(s=>s.status==='pending').map(s=>s.entryId));
 const shown=checked?.rows.filter(row=>validPending.has(row.id)&&visible.some(e=>e.id===row.id))??[];
 const poolUseFor=(plan:'standard'|'h')=>{
  if(!shown.length)return {salaryBp:null,bonusBp:null};
  const rows=shown.filter(row=>row.plan===plan),budget=calculated.budgets[plan],salaryPool=budget.pools.reduce((sum,pool)=>sum+pool,0);
  return{salaryBp:salaryPool?ratio(rows.reduce((sum,row)=>sum+row.meritCents+row.promotionCents+row.specialCents,0),10000,salaryPool):null,bonusBp:budget.bonusPoolCents?ratio(rows.reduce((sum,row)=>sum+row.bonusCents,0),10000,budget.bonusPoolCents):null};
 };
 const stale=calculated.flags.some(f=>f.code==='PAT-STALE');
 return{unit:{id:unit.id,revision:unit.revision,cycleId:unit.cycleId},settings:settings.settings,settingScope:settings.scope,settingsRevision:settings.revision,limitsOwned:settings.limitsOwned,limitsYear:unit.policy.year,canConfigure:roles.includes('gr')&&unit.status==='draft',canConfigureCycle:!!scope?.global&&roles.includes('gr')&&unit.status==='draft',canReadFairness:roles.includes('gr'),canDecide:!!cap?.allowed&&unit.status==='draft'&&canEditStage(unit.status,roles),candidates:source.candidates.filter(c=>visible.some(e=>e.id===c.entryId)).map(c=>({...c,...(stale?{recommendation:null,missing:[...new Set([...c.missing,'rules'])]}:{}),name:visible.find(e=>e.id===c.entryId)!.source.name,validatedFigures:(()=>{const row=shown.find(r=>r.id===c.entryId);return row?{newBasicCents:row.newBasicCents,bonusCents:row.bonusCents,meritCents:row.meritCents,promotionCents:row.promotionCents,specialCents:row.specialCents}:null;})()})),suggestions,history:history.filter(h=>visible.some(e=>e.id===h.entryId)),equityGaps:rewardAdvisorEquity(visible.flatMap(e=>{const h=history.find(h=>h.entryId===e.id);return h?.departmentId?[{grade:e.source.grade,departmentId:h.departmentId,basicCents:e.source.basicCents}]:[];}),settings.settings.equityGapBp),decisionSummary:{accepted:suggestions.filter(s=>s.status==='accepted').length,adjusted:suggestions.filter(s=>s.status==='adjusted').length,ignored:suggestions.filter(s=>s.status==='ignored').length},poolUse:{standard:poolUseFor('standard'),h:poolUseFor('h')},insights:rewardAdvisorInsights(calculated.rows.filter(e=>visible.some(v=>v.id===e.id)),policy,settings.settings,controls.limits?.values['catchUp.crFloor'].value??9000)};
 });}
export async function saveRewardAdvisorSettings(ctx:SessionContext,id:string,raw:unknown,scope:'review'|'cycle'='review'){const settings=advisorSettingsSchema.parse(raw);return withRewardReviewExtension(ctx,id,true,async(tx,{unit,roles},_calculated,commands)=>{await assertAdvisorReviewTx(tx,unit);if(!roles.includes('gr')||unit.status!=='draft')throw Error('Group Rewards may configure the advisor while the review is in draft.');const before=await rewardAdvisorSettingTx(tx,id);
 // fc804e8c follow-up: with a Limit Controls version, the three advisor thresholds are read-only here; the stored
 // values are kept unchanged and only "enabled" and the fairness-report gap are saved.
 if(before.limitsOwned){const stored=(await storedAdvisorSettingTx(tx,id)).settings;Object.assign(settings,{overrideThresholdBp:stored.overrideThresholdBp,longWithoutIncreaseYears:stored.longWithoutIncreaseYears,equityGapBp:stored.equityGapBp});}
 if(scope==='cycle'){await rewardSetupAuthorityTx(tx,ctx,null,'manage');await tx.execute(sql`insert into reward_advisor_cycle_setting(cycle_id,tenant_id,settings,changed_by) values(${unit.cycleId}::uuid,app.current_tenant_id(),${JSON.stringify(settings)}::jsonb,app.current_user_id()) on conflict(cycle_id) do update set settings=excluded.settings,revision=reward_advisor_cycle_setting.revision+1,changed_by=excluded.changed_by,updated_at=now()`);}else await tx.execute(sql`insert into reward_advisor_setting(unit_id,tenant_id,settings,changed_by) values(${id}::uuid,app.current_tenant_id(),${JSON.stringify(settings)}::jsonb,app.current_user_id()) on conflict(unit_id) do update set settings=excluded.settings,revision=reward_advisor_setting.revision+1,changed_by=excluded.changed_by,updated_at=now()`);await commands.stamp('advisor-settings-changed',{before,scope,settings});});}
async function recordAdvisorFailure(ctx:SessionContext,id:string,entryId:string,outcome:'provider-unavailable'|'validation-failed'){
 await withRewardsTenant(ctx,async tx=>{
  await assertRewardWritableTx(tx);
  await assertRewardCapabilityTx(tx,id,'figures.edit');
  const [row]=await tx.execute<{visible:boolean}>(sql`select app.reward_private_entry_visible(${id}::uuid,${entryId}::uuid) as visible`);
  if(row?.visible)await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'reward-unit',aggregateId:id,eventType:'reward-unit.advisor-suggestion-failed',actor:actorOf(ctx),payload:{entryId,outcome}});
 });
}
export async function generateRewardAdvisor(...args:Parameters<typeof generateRewardAdvisorActivity>):Promise<Awaited<ReturnType<typeof generateRewardAdvisorActivity>>>{
 args=structuredClone(args);
 return withAiCentreFunction(args[0],'read:operation_rewards_advice',()=>generateRewardAdvisorActivity(...args));
}
async function generateRewardAdvisorActivity(ctx:SessionContext,id:string,entryId:string){z.uuid().parse(entryId);
 const before=await withRewardReviewExtension(ctx,id,false,async(tx,{unit,roles,entries},calculated,commands)=>{await assertAdvisorReviewTx(tx,unit);const settings=await rewardAdvisorSettingTx(tx,id);if(!settings.settings.enabled)throw Error('Group Rewards has not enabled the advisor for this review.');if(unit.status!=='draft'||!canEditStage(unit.status,roles))throw Error('Suggestions are available during your editable review stage.');const entry=entries.find(e=>e.id===entryId);if(!entry||!visibleEntry(entry,roles,ctx.personId))throw Error('Employee unavailable.');await assertRewardCapabilityTx(tx,id,'figures.edit');const {policy,controls,entries:priced}=await annualRewardCalculationTx(tx,unit,entries);const candidate=buildRewardAdvisorCandidates(priced,policy,{...controls,poolStatus:advisorPoolStatus('poolStatus' in calculated?calculated.poolStatus:undefined)},settings.settings.longWithoutIncreaseYears).candidates.find(e=>e.entryId===entryId)!;if(!candidate.recommendation)throw Error('Complete and verify the employee inputs and final pools before requesting a suggestion.');const sourceDigest=await advisorFingerprintTx(tx,id);
 const pending=await advisorPendingProposalTx(tx,id,sourceDigest,entries,{entryId,recommendation:candidate.recommendation});
 const rechecked=await commands.recalculate(pending.entries);
 if(rechecked.flags.some(f=>f.severity==='block'))throw Error('No suggestion is available until all hard rules and current pools pass.');
 const configuration=await resolveActiveAiConfig(tx,ctx,'report_insight');return{candidate,sourceDigest,configuration,settings,unitRevision:unit.revision,input:{source:entry.source,facts:entry.facts,history:(await advisorWorkHistoryTx(tx,id)).find(h=>h.entryId===entryId)??null,policyVersion:unit.policyGroupVersionId,policyDigest:hash(unit.policy)}};});
 if(!before.configuration){await recordAdvisorFailure(ctx,id,entryId,'provider-unavailable');throw Error('The AI provider is unavailable. Your recommendation is unchanged.');}
 const configuration=before.configuration;
 let reasons:AdvisorCandidate['reasons'],promptDigest:string;
 let task:Awaited<ReturnType<typeof preparePrivateAiTask>>|undefined;
 try{
  task=await preparePrivateAiTask(configuration,'rewards_advisor_outline_v1',async tx=>{await assertRewardWritableTx(tx);if(await advisorFingerprintTx(tx,id)!==before.sourceDigest)throw Error('Review inputs changed. Request a fresh suggestion.');return{sourceFingerprint:before.sourceDigest,reasonRefs:before.candidate.reasons};});
  if(task.operation!=='draft')throw Error('The protected advisor is unavailable.');
  promptDigest=draftInputDigest(task.args);
  reasons=validatedAdvisorReasonOrder(await generateDraft(task.configuration,task.args),before.candidate.reasons);
 }catch{await recordAdvisorFailure(ctx,id,entryId,'validation-failed');throw Error('A validated AI explanation could not be produced. Your recommendation is unchanged.');}finally{task?.dispose();}
 return withRewardReviewExtension(ctx,id,true,async(tx,{entries},_result,commands)=>{if(await advisorFingerprintTx(tx,id)!==before.sourceDigest)throw Error('Review inputs changed. Request a fresh suggestion.');const pending=await advisorPendingProposalTx(tx,id,before.sourceDigest,entries,{entryId,recommendation:before.candidate.recommendation!});if((await commands.recalculate(pending.entries)).flags.some(f=>f.severity==='block'))throw Error('Other pending proposals or pool inputs changed. Request a fresh suggestion.');const [row]=await tx.execute<{id:string}>(sql`insert into reward_advisor_suggestion(tenant_id,unit_id,entry_id,unit_revision,source_digest,settings_revision,recommendation,reason_refs,input_snapshot,provider,model,contract_id,prompt_digest,created_by) values(app.current_tenant_id(),${id}::uuid,${entryId}::uuid,${before.unitRevision},${before.sourceDigest},${before.settings.revision},${JSON.stringify(before.candidate.recommendation)}::jsonb,${JSON.stringify(reasons)}::jsonb,${JSON.stringify(before.input)}::jsonb,${configuration.provider},${configuration.model},'rewards_advisor_outline_v1',${promptDigest!},app.current_user_id()) returning id`);await commands.stamp('advisor-suggestion-created',{suggestionId:row.id,entryId,sourceDigest:before.sourceDigest});return row.id;});
}
async function verifyAdvisorCandidateTx(tx:Tx,unit:typeof rewardUnit.$inferSelect,entries:Parameters<typeof buildRewardAdvisorCandidates>[0],suggestion:{entryId:string;recommendation:NonNullable<AdvisorCandidate['recommendation']>}){
 const {policy,controls,entries:priced}=await annualRewardCalculationTx(tx,unit,[...entries]);
 const current=buildRewardAdvisorCandidates(priced,policy,controls).candidates.find(candidate=>candidate.entryId===suggestion.entryId);
 const compared=Object.keys(suggestion.recommendation) as (keyof typeof suggestion.recommendation)[];
 if(!current?.recommendation||compared.length!==Object.keys(current.recommendation).length||compared.some(key=>suggestion.recommendation[key]!==current.recommendation![key]))throw Error('The recommendation no longer matches the current approved rules. Request a fresh suggestion.');
}
export async function decideRewardAdvisor(ctx:SessionContext,id:string,suggestionId:string,raw:unknown){z.uuid().parse(suggestionId);return withRewardReviewExtension(ctx,id,true,async(tx,{unit,roles,entries},_result,commands)=>{
 await assertAdvisorReviewTx(tx,unit);await assertRewardCapabilityTx(tx,id,'figures.edit');if(unit.status!=='draft'||!canEditStage(unit.status,roles))throw Error('This review is read-only at the current step.');const [suggestion]=await tx.execute<{entryId:string;sourceDigest:string;recommendation:NonNullable<AdvisorCandidate['recommendation']>;reasonRefs:AdvisorCandidate['reasons']}>(sql`select entry_id as "entryId",source_digest as "sourceDigest",recommendation,reason_refs as "reasonRefs" from reward_advisor_suggestion where id=${suggestionId}::uuid and unit_id=${id}::uuid and status='pending' for update`);if(!suggestion)throw Error('This suggestion is no longer pending.');if(await advisorFingerprintTx(tx,id)!==suggestion.sourceDigest)throw Error('Review inputs changed. Request a fresh suggestion.');const entry=entries.find(e=>e.id===suggestion.entryId);if(!entry||!visibleEntry(entry,roles,ctx.personId))throw Error('Employee unavailable.');const settings=await rewardAdvisorSettingTx(tx,id);if(!settings.settings.enabled)throw Error('The advisor has been disabled.');const decision=validateAdvisorDecision(raw,{entryId:entry.id,recommendation:suggestion.recommendation,confidence:'high',reasons:suggestion.reasonRefs,missing:[],newBasicCents:0,bonusCents:0,plan:'standard'},settings.settings);
 if(decision.action!=='ignore'){if(decision.recommendation!.bonusCents!==null)throw Error('Use the review multiplier for general-plan bonus recommendations.');await verifyAdvisorCandidateTx(tx,unit,entries,suggestion);const checked=await commands.recalculate(entries.map(e=>e.id===entry.id?{...e,recommendation:decision.recommendation!}:e));if(checked.flags.some(f=>f.severity==='block'))throw Error('The adjusted recommendation exceeds a pool or fails a hard rule.');await tx.update(rewardEntry).set({recommendation:decision.recommendation,updatedAt:new Date()}).where(and(eq(rewardEntry.id,entry.id),eq(rewardEntry.unitId,id)));await commands.touch();}
 await tx.execute(sql`update reward_advisor_suggestion set status=${decision.action==='accept'?'accepted':decision.action==='adjust'?'adjusted':'ignored'},decided_by=app.current_user_id(),decided_at=now(),decision_reason=${decision.reason},final_recommendation=${decision.action==='ignore'?null:JSON.stringify(decision.recommendation)}::jsonb where id=${suggestionId}::uuid`);await commands.stamp('advisor-suggestion-decided',{suggestionId,entryId:entry.id,action:decision.action,reason:decision.reason});
 });}
export async function acceptAllRewardAdvisor(ctx:SessionContext,id:string,reason:string){const why=z.string().trim().max(4000).parse(reason);return withRewardReviewExtension(ctx,id,true,async(tx,{unit,roles,entries},_result,commands)=>{await assertAdvisorReviewTx(tx,unit);await assertRewardCapabilityTx(tx,id,'figures.edit');const settings=await rewardAdvisorSettingTx(tx,id);if(!settings.settings.enabled||unit.status!=='draft'||!canEditStage(unit.status,roles))throw Error('Suggestions can be accepted only during your editable review stage.');const digest=await advisorFingerprintTx(tx,id);const pending=await tx.execute<{id:string;entryId:string;recommendation:NonNullable<AdvisorCandidate['recommendation']>}>(sql`select distinct on(entry_id) id,entry_id as "entryId",recommendation from reward_advisor_suggestion where tenant_id=app.current_tenant_id() and unit_id=${id}::uuid and source_digest=${digest} and status='pending' order by entry_id,created_at desc,id desc`);const chosen=pending.filter(s=>entries.some(e=>e.id===s.entryId&&visibleEntry(e,roles,ctx.personId)));if(!chosen.length)throw Error('There are no current validated suggestions to accept.');for(const suggestion of chosen)await verifyAdvisorCandidateTx(tx,unit,entries,suggestion);const proposed=entries.map(e=>({...e,recommendation:chosen.find(c=>c.entryId===e.id)?.recommendation??e.recommendation}));const checked=await commands.recalculate(proposed);if(checked.flags.some(f=>f.severity==='block'))throw Error('The combined recommendations exceed a pool or fail a hard rule. Accept or adjust individual suggestions.');for(const suggestion of chosen){await tx.update(rewardEntry).set({recommendation:suggestion.recommendation,updatedAt:new Date()}).where(eq(rewardEntry.id,suggestion.entryId));await tx.execute(sql`update reward_advisor_suggestion set status='accepted',decided_by=app.current_user_id(),decided_at=now(),decision_reason=${why},final_recommendation=${JSON.stringify(suggestion.recommendation)}::jsonb where id=${suggestion.id}::uuid`);}await commands.touch();await commands.stamp('advisor-batch-accepted',{suggestionIds:chosen.map(p=>p.id),reason:why});});}
export async function rewardAdvisorFairnessReport(ctx:SessionContext,id:string){
 const cohort=await withRewardReviewExtension(ctx,id,false,async(tx,{unit,roles})=>{
  if(!roles.includes('gr'))throw Error('Group Rewards access is required for the fairness report.');
  const scope=await rewardAdvisorSettingTx(tx,id);
  const [cycle]=await tx.execute<{name:string}>(sql`select name from reward_cycle where id=${unit.cycleId}::uuid and tenant_id=app.current_tenant_id()`);
  const reviews=await tx.execute<{id:string}>(sql`select u.id from reward_unit u where u.tenant_id=app.current_tenant_id() and u.cycle_id=${unit.cycleId}::uuid and u.kind='annual' and u.deleted_at is null and u.status in('approved','posted') and 'gr'=any(array(select app.reward_roles(u.id))) and app.reward_capability(u.id,'review.view') and not exists(select 1 from reward_uploaded_review x where x.unit_id=u.id and x.tenant_id=u.tenant_id) order by u.id`);
  return{cycleId:unit.cycleId,cycleName:cycle?.name??'',thresholdBp:scope.settings.fairnessGapBp,reviews};
 });
 const subjects=new Map<string,AdvisorFairnessSubject[]>();
 for(const review of cohort.reviews)await withRewardReviewExtension(ctx,review.id,false,async(tx,{unit,roles},calculated)=>{
  if(!roles.includes('gr')||!['approved','posted'].includes(unit.status))return;
  const source=await tx.execute<{entryId:string;gender:string|null;race:string|null;religion:string|null;nationality:string|null;maritalStatus:string|null;age:string|null;recommendation:AdvisorCandidate['recommendation']}>(sql`select e.id as "entryId",p.gender,p.race,p.religion,p.nationality,p.marital_status as "maritalStatus",case when p.date_of_birth is null then null else ((extract(year from age(make_date(${unit.policy.year},12,31),p.date_of_birth))::integer/10)*10)::text||'–'||(((extract(year from age(make_date(${unit.policy.year},12,31),p.date_of_birth))::integer/10)*10)+9)::text end as age,s.recommendation
    from reward_entry e left join person p on p.id::text=e.source->>'personId' and p.tenant_id=e.tenant_id and app.access_workforce_person(p.id,'workforce.view')
    left join lateral(select a.recommendation from reward_advisor_suggestion a where a.tenant_id=e.tenant_id and a.unit_id=e.unit_id and a.entry_id=e.id and a.status in('accepted','adjusted','ignored') order by a.created_at desc,a.id desc limit 1)s on true
    where e.unit_id=${unit.id}::uuid and e.tenant_id=app.current_tenant_id() and app.reward_private_entry_visible(e.unit_id,e.id)`);
  const byId=new Map(source.map(row=>[row.entryId,row]));
  for(const row of calculated.rows){
   const demographics=byId.get(row.id);if(!demographics||!visibleEntry(row,roles,ctx.personId)||row.source.basicCents<=0||isSeniorPlanMember(unit.policy,row.facts,row.source.grade))continue;
   const suggestion=demographics.recommendation;
   const sample:AdvisorFairnessSubject={suggestedIncreaseBp:suggestion?(suggestion.meritBp??0)+(suggestion.promotionBp??0)+(suggestion.specialBp??0):null,finalIncreaseBp:Math.round((row.newBasicCents-row.source.basicCents)*10000/row.source.basicCents),groups:{gender:demographics.gender,race:demographics.race,religion:demographics.religion,age:demographics.age,nationality:demographics.nationality,maritalStatus:demographics.maritalStatus,disability:null}};
   const personRows=subjects.get(row.source.personId)??[];personRows.push(sample);subjects.set(row.source.personId,personRows);
  }
 });
 const distinctPeople=[...subjects.values()].map(rows=>{
  const sample=rows[0],suggested=rows.flatMap(row=>row.suggestedIncreaseBp===null?[]:[row.suggestedIncreaseBp]);
  return {...sample,finalIncreaseBp:Math.round(rows.reduce((sum,row)=>sum+row.finalIncreaseBp,0)/rows.length),suggestedIncreaseBp:suggested.length?Math.round(suggested.reduce((sum,value)=>sum+value,0)/suggested.length):null};
 });
 const {rewardAdvisorFairness}=await import('./advisor-model');
 return{unitId:id,cycleId:cohort.cycleId,cycleName:cohort.cycleName,thresholdBp:cohort.thresholdBp,dimensions:rewardAdvisorFairness(distinctPeople,cohort.thresholdBp)};
}
