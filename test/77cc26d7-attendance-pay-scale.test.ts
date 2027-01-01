/** Board 77cc26d7 — Attendance Payroll Results for a company of 5,000 employees with attendance on every one of the 31 days of May
 * 2026: the page, its filters, the warning of Payroll Process, one employee and the whole file.
 *
 * The company is the one of test/helpers/attendance-pay-scale-fixture.ts: 1,000 of the 5,000 have overtime that was not sent, on 3,000 dates, and
 * there are 150,000 earlier overtime dates, all sent.
 *
 * It proves that a page costs the same statements for 50 and for 200 employees, that no read takes an exclusive lock, that the question who
 * has overtime that was not sent is answered for all of them, and prints the times as ATTENDANCE_PAY_SCALE. All names are invented. */
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {finished} from 'node:stream/promises';
import {afterAll,beforeAll,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import {attendancePayWorkbook} from '../core/attendance-pay-export';
import {attendancePayTotals} from '../lib/attendance-pay-results';
import {parseKeysetPageQuery} from '../lib/pagination';
import {attendancePayEmployee,attendancePayFilters,attendancePayListPage,attendancePayUnsentCompanies} from '../packs/attendance/service';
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
 const page=(limit:number,more:Partial<Parameters<typeof attendancePayListPage>[1]>={})=>attendancePayListPage(ctx,{...filter,page:parseKeysetPageQuery({size:String(limit)}),...more});
 /** The middle of three, after one warm read. */
 const timed=async<T,>(name:string,work:()=>Promise<T>)=>{
  await work();const seen=[];for(let round=0;round<3;round++)seen.push(await observeStatements(work));
  seen.sort((a,b)=>a.ms-b.ms);const middle=seen[1];expect(settled(middle.statements),`${name} takes no exclusive lock`).toEqual([]);
  report[name]={ms:Math.round(middle.ms),statements:middle.statements.length,transactions:middle.transactions};return middle;
 };
 const small=await timed('page of 50',()=>page(50)),large=await timed('page of 200',()=>page(200));
 const mine=(rows:typeof small.result.rows)=>rows.filter(row=>row.name.startsWith('Fictional scale'));
 expect(small.result.rows).toHaveLength(50);expect(large.result.rows).toHaveLength(200);expect(small.result.total.count).toBeGreaterThanOrEqual(1_000);
 for(const row of [...mine(small.result.rows),...mine(large.result.rows)]){
  expect(row.results).toHaveLength(1);const totals=attendancePayTotals(row.results[0]);
  expect(totals).toMatchObject({overtime:{numerator:'360',denominator:'1'},overtimeDays:3,lateIn:60,earlyOut:90,deducted:150,absentDays:1,absentDeducted:1});
  expect(row.results[0].refusals).toEqual([]);
 }
 // The statements of a page do not grow with the employees on it.
 expect(large.statements.length).toBe(small.statements.length);
 const named=await timed('page of 50, name',()=>page(50,{q:'scale 04999'}));expect(named.result.rows.map(row=>row.name)).toEqual(['Fictional scale 04999']);
 await timed('filters',()=>attendancePayFilters(ctx,{companyIds,payMonth:'2026-05',payMonths:['2026-06','2026-05','2026-04']}));
 // Who has overtime that nobody sent is asked about every overtime date of two months. Since migration 11230 the row rule of the overtime
 // records is asked once for a statement and not again for each date, so the answer comes in the time a screen waits: all 1,000 employees
 // and their 3,000 dates.
 const unsent=await timed('page of 50, overtime not sent',()=>page(50,{unsentOnly:true}));expect(unsent.result.unsentUnknown).toBeUndefined();expect(unsent.result.rows).toHaveLength(50);expect(unsent.result.total).toEqual({count:UNSENT,capped:false});
 const warning=await timed('warning',()=>attendancePayUnsentCompanies(ctx,{companyIds,payMonth:'2026-05'}));expect(warning.result).toEqual([expect.objectContaining({companyId:f.b.companyId,employees:UNSENT,days:UNSENT*OVERTIME.length})]);
 const few=await timed('page of 50, overtime not sent, name',()=>page(50,{unsentOnly:true,q:'scale 0099'}));expect(few.result.unsentUnknown).toBeUndefined();
 expect(few.result.rows.map(row=>[row.name,attendancePayTotals(row.results[0]).unsentDays])).toEqual(Array.from({length:10},(_,at)=>[`Fictional scale 0099${at}`,3]));
 expect((await page(50,{unsentOnly:true,q:'scale 04999'})).rows).toEqual([]);
 const one=await timed('one employee',()=>attendancePayEmployee(ctx,{employmentId:named.result.rows[0].employmentId,companyIds,payMonth:'2026-05'}));expect(one.result?.results[0].lines).toHaveLength(10);

 const started=performance.now(),file=await attendancePayWorkbook(ctx,filter,'en');let bytes=0;file.stream.on('data',(part:Buffer)=>{bytes+=part.length;});await finished(file.stream);
 const {rows}=await file.done;report.file={ms:Math.round(performance.now()-started),rows,bytes};
 // Ten lines for each copied employee, and the two of the clocked model employee and more for its days without a record.
 expect(rows).toBeGreaterThanOrEqual(EMPLOYEES*10);

 report.slowest=(await explainStatements(large.statements,3)).sort((a,b)=>(b.executionMs??0)-(a.executionMs??0)).slice(0,6).map(row=>({sql:row.sql.replace(/\s+/g,' ').slice(0,160),ms:row.executionMs,hotspots:row.hotspots,...(row.error?{error:row.error}:{})}));
 console.log('ATTENDANCE_PAY_SCALE '+JSON.stringify(report));
 if(process.env.AIHR_FOCUSED_EVIDENCE_DIR)writeFileSync(join(process.env.AIHR_FOCUSED_EVIDENCE_DIR,'77cc26d7-attendance-pay-scale.json'),JSON.stringify(report,null,2));
 // Far above what was measured: they stop a read that starts to grow with the company, not a slow runner.
 expect((report['page of 50'] as {ms:number}).ms).toBeLessThan(6_000);expect((report.warning as {ms:number}).ms).toBeLessThan(8_000);
},900_000);
