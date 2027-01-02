/** Board 274894d1 — asks once for the check of the employees whose public holidays an earlier build left under "HR decides", although no
 * version of a rule says anything about their date. They need no decision: the minute runner settles them, and the list then says "Not
 * required". It is for after the new build AND its job runner are active: a runner of the build before it would answer with the old rule
 * and use the request up.
 *
 *   cd /opt/ai-hr && /opt/node20/bin/node --env-file=.env.production --import tsx scripts/recheck-replacement-holidays-before-start.ts           # counts only
 *   …the same with --apply at the end, to queue them
 *
 * It writes queue rows and nothing else, in one statement for each organisation. The answer about a case is the planner's own
 * (core/holiday-replacement-plan.ts), so what rightly waits for HR is never queued, and a second run finds nobody: an employee who still
 * waits for the runner is left alone, and a settled case is no longer undecided. It prints counts: no names and no ids. */
import {sql} from 'drizzle-orm';
import {createDb,withTenant,type SessionContext,type Tx} from '../db/client';
import {resolveEntitlementsTx} from '../core/entitlements';
import {openReplacementPlannerTx} from '../core/holiday-replacement-plan';
import {replacementResultOf} from '../core/replacement-holiday-cases';
import {loadSweepScope} from '../core/sweep-scope';
import {ALWAYS_ON_FROM,addHolidayDays} from '../lib/holiday-replacement';
import {publicErrorMessage} from '../lib/public-error';

/** What an earlier build stored when the schedule or the company of the time was not known. */
const UNKNOWN=['unknown_schedule','historical_schedule_policy_unknown','company_coverage_unknown'];
const LAST_DAY=addHolidayDays(ALWAYS_ON_FROM,-1);
const list=(values:readonly string[])=>`{${values.join(',')}}`;
export type RecheckCounts={
 apply:boolean;organisations:number;/** Organisations that could not be read or queued. */failed:number;
 /** Cases before the start that wait for HR because the schedule or the company is not known. */undecided:number;
 /** Those of them that need no decision, and the employees they belong to. */settling:number;employees:number;
 /** Of these employees: already waiting for the runner, and queued by this run. */waiting:number;queued:number;
};
/** One organisation, as its administrator of every company reads it: the minute runner works with the same rights. */
async function recheckTx(tx:Tx,apply:boolean):Promise<Pick<RecheckCounts,'undecided'|'settling'|'employees'|'waiting'|'queued'>>{
 const open=[...await tx.execute<{id:string;employment_id:string;source_date:string}>(sql`
  select r.id,r.employment_id,r.source_date::text as source_date from replacement_holiday r
  where r.id=any(array(select c.id from app.replacement_holiday_cases(null,null,'hr',null,${LAST_DAY}::date,null,false,null) c))
   and r.reason=any(${list(UNKNOWN)}::text[]) and r.replacement_date is null and not r.manual`)];
 const none={undecided:open.length,settling:0,employees:0,waiting:0,queued:0};if(!open.length)return none;
 const ids=new Set(open.map(row=>row.id)),from=open.map(row=>row.source_date).reduce((a,b)=>a<b?a:b);
 const planner=await openReplacementPlannerTx(tx,{employmentIds:open.map(row=>row.employment_id),sourceWindow:{from,to:LAST_DAY}});
 // The check would write another answer, HR has nothing to do with it, and no version of a rule is behind it.
 const settling=[...(await planner.plan()).values()].flatMap(plan=>plan.outcomes.filter(({old,changed,values})=>!!old&&ids.has(old.id)&&changed&&values.policyId===null&&replacementResultOf(values)==='none').map(()=>plan.employmentId));
 const employees=[...new Set(settling)];if(!employees.length)return none;
 const waits=sql`(q.requested_at<=now() or q.claimed_at is not null or q.last_error is not null)`;
 const [{waiting}]=await tx.execute<{waiting:number}>(sql`select count(*)::int as waiting from replacement_holiday_queue q where q.employment_id=any(${list(employees)}::uuid[]) and ${waits}`);
 const queued=apply?await tx.execute(sql`
  insert into replacement_holiday_queue as q (tenant_id,employment_id)
  select e.tenant_id,e.id from employment e where e.id=any(${list(employees)}::uuid[]) and e.tenant_id=app.current_tenant_id()
  on conflict (tenant_id,employment_id) do update set requested_at=now(),generation=q.generation+1 where not ${waits}
  returning q.employment_id`):[];
 return {undecided:open.length,settling:settling.length,employees:employees.length,waiting,queued:queued.length};
}
export async function recheckReplacementHolidaysBeforeStart(owner:ReturnType<typeof createDb>,{apply}:{apply:boolean}):Promise<RecheckCounts>{
 const counts:RecheckCounts={apply,organisations:0,failed:0,undecided:0,settling:0,employees:0,waiting:0,queued:0};
 for(const {id:tenantId} of (await loadSweepScope(owner.db)).run){
  counts.organisations++;
  try{
   const ctx:SessionContext={tenantId,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}],entitlements:await owner.db.transaction(tx=>resolveEntitlementsTx(tx,tenantId))};
   const own=await withTenant(ctx,tx=>recheckTx(tx,apply),apply?undefined:{readOnlySnapshot:true});
   for(const key of ['undecided','settling','employees','waiting','queued'] as const)counts[key]+=own[key];
  }catch(error){counts.failed++;console.error('One organisation failed:',publicErrorMessage(error));}
 }
 return counts;
}
async function main(){
 const url=process.env.MIGRATION_DATABASE_URL;if(!url)throw new Error('MIGRATION_DATABASE_URL is required.');
 const owner=createDb(url,{max:2});
 try{
  const counts=await recheckReplacementHolidaysBeforeStart(owner,{apply:process.argv.includes('--apply')});
  console.log(JSON.stringify(counts));if(!counts.apply)console.log('Counts only: nothing was written. Add --apply to queue these employees.');
  await owner.client.end();process.exit(counts.failed?1:0);
 }catch(error){console.error(publicErrorMessage(error));await owner.client.end();process.exit(1);}
}
if(process.argv[1]?.endsWith('recheck-replacement-holidays-before-start.ts'))void main();
