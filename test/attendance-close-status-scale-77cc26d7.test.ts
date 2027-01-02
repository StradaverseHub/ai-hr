/** Board 77cc26d7, step 2 — the closing status of 10,000 employees: the four numbers below the filters of Attendance Payroll Results, and the
 * filter on a status.
 *
 * Nearly 10,000 employees with attendance on the 31 days of May 2026. Half of the month is closed for everybody: 150,000 closed dates. Each has
 * two things that would wait: a request for overtime on an open date, and a missing clock out on a date that was closed with a remark, which no
 * longer waits. So every item has to be compared with the closed dates, and the answer is known by hand.
 *
 * With more than 10,000 employees the numbers and the filter are not given; the page says so, and the list itself opens as usual. The times are
 * printed as ATTENDANCE_CLOSE_STATUS. All names are invented. */
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {afterAll,beforeAll,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import {parseKeysetPageQuery} from '../lib/pagination';
import {attendancePayCloseCounts,attendancePayListIds,attendancePayListPage} from '../packs/attendance/service';
import {closeAll,entitledCtx,migrateTestDb,owner} from './harness';
import {attendancePayScale} from './helpers/attendance-pay-scale-fixture';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {explainStatements,observeStatements} from './helpers/statement-observer';
import {copies,madeId} from './helpers/table-copies';

const EMPLOYEES=9_990;
const hrDay=createPinnedHrDay();
beforeAll(migrateTestDb);afterAll(async()=>{hrDay.release();await closeAll();});

it('the closing status of 10,000 employees with half a month closed, and the sentence for more than that',async()=>{
 hrDay.pin();const {f,modelId,buildMs}=await attendancePayScale({employees:EMPLOYEES,unsent:0,history:0,day:hrDay.day});
 const ctx:SessionContext={...await entitledCtx(f.b),grants:[{role:'hr_admin',companyId:null}]} as SessionContext,filter={companyIds:[f.b.companyId],payMonth:'2026-05'};
 const copied=`from employment e where e.employee_code like 'SCALE%'`;
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  await tx.unsafe(`insert into attendance_close(tenant_id,employment_id,attendance_date,company_id,state,revision,job_id,closed_by,closed_at)
   select e.tenant_id,e.id,'2026-05-01'::date+d,e.company_id,'closed',1,'${crypto.randomUUID()}'::uuid,'${f.ctx.userId}'::uuid,now() from employment e cross join generate_series(0,14) d where e.employee_code like 'SCALE%'`);
  await tx.unsafe(`insert into attendance_correction(tenant_id,employment_id,attendance_date,requested_ot_minutes,reason,status) select e.tenant_id,e.id,'2026-05-21'::date,60,'Fictional overtime','pending' ${copied}`);
  await tx.unsafe(`update attendance a set check_out_at=null where a.attendance_date='2026-05-03' and a.employment_id in (select e.id ${copied})`);
 });
 for(const table of ['attendance_close','attendance_correction','attendance'])await owner.client.unsafe('analyze '+table);

 const report:Record<string,unknown>={employees:EMPLOYEES,closedDates:EMPLOYEES*15,waitingItems:EMPLOYEES*2,buildMs};
 const page=(limit:number,more:Partial<Parameters<typeof attendancePayListPage>[1]>={})=>attendancePayListPage(ctx,{...filter,page:parseKeysetPageQuery({size:String(limit)}),...more});
 /** The middle of three, after one warm read. */
 const timed=async<T,>(name:string,work:()=>Promise<T>)=>{
  await work();const seen=[];for(let round=0;round<3;round++)seen.push(await observeStatements(work));
  const middle=seen.sort((a,b)=>a.ms-b.ms)[1];report[name]={ms:Math.round(middle.ms),statements:middle.statements.length};return middle;
 };
 // The two model employees of the fixture have open dates and nothing that waits.
 const counted=await timed('the four numbers',()=>attendancePayCloseCounts(ctx,filter));expect(counted.result).toEqual({counts:{open:2,pending:EMPLOYEES,closed:0,unlocked:0}});
 const pending=await timed('page of 50, Pending Closing',()=>page(50,{status:'pending'})),first=pending.result.rows[0];
 expect(pending.result.rows).toHaveLength(50);expect(first.close[0]).toMatchObject({status:'pending',days:31,closed:15,unlocked:0,waiting:1,overtimeRequests:1,otherRequests:0,offline:0,missingClock:0});
 const open=await timed('page of 50, Open',()=>page(50,{status:'open'}));expect(open.result.rows).toHaveLength(2);expect(open.result.rows.map(row=>row.employmentId)).toContain(modelId);
 const plain=await timed('page of 200',()=>page(200));expect(plain.result.rows).toHaveLength(200);
 report.slowest=(await explainStatements(counted.statements,3)).sort((a,b)=>(b.executionMs??0)-(a.executionMs??0)).slice(0,4).map(row=>({sql:row.sql.replace(/\s+/g,' ').slice(0,120),ms:row.executionMs,planningMs:row.planningMs,hotspots:row.hotspots,...(row.error?{error:row.error}:{})}));
 console.log('ATTENDANCE_CLOSE_STATUS '+JSON.stringify(report));
 if(process.env.AIHR_FOCUSED_EVIDENCE_DIR)writeFileSync(join(process.env.AIHR_FOCUSED_EVIDENCE_DIR,'77cc26d7-attendance-close-status.json'),JSON.stringify(report,null,2));

 // One more employee than is answered for: no number, never a wrong one, and the list as usual.
 const more='generate_series(1,20) n',employment=madeId('more','n'),person=madeId('moreperson','n');
 await copies('person',`t.id=(select person_id from employment where id='${modelId}'::uuid)`,more,{id:person,full_name:`'Fictional more '||lpad(n::text,5,'0')`,primary_email:`'more'||n||'@fixture.invalid'`});
 await copies('employment',`t.id='${modelId}'::uuid`,more,{id:employment,person_id:person,employee_code:`'MORE'||lpad(n::text,5,'0')`});
 await copies('assignment',`t.employment_id='${modelId}'::uuid`,more,{id:madeId('moreassignment','n'),employment_id:employment});
 expect(await attendancePayCloseCounts(ctx,filter)).toEqual({unknown:'many'});
 const unknown=await page(50,{status:'pending'});expect(unknown).toMatchObject({rows:[],unknown:'status_many'});expect(unknown.departments).not.toEqual([]);
 const usual=await page(50);expect(usual.unknown).toBeUndefined();expect(usual.rows).toHaveLength(50);expect(usual.rows.every(row=>row.close.length===1&&row.close[0]!==null)).toBe(true);expect(usual.hasNext).toBe(true);
 // A name makes the question small enough again.
 expect(await attendancePayCloseCounts(ctx,{...filter,q:'Fictional more'})).toEqual({counts:{open:20,pending:0,closed:0,unlocked:0}});
 expect(await attendancePayListIds(ctx,{...filter,q:'Fictional more'})).toHaveLength(20);
 // More than one close takes from a narrowed list.
 expect(await attendancePayListIds(ctx,{...filter,q:'Fictional scale'})).toBeNull();

 const atMost=(name:string,limit:number)=>expect((report[name] as {ms:number}).ms,`${name}, in ms`).toBeLessThanOrEqual(limit);
 atMost('the four numbers',2_000);atMost('page of 50, Pending Closing',4_000);atMost('page of 200',3_000);
},900_000);
