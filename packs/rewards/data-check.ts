import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withRewardsTenant } from '../../core/module-gate';
import type { SessionContext, Tx } from '../../db/client';
import { businessUnit, company, rewardEntry, rewardUnit } from '../../db/schema';
import {recordRewardConfigChangeTx,rewardConfigSummary} from './config-change';
import {assertRewardWritableTx} from './access-policy';
import {rewardPageRowSql} from './page-rows';
import {lockAccessConfigurationReadTx} from '../../core/access-configuration-lock';
import {bulkJobProgress,enqueueBulkJobTx,listBulkJobsTx} from '../../core/bulk-job';
import {REWARD_CYCLE_REFRESH_KIND,isRewardCycleRefreshStepResult,rewardCycleRefreshAuthorityTx,rewardCycleRefreshUnitsTx,
 type RewardCycleRefreshStepResult} from './cycle-refresh-job';
import type {RewardDataSyncStatus} from './data-sync-model';
import {REWARD_DATA_CHECK_FILTERS,REWARD_DATA_CHECK_PAGE_SIZE,type RewardDataCheck,type RewardDataCheckFilter,type RewardDataCertificationState} from './data-check-model';

/** Data readiness projection. It deliberately selects no salary, budget, award, or recommendation. */
export async function rewardPrelaunchDataCheck(ctx: SessionContext, unitId: string) {
  const parsed = z.uuid().safeParse(unitId);
  if (!parsed.success) return null;
  const id = parsed.data;
  return withRewardsTenant(ctx, async tx => {
    const [unit] = await tx.select({ id: rewardUnit.id, company: company.legalName, unit: businessUnit.name })
      .from(rewardUnit).innerJoin(company, eq(company.id, rewardUnit.companyId))
      .innerJoin(businessUnit, eq(businessUnit.id, rewardUnit.businessUnitId))
      .where(and(eq(rewardUnit.id, id), eq(rewardUnit.tenantId, ctx.tenantId), isNull(rewardUnit.deletedAt),
        sql`((('gr' in (select app.reward_roles(${rewardUnit.id}))) and app.reward_capability(${rewardUnit.id},'data.check'))
          or 'pbp' in (select app.reward_roles(${rewardUnit.id})))
          and app.reward_capability(${rewardUnit.id},'review.view')`));
    if (!unit) return null;
    const [permissions] = await tx.execute<{ groupRewards: boolean }>(sql`select 'gr' in (select app.reward_roles(${id}::uuid)) as "groupRewards"`);
    const rows = await tx.select({
      id: rewardEntry.id,
      employeeCode: sql<string>`coalesce(${rewardEntry.source}->>'employeeCode','')`,
      name: sql<string>`coalesce(${rewardEntry.source}->>'name','')`,
      grade: sql<string>`coalesce(${rewardEntry.source}->>'grade','')`,
      reviewed: sql<boolean>`coalesce(${rewardEntry.facts}->>'reviewed' = 'true', false)`,
      hasRatings: sql<boolean>`coalesce(${rewardEntry.facts}->>'talent','') <> '' and coalesce(${rewardEntry.facts}->>'performance','') <> ''`,
    }).from(rewardEntry).where(and(eq(rewardEntry.unitId, id), eq(rewardEntry.tenantId, ctx.tenantId),
      sql`(${rewardEntry.source}->>'personId') is distinct from ${ctx.personId ?? null}`,
      permissions?.groupRewards ? undefined : sql`coalesce(${rewardEntry.facts}->>'confidentiality','') = 'standard'
        and ${rewardEntry.facts}->>'reviewed' = 'true'
        and ${rewardEntry.employmentId} not in (select app.reward_group_ec_direct_reports(${id}::uuid))`,
    )).orderBy(asc(rewardEntry.id)).limit(500);
    return { ...unit, rows };
  });
}

/* ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
 * Board e19d105a — the cycle-level Data check (Reward Desk › Configuration › Data Centre › Data check) and its
 * certification; board 112d05a0 — the PIP / ER decision strip. One statement per page read (app.reward_data_check,
 * migration 7970), whatever the number of companies or people; filters, search and paging run in SQL. The projection
 * carries no salary, budget, award or recommendation value (asserted in test/reward-data-centre.test.ts).
 * ────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
export * from './data-check-model';

export class RewardDataCheckError extends Error{constructor(public code:'forbidden'|'blockers'|'changed'|'invalid'|'running',message:string){super(message);this.name='RewardDataCheckError';}}
const uuid=z.uuid();
const optionalId=(v:unknown)=>typeof v==='string'&&uuid.safeParse(v).success?v:null;
export type RewardDataCheckParams={cycleId?:string|null;businessUnitId?:string|null;companyId?:string|null;filter?:string|null;q?:string|null;page?:number|null};
export function rewardDataCheckFilter(raw:unknown):RewardDataCheckFilter{return(REWARD_DATA_CHECK_FILTERS as readonly string[]).includes(String(raw))?raw as RewardDataCheckFilter:'all';}

async function dataCheckTx(tx:Tx,p:RewardDataCheckParams){
 const page=Math.max(0,Math.min(10000,Math.trunc(Number(p.page??0))||0));
 const q=String(p.q??'').trim().slice(0,100);
 // Board ab2ec873: Group Rewards' datacentre.view row in Access closes the page (a PBP's Data check access is its seat,
 // decided inside app.reward_data_check as before). Same statement, so the page's read count is unchanged.
 // Board 88e26a6f: the year's sync status line rides in the same statement (app.reward_data_sync_status, migration 8270).
 const [row]=await tx.execute<{value:RewardDataCheck|null;sync:RewardDataSyncStatus|null}>(sql`select v.value,case when v.value->>'cycleId' is not null
  then app.reward_data_sync_status((v.value->>'cycleId')::uuid) end as sync from (select case when ${rewardPageRowSql('datacentre.view')} then app.reward_data_check(${optionalId(p.cycleId)}::uuid,${optionalId(p.businessUnitId)}::uuid,${optionalId(p.companyId)}::uuid,
  ${rewardDataCheckFilter(p.filter)},${q||null},${page*REWARD_DATA_CHECK_PAGE_SIZE},${REWARD_DATA_CHECK_PAGE_SIZE}) end as value) v`);
 return row?.value?{...row.value,sync:row.sync??null,page,pageSize:REWARD_DATA_CHECK_PAGE_SIZE}:null;
}
/** The page read. Null without access (no Group Rewards data.check or PBP seat on any annual review). */
export async function rewardCycleDataCheck(ctx:SessionContext,p:RewardDataCheckParams={}){
 return withRewardsTenant(ctx,tx=>dataCheckTx(tx,p));
}

/** Certify the cycle's data check: whole-group Group Rewards, refused while any data blocker is left or when the data
 *  changed since the page was read. Logged in the configuration change log (Activity) with the name and time. */
export async function certifyRewardDataCheck(ctx:SessionContext,raw:{cycleId:string;digest:string}){
 const cycleId=uuid.parse(raw.cycleId),digest=z.string().regex(/^[a-f0-9]{32}$/).parse(raw.digest);
 return withRewardsTenant(ctx,async tx=>{
  await assertRewardWritableTx(tx);
  let certified:boolean;
  try{const [row]=await tx.execute<{certified:boolean}>(sql`select app.reward_data_certify(${cycleId}::uuid,${digest}) as certified`);certified=!!row?.certified;}
  catch(error){
   const text=String((error as {message?:string})?.message??'')+String((error as {cause?:{message?:string}})?.cause?.message??'');
   if(text.includes('reward-data-certify-blockers'))throw new RewardDataCheckError('blockers','Clear every data blocker before certifying.');
   if(text.includes('reward-data-certify-changed'))throw new RewardDataCheckError('changed','The data changed. Reload the Data check before certifying.');
   if(text.includes('reward-data-certify-forbidden')||text.includes('reward-data-certify-not-found'))throw new RewardDataCheckError('forbidden','Only Group Rewards can certify the data check.');
   throw error;
  }
  if(certified){
   const [cycle]=await tx.execute<{name:string;year:number}>(sql`select name,year from reward_cycle where id=${cycleId}::uuid`);
   await recordRewardConfigChangeTx(tx,ctx,{area:'preparation',action:'saved',itemId:cycleId,itemLabel:`Data check certified · ${cycle?.name??''}`,companyIds:[],versionRef:digest.slice(0,12),
    reason:'Data check certified with no data blockers left.',summary:rewardConfigSummary({area:'preparation',itemLabel:`Data check · ${cycle?.name??''}`,
     lines:[{key:'certified',label:'Data check',before:'Not certified',after:'Certified'}],affected:[],highImpact:[]})});
  }
  return{certified};
 });
}

export type RewardCycleRefreshView={job:ReturnType<typeof bulkJobProgress>|null;mode:'preview'|'apply'|null;cycleId:string|null;
 preview:{reviews:number;failed:number;counts:Record<string,number>;people:Record<string,{name:string;employeeCode:string;company:string}[]>}|null};
/** The signed-in Group Rewards user's latest cycle refresh job and, for a completed preview, what it would change
 *  (names only, never pay figures). Two statements: the job and its steps. */
export async function rewardCycleRefreshView(ctx:SessionContext,cycleId:string|null):Promise<RewardCycleRefreshView>{
 return withRewardsTenant(ctx,async tx=>{
  const [job]=await listBulkJobsTx(tx,ctx,REWARD_CYCLE_REFRESH_KIND,1);
  if(!job)return{job:null,mode:null,cycleId:null,preview:null};
  const input=job.input as {cycleId?:string;mode?:'preview'|'apply'}|null;
  const view:RewardCycleRefreshView={job:bulkJobProgress(job),mode:input?.mode??null,cycleId:input?.cycleId??null,preview:null};
  if(job.state!=='completed'||input?.mode!=='preview'||(cycleId&&input.cycleId!==cycleId))return view;
  const steps=await tx.execute<{state:string;result:unknown;company:string|null}>(sql`select s.state,s.result,c.legal_name as company from bulk_job_step s
   left join reward_unit u on u.id=(s.result->>'unitId')::uuid and u.tenant_id=s.tenant_id left join company c on c.id=u.company_id and c.tenant_id=u.tenant_id
   where s.job_id=${job.id}::uuid order by s.seq`);
  const counts:Record<string,number>={},people:Record<string,{name:string;employeeCode:string;company:string}[]>={};
  let reviews=0,failed=0;
  for(const step of steps){
   if(step.state!=='applied'||!isRewardCycleRefreshStepResult(step.result)){if(step.state==='failed')failed++;continue;}
   reviews++;const r=step.result as RewardCycleRefreshStepResult;
   for(const [k,n] of Object.entries(r.counts)){counts[k]=(counts[k]??0)+n;const list=people[k]??=[];for(const x of r.people[k]??[])if(list.length<200)list.push({...x,company:step.company??''});}
  }
  view.preview={reviews,failed,counts,people};
  return view;
 });
}
/** Start a cycle refresh job: 'preview' (nothing changes), or 'apply' of the creator's latest completed preview. */
export async function startRewardCycleRefresh(ctx:SessionContext,raw:{cycleId:string;mode:'preview'|'apply';previewJobId?:string|null}){
 const cycleId=uuid.parse(raw.cycleId),mode=z.enum(['preview','apply']).parse(raw.mode),previewJobId=raw.previewJobId?uuid.parse(raw.previewJobId):undefined;
 if(mode==='apply'&&!previewJobId)throw new RewardDataCheckError('invalid','Preview the refresh before applying it.');
 return withRewardsTenant(ctx,async tx=>{
  await assertRewardWritableTx(tx);await lockAccessConfigurationReadTx(tx,ctx.tenantId);
  try{await rewardCycleRefreshAuthorityTx(tx);}catch{throw new RewardDataCheckError('forbidden','Only Group Rewards can refresh the cycle from Employee Core.');}
  if(mode==='preview'&&!(await rewardCycleRefreshUnitsTx(tx,cycleId)).length)throw new RewardDataCheckError('invalid','Every company in this cycle is already open to its Company CEO. Refresh an open company from its own review.');
  const admitted=await enqueueBulkJobTx(tx,ctx,{kind:REWARD_CYCLE_REFRESH_KIND,input:{cycleId,mode,...(previewJobId?{previewJobId}:{})}});
  return{jobId:admitted.row.id,existing:admitted.existing};
 });
}
export type {RewardDataCertificationState};
/** Where the retired per-review Data check (/rewards/[unitId]/data-check) now lives: the review's cycle and company on
 *  the Data Centre Data check, for a viewer who could open the old page (Group Rewards with data.check, or the PBP). */
export async function rewardDataCheckUnitTarget(ctx:SessionContext,unitId:string){
 const id=uuid.safeParse(unitId);if(!id.success)return null;
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{cycleId:string;companyId:string}>(sql`select u.cycle_id as "cycleId",u.company_id as "companyId" from reward_unit u
   where u.id=${id.data}::uuid and u.tenant_id=app.current_tenant_id() and u.deleted_at is null
    and ((('gr' in (select app.reward_roles(u.id))) and app.reward_capability(u.id,'data.check')) or 'pbp' in (select app.reward_roles(u.id)))
    and app.reward_capability(u.id,'review.view')`);
  return row??null;
 });
}
