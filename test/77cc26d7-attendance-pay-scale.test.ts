/** Board 77cc26d7 — Attendance Payroll Results for a company of 5,000 employees with attendance on every one of the 31 days of May
 * 2026: the page, its filters, the warning of Payroll Process, one employee and the whole file.
 *
 * The company is the one of test/helpers/attendance-pay-scale-fixture.ts: 1,000 of the 5,000 have overtime that was not sent, on 3,000 dates, and
 * there are 150,000 earlier overtime dates, all sent.
 *
 * It proves that a page costs the same statements for 50 and for 200 employees, that no read takes an exclusive lock, that the question who
 * has overtime that was not sent is answered for all of them, and prints the times as ATTENDANCE_PAY_SCALE. All names are invented.
 *
 * The first 200 employees of the list have overtime that nobody sent. A date that was sent also has a settlement to read, so a page of 200 whose
 * overtime was all sent is measured as well: it is the more expensive one. Each time is given with its two parts: `databaseMs`, while the
 * program waited for the database, and `typescriptMs`, while it worked itself. */
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {performance} from 'node:perf_hooks';
import {finished} from 'node:stream/promises';
import {afterAll,beforeAll,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import {attendancePayWorkbook} from '../core/attendance-pay-export';
import {attendancePayTotals} from '../lib/attendance-pay-results';
import {parseKeysetPageQuery} from '../lib/pagination';
import {attendancePayCloseCounts,attendancePayEmployee,attendancePayListPage,attendancePayUnsentCompanies} from '../packs/attendance/service';
import {closeAll,entitledCtx,migrateTestDb} from './harness';
import {OVERTIME,attendancePayScale} from './helpers/attendance-pay-scale-fixture';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {explainStatements,observeStatements,type Captured} from './helpers/statement-observer';

const EMPLOYEES=5_000,UNSENT=1_000,HISTORY=30;
const hrDay=createPinnedHrDay();
beforeAll(migrateTestDb);afterAll(async()=>{hrDay.release();await closeAll();});

const settled=(statements:readonly Captured[])=>statements.map(one=>one.sql).filter(text=>/pg_(try_)?advisory(_xact)?_lock\s*\(|for update|lock table/i.test(text));

it('5,000 employees and 31 days: fixed statements, no exclusive lock, and the times of the page, the warning and the file',async()=>{
 hrDay.pin();const {f,buildMs}=await attendancePayScale({employees:EMPLOYEES,unsent:UNSENT,history:HISTORY,day:hrDay.day});

 const report:Record<string,unknown>={employees:EMPLOYEES,attendanceRows:EMPLOYEES*30,overtimeDays:EMPLOYEES*3,earlierOvertimeDays:EMPLOYEES*HISTORY,buildMs};
 const ctx:SessionContext={...await entitledCtx(f.b),grants:[{role:'hr_admin',companyId:null}]} as SessionContext,companyIds=[f.b.companyId],filter={companyIds,payMonth:'2026-05'};
 const page=(limit:number,more:Partial<Parameters<typeof attendancePayListPage>[1]>={})=>attendancePayListPage(ctx,{...filter,payMonths:['2026-06','2026-05','2026-04'],page:parseKeysetPageQuery({size:String(limit)}),...more});
 /** The middle of three, after one warm read. */
 const timed=async<T,>(name:string,work:()=>Promise<T>)=>{
  await work();const seen=[];
  // The reads of a page follow each other, so while the event loop is idle the program waits for the database.
  for(let round=0;round<3;round++){const before=performance.eventLoopUtilization(),one=await observeStatements(work);seen.push({...one,waited:performance.eventLoopUtilization(before).idle});}
  seen.sort((a,b)=>a.ms-b.ms);const middle=seen[1];expect(settled(middle.statements),`${name} takes no exclusive lock`).toEqual([]);
  report[name]={ms:Math.round(middle.ms),databaseMs:Math.round(middle.waited),typescriptMs:Math.round(middle.ms-middle.waited),statements:middle.statements.length,transactions:middle.transactions};return middle;
 };
 const small=await timed('page of 50',()=>page(50)),large=await timed('page of 200',()=>page(200));
 const mine=(rows:typeof small.result.rows)=>rows.filter(row=>row.name.startsWith('Fictional scale'));
 // The page that follows the last employee with unsent overtime: 200 employees, and 600 dates that were sent.
 const [lastUnsent]=(await page(50,{q:'scale 01000'})).rows,sent=await timed('page of 200, overtime sent',()=>page(200,{page:parseKeysetPageQuery({size:'200',after:lastUnsent.employmentId})}));
 expect([lastUnsent.name,sent.result.rows[0].name,sent.result.rows.at(-1)!.name,sent.result.rows.length]).toEqual(['Fictional scale 01000','Fictional scale 01001','Fictional scale 01200',200]);
 expect(small.result.rows).toHaveLength(50);expect(large.result.rows).toHaveLength(200);expect(small.result.total.count).toBeGreaterThanOrEqual(1_000);
 for(const [rows,unsentDays] of [[mine(small.result.rows),3],[mine(large.result.rows),3],[mine(sent.result.rows),0]] as const)for(const row of rows){
  expect(row.results).toHaveLength(1);const totals=attendancePayTotals(row.results[0]);
  expect(totals).toMatchObject({unsentDays,overtime:{numerator:'360',denominator:'1'},overtimeDays:3,lateIn:60,earlyOut:90,deducted:150,absentDays:1,absentDeducted:1});
  expect(row.results[0].refusals).toEqual([]);
 }
 // The statements of a page do not grow with the employees on it.
 expect(large.statements.length).toBe(small.statements.length);
 const named=await timed('page of 50, name',()=>page(50,{q:'scale 04999'}));expect(named.result.rows.map(row=>row.name)).toEqual(['Fictional scale 04999']);
 // The closing status of everybody: the numbers below the filters, which the page reads after it has opened, and the filter itself.
 const counted=await timed('closing status, all employees',()=>attendancePayCloseCounts(ctx,filter));expect(counted.result).toEqual({counts:{open:expect.any(Number),pending:expect.any(Number),closed:0,unlocked:0}});
 if('counts' in counted.result)expect(counted.result.counts.open).toBeGreaterThanOrEqual(EMPLOYEES);
 const open=await timed('page of 50, Open',()=>page(50,{status:'open'}));expect(open.result.unknown).toBeUndefined();expect(open.result.rows).toHaveLength(50);
 expect((await page(50,{status:'closed'})).rows).toEqual([]);
 // Who has overtime that nobody sent is asked about every overtime date of two months. Since migration 11230 the row rule of the overtime
 // records is asked once for a statement and not again for each date, so the answer comes in the time a screen waits: all 1,000 employees
 // and their 3,000 dates.
 const unsent=await timed('page of 50, overtime not sent',()=>page(50,{unsentOnly:true}));expect(unsent.result.unknown).toBeUndefined();expect(unsent.result.rows).toHaveLength(50);expect(unsent.result.total).toEqual({count:UNSENT,capped:false});
 const warning=await timed('warning',()=>attendancePayUnsentCompanies(ctx,{companyIds,payMonth:'2026-05'}));expect(warning.result).toEqual([expect.objectContaining({companyId:f.b.companyId,employees:UNSENT,days:UNSENT*OVERTIME.length})]);
 const few=await timed('page of 50, overtime not sent, name',()=>page(50,{unsentOnly:true,q:'scale 0099'}));expect(few.result.unknown).toBeUndefined();
 expect(few.result.rows.map(row=>[row.name,attendancePayTotals(row.results[0]).unsentDays])).toEqual(Array.from({length:10},(_,at)=>[`Fictional scale 0099${at}`,3]));
 expect((await page(50,{unsentOnly:true,q:'scale 04999'})).rows).toEqual([]);
 const one=await timed('one employee',()=>attendancePayEmployee(ctx,{employmentId:named.result.rows[0].employmentId,companyIds,payMonth:'2026-05'}));expect(one.result?.results[0].lines).toHaveLength(10);

 const started=performance.now(),file=await attendancePayWorkbook(ctx,filter,'en');let bytes=0;file.stream.on('data',(part:Buffer)=>{bytes+=part.length;});await finished(file.stream);
 const {rows}=await file.done;report.file={ms:Math.round(performance.now()-started),rows,bytes};
 // Ten lines for each copied employee, and the two of the clocked model employee and more for its days without a record.
 expect(rows).toBeGreaterThanOrEqual(EMPLOYEES*10);

 // The most expensive page statement by statement: what the database itself says it took, and whether one question is asked twice.
 const text=(statement:string)=>statement.replace(/\s+/g,' ').slice(0,160),explained=await explainStatements(sent.statements,3),sum=(part:'executionMs'|'planningMs')=>Math.round(explained.reduce((total,row)=>total+(row[part]??0),0));
 report['page of 200, overtime sent, in the database']={executionMs:sum('executionMs'),planningMs:sum('planningMs')};
 report.askedTwice=[...Map.groupBy(sent.statements,one=>`${one.sql}|${one.params.join('|')}`).values()].filter(same=>same.length>1).map(same=>({sql:text(same[0].sql),times:same.length}));
 report.slowest=explained.sort((a,b)=>(b.executionMs??0)-(a.executionMs??0)).slice(0,8).map(row=>({sql:text(row.sql),ms:row.executionMs,planningMs:row.planningMs,hotspots:row.hotspots,...(row.error?{error:row.error}:{})}));
 console.log('ATTENDANCE_PAY_SCALE '+JSON.stringify(report));
 if(process.env.AIHR_FOCUSED_EVIDENCE_DIR)writeFileSync(join(process.env.AIHR_FOCUSED_EVIDENCE_DIR,'77cc26d7-attendance-pay-scale.json'),JSON.stringify(report,null,2));
 // What a screen may take, on the slower runners too, which need about twice the time of the faster ones. The pages keep to it because the row
 // rule of the overtime records is asked once for a statement (migration 11230): when it was asked for every row, a page of 200 took 5 to 10
 // seconds. The warning's limit only stops a read that starts to grow with the company.
 const atMost=(name:string,limit:number)=>expect((report[name] as {ms:number}).ms,`${name}, in ms`).toBeLessThanOrEqual(limit);
 atMost('page of 50',1_500);atMost('page of 200',3_000);atMost('page of 200, overtime sent',3_000);atMost('warning',8_000);atMost('closing status, all employees',4_000);
},900_000);
