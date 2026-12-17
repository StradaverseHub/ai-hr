/**
 * Board 3da1419c, stage 1 — Stop Import, stage timing and full paging on the Individual Transaction Import Log.
 * Real PostgreSQL; fictional employees and amounts only.
 *
 * Pins: a stop asked for mid-import writes no row after the step in flight (imported + failed + not imported = total,
 * and the rows written can still be reverted); a step committing when the stop arrives commits whole; a stop before
 * Confirm, while queued and while the file is being checked writes nothing; only the batch's creator, in the batch's
 * company scope, may stop it, and a finished or ready batch cannot be stopped; a page of a large batch holds exactly the
 * independently computed row numbers at every page size and status filter, whose counts are the stat cells' counts;
 * and the stage times are stamped in order, with a bounded timing record.
 */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {and,eq,sql} from 'drizzle-orm';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {withTenant} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {seedPayComponentCatalog} from '../core/pay-components';
import {listIndividualImportRows,readIndividualImportSummary,requestIndividualImportRevert} from '../core/individual-txn-import';
import {queueIndividualImportConfirmation,readIndividualImportJob,requestIndividualImportCancel,submitIndividualImportJob} from '../core/individual-import-job';
import {runIndividualImportTick,type IndividualImportTickOptions} from '../core/individual-import-worker';
import {INDIVIDUAL_IMPORT_HEADERS} from '../lib/payroll-txn-import-schema';
import {INDIVIDUAL_IMPORT_METRIC_KEYS,INDIVIDUAL_IMPORT_STEP_ROWS} from '../lib/individual-import-job';
import {buildXlsx} from '../lib/spreadsheet';

describe('3da1419c — Stop Import, stage timing and paging of an Individual import',()=>{
 let base:Base,codes:string[]=[];
 const scopeIds=()=>[base.companyId];
 beforeAll(migrateTestDb);
 beforeEach(async()=>{
  await resetDb();base=await seedBase();const a=adminCtx(base);codes=[];
  await seedPayComponentCatalog(a);
  // A typed-amount pay item: no pricing rule, so every row stores exactly the amount the file gives.
  await owner.db.update(schema.payComponent).set({rule:null}).where(and(eq(schema.payComponent.tenantId,base.tenantId),eq(schema.payComponent.code,'BONUS')));
  await owner.db.insert(schema.payrollCycle).values({tenantId:base.tenantId,companyId:base.companyId,name:'Fictional Monthly',code:'IMP',runType:'regular'});
  for(let i=0;i<20;i++){
   const e=await hireEmployee(a,{person:{fullName:`Fictional Person ${i}`,primaryEmail:`stop-${i}-${randomUUID()}@example.invalid`},companyId:base.companyId,departmentId:base.deptA,employmentType:'full_time',hiredOn:'2026-01-01'});
   const [row]=await owner.db.select({code:schema.employment.employeeCode}).from(schema.employment).where(eq(schema.employment.id,e.employmentId));codes.push(row.code!);
  }
 },120_000);
 afterAll(closeAll);

 /** File positions (0-based) whose employee does not exist: refused by the check, never written. */
 const REFUSED=[10,500];
 /** `count` distinct fictional rows; REFUSED positions name an employee the company does not have. */
 const rows=(count:number)=>Array.from({length:count},(_,i)=>{
  const employee=i%codes.length,amount=(Math.floor(i/codes.length)+1)/100+1;
  return [REFUSED.includes(i)?'NOPE-0000':codes[employee],`Fictional Person ${employee}`,'2026-08','IMP','BONUS','2026-08-15','amount','',amount.toFixed(2),`row ${i}`];
 });
 /** The spreadsheet row number of a 0-based file position (row 1 is the heading). */
 const rowNum=(position:number)=>position+2;
 const range=(from:number,to:number)=>Array.from({length:Math.max(0,to-from+1)},(_,k)=>from+k);
 const workbook=async(data:string[][])=>Buffer.from(await buildXlsx([...INDIVIDUAL_IMPORT_HEADERS.monthly],data));
 const tick=(options?:IndividualImportTickOptions)=>runIndividualImportTick(owner.client,async session=>({...session,entitlements:adminCtx(base).entitlements}),{retryDelayMs:1,...options});
 /** One tick writes exactly one slice of INDIVIDUAL_IMPORT_STEP_ROWS rows. */
 const slice=(options?:IndividualImportTickOptions)=>tick({tickMs:600_000,...options});
 const imported=async()=>(await owner.client<{n:number}[]>`select count(*)::int as n from payroll_individual_txn where tenant_id=${base.tenantId} and source='import'`)[0].n;
 const outcomes=async(attemptId:string)=>(await owner.client<{row_num:number;state:string}[]>`select row_num,state from payroll_txn_import_outcome where attempt_id=${attemptId} order by row_num`);
 const jobRow=async(id:string)=>(await owner.client<{created_at:Date;started_at:Date|null;confirmed_at:Date|null;import_started_at:Date|null;cancel_requested_at:Date|null;
  cancel_requested_by:string|null;cancelled_at:Date|null;finished_at:Date|null;metrics:Record<string,number>|null;state:string;error:string|null;attempt_id:string|null}[]>`
  select created_at,started_at,confirmed_at,import_started_at,cancel_requested_at,cancel_requested_by,cancelled_at,finished_at,metrics,state,error,attempt_id
  from payroll_individual_import_job where id=${id}`)[0];
 async function upload(data:string[][],id=randomUUID()){
  await submitIndividualImportJob(adminCtx(base),{id,name:'individual-monthly.xlsx',content:await workbook(data),scopeIds:scopeIds()});
  return id;
 }
 const sqlCode=(statement:ReturnType<typeof sql>,ctx=adminCtx(base))=>withTenant(ctx,tx=>tx.execute(statement)).then(()=>'allowed',(e:{code?:string;cause?:{code?:string}})=>e.code??e.cause?.code??'error');

 it('stops mid-import before the next step: rows written stay and revert, every row is counted once, times are in order',async()=>{
  const a=adminCtx(base);
  const id=await upload(rows(600));
  await tick();
  expect(await readIndividualImportJob(a,id,scopeIds())).toMatchObject({state:'ready',total:600,failed_rows:2});
  expect(await queueIndividualImportConfirmation(a,id,scopeIds())).toBe(true);
  expect((await jobRow(id)).confirmed_at).not.toBeNull();
  await slice();
  const running=(await readIndividualImportJob(a,id,scopeIds()))!;
  expect(running).toMatchObject({state:'importing',processed:INDIVIDUAL_IMPORT_STEP_ROWS});
  const writtenBefore=await imported();
  expect(writtenBefore).toBe(INDIVIDUAL_IMPORT_STEP_ROWS-1);

  expect(await requestIndividualImportCancel(a,id,scopeIds())).toBe('requested');
  expect(await requestIndividualImportCancel(a,id,scopeIds())).toBe('already');
  // The audit trail names who asked, on the batch's import attempt.
  const events=await owner.client<{event_type:string;actor_id:string|null;actor_type:string}[]>`
   select event_type,actor_id,actor_type::text from domain_event where aggregate_id=${running.attempt_id} and event_type='payroll.txn-import.cancelled'`;
  expect(events).toEqual([{event_type:'payroll.txn-import.cancelled',actor_id:base.adminUserId,actor_type:'user'}]);

  await tick({tickMs:600_000});
  const stopped=(await readIndividualImportJob(a,id,scopeIds()))!;
  expect(stopped).toMatchObject({state:'stopped',error:'cancelled'});
  // No row after the step already written; further ticks find nothing to do.
  expect(await imported()).toBe(writtenBefore);
  expect(await tick()).toBe(false);
  expect(await imported()).toBe(writtenBefore);
  const recorded=await outcomes(stopped.attempt_id!);
  expect(recorded.map(row=>row.row_num)).toEqual(range(rowNum(0),rowNum(INDIVIDUAL_IMPORT_STEP_ROWS-1)));

  // Imported + failed + not imported = total, as the batch page's cells and the row filter count them.
  const summary=await readIndividualImportSummary(a,stopped.attempt_id!,scopeIds());
  expect(summary).toMatchObject({state:'stopped',total:600,written:writtenBefore,invalid:2,notImported:600-INDIVIDUAL_IMPORT_STEP_ROWS-1});
  const failed=summary.total-summary.written-summary.notImported!;
  expect(failed).toBe(REFUSED.length);
  const page=await listIndividualImportRows(a,stopped.attempt_id!,scopeIds(),0);
  expect(page.counts).toEqual({all:600,imported:summary.written,failed,notImported:summary.notImported});
  expect(page.counts!.imported+page.counts!.failed+page.counts!.notImported).toBe(600);
  expect(summary.events.map(event=>event.type)).toEqual(expect.arrayContaining(['cancelled','stopped']));
  expect(summary.events.find(event=>event.type==='stopped')?.reason).toBe('cancelled');

  // Stage times, stamped in order, and the bounded timing record.
  const times=await jobRow(id);
  const order=[times.created_at,times.started_at,times.confirmed_at,times.import_started_at,times.cancel_requested_at,times.cancelled_at,times.finished_at];
  expect(order.every(Boolean)).toBe(true);
  const ms=(value:Date|string|null)=>new Date(value!).getTime();
  for(let i=1;i<order.length;i++)expect(ms(order[i]),`stage ${i}`).toBeGreaterThanOrEqual(ms(order[i-1]));
  expect(times.cancel_requested_by).toBe(base.adminUserId);
  expect(Object.keys(times.metrics!).every(key=>(INDIVIDUAL_IMPORT_METRIC_KEYS as readonly string[]).includes(key))).toBe(true);
  expect(times.metrics).toMatchObject({validateMs:expect.any(Number),ticks:1,writes:expect.any(Number)});
  expect(times.metrics!.writes).toBeGreaterThan(0);
  // The record is bounded by the database too.
  expect(await sqlCode(sql`select 1`)).toBe('allowed');
  await expect(owner.client`update payroll_individual_import_job set metrics=${JSON.stringify({x:'y'.repeat(3000)})}::text::jsonb where id=${id}`).rejects.toThrow();

  // A cancelled batch is a stopped batch: its written rows revert.
  expect(await requestIndividualImportRevert(a,{id:stopped.attempt_id!,scopeIds:scopeIds(),confirmProcessed:false})).toEqual({state:'reverting',queued:true});
  for(let i=0;i<50&&(await jobRow(id)).state!=='reverted';i++)await tick();
  expect((await jobRow(id)).state).toBe('reverted');
  expect(await imported()).toBe(0);
 },300_000);

 it('lets the write transaction in flight when Stop arrives commit whole, then writes nothing more',async()=>{
  const a=adminCtx(base);
  const id=await upload(rows(600));
  await tick();await queueIndividualImportConfirmation(a,id,scopeIds());
  const {attempt_id:attemptId}=(await readIndividualImportJob(a,id,scopeIds()))!;
  const writes:number[]=[];
  let work:Promise<boolean>|null=null;
  // Hold the attempt's row lock: the worker's first write transaction (past its stop check) waits on it.
  await owner.client.begin(async tx=>{
   await tx`select id from payroll_txn_import_attempt where id=${attemptId} for update`;
   work=tick({tickMs:600_000,timings:writes});
   // Wait until the worker is blocked in its write transaction's own attempt read (readStep's `for update of a`).
   let waiting=0;
   for(let i=0;i<400&&!waiting;i++){
    waiting=(await owner.client<{n:number}[]>`select count(*)::int as n from pg_stat_activity where wait_event_type='Lock' and datname=current_database()
     and pid<>pg_backend_pid() and query ilike '%from payroll_txn_import_attempt a%for update of a%'`)[0].n;
    if(!waiting)await new Promise(resolve=>setTimeout(resolve,10));
   }
   expect(waiting).toBeGreaterThan(0);
   expect(await requestIndividualImportCancel(a,id,scopeIds())).toBe('requested');
  });
  await work;
  const stopped=(await readIndividualImportJob(a,id,scopeIds()))!;
  expect(stopped).toMatchObject({state:'stopped',error:'cancelled'});
  // The transaction already in flight either committed whole (its rows and their outcomes) or, had its lock wait pushed
  // it past the 1 s ceiling, rolled back whole; either way no transaction started after the stop.
  const recorded=await outcomes(attemptId!);
  const first=Math.min(32,INDIVIDUAL_IMPORT_STEP_ROWS);
  console.log('[3da1419c in-flight stop]',JSON.stringify({committedTransactions:writes.length,rows:recorded.length}));
  expect(writes.length).toBeLessThanOrEqual(1);
  expect(recorded.map(row=>row.row_num)).toEqual(writes.length?range(rowNum(0),rowNum(first-1)):[]);
  const written=recorded.filter(row=>row.state==='imported').length;
  expect(written).toBe(writes.length?first-1:0);
  expect(await imported()).toBe(written);
  expect(await tick()).toBe(false);
  expect(await imported()).toBe(written);
 },300_000);

 it('stops before Confirm, while queued and while the file is checked without writing; a ready or finished batch cannot be stopped',async()=>{
  const a=adminCtx(base);
  // Uploaded, not yet checked.
  const pending=await upload(rows(30));
  expect(await requestIndividualImportCancel(a,pending,scopeIds())).toBe('requested');
  await tick();
  expect(await jobRow(pending)).toMatchObject({state:'stopped',error:'cancelled',attempt_id:null});
  expect((await jobRow(pending)).cancelled_at).not.toBeNull();

  // Being checked: the check finishes, its attempt is stopped, nothing is written.
  const checking=await upload(rows(31));
  await tick({beforeValidate:async()=>{expect(await requestIndividualImportCancel(a,checking,scopeIds())).toBe('requested');}});
  const checked=await jobRow(checking);
  expect(checked).toMatchObject({state:'stopped',error:'cancelled'});
  expect(checked.attempt_id).not.toBeNull();
  expect(checked.metrics).toMatchObject({validateMs:expect.any(Number)});
  expect(await readIndividualImportSummary(a,checked.attempt_id!,scopeIds())).toMatchObject({state:'stopped',written:0,total:31,invalid:1,notImported:30});

  // Ready to confirm: not running, so nothing to stop (the user simply does not confirm).
  const ready=await upload(rows(32));
  await tick();
  expect((await jobRow(ready)).state).toBe('ready');
  await expect(requestIndividualImportCancel(a,ready,scopeIds())).rejects.toThrow('cancelUnavailable');
  // Confirmed and queued, not started: stopped before any write; the import never starts.
  expect(await queueIndividualImportConfirmation(a,ready,scopeIds())).toBe(true);
  expect(await requestIndividualImportCancel(a,ready,scopeIds())).toBe('requested');
  await tick();
  const queued=await jobRow(ready);
  expect(queued).toMatchObject({state:'stopped',error:'cancelled',import_started_at:null});
  expect(queued.confirmed_at).not.toBeNull();
  expect((await readIndividualImportSummary(a,queued.attempt_id!,scopeIds())).state).toBe('stopped');
  expect(await imported()).toBe(0);
  // A finished batch: the request is refused, nothing changes.
  await expect(requestIndividualImportCancel(a,ready,scopeIds())).rejects.toThrow('cancelUnavailable');
  expect(await tick()).toBe(false);
 },300_000);

 it('refuses a stop by anyone but the creator, or outside the batch\'s company scope',async()=>{
  const a=adminCtx(base);
  const id=await upload(rows(30));
  const otherAdmin={...a,userId:await createAppUser(base.tenantId,null,'hr_admin')};
  await expect(requestIndividualImportCancel(otherAdmin,id,scopeIds())).rejects.toThrow('importAccessDenied');
  // The database refuses it too, whatever the caller checked.
  expect(await sqlCode(sql`select app.payroll_individual_import_request_cancel(${id}::uuid)`,otherAdmin)).toBe('42501');
  // The creator, in a scope that does not hold the batch's company.
  const [elsewhere]=await owner.db.insert(schema.company).values({tenantId:base.tenantId,legalName:'Fictional Elsewhere Sdn Bhd'}).returning({id:schema.company.id});
  await expect(requestIndividualImportCancel(a,id,[elsewhere.id])).rejects.toThrow('importAccessDenied');
  await expect(requestIndividualImportCancel({...a,agent:true} as never,id,scopeIds())).rejects.toThrow('importAccessDenied');
  // The application cannot write the request columns itself: row security admits no update of a queued batch, and in
  // the one update it admits (its creator's Confirm of a ready batch) the database refuses any of the new columns.
  expect(await withTenant(a,tx=>tx.execute(sql`update payroll_individual_import_job set cancel_requested_at=now() where id=${id}::uuid returning id`))).toHaveLength(0);
  expect(await jobRow(id)).toMatchObject({cancel_requested_at:null,cancel_requested_by:null,state:'pending'});
  await tick();
  expect((await jobRow(id)).state).toBe('ready');
  for(const forged of [sql`cancel_requested_at=now()`,sql`cancel_requested_by=${base.adminUserId}::uuid`,sql`confirmed_at=now()-interval '1 day'`,
   sql`import_started_at=now()`,sql`cancelled_at=now()`,sql`metrics='{}'::jsonb`])
   expect(await sqlCode(sql`update payroll_individual_import_job set state='confirmed',${forged} where id=${id}::uuid`)).toBe('42501');
  expect(await jobRow(id)).toMatchObject({state:'ready',confirmed_at:null,cancel_requested_at:null,cancel_requested_by:null,metrics:null});
  // Confirm itself still works, and the database stamps its time.
  expect(await queueIndividualImportConfirmation(a,id,scopeIds())).toBe(true);
  expect((await jobRow(id)).confirmed_at).not.toBeNull();
 },300_000);

 it('pages a large stopped batch by row number at every size and filter, with counts equal to the batch\'s',async()=>{
  const a=adminCtx(base);
  const id=await upload(rows(600));
  await tick();await queueIndividualImportConfirmation(a,id,scopeIds());
  await slice();
  await requestIndividualImportCancel(a,id,scopeIds());
  await tick();
  const {attempt_id:attemptId}=(await jobRow(id));
  const list=(page:number,options:Parameters<typeof listIndividualImportRows>[4])=>listIndividualImportRows(a,attemptId!,scopeIds(),page,options);
  // Independently: every position, which ones were refused, and which the import reached.
  const positions=range(0,599),reached=INDIVIDUAL_IMPORT_STEP_ROWS;
  const expected={
   all:positions.map(rowNum),
   imported:positions.filter(p=>p<reached&&!REFUSED.includes(p)).map(rowNum),
   failed:positions.filter(p=>REFUSED.includes(p)).map(rowNum),
   not_imported:positions.filter(p=>p>=reached&&!REFUSED.includes(p)).map(rowNum),
  } as const;
  for(const size of [25,50,100,200])for(const filter of ['all','imported','failed','not_imported'] as const){
   const want=expected[filter],pages=Math.max(1,Math.ceil(want.length/size));
   for(const page of [0,Math.floor(pages/2),pages-1]){
    const got=await list(page,{size,filter});
    expect(got,`${filter} size ${size} page ${page}`).toMatchObject({total:want.length,page,pages,size,filter});
    expect(got.rows.map(row=>row.rowNum),`${filter} size ${size} page ${page}`).toEqual(want.slice(page*size,page*size+size));
   }
  }
  // Outcomes per group; a page past the end opens the last page; an unknown size is the default 100.
  expect((await list(0,{filter:'imported'})).rows.every(row=>row.outcome==='imported')).toBe(true);
  expect((await list(0,{filter:'failed'})).rows.map(row=>row.outcome)).toEqual(['invalid','invalid']);
  expect((await list(0,{filter:'not_imported'})).rows.every(row=>row.outcome==='pending')).toBe(true);
  expect(await list(999,{size:25,filter:'not_imported'})).toMatchObject({page:Math.ceil(expected.not_imported.length/25)-1});
  expect((await list(0,{size:7})).rows).toHaveLength(100);
  // The filter counts are the batch's stat cells.
  const summary=await readIndividualImportSummary(a,attemptId!,scopeIds());
  const counts=(await list(0,{})).counts!;
  expect(counts).toEqual({all:600,imported:expected.imported.length,failed:expected.failed.length,notImported:expected.not_imported.length});
  expect([summary.written,summary.total-summary.written-summary.notImported!,summary.notImported]).toEqual([counts.imported,counts.failed,counts.notImported]);
  // A checked, unconfirmed file has no outcome groups: the filter is ignored and every row is listed.
  const preview=await upload(rows(40));
  await tick();
  const previewAttempt=(await jobRow(preview)).attempt_id!;
  const unfiltered=await listIndividualImportRows(a,previewAttempt,scopeIds(),1,{size:25,filter:'failed'});
  expect(unfiltered).toMatchObject({counts:null,filter:'all',total:40,page:1,pages:2});
  expect(unfiltered.rows.map(row=>row.rowNum)).toEqual(range(rowNum(25),rowNum(39)));
 },300_000);
});
