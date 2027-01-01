/** Existing minute runner invokes this exported pass; no second scheduler or read-side write. */
import {and,asc,desc,eq,inArray,isNotNull,isNull,lt,lte,or,sql} from 'drizzle-orm';
import {createDb,withTenant,type SessionContext} from '../db/client';
import {employment,replacementHolidayQueue} from '../db/schema';
import {resolveEntitlementsTx} from '../core/entitlements';
import {loadSweepScope} from '../core/sweep-scope';
import {checkReplacementHolidaysTx,nextReplacementCheck,reconcileReplacementHolidaysTx} from '../core/holiday-replacements';
import {recordJobRun} from '../core/job-run';
import {publicErrorMessage} from '../lib/public-error';
/** True when the employment is voided or no longer exists. Read on the owner connection, which sees voided rows. */
async function employmentEnded(owner:ReturnType<typeof createDb>,tenantId:string,employmentId:string){
 const [row]=await owner.db.select({voidedAt:employment.voidedAt}).from(employment).where(and(eq(employment.id,employmentId),eq(employment.tenantId,tenantId)));
 return !row||row.voidedAt!==null;
}
/** How long one pass may work. The runner starts a pass every minute and this stage is its last, so nothing waits for it: neither the
 *  provisioning of this pass nor that of the next one. */
export const REPLACEMENT_SWEEP_BUDGET_MS=25_000;
/** Employees taken by one claim. A claim reads the whole queue of the tenant, so one claim serves several employees. */
const CLAIM=25;
/** The day an employee is looked at again, as the moment it begins in Kuala Lumpur. */
const startOfDay=(date:string)=>`${date}T00:00:00+08:00`;
type Claim={employmentId:string;generation:number};
/** Everybody of a claim in one plan, which reads and locks nothing (274894d1, revision 2). Those whose records agree are marked in one
 *  statement and need nothing else; the answer is who still has to be taken one by one: a change to write, or an employee this check
 *  cannot see. A row somebody is changing is passed over: the change queues the employee again. */
async function checkTogether(ctx:SessionContext,claims:readonly Claim[]):Promise<{rest:Claim[];checked:number;review:number}>{
 if(claims.length<2)return {rest:[...claims],checked:0,review:0};
 return withTenant(ctx,async tx=>{
  const settled=await checkReplacementHolidaysTx(tx,claims.map(claim=>claim.employmentId)),rest=claims.filter(claim=>!settled.has(claim.employmentId)),done=claims.filter(claim=>settled.has(claim.employmentId));
  if(!done.length)return {rest,checked:0,review:0};
  const marked=await tx.execute<{employment_id:string}>(sql`with answer as materialized (
    select v.* from jsonb_to_recordset(${JSON.stringify(done.map(claim=>{const own=settled.get(claim.employmentId)!;return {employment_id:claim.employmentId,generation:claim.generation,next:startOfDay(own.next),conflicts:own.conflicts};}))}::jsonb) v(employment_id uuid,generation bigint,next timestamptz,conflicts jsonb)
   ),mine as materialized (
    select q.employment_id from replacement_holiday_queue q join answer a on a.employment_id=q.employment_id and a.generation=q.generation order by q.employment_id for update of q skip locked
   )
   update replacement_holiday_queue q set requested_at=a.next,claimed_at=null,claimed_generation=null,last_error=null,calendar_conflicts=a.conflicts,reconciled_at=now(),individual=false
   from answer a join mine m on m.employment_id=a.employment_id where q.employment_id=a.employment_id returning q.employment_id`);
  return {rest,checked:marked.length,review:marked.reduce((sum,row)=>sum+settled.get(row.employment_id)!.review,0)};
 });
}
/** One pass over the queue: every tenant in turn, one claim at a time, until nobody waits or the time is up. Changes of one employee go
 *  before those that queued everybody, so a roster change does not wait behind the first check of a new rule. */
export async function sweepReplacementHolidayQueue(owner:ReturnType<typeof createDb>,options:{limitPerTenant?:number;budgetMs?:number;clock?:()=>number}={}){
 const startedAt=Date.now(),clock=options.clock??Date.now,deadline=clock()+(options.budgetMs??REPLACEMENT_SWEEP_BUDGET_MS),scope=await loadSweepScope(owner.db),limit=options.limitPerTenant===undefined?Infinity:Math.max(1,Math.trunc(options.limitPerTenant));
 let processed=0,changed=0,review=0,failed=0,dropped=0;const failedTenants=new Set<string>();
 const waiting:{tenantId:string;left:number;ctx:SessionContext|null}[]=scope.run.map(tenant=>({tenantId:tenant.id,left:limit,ctx:null}));
 while(waiting.length&&clock()<deadline){
  const tenant=waiting.shift()!;
  try{
   const ctx:SessionContext=tenant.ctx??={tenantId:tenant.tenantId,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}],entitlements:await owner.db.transaction(tx=>resolveEntitlementsTx(tx,tenant.tenantId))};
   // A short committed claim avoids queue->employment lock inversion with input writers.
   const claims=await withTenant(ctx,async tx=>{
    const rows=await tx.select({employmentId:replacementHolidayQueue.employmentId,generation:replacementHolidayQueue.generation}).from(replacementHolidayQueue).where(and(lte(replacementHolidayQueue.requestedAt,new Date()),or(isNull(replacementHolidayQueue.claimedAt),lt(replacementHolidayQueue.claimedAt,new Date(Date.now()-10*60_000))))).orderBy(desc(replacementHolidayQueue.individual),asc(replacementHolidayQueue.requestedAt),asc(replacementHolidayQueue.employmentId)).limit(Math.min(CLAIM,tenant.left)).for('update',{skipLocked:true});
    if(rows.length)await tx.update(replacementHolidayQueue).set({claimedAt:new Date(),claimedGeneration:sql`${replacementHolidayQueue.generation}`}).where(inArray(replacementHolidayQueue.employmentId,rows.map(row=>row.employmentId)));
    return rows;
   });
   // A plan for all of them that fails says nothing about any one: each is then taken by itself, and only its own failure is recorded.
   const {rest,checked,review:waitingForHr}=await checkTogether(ctx,claims).catch(error=>{console.error('Replacement holiday check of a claim failed:',publicErrorMessage(error));return {rest:claims as Claim[],checked:0,review:0};});
   processed+=checked;review+=waitingForHr;
   for(const [index,claim] of rest.entries()){
    if(clock()>=deadline){
     // Taken and not reached: they are first in line again in the next pass.
     await withTenant(ctx,tx=>tx.update(replacementHolidayQueue).set({claimedAt:null,claimedGeneration:null}).where(and(inArray(replacementHolidayQueue.employmentId,rest.slice(index).map(row=>row.employmentId)),isNotNull(replacementHolidayQueue.claimedAt))));
     break;
    }
    try{
     const result=await withTenant(ctx,async tx=>{
      const result=await reconcileReplacementHolidaysTx(tx,ctx,claim.employmentId);
      await tx.update(replacementHolidayQueue).set({requestedAt:new Date(startOfDay(nextReplacementCheck(result.plan,result.calendarConflicts))),claimedAt:null,claimedGeneration:null,lastError:null,calendarConflicts:result.calendarConflicts,reconciledAt:new Date(),individual:false}).where(and(eq(replacementHolidayQueue.employmentId,claim.employmentId),eq(replacementHolidayQueue.generation,claim.generation)));
      return result;
     });processed++;changed+=result.changed;review+=result.review;
    }catch(error){
     // A voided employment is final and hidden from every reconciler (employment_rls); a deleted one took its row
     // with it (ON DELETE CASCADE). Either way the row is finished work, not a failure. A live employment this pass
     // cannot see still fails loudly below.
     if(await employmentEnded(owner,tenant.tenantId,claim.employmentId)){
      await owner.db.delete(replacementHolidayQueue).where(and(eq(replacementHolidayQueue.tenantId,tenant.tenantId),eq(replacementHolidayQueue.employmentId,claim.employmentId)));
      dropped++;continue;
     }
     failed++;failedTenants.add(tenant.tenantId);
     await withTenant(ctx,tx=>tx.update(replacementHolidayQueue).set({requestedAt:new Date(Date.now()+15*60_000),claimedAt:null,claimedGeneration:null,lastError:publicErrorMessage(error)}).where(and(eq(replacementHolidayQueue.employmentId,claim.employmentId),eq(replacementHolidayQueue.generation,claim.generation))));
    }
   }
   tenant.left-=claims.length;
   if(claims.length&&tenant.left>0)waiting.push(tenant);
  }catch(error){
   // One tenant's entitlement/claim/error-record failure must not prevent other tenants from running.
   failed++;failedTenants.add(tenant.tenantId);console.error('Replacement holiday tenant pass failed:',publicErrorMessage(error));
  }
 }
 await recordJobRun(owner.db,{jobKey:'replacement-holidays.reconcile',startedAt,tenantsProcessed:scope.run.length,tenantsFailed:failedTenants.size,tenantsSkipped:scope.skipped.length,result:{processed,changed,review,failed,dropped}});
 return {processed,changed,review,failed,dropped,skipped:scope.skipped.length};
}
async function main(){
 try{process.loadEnvFile('.env.production');}catch{try{process.loadEnvFile('.env.local');}catch{/* supplied by runner */}}
 if(!process.env.MIGRATION_DATABASE_URL)throw new Error('MIGRATION_DATABASE_URL is required.');
 const owner=createDb(process.env.MIGRATION_DATABASE_URL,{max:2});
 try{const result=await sweepReplacementHolidayQueue(owner);console.log(JSON.stringify(result));await owner.client.end();process.exit(result.failed?1:0);}catch(error){console.error(error);await owner.client.end();process.exit(1);}
}
if(process.argv[1]?.endsWith('replacement-holiday-sweep.ts'))void main();
