/** Stage 1 of a shorter connection-timeout limit (docs/adr/2026-12-20-bulk-job-timeout-recording.md): the bulk-job
 * kernel records connection timeouts in a row and second background requests on the job's metrics, and ends no job
 * sooner than before. Real PostgreSQL, real worker ticks; the connection cases use a real pool of two, the size the
 * installed worker has, with a 300 ms wait. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import {createDb,withTenant,type SessionContext} from '../db/client';
import {DatabaseAdmissionError} from '../db/admission';
import {withBackgroundDatabaseWork} from '../db/workload';
import {enqueueBulkJobTx} from '../core/bulk-job';
import {runBulkJobTick,type BulkJobHandler} from '../core/bulk-job-worker';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

const url=new URL(process.env.TEST_DATABASE_URL!);url.searchParams.set('application_name','timeout-recording-'+randomUUID());
const two=createDb(url.toString(),{max:2,admissionWaitMs:300});
const KIND='timeout_recording_fixture';
const timeout=()=>new DatabaseAdmissionError('queue-timeout'),full=()=>new DatabaseAdmissionError('queue-full');
const locked=()=>Object.assign(new Error('fixture lock timeout'),{code:'55P03'});
const deferred=()=>{let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r;});return{promise,resolve};};

let b:Base,ctx:SessionContext;
beforeAll(migrateTestDb);
beforeEach(async()=>{
 await resetDb();b=await seedBase();ctx=adminCtx(b);
 await owner.client`insert into bulk_job_kind(kind,scope_kind,exclusive,input_shape,finalize_owner) values(${KIND},null,'creator','{"values":"array"}'::jsonb,false)
  on conflict(kind) do update set input_shape=excluded.input_shape`;
});
afterAll(async()=>{await two.client.end();await closeAll();});

/** A two-step job whose phases call `at` first: it may throw or use connections. */
function handler(at:(phase:'prepare'|'step'|'finalize')=>void|Promise<void>,extra:Partial<BulkJobHandler>={}):BulkJobHandler{
 return{kind:KIND,mode:'per-step',chunkBudgetMs:1,maxStepsPerChunk:1,
  async prepare(){await at('prepare');return{steps:[1,2].map(n=>({kind:'item',rowNum:n,payload:{}}))};},
  async applyStepTx(){await at('step');return{counters:{written:1}};},
  async finalize(){await at('finalize');return{result:{done:true}};},...extra};
}
/** Refusals to throw, one per call, in one phase; then the phase works. */
function refusals(phase:'prepare'|'step'|'finalize',errors:(()=>Error)[]){
 const left=[...errors];
 return(p:string)=>{const next=p===phase?left.shift():undefined;if(next)throw next();};
}
const admit=async()=>(await withTenant(ctx,tx=>enqueueBulkJobTx(tx,ctx,{kind:KIND,input:{values:[]},source:{name:'fixture.csv',content:Buffer.from('a')}}))).row.id;
type Row={state:string;error:string|null;transient_retries:number;metrics:Record<string,number>;counters:Record<string,number>};
const read=async(id:string)=>(await owner.client<Row[]>`select state,error,transient_retries,metrics,counters from bulk_job where id=${id}::uuid`)[0];
/** One worker unit, without waiting for the retry pause (the pause itself is not under test). */
async function tick(id:string,h:BulkJobHandler){
 await owner.client`update bulk_job set not_before=null where id=${id}::uuid`;
 await runBulkJobTick(owner.client,{handlers:[h]});return read(id);
}
async function finish(id:string,h:BulkJobHandler,max=60){
 for(let i=0;i<max;i++){const row=await tick(id,h);if(['completed','failed','cancelled'].includes(row.state))return row;}
 throw new Error('the fixture job did not finish');
}

describe('connection timeouts in a row',()=>{
 it.each(['prepare','step','finalize'] as const)('counts them in %s and lets the job finish after more than 20',async phase=>{
  const id=await admit(),h=handler(refusals(phase,Array.from({length:25},()=>timeout)));
  const row=await finish(id,h);
  expect(row).toMatchObject({state:'completed',error:null,transient_retries:0,counters:{written:2}});
  expect(row.metrics).toMatchObject({connectionTimeoutLongest:25,connectionTimeoutStreak:25,connectionTimeoutAt:25});
 });
 it('starts again at 1 after progress, and keeps the longest',async()=>{
  // Three timeouts in prepare, whose commit is progress; then one in the first step.
  let prepares=0,steps=0;
  const id=await admit(),h=handler(p=>{if(p==='prepare'&&prepares++<3)throw timeout();if(p==='step'&&steps++<1)throw timeout();});
  const row=await finish(id,h);
  expect(row.state).toBe('completed');
  expect(row.metrics).toMatchObject({connectionTimeoutLongest:3,connectionTimeoutStreak:1,connectionTimeoutAt:1});
 });
 it.each([{name:'a lock refusal',other:locked},{name:'a full queue',other:full}])('starts again at 1 after $name, without resetting the shared count',async({other})=>{
  const id=await admit(),h=handler(refusals('prepare',[timeout,timeout,other,timeout]));
  await tick(id,h);expect((await tick(id,h)).metrics).toMatchObject({connectionTimeoutStreak:2,connectionTimeoutAt:2});
  const after=await tick(id,h);
  expect(after.transient_retries).toBe(3);expect(after.metrics).not.toHaveProperty('connectionTimeoutStreak');
  expect(after.metrics).not.toHaveProperty('connectionTimeoutAt');expect(after.metrics.connectionTimeoutLongest).toBe(2);
  const next=await tick(id,h);
  expect(next.transient_retries).toBe(4);
  expect(next.metrics).toMatchObject({connectionTimeoutLongest:2,connectionTimeoutStreak:1,connectionTimeoutAt:4});
 });
 it('records nothing for a job that never timed out',async()=>{
  const row=await finish(await admit(),handler(refusals('step',[locked])));
  expect(row.state).toBe('completed');
  expect(Object.keys(row.metrics).filter(k=>/^(connection|second)/.test(k))).toEqual([]);
 });
 it('still ends a job at 600 with the same message, not before',async()=>{
  const id=await admit(),h=handler(p=>{if(p==='prepare')throw timeout();});
  await tick(id,h);
  await owner.client`update bulk_job set transient_retries=598,metrics=metrics||'{"connectionTimeoutStreak":598,"connectionTimeoutAt":598}'::jsonb where id=${id}::uuid`;
  expect(await tick(id,h)).toMatchObject({state:'preparing',transient_retries:599,metrics:{connectionTimeoutLongest:599}});
  const row=await tick(id,h);
  expect(row).toMatchObject({state:'failed',error:'The job stopped: other work kept the system busy for too long. Try again later.'});
  expect(row.metrics.connectionTimeoutLongest).toBe(600);
 });
 it('still skips a stuck row at the kind\'s own step limit',async()=>{
  const row=await finish(await admit(),handler(p=>{if(p==='step')throw timeout();},{transientStepLimit:3}));
  expect(row).toMatchObject({state:'completed',counters:{failed:2}});
  expect(row.metrics.connectionTimeoutLongest).toBe(3);
 });
});

describe('a second background connection, on a pool of two',()=>{
 const use=<T,>(work:()=>Promise<T>)=>two.withTenant(ctx,async tx=>{await tx.execute(sql`select 1`);return work();});
 it('records a request made while the unit holds the only one, and its timeout',async()=>{
  let calls=0;
  const id=await admit(),h=handler(async p=>{if(p==='prepare'&&calls++<2)await use(()=>use(async()=>undefined));});
  const first=await tick(id,h);
  expect(first).toMatchObject({state:'preparing',transient_retries:1});
  expect(first.metrics).toMatchObject({connectionTimeoutStreak:1,secondConnectionRequests:1,secondConnectionTimeouts:1});
  const row=await finish(id,h);
  expect(row.state).toBe('completed');
  expect(row.metrics).toMatchObject({connectionTimeoutLongest:2,secondConnectionRequests:2,secondConnectionTimeouts:2});
 });
 it('does not count a unit that gives its connection back before it asks again',async()=>{
  const row=await finish(await admit(),handler(async p=>{
   if(p!=='prepare')return;
   await use(async()=>undefined);await two.withPoolWork(b.tenantId,()=>two.client`select 1`);
   await use(async()=>undefined);
  }));
  expect(row.state).toBe('completed');
  expect(row.metrics).not.toHaveProperty('secondConnectionRequests');expect(row.metrics).not.toHaveProperty('connectionTimeoutLongest');
 });
 it('lets a shared read fall back to its own connection, as agent runs do: never a timeout',async()=>{
  let savepoints=0;
  const row=await finish(await admit(),handler(async p=>{
   if(p!=='prepare')return;
   // A savepoint cannot join the shared snapshot, so this owner runs again in a transaction of its own. The shared
   // connection is being given back while that transaction asks for one, so the request may be counted as a lead.
   await two.withSharedReadSnapshot(ctx,()=>two.withTenant(ctx,tx=>tx.transaction(async nested=>{savepoints++;await nested.execute(sql`select 1`);})));
  }));
  expect(savepoints).toBe(1);expect(row.state).toBe('completed');
  expect(row.metrics).not.toHaveProperty('secondConnectionTimeouts');expect(row.metrics).not.toHaveProperty('connectionTimeoutLongest');
 });
 it('lets a parallel part of the unit wait and succeed: a request, no timeout',async()=>{
  const row=await finish(await admit(),handler(async p=>{
   if(p!=='prepare')return;
   const entered=deferred();
   const first=use(async()=>{entered.resolve();await new Promise(r=>setTimeout(r,60));});
   await entered.promise;await Promise.all([first,use(async()=>undefined)]);
  }));
  expect(row).toMatchObject({state:'completed',metrics:{secondConnectionRequests:1}});
  expect(row.metrics).not.toHaveProperty('secondConnectionTimeouts');expect(row.metrics).not.toHaveProperty('connectionTimeoutLongest');
 });
 it('lets a job finish on a busy worker, recording timeouts but no second request',async()=>{
  const entered=deferred(),release=deferred();
  const holder=withBackgroundDatabaseWork(()=>two.withTenant(ctx,async()=>{entered.resolve();await release.promise;}));
  await entered.promise;
  try{
   const id=await admit(),h=handler(async p=>{if(p==='prepare')await use(async()=>undefined);});
   await tick(id,h);const waiting=await tick(id,h);
   expect(waiting).toMatchObject({state:'preparing',metrics:{connectionTimeoutStreak:2}});
   release.resolve();await holder;
   const row=await finish(id,h);
   expect(row).toMatchObject({state:'completed',metrics:{connectionTimeoutLongest:2}});
   expect(row.metrics).not.toHaveProperty('secondConnectionRequests');
  }finally{release.resolve();await holder;}
 });
});
