import 'server-only';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import type {SessionContext,Tx} from '../../db/client';
import {appendEvents,actorOf} from '../../db/events';
import {setupLock,setupReadTenant,setupTenant} from './setup-data';
import {RewardSetupError} from './setup-model';
import {assertRewardConfigReviewed,recordRewardConfigChangeTx,rewardConfigLines,rewardConfigSummary,rewardConfigSummaryDigest,rewardConfigDigest,type RewardConfigSummary} from './config-change';
import {
 baselineRewardLimitValues,baselineRewardLimits,rewardLimitLineLabel,rewardLimitSummaryRecord,rewardLimitValuesSchema,versionRewardLimits,
 rewardConfigurableLimitKeys,rewardLimitKeys,rewardBudgetsLimitsKeys,type RewardLimitAccess,type RewardLimitKey,type RewardLimitReviewStage,type RewardLimitValues,type RewardLimitVersionValues,type RewardLimits,
} from './limit-controls-model';
import type {RewardPolicy} from './model';
import {rewardUnitTransfersFrom} from './budget-sharing-model';
export * from './limit-controls-model';

/** Rewards Limit Controls (board fc804e8c, docs/adr/2026-11-12-rewards-limit-controls.md).
 *
 * Readers for other Rewards owners:
 *  - rewardLimitsForUnitTx(tx,unit): the confirmed limits a review calculates with (Draft: the year's current
 *    version; past Draft: the version it keeps; no version: the baseline). Used by every annual calculation.
 *  - rewardLimitsForYearTx(tx,year): the current confirmed version of a reward year for Limit Controls readers
 *    (Group Rewards, CTRO, EC); null when the year has none.
 * Commands follow the configuration change seam (packs/rewards/config-change.ts): preview returns {summary,digest};
 * the save recomputes the summary in its transaction, calls assertRewardConfigReviewed, applies, then
 * recordRewardConfigChangeTx with area 'limit'. */

export async function rewardLimitControlsAccessTx(tx:Tx):Promise<RewardLimitAccess>{
 const [row]=await tx.execute<{access:'edit'|'view'|null}>(sql`select app.reward_limit_controls_access() as access`);
 return row?.access??null;
}
async function requireAccessTx(tx:Tx,needed:'view'|'edit'){
 const access=await rewardLimitControlsAccessTx(tx);
 if(!access||needed==='edit'&&access!=='edit')throw new RewardSetupError('forbidden','Limit Controls are not available to you.');
 return access;
}

export type StoredVersion={id:string;revision:number;year:number;values:unknown};
/** The limits a review calculates with. The database function authorizes through the review's own row security,
 * so the reviewers' calculation uses the confirmed values without exposing them to the reviewers' pages. */
export async function rewardLimitsForUnitTx(tx:Tx,unit:{id:string;policy?:Pick<RewardPolicy,'standardPools'|'hPools'|'lumpShareBp'|'lumpStepCents'|'lumpCapCents'>|null}):Promise<RewardLimits>{
 const [ready]=await tx.execute<{ready:boolean;exemption:boolean;sharing:boolean}>(sql`select to_regprocedure('app.reward_unit_limit_version(uuid)') is not null as ready,
  to_regprocedure('app.reward_unit_budget_exemption(uuid)') is not null as exemption,to_regprocedure('app.reward_unit_budget_transfers(uuid)') is not null as sharing`);
 if(!ready?.ready)return baselineRewardLimits(unit.policy);
 // Board ce856fee: the company's budget-limit exemption for the cycle (Configuration › Exemptions) travels with the limits,
 // read in the same statement and authorized the same way (the review's own row security). Board 189d139a: so do the
 // review's budget-sharing transfers (null outside a Business Unit with a budget-sharing exemption).
 const transfers=ready.sharing?sql`app.reward_unit_budget_transfers(${unit.id}::uuid)`:sql`null::jsonb`;
 const [row]=await tx.execute<{value:{mode:'current'|'pinned'|'legacy';year:number;version:StoredVersion|null}|null;exempt:boolean|null;transfers:unknown}>(ready.exemption
  ?sql`select app.reward_unit_limit_version(${unit.id}::uuid) as value,app.reward_unit_budget_exemption(${unit.id}::uuid) as exempt,${transfers} as transfers`
  :sql`select app.reward_unit_limit_version(${unit.id}::uuid) as value,null::boolean as exempt,${transfers} as transfers`);
 return rewardUnitLimitsFrom(unit,row?.value??null,row?.exempt??null,row?.transfers??null);
}
type LimitUnit={policy?:Pick<RewardPolicy,'standardPools'|'hPools'|'lumpShareBp'|'lumpStepCents'|'lumpCapCents'>|null};
/** The pure part of rewardLimitsForUnitTx: the limits from app.reward_unit_limit_version, app.reward_unit_budget_exemption
 *  and (189d139a) app.reward_unit_budget_transfers. One owner for the per-review reader above and the set-based review
 *  readers (service.ts reviewFinancialProjectionsTx, budget.ts). */
export function rewardUnitLimitsFrom(unit:LimitUnit,value:{version:StoredVersion|null}|null,exempt:boolean|null,transfers:unknown=null):RewardLimits{
 const version=value?.version,sharing=rewardUnitTransfersFrom(transfers);
 return{...(version?versionRewardLimits(version):baselineRewardLimits(unit.policy)),budgetExemption:exempt??null,...(sharing?{transfers:sharing}:{})};
}
/** The pure part of rewardOffcycleLimitsTx (app.reward_offcycle_limit_version), shared the same way. */
export function rewardOffcycleLimitsFrom(unit:LimitUnit,value:{version:StoredVersion|null}|null):RewardLimits{
 const version=value?.version;
 return version?versionRewardLimits(version):baselineRewardLimits(unit.policy);
}
/** The current confirmed version of a reward year, for Limit Controls readers; null when the year has none. */
export async function rewardLimitsForYearTx(tx:Tx,year:number):Promise<RewardLimits|null>{
 const [version]=await tx.execute<StoredVersion>(sql`select id,revision,year,limit_values as values from reward_limit_version where tenant_id=app.current_tenant_id() and year=${year} order by revision desc limit 1`);
 return version?versionRewardLimits(version):null;
}
/** Board b945f0cc: the limits an off-cycle request calculates with, from its reward year (the funding annual review's
 * year): Draft uses the year's current version, a submitted request keeps the version it was checked with, and a
 * request submitted before this change keeps the baseline. Authorized by the request's own seats. */
export async function rewardOffcycleLimitsTx(tx:Tx,unit:{id:string;policy?:Pick<RewardPolicy,'standardPools'|'hPools'|'lumpShareBp'|'lumpStepCents'|'lumpCapCents'>|null}):Promise<RewardLimits>{
 const [ready]=await tx.execute<{ready:boolean}>(sql`select to_regprocedure('app.reward_offcycle_limit_version(uuid)') is not null as ready`);
 if(!ready?.ready)return baselineRewardLimits(unit.policy);
 const [row]=await tx.execute<{value:{mode:'current'|'pinned'|'legacy';year:number;version:StoredVersion|null}|null}>(sql`select app.reward_offcycle_limit_version(${unit.id}::uuid) as value`);
 return rewardOffcycleLimitsFrom(unit,row?.value??null);
}
/** Submitting an off-cycle request keeps the version it was checked with (reward_unit_limit_pin). */
export async function pinRewardOffcycleLimitsOnSubmitTx(tx:Tx,unitId:string,limits:RewardLimits){
 const [ready]=await tx.execute<{ready:boolean}>(sql`select to_regprocedure('app.reward_offcycle_limit_pin(uuid,uuid)') is not null as ready`);
 if(!ready?.ready)return;
 await tx.execute(sql`select app.reward_offcycle_limit_pin(${unitId}::uuid,${limits.versionId}::uuid)`);
}
/** Submission keeps the version the review was checked with. */
export async function pinRewardLimitsOnSubmitTx(tx:Tx,unitId:string,limits:RewardLimits){
 const [ready]=await tx.execute<{ready:boolean}>(sql`select to_regprocedure('app.reward_limit_pin_on_submit(uuid,uuid)') is not null as ready`);
 if(!ready?.ready)return;
 await tx.execute(sql`select app.reward_limit_pin_on_submit(${unitId}::uuid,${limits.versionId}::uuid)`);
}

const yearSchema=z.number().int().min(2000).max(2200);
async function versionsTx(tx:Tx,year:number){
 return [...await tx.execute<{id:string;revision:number;values:unknown;reason:string;createdAt:string;createdByName:string|null}>(sql`select v.id,v.revision,v.limit_values as values,v.reason,v.created_at::text as "createdAt",p.full_name as "createdByName"
  from reward_limit_version v left join person p on p.id=v.created_by_person_id and p.tenant_id=v.tenant_id
  where v.tenant_id=app.current_tenant_id() and v.year=${year} order by v.revision desc limit 100`)];
}
/** Reviews of the year that a change reaches: one bounded, set-wise read. */
async function yearReviewsTx(tx:Tx,year:number):Promise<RewardLimitReviewStage[]>{
 return [...await tx.execute<RewardLimitReviewStage>(sql`select u.id as "reviewId",coalesce(c.legal_name,'Review')||' · '||coalesce(b.code,'')||' '||${String(year)} as label,u.status as stage,
   (u.status<>'draft' or not coalesce(u.preparation_required,false) or g.state->'preparation'->>'state'='released') as released,
   p.unit_id is not null as pinned,v.revision as "pinnedRevision"
  from reward_unit u left join company c on c.id=u.company_id and c.tenant_id=u.tenant_id left join business_unit b on b.id=u.business_unit_id and b.tenant_id=u.tenant_id
  left join reward_governance g on g.unit_id=u.id and g.tenant_id=u.tenant_id
  left join reward_unit_limit_pin p on p.unit_id=u.id and p.tenant_id=u.tenant_id left join reward_limit_version v on v.id=p.limit_version_id and v.tenant_id=p.tenant_id
  where u.tenant_id=app.current_tenant_id() and u.deleted_at is null and u.kind='annual' and u.policy->>'year'=${String(year)} and u.status not in('withdrawn','rejected')
  order by 2,1 limit 201`)];
}
/** Board ce856fee: target bonus months as v42's Budgets & limits shows them. Company PAT (reward_pat_version, the PAT
 * owner on Organisation & route) holds each company's target months; every company starts from the group default
 * (2.00 months, the PAT owner's default), and the companies whose active PAT for the year differs are listed. One
 * bounded read; the PAT owner's row security decides which companies the reader sees. */
export const REWARD_TARGET_MONTHS_DEFAULT_BP=20000;
async function targetMonthsTx(tx:Tx,year:number){
 return [...await tx.execute<{companyId:string;company:string;monthsBp:number}>(sql`select x."companyId",x.company,x."monthsBp" from (
   select distinct on (v.company_id) v.company_id as "companyId",c.legal_name as company,(v.inputs->>'targetMonthsBp')::int as "monthsBp"
   from reward_pat_version v join company c on c.id=v.company_id and c.tenant_id=v.tenant_id
   where v.tenant_id=app.current_tenant_id() and v.year=${year} and v.state='confirmed' order by v.company_id,v.revision desc) x
  where x."monthsBp" is distinct from ${REWARD_TARGET_MONTHS_DEFAULT_BP} order by x.company,x."companyId" limit 500`)];
}

export type RewardLimitRowHistory={changedBy:string|null;changedAt:string|null;revision:number|null};
/** The Limit Controls page: Group Rewards edits, CTRO and EC view. */
export async function rewardLimitControls(ctx:SessionContext,rawYear:number){
 const year=yearSchema.parse(rawYear);
 return setupReadTenant(ctx,async tx=>{
  const access=await requireAccessTx(tx,'view');
  const versions=await versionsTx(tx,year);
  const current=versions[0]?versionRewardLimits({...versions[0],year}):null;
  // Last changed: the oldest version from which each key kept its current value and type.
  const ascending=[...versions].reverse().map(v=>({...v,limits:versionRewardLimits({...v,year}).values}));
  const history=Object.fromEntries(rewardLimitKeys.map(key=>{
   let since:typeof ascending[number]|null=null,previous:RewardLimitValues[RewardLimitKey]|null=null;
   for(const v of ascending){const setting=v.limits[key];if(!previous||previous.value!==setting.value||previous.type!==setting.type)since=v;previous=setting;}
   return[key,{changedBy:since?.createdByName??null,changedAt:since?.createdAt??null,revision:since?.revision??null} satisfies RewardLimitRowHistory];
  })) as Record<RewardLimitKey,RewardLimitRowHistory>;
  const [reviews,targetMonths,years]=[await yearReviewsTx(tx,year),await targetMonthsTx(tx,year),
   (await tx.execute<{year:number}>(sql`select distinct year from (select year from reward_limit_version where tenant_id=app.current_tenant_id() union select y.year from reward_cycle y where y.tenant_id=app.current_tenant_id()) x order by year desc limit 50`)).map(r=>Number(r.year))];
  return{year,access,canEdit:access==='edit',years,values:current?.values??baselineRewardLimitValues(),version:current?{id:current.versionId!,revision:current.revision!}:null,
   history,versions:versions.map(({values:_v,...v})=>v),reviews:reviews.slice(0,200),reviewsTruncated:reviews.length>200,
   targetMonths:{defaultBp:REWARD_TARGET_MONTHS_DEFAULT_BP,companies:targetMonths}};
 });
}

const saveSchema=z.object({year:yearSchema,expectedRevision:z.number().int().min(0),values:z.unknown(),reason:z.string().max(4000).default(''),summaryDigest:rewardConfigDigest.nullable().optional()}).strict();
function parseSave(raw:unknown){
 const p=saveSchema.parse(raw);
 const parsed=rewardLimitValuesSchema.safeParse(p.values);
 if(!parsed.success)throw new RewardSetupError('invalid',parsed.error.issues[0]?.message??'Correct the highlighted limits.');
 return{...p,values:parsed.data};
}
async function saveSummaryTx(tx:Tx,year:number,before:RewardLimitValues|null,after:RewardLimitValues):Promise<RewardConfigSummary>{
 const reviews=await yearReviewsTx(tx,year);
 const lines=rewardConfigLines(rewardLimitSummaryRecord(before??baselineRewardLimitValues()),rewardLimitSummaryRecord(after)!,rewardLimitLineLabel);
 return rewardConfigSummary({area:'limit',itemLabel:`Budgets & limits ${year}`,lines,
  affected:reviews.map(r=>({reviewId:r.reviewId,label:r.label,stage:r.stage,consequence:r.stage==='draft'?'repriced' as const:'keeps-version' as const})),
  highImpact:reviews.some(r=>r.released)?['released-limit']:[]});
}
function merged(values:Partial<RewardLimitValues>):RewardLimitValues{
 const out=baselineRewardLimitValues();for(const key of rewardConfigurableLimitKeys)if(values[key])out[key]=values[key]!;return out;
}
/** Board ce856fee: v42's Budgets & limits saves only the values it shows (rewardBudgetsLimitsKeys); every other key and
 * every type keeps its current setting. "Reset budgets and limits to default" restores the shipped value and type of
 * those keys. Both write a new version through the same seam as Limit Controls (summary, reason, change log). */
const budgetsSchema=z.object({year:yearSchema,expectedRevision:z.number().int().min(0),mode:z.enum(['save','reset']),
 changes:z.record(z.string(),z.number().int()).default({}),reason:z.string().max(4000).default(''),summaryDigest:rewardConfigDigest.nullable().optional()}).strict();
function budgetValues(current:RewardLimitValues,p:z.output<typeof budgetsSchema>):RewardLimitVersionValues{
 const next=structuredClone(current),shipped=baselineRewardLimitValues();
 for(const key of Object.keys(p.changes))if(!(rewardBudgetsLimitsKeys as readonly string[]).includes(key))throw new RewardSetupError('invalid','This limit is not on Budgets & limits.');
 for(const key of rewardBudgetsLimitsKeys){
  if(p.mode==='reset')next[key]=shipped[key];
  else if(p.changes[key]!==undefined)next[key]={...next[key],value:p.changes[key]};
 }
 const parsed=rewardLimitValuesSchema.safeParse(Object.fromEntries(rewardConfigurableLimitKeys.map(key=>[key,next[key]])));
 if(!parsed.success)throw new RewardSetupError('invalid',parsed.error.issues[0]?.message??'Correct the highlighted limits.');
 return parsed.data;
}
export async function previewRewardBudgetsSave(ctx:SessionContext,raw:unknown){
 const p=budgetsSchema.parse(raw);
 return setupReadTenant(ctx,async tx=>{
  await requireAccessTx(tx,'edit');
  const current=await rewardLimitsForYearTx(tx,p.year);
  if((current?.revision??0)!==p.expectedRevision)throw new RewardSetupError('changed','Budgets & limits changed. Reload before saving.');
  const summary=await saveSummaryTx(tx,p.year,current?.values??null,merged(budgetValues(current?.values??baselineRewardLimitValues(),p)));
  if(!summary.changedCount&&current)throw new RewardSetupError('invalid','Nothing changed.');
  return{summary,digest:rewardConfigSummaryDigest(summary)};
 });
}
export async function saveRewardBudgets(ctx:SessionContext,raw:unknown){
 const p=budgetsSchema.parse(raw);
 return setupTenant(ctx,async tx=>{
  await requireAccessTx(tx,'edit');
  await setupLock(tx,ctx,`limit-controls:${p.year}`);
  const current=await rewardLimitsForYearTx(tx,p.year);
  if((current?.revision??0)!==p.expectedRevision)throw new RewardSetupError('changed','Budgets & limits changed. Reload before saving.');
  return saveVersionTx(tx,ctx,p.year,p.expectedRevision,current,merged(budgetValues(current?.values??baselineRewardLimitValues(),p)),p.reason,p.summaryDigest,p.mode==='reset'?'reset':'saved');
 });
}
async function saveVersionTx(tx:Tx,ctx:SessionContext,year:number,expectedRevision:number,current:RewardLimits|null,values:RewardLimitValues,rawReason:string,digest:string|null|undefined,action:'saved'|'reset'){
 const summary=await saveSummaryTx(tx,year,current?.values??null,values);
 if(!summary.changedCount&&current)throw new RewardSetupError('invalid','Nothing changed.');
 const reason=assertRewardConfigReviewed(summary,{reason:rawReason,digest});
 const stored=Object.fromEntries(rewardConfigurableLimitKeys.map(key=>[key,values[key]]));
 const [version]=await tx.execute<{id:string;revision:number}>(sql`insert into reward_limit_version(tenant_id,year,revision,limit_values,reason,created_by)
  values(app.current_tenant_id(),${year},${expectedRevision+1},${JSON.stringify(stored)}::jsonb,${reason},app.current_user_id()) returning id,revision`);
 await recordRewardConfigChangeTx(tx,ctx,{area:'limit',action,itemId:version.id,itemLabel:summary.itemLabel,companyIds:[],versionRef:String(version.revision),reason,summary});
 return{versionId:version.id,revision:version.revision};
}

/** Read-only preview for "Review before saving". */
export async function previewRewardLimitSave(ctx:SessionContext,raw:unknown){
 const p=parseSave(raw);
 return setupReadTenant(ctx,async tx=>{
  await requireAccessTx(tx,'edit');
  const current=await rewardLimitsForYearTx(tx,p.year);
  if((current?.revision??0)!==p.expectedRevision)throw new RewardSetupError('changed','Limit Controls changed. Reload before saving.');
  const summary=await saveSummaryTx(tx,p.year,current?.values??null,merged(p.values));
  return{summary,digest:rewardConfigSummaryDigest(summary)};
 });
}
/** Save a new version for the reward year. It takes effect at once for Draft reviews; reviews past Draft keep theirs. */
export async function saveRewardLimits(ctx:SessionContext,raw:unknown){
 const p=parseSave(raw);
 return setupTenant(ctx,async tx=>{
  await requireAccessTx(tx,'edit');
  await setupLock(tx,ctx,`limit-controls:${p.year}`);
  const current=await rewardLimitsForYearTx(tx,p.year);
  if((current?.revision??0)!==p.expectedRevision)throw new RewardSetupError('changed','Limit Controls changed. Reload before saving.');
  return saveVersionTx(tx,ctx,p.year,p.expectedRevision,current,merged(p.values),p.reason,p.summaryDigest,'saved');
 });
}

const reapplySchema=z.object({year:yearSchema,revision:z.number().int().min(1),reviewIds:z.array(z.uuid()).min(1).max(200),reason:z.string().max(4000).default(''),summaryDigest:rewardConfigDigest.nullable().optional()}).strict();
async function reapplySummaryTx(tx:Tx,p:z.output<typeof reapplySchema>){
 const current=await rewardLimitsForYearTx(tx,p.year);
 if(!current||current.revision!==p.revision)throw new RewardSetupError('changed','Limit Controls changed. Review the summary again.');
 const wanted=new Set(p.reviewIds),reviews=(await yearReviewsTx(tx,p.year)).filter(r=>wanted.has(r.reviewId));
 if(reviews.length!==wanted.size||reviews.some(r=>!(['bg','gr','ctro','ec'] as string[]).includes(r.stage)))throw new RewardSetupError('changed','This selection changed. Review the summary again.');
 const summary=rewardConfigSummary({area:'limit',itemLabel:`Limit Controls ${p.year} · apply version ${current.revision}`,
  lines:reviews.map(r=>({key:r.reviewId,label:r.label,before:r.pinnedRevision?`Version ${r.pinnedRevision}`:'Baseline',after:`Version ${current.revision}`})),
  affected:reviews.map(r=>({reviewId:r.reviewId,label:r.label,stage:r.stage,consequence:'recalculation-required' as const})),highImpact:['released-limit']});
 return{current,summary};
}
export async function previewRewardLimitReapply(ctx:SessionContext,raw:unknown){
 const p=reapplySchema.parse(raw);
 return setupReadTenant(ctx,async tx=>{await requireAccessTx(tx,'edit');const {summary}=await reapplySummaryTx(tx,p);return{summary,digest:rewardConfigSummaryDigest(summary)};});
}
/** Explicitly apply the year's current version to reviews in the approval route. Their checks are recalculated from
 * the new version (and enforced again at the next approval), and each review's current approver is told. */
export async function reapplyRewardLimits(ctx:SessionContext,raw:unknown){
 const p=reapplySchema.parse(raw);
 return setupTenant(ctx,async tx=>{
  await requireAccessTx(tx,'edit');
  await setupLock(tx,ctx,`limit-controls:${p.year}`);
  const {current,summary}=await reapplySummaryTx(tx,p);
  const reason=assertRewardConfigReviewed(summary,{reason:p.reason,digest:p.summaryDigest});
  const applied=(await tx.execute<{id:string}>(sql`select app.reward_limit_reapply(ARRAY[${sql.join(p.reviewIds.map(id=>sql`${id}::uuid`),sql`, `)}]::uuid[],${current.versionId}::uuid,${reason}) as id`)).map(r=>r.id).sort();
  const companies=(await tx.execute<{id:string}>(sql`select distinct company_id as id from reward_unit where tenant_id=app.current_tenant_id() and id=any(ARRAY[${sql.join(applied.map(id=>sql`${id}::uuid`),sql`, `)}]::uuid[])`)).map(r=>r.id);
  // One notice per re-applied review to its current approver; payloads carry no limit value.
  await appendEvents(tx,applied.map(unitId=>({tenantId:ctx.tenantId,aggregateType:'reward-unit',aggregateId:unitId,eventType:'reward-unit.limits-reapplied',actor:actorOf(ctx),payload:{year:p.year,revision:current.revision,privateHistory:true}})));
  await recordRewardConfigChangeTx(tx,ctx,{area:'limit',action:'applied',itemId:current.versionId,itemLabel:summary.itemLabel,companyIds:companies,versionRef:String(current.revision),reason,summary});
  return{applied};
 });
}

/* Board ce856fee — Configuration › Exemptions: companies exempt from the budget limits, per company and year-end cycle
 * (migration 7980, docs/adr/2026-11-30-reward-desk-limits-rules-access.md). The owner is reward_budget_exemption,
 * reached only through its definers. An exempt company may exceed only its budget limits: the merit, promotion and
 * special adjustment pools (standard and JG H) and the 100% bonus cap; packs/rewards/engine.ts turns those blocking
 * flags into notes and leaves every other check alone. Group Rewards edits (Limit Controls edit authority), CTRO and EC
 * view. Every change needs a reason and writes one change-log row (area 'exemption'). */
export type RewardExemptionStage={status:string;released:boolean;returned:boolean};
export type RewardExemptionCompany={id:string;name:string;businessUnits:string}&RewardExemptionStage;
export type RewardExemptionRow={companyId:string;active:boolean;reason:string;revision:number;changedAt:string;changedBy:string|null;legacy?:boolean};
export type RewardExemptionPage={access:'edit'|'view';cycles:{id:string;name:string;year:number}[];cycle:{id:string;name:string;year:number}|null;
 limits:{withoutPromotion:number|null;withPromotion:number|null}|null;
 companies:RewardExemptionCompany[];exemptions:RewardExemptionRow[];legacy:{companyId:string;reason:string;confirmedAt:string|null}[];
 /** Board 189d139a: the "Budget sharing within Business Unit" exemptions of the cycle (migration 9110; packs/rewards/budget-sharing.ts). */
 sharing?:import('./budget-sharing').RewardBudgetSharingSection};
/** The Exemptions page: one statement. null when the reader has no Limit Controls access. */
export async function rewardBudgetExemptions(ctx:SessionContext,cycleId:string|null):Promise<RewardExemptionPage|null>{
 const cycle=cycleId&&z.uuid().safeParse(cycleId).success?cycleId:null;
 return setupReadTenant(ctx,async tx=>{
  const [row]=await tx.execute<{value:RewardExemptionPage|null}>(sql`select app.reward_budget_exemption_page(${cycle}::uuid) as value`);
  return row?.value??null;
 });
}
/** The company's exemption as the page shows it: this owner's row, else an earlier review-level exemption. */
export function rewardExemptionOf(page:Pick<RewardExemptionPage,'exemptions'|'legacy'>,companyId:string):RewardExemptionRow|null{
 const own=page.exemptions.find(e=>e.companyId===companyId);
 if(own)return own;
 const legacy=page.legacy.find(e=>e.companyId===companyId);
 return legacy?{companyId,active:true,reason:legacy.reason,revision:0,changedAt:legacy.confirmedAt??'',changedBy:null,legacy:true}:null;
}

const exemptionSchema=z.object({cycleId:z.uuid(),companyId:z.uuid(),active:z.boolean(),reason:z.string().max(4000).default(''),expectedRevision:z.number().int().min(0),
 summaryDigest:rewardConfigDigest.nullable().optional()}).strict();
async function exemptionSummaryTx(tx:Tx,p:z.output<typeof exemptionSchema>){
 const [page]=await tx.execute<{value:RewardExemptionPage|null}>(sql`select app.reward_budget_exemption_page(${p.cycleId}::uuid) as value`);
 const value=page?.value;
 if(!value||value.access!=='edit')throw new RewardSetupError('forbidden','Exemptions are not available to you.');
 if(value.cycle?.id!==p.cycleId)throw new RewardSetupError('invalid','Choose a year-end cycle.');
 const company=value.companies.find(c=>c.id===p.companyId);
 if(!company)throw new RewardSetupError('invalid','This company has no year-end review in this cycle.');
 const before=rewardExemptionOf(value,p.companyId);
 if((value.exemptions.find(e=>e.companyId===p.companyId)?.revision??0)!==p.expectedRevision)throw new RewardSetupError('changed','The exemptions changed. Reload before saving.');
 const reason=p.reason.trim();
 if(!p.active&&!before?.active)throw new RewardSetupError('invalid','This company is not exempt.');
 if(p.active&&before?.active&&!before.legacy&&reason&&before.reason===reason)throw new RewardSetupError('invalid','Nothing changed.');
 // The reviews of the company in the cycle: one bounded, set-wise read. A review past Draft is checked again at its next decision.
 const reviews=await tx.execute<{reviewId:string;label:string;stage:string}>(sql`select u.id as "reviewId",coalesce(c.legal_name,'Review')||' · '||coalesce(b.code,'') as label,u.status as stage
  from reward_unit u left join company c on c.id=u.company_id and c.tenant_id=u.tenant_id left join business_unit b on b.id=u.business_unit_id and b.tenant_id=u.tenant_id
  where u.tenant_id=app.current_tenant_id() and u.cycle_id=${p.cycleId}::uuid and u.company_id=${p.companyId}::uuid and u.kind='annual' and u.deleted_at is null and u.status not in('withdrawn','rejected')
  order by 2,1 limit 50`);
 // The reason is the save's own reason (the change log keeps it); the summary names the decision only, so the reviewed
 // digest does not depend on the wording typed in "Review before saving".
 const label='Budget-limit exemption',editing=p.active&&!!before?.active&&!before.legacy;
 const summary=rewardConfigSummary({area:'exemption',itemLabel:`${label} · ${company.name} · ${value.cycle.name}`,
  lines:[{key:'exemption',label,before:before?.active?'Exempt':'Not exempt',after:!p.active?'Not exempt':editing?'Exempt · reason changed':'Exempt'}],
  affected:reviews.map(r=>({...r,consequence:r.stage==='draft'?'repriced' as const:'recalculation-required' as const})),
  highImpact:reviews.some(r=>r.stage!=='draft')?['released-limit']:[]});
 const action=!p.active?'removed':editing?'reason-changed':'exempted';
 return{summary,action,company};
}
/** Read-only preview for "Review before saving". */
export async function previewRewardBudgetExemption(ctx:SessionContext,raw:unknown){
 const p=exemptionSchema.parse(raw);
 return setupReadTenant(ctx,async tx=>{const {summary}=await exemptionSummaryTx(tx,p);return{summary,digest:rewardConfigSummaryDigest(summary)};});
}
/** Exempt a company, change its reason, or remove the exemption. Takes effect at once: Draft reviews are checked with it
 * straight away; a review past Draft is checked again at its next decision. */
export async function saveRewardBudgetExemption(ctx:SessionContext,raw:unknown){
 const p=exemptionSchema.parse(raw);
 return setupTenant(ctx,async tx=>{
  await requireAccessTx(tx,'edit');
  await setupLock(tx,ctx,`budget-exemption:${p.cycleId}:${p.companyId}`);
  const {summary,action}=await exemptionSummaryTx(tx,p);
  const reason=assertRewardConfigReviewed(summary,{reason:p.reason,digest:p.summaryDigest});
  const [saved]=await tx.execute<{value:{revision:number}}>(sql`select app.reward_save_budget_exemption(${p.cycleId}::uuid,${p.companyId}::uuid,${p.active},${reason},${p.expectedRevision}) as value`);
  await recordRewardConfigChangeTx(tx,ctx,{area:'exemption',action,itemId:null,itemLabel:summary.itemLabel,companyIds:[p.companyId],versionRef:String(saved.value.revision),reason,summary});
  return{revision:saved.value.revision};
 });
}

/* Efe64e48 — Configuration › Rules, as v42's Rules view: what the engine applies this cycle, with the limit values the
 * cycle's year calculates with. Group Rewards, CTRO, Executive Chairman and the PBP team (each narrowed by the Role
 * permissions row "Rules"); everyone else, including a direct link, gets null. One statement (app.reward_rules_page). */
export type RewardRulesDates={joinedBefore:string|null;confirmedBy:string|null;blockedFrom:string|null;blockedTo:string|null};
/** `edit` (board 44c00a5d, migration 8070): the viewer holds the whole-group full set-up authority, so the page leads
 * to the editable rows' owners (Budgets & limits, Eligibility & dates); fixed rules stay fixed. */
export type RewardRulesPage={cycles:{id:string;name:string;year:number}[];cycle:{id:string;name:string;year:number};revision:number|null;values:RewardLimitValues;dates:RewardRulesDates;edit:boolean};
export async function rewardRulesPage(ctx:SessionContext,cycleId:string|null):Promise<RewardRulesPage|null>{
 const cycle=cycleId&&z.uuid().safeParse(cycleId).success?cycleId:null;
 return setupReadTenant(ctx,async tx=>{
  const [row]=await tx.execute<{value:{cycles:RewardRulesPage['cycles'];cycle:RewardRulesPage['cycle'];version:{revision:number;values:unknown}|null;dates:RewardRulesDates|null;edit?:boolean}|null}>(sql`select app.reward_rules_page(${cycle}::uuid) as value`);
  const value=row?.value;
  if(!value?.cycle)return null;
  const limits=value.version?versionRewardLimits({id:'rules',revision:value.version.revision,year:value.cycle.year,values:value.version.values}):null;
  return{cycles:value.cycles,cycle:value.cycle,revision:limits?.revision??null,values:limits?.values??baselineRewardLimitValues(),
   dates:value.dates??{joinedBefore:null,confirmedBy:null,blockedFrom:null,blockedTo:null},edit:value.edit===true};
 });
}
