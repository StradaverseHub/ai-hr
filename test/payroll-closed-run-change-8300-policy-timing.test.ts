/** ADR 0181 access-rule timing evidence for migration 8300 (db/migrations/8300_payroll_closed_run_change.sql, board
 * 02e2e6f6 part 1): the three row-security policies of the new table app.payroll_closed_run_change, timed with explain
 * (analyze, buffers) on the fictional 71-company / 1,000-employment group fixture (buildScaleFixture,
 * test/helpers/ai-centre-scale-fixture.ts), with one CLOSED native run per company.
 *
 * OLD RULE TEXT: none. 8300 creates a new table with new policies and changes no existing table, policy or function, so
 * the new text is timed alone and held to absolute bounds.
 *
 * The rules: read where the run is visible (`EXISTS (payroll_batch b WHERE b.id = batch_id ...)` under the reader's own
 * row security); insert only for a CLOSED native run the saver administers payroll for; consume (stamp consumed_at) only
 * an unconsumed row of a run the caller administers payroll for. app.can_admin_payroll_for is a LANGUAGE sql function,
 * not a definer. Each statement is the product's own text, captured with observeStatements, run in the application role
 * under the persona's own identity statement, in a transaction that is rolled back:
 *  - the closed-run record (core/payroll.ts recordClosedRunChangesTx, via markBatchesNeedRecalcTx for 50 employments on
 *    their companies' closed runs): one INSERT ... SELECT;
 *  - the Unlock screen's pending count (unlockClosedBatchPreview): one read of one run's unconsumed rows;
 *  - Unlock's consume (consumeClosedRunChangesTx): one UPDATE ... RETURNING of one run's unconsumed rows.
 * For every plan it asserts the rows are the authorised ones (non-vacuous), no node over payroll_closed_run_change or
 * payroll_batch loops more often than there are stored rows, and execution, planning and shared buffers stay within
 * PLAN_LIMITS. Every plan is printed as one `POLICY_TIMING_8300 {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import postgres from 'postgres';
import {eq,inArray} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {client,withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {consumeClosedRunChangesTx,markBatchesNeedRecalcTx,unlockClosedBatchPreview} from '../core/payroll';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {isIdentityStatement,observeStatements,type Captured} from './helpers/statement-observer';

/** Ceilings per statement kind (ms on the CI runner, EXPLAIN ANALYZE overhead included; shared buffers of the whole
 * statement). Set generously for the first CI measurement; lowered to the measured values with room for runner variance. */
const PLAN_LIMITS={
 record:{executionMs:300,planningMs:400,buffers:6000},
 // read and consume lowered after CI run 47393364794 (read: at most 1.4 ms, 8.5 ms planning, 139 buffers; consume: at
 // most 10.3 ms, 33.7 ms planning, 584 buffers). record keeps its first ceiling until a run measures it.
 read:{executionMs:50,planningMs:100,buffers:600},
 consume:{executionMs:100,planningMs:150,buffers:2000},
} as const;
type Kind=keyof typeof PLAN_LIMITS;
// A month the scale fixture (test/helpers/ai-centre-scale-fixture.ts, 2026-01..2026-10) does not already hold.
const PERIOD='2025-03';

let b:Base,fixture:ScaleFixture,group:SessionContext,single:SessionContext,companyId:string;
let staff:{id:string;companyId:string}[]=[];
const runOf=new Map<string,string>();

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'payroll','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:2000});
 group=fixture.personas.group;single=fixture.personas.single;companyId=fixture.singleCompanyId;
 staff=await owner.db.select({id:schema.employment.id,companyId:schema.employment.companyId}).from(schema.employment)
  .where(eq(schema.employment.tenantId,b.tenantId)).orderBy(schema.employment.id);
 // One closed native run per company (as the storage owner: the rule text is what is timed, not how the run closed).
 for(const id of fixture.companyIds){
  const [period]=await owner.db.insert(schema.payPeriod).values({tenantId:b.tenantId,companyId:id,period:PERIOD,status:'closed'}).returning({id:schema.payPeriod.id});
  const [run]=await owner.db.insert(schema.payrollBatch).values({tenantId:b.tenantId,companyId:id,payPeriodId:period.id,payPeriod:PERIOD,runSeq:1,runType:'regular',
   batchDate:`${PERIOD}-25`,status:'closed'}).returning({id:schema.payrollBatch.id});
  runOf.set(id,run.id);
 }
 await owner.client.unsafe('analyze app.payroll_closed_run_change, public.payroll_batch, public.employment');
},300_000);
afterAll(closeAll);

type PlanNode={'Node Type':string;'Relation Name'?:string;'Index Name'?:string;'Subplan Name'?:string;
 'Actual Rows'?:number;'Actual Loops'?:number;'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number;Filter?:string;Plans?:PlanNode[]};
type Explained={plan:PlanNode;executionMs:number;planningMs:number;profile:{role:string;bypass:boolean;rowSecurity:string;jit:string}};
const nodes=(n:PlanNode):PlanNode[]=>[n,...(n.Plans??[]).flatMap(nodes)];
const ROLLBACK=new Error('rolled back on purpose');

/** One unconsumed row per employment on its company's closed run (as the storage owner). VACUUM, not only ANALYZE: the
 * delete leaves the previous rows' dead versions and the insert leaves unset hint bits, so without it the measured
 * consume read 552, 1,365 or 2,233 buffers on the same candidate (gates 47532842108, 47529800828, 47536169592),
 * depending on whether background cleanup had run. The ceilings are unchanged. */
async function seedChanges(){
 await owner.client.unsafe('delete from app.payroll_closed_run_change');
 await owner.db.insert(schema.payrollClosedRunChange).values(staff.map(e=>({tenantId:b.tenantId,batchId:runOf.get(e.companyId)!,employmentId:e.id,source:'compensation'})));
 await owner.client.unsafe('vacuum (analyze) app.payroll_closed_run_change');
}
const MAX_ATTEMPTS=5;
/** Blocks this transaction has fetched so far from each pg_catalog relation (pg_class, which the probe reads itself, left out). */
const CATALOG_BLOCKS=`select c.oid::regclass::text as rel,pg_stat_get_xact_blocks_fetched(c.oid)::int as blocks from pg_class c
 where c.relnamespace in ('pg_catalog'::regnamespace,'pg_toast'::regnamespace) and c.relname not like 'pg_class%' and pg_stat_get_xact_blocks_fetched(c.oid)>0`;
/** A warm-up, then the measured run, in ONE transaction and so on one server connection; each run is rolled back to its own
 * savepoint. The driver gives every new transaction the next idle connection, so a warm-up in a transaction of its own warmed
 * another session: gate 52192680750 measured the consume at 2,995 buffers for one administrator and 572 for the other with the
 * same plan, rows and loops. A run during which the session filled a cache from pg_catalog is measured again, at most
 * MAX_ATTEMPTS times in all (the rule of test/helpers/voided-policy-timing.ts); a run that fetches the same catalog blocks as
 * the one before is the statement's steady work and is kept; if every run was disturbed the least disturbed one is kept. No run
 * is chosen or repeated because of its own count or time, every run is printed, and the ceilings are unchanged. */
async function explainWarm(identity:Captured,statement:Captured):Promise<Explained>{
 let out:Explained|undefined;
 await client.begin(async tx=>{
  await tx.unsafe(identity.sql,identity.params as never[]);
  const profile=await profileOf(tx);
  const catalogBlocks=async()=>new Map((await tx.unsafe(CATALOG_BLOCKS) as unknown as {rel:string;blocks:number}[]).map(r=>[r.rel,r.blocks]));
  const once=async():Promise<Explained>=>{
   let measured:Explained|undefined;
   await tx.savepoint(async nested=>{measured=await explainOn(nested,statement,profile);throw ROLLBACK;}).catch(error=>{if(error!==ROLLBACK)throw error;});
   return measured!;
  };
  await once();
  const attempts:{explained:Explained;catalog:string;total:number}[]=[];
  for(let kept=false;!kept&&attempts.length<MAX_ATTEMPTS;){
   const before=await catalogBlocks();
   const explained=await once();
   const read=[...await catalogBlocks()].map(([rel,blocks])=>[rel,blocks-(before.get(rel)??0)] as const).filter(([,blocks])=>blocks>0).sort(([x],[y])=>x<y?-1:1);
   attempts.push({explained,catalog:JSON.stringify(read),total:read.reduce((n,[,blocks])=>n+blocks,0)});
   kept=read.length===0||attempts.at(-2)?.catalog===attempts.at(-1)!.catalog;
   if(kept)out=explained;
  }
  out??=attempts.reduce((best,a)=>a.total<best.total?a:best).explained;
  console.log('POLICY_TIMING_8300_ATTEMPTS '+JSON.stringify(attempts.map(a=>({buffers:buffersOf(a.explained),executionMs:a.explained.executionMs,catalogBlocks:a.total,...(a.explained===out?{kept:true}:{})}))));
  throw ROLLBACK;
 }).catch(error=>{if(error!==ROLLBACK)throw error;});
 return out!;
}
type Session={unsafe:(sql:string,params?:never[])=>PromiseLike<unknown>};
const buffersOf=(e:Explained)=>(e.plan['Shared Hit Blocks']??0)+(e.plan['Shared Read Blocks']??0);
async function profileOf(tx:Session):Promise<Explained['profile']>{
 return (await tx.unsafe(`select current_user as role,(select rolbypassrls from pg_roles where rolname=current_user) as bypass,
   current_setting('row_security') as "rowSecurity",current_setting('jit') as jit`) as Explained['profile'][])[0];
}
async function explainOn(tx:Session,statement:Captured,profile:Explained['profile']):Promise<Explained>{
 const rows=await tx.unsafe(`explain (analyze, buffers, format json) ${statement.sql}`,statement.params as never[]) as Record<string,unknown>[];
 const plan=rows[0]['QUERY PLAN'] as [{Plan:PlanNode;'Execution Time':number;'Planning Time':number}];
 return {plan:plan[0].Plan,executionMs:plan[0]['Execution Time'],planningMs:plan[0]['Planning Time'],profile};
}
async function explainRolledBack(identity:Captured,statement:Captured):Promise<Explained>{
 let out:Explained|undefined;
 await client.begin(async tx=>{
  await tx.unsafe(identity.sql,identity.params as never[]);
  out=await explainOn(tx,statement,await profileOf(tx));
  throw ROLLBACK;
 }).catch(error=>{if(error!==ROLLBACK)throw error;});
 return out!;
}
function statementOf(observed:{statements:Captured[]},match:RegExp):{identity:Captured;statement:Captured}{
 const index=observed.statements.findIndex(s=>match.test(s.sql));
 expect(index,`a statement matching ${match}`).toBeGreaterThan(0);
 const identity=[...observed.statements.slice(0,index)].reverse().find(s=>isIdentityStatement(s.sql));
 expect(identity,'its identity statement').toBeTruthy();
 return {identity:identity!,statement:observed.statements[index]};
}
function expectBounded(kind:Kind,label:string,explained:Explained,stored:number){
 expect(explained.profile,`${label} runs as the application role under row security`).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on',jit:'off'});
 const all=nodes(explained.plan);
 const policyNodes=all.filter(n=>n['Relation Name']==='payroll_closed_run_change'||n['Relation Name']==='payroll_batch');
 const maxLoops=Math.max(0,...policyNodes.map(n=>n['Actual Loops']??0));
 const buffers=buffersOf(explained);
 console.log('POLICY_TIMING_8300 '+JSON.stringify({kind,label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,buffers,maxPolicyNodeLoops:maxLoops,stored,
  nodes:all.map(n=>({node:n['Node Type'],relation:n['Relation Name']??n['Index Name']??null,subplan:n['Subplan Name']??null,rows:n['Actual Rows']??0,loops:n['Actual Loops']??0,filter:n.Filter?n.Filter.slice(0,200):null}))}));
 expect(policyNodes.length,`${label}: the plan reads payroll_closed_run_change or payroll_batch`).toBeGreaterThan(0);
 expect(maxLoops,`${label}: a node over payroll_closed_run_change / payroll_batch loops at most once per stored row`).toBeLessThanOrEqual(Math.max(stored,1));
 expect(explained.executionMs,`${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].executionMs);
 expect(explained.planningMs,`${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].planningMs);
 expect(buffers,`${label}: shared buffers`).toBeLessThanOrEqual(PLAN_LIMITS[kind].buffers);
}

describe('8300 payroll_closed_run_change rules at group scale (71 companies, 1,000 employments)',()=>{
 it('records a closed run\'s changes with one bounded INSERT ... SELECT, and refuses a run the saver does not administer',async()=>{
  expect(staff.length).toBeGreaterThanOrEqual(1000);
  await owner.client.unsafe('delete from app.payroll_closed_run_change');
  const picked=staff.slice(0,50);
  const targets=[...new Set(picked.map(e=>e.companyId))].map(id=>({batchId:runOf.get(id)!,employmentIds:picked.filter(e=>e.companyId===id).map(e=>e.id),category:'compensation' as const}));
  expect(targets.length,'fixture: the 50 employments span several closed runs').toBeGreaterThan(1);
  const observed=await observeStatements(()=>withTenant(group,tx=>markBatchesNeedRecalcTx(tx,group,targets)));
  // Non-vacuous: every one of them is remembered once, and no closed run was written.
  const stored=await owner.db.select().from(schema.payrollClosedRunChange);
  expect(stored.map(r=>r.employmentId).sort()).toEqual(picked.map(e=>e.id).sort());
  expect(stored.every(r=>r.source==='compensation'&&r.consumedAt===null)).toBe(true);
  // The closed runs this test made (the scale fixture's own processed runs are not part of it).
  const runs=await owner.db.select({status:schema.payrollBatch.status,at:schema.payrollBatch.needsRecalcAt}).from(schema.payrollBatch).where(inArray(schema.payrollBatch.id,[...runOf.values()]));
  expect(runs).toHaveLength(runOf.size);
  expect(runs.every(r=>r.status==='closed'&&r.at===null)).toBe(true);
  const {identity,statement}=statementOf(observed,/insert into "app"\."payroll_closed_run_change"/i);
  await owner.client.unsafe('delete from app.payroll_closed_run_change');
  const recorded=await explainRolledBack(identity,statement);
  expect(recorded.plan['Actual Rows']??0).toBe(0);
  expectBounded('record','record | group administrator, 50 employments',recorded,picked.length);
  // A company-scoped administrator naming another company's closed run records nothing (the insert rule's own filter).
  const foreign=staff.find(e=>e.companyId!==companyId)!;
  await withTenant(single,tx=>markBatchesNeedRecalcTx(tx,single,[{batchId:runOf.get(foreign.companyId)!,employmentIds:[foreign.id]},{batchId:runOf.get(companyId)!,employmentIds:staff.filter(e=>e.companyId===companyId).slice(0,1).map(e=>e.id)}]));
  expect((await owner.db.select().from(schema.payrollClosedRunChange)).map(r=>r.batchId)).toEqual([runOf.get(companyId)]);
  await expect(withTenant(single,tx=>tx.insert(schema.payrollClosedRunChange).values({tenantId:b.tenantId,batchId:runOf.get(foreign.companyId)!,employmentId:foreign.id,source:'compensation'})))
   .rejects.toSatisfy((e:unknown)=>/row-level security/i.test(`${String(e)} ${String((e as {cause?:unknown})?.cause??'')}`));
 },300_000);

 it('the Unlock screen\'s pending count and Unlock\'s consume are bounded for a group and a company-scoped administrator',async()=>{
  await owner.client.unsafe('delete from app.payroll_closed_run_change');
  const own=runOf.get(companyId)!,ownStaff=staff.filter(e=>e.companyId===companyId).length;
  for(const [label,ctx] of [['group administrator',group],['company-scoped administrator',single]] as [string,SessionContext][]){
   await owner.client.unsafe('delete from app.payroll_closed_run_change');
   const read=await observeStatements(()=>unlockClosedBatchPreview(ctx,own));
   const counted=statementOf(read,/from "app"\."payroll_closed_run_change"/i);
   const consumed=await observeStatements(()=>withTenant(ctx,tx=>consumeClosedRunChangesTx(tx,ctx,own,randomUUID())));
   expect(consumed.result.employmentIds,label).toEqual([]);
   const update=statementOf(consumed,/update "app"\."payroll_closed_run_change"/i);
   await seedChanges();
   expect((await unlockClosedBatchPreview(ctx,own))?.reprocessRequired,label).toBe(ownStaff);
   expectBounded('read',`read | ${label}`,await explainWarm(counted.identity,counted.statement),staff.length);
   const explained=await explainWarm(update.identity,update.statement);
   const all=async(tx:Session)=>new Map((await tx.unsafe("select c.oid::regclass::text as rel,pg_stat_get_xact_blocks_fetched(c.oid)::int as blocks from pg_class c where pg_stat_get_xact_blocks_fetched(c.oid)>0") as {rel:string;blocks:number}[]).map(r=>[r.rel,r.blocks]));
   const old=async(arm:string,between?:()=>Promise<unknown>)=>{
    for(const phase of ['warm','measured']){
     if(phase==='measured'&&between)await between();
     await client.begin(async tx=>{
      await tx.unsafe(update.identity.sql,update.identity.params as never[]);
      const profile=await profileOf(tx),before=await all(tx),e=await explainOn(tx,update.statement,profile),after=await all(tx);
      const read=[...after].map(([rel,n])=>[rel,n-(before.get(rel)??0)] as const).filter(([,n])=>n>0).sort((x,y)=>y[1]-x[1]);
      console.log('DIAG2 '+JSON.stringify({label,arm,phase,buffers:buffersOf(e),ms:e.executionMs,top:read.slice(0,9)}));
      throw ROLLBACK;
     }).catch(error=>{if(error!==ROLLBACK)throw error;});
    }
   };
   const TABLES='app.payroll_closed_run_change,public.payroll_batch,public.employment,public.company,public.app_user,public.pay_period';
   for(let round=0;round<3;round++){
    await seedChanges();await old('plain '+round);
    const holder=postgres(process.env.TEST_MIGRATION_DATABASE_URL!,{max:1,onnotice:()=>{}});
    try{await holder.begin('isolation level repeatable read',async tx=>{await tx`select count(*) from company`;await seedChanges();await old('snapshot held during cleanup '+round);});}
    finally{await holder.end();}
    await seedChanges();await old('one table analysed before measuring '+round,()=>owner.client.unsafe('analyze app.payroll_closed_run_change'));
    await old('all tables analysed before measuring '+round,()=>owner.client.unsafe('analyze '+TABLES));
    await old('catalogue change before measuring '+round,()=>owner.client.unsafe("alter table app.payroll_closed_run_change set (fillfactor=100)"));
    await old('function changed before measuring '+round,()=>owner.client.unsafe('alter function app.current_tenant_id() cost 100'));
    await old('caches dropped before measuring '+round,()=>client.unsafe('discard plans'));
   }
   await seedChanges();
   expect(explained.plan['Actual Rows'],label).toBe(ownStaff);
   expectBounded('consume',`consume | ${label}`,explained,staff.length);
  }
  // Non-vacuous refusal: a company-scoped administrator consumes nothing on another company's run.
  await seedChanges();
  const foreign=fixture.companyIds.find(id=>id!==companyId&&staff.some(e=>e.companyId===id))!;
  const none=await withTenant(single,tx=>consumeClosedRunChangesTx(tx,single,runOf.get(foreign)!,randomUUID()));
  expect(none.employmentIds).toEqual([]);
  const left=await owner.db.select().from(schema.payrollClosedRunChange);
  expect(left.every(r=>r.consumedAt===null)).toBe(true);
 },300_000);
});
