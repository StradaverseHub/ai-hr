/** Board 77cc26d7, step 2 — Attendance Payroll Results for the HR Admin of ONE company of a group, at 5,000 employees.
 *
 * test/77cc26d7-attendance-pay-scale.test.ts reads the page as an administrator of the whole customer, whose payroll companies answer the row
 * rule of attendance_overtime_source (migration 11230) for every record. Here 250 of the same 5,000 employees belong to a second company, and
 * its HR Admin, who has no other company, reads them. Of the 165,000 overtime records 8,250 are theirs. One of the 250 came from the first
 * company in the middle of May, so the record of one date still names that one: there the rule asks for the attendance row.
 *
 * The rows are the same as the administrator of the whole customer reads for that company, and the times are within what a screen may take.
 * They are printed as ATTENDANCE_PAY_ONE_COMPANY. All names are invented. */
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {afterAll,beforeAll,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import {parseKeysetPageQuery} from '../lib/pagination';
import {attendancePayEmployee,attendancePayListPage,attendancePayUnsentCompanies} from '../packs/attendance/service';
import {closeAll,entitledCtx,migrateTestDb,owner} from './harness';
import {personWith} from './helpers/attendance-close-fixture';
import {may,secondCompany} from './helpers/attendance-deduction-fixture';
import {OVERTIME,attendancePayScale} from './helpers/attendance-pay-scale-fixture';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {explainStatements,observeStatements} from './helpers/statement-observer';
import {copies,madeId} from './helpers/table-copies';

const EMPLOYEES=5_000,THERE=250,UNSENT_THERE=100,HISTORY=30;
const hrDay=createPinnedHrDay();
beforeAll(migrateTestDb);afterAll(async()=>{hrDay.release();await closeAll();});

it('the HR Admin of one company reads the same page as the whole customer does, and as fast',async()=>{
 hrDay.pin();const {f}=await attendancePayScale({employees:EMPLOYEES,unsent:UNSENT_THERE,history:HISTORY,day:hrDay.day}),second=await secondCompany(f);
 // The first 250, of whom 100 have overtime that nobody sent.
 const moved=`select id from employment where employee_code between 'SCALE00001' and 'SCALE${String(THERE).padStart(5,'0')}'`,to=`company_id='${second.companyId}'::uuid`,sources=`select id from attendance_overtime_source where employment_id in (${moved})`,calculations=`select id from attendance_overtime_calculation where source_id in (${sources})`;
 // Their sent overtime is in a payroll run of their own company, as the product writes it: another company's run is not theirs to see.
 const run=(id:string)=>madeId('run',id),runs=`select payroll_batch_id from overtime_source_settlement where source_id in (${sources})`,period=(id:string)=>madeId('period',id);
 await copies('pay_period',`t.id in (select pay_period_id from payroll_batch where id in (${runs}))`,'generate_series(1,1) n',{id:period('t.id::text'),company_id:`'${second.companyId}'`});
 await copies('payroll_batch',`t.id in (${runs})`,'generate_series(1,1) n',{id:run('t.id::text'),company_id:`'${second.companyId}'`,pay_period_id:period('t.pay_period_id::text')});
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  for(const statement of [`update employment set ${to} where id in (${moved})`,`update assignment set ${to},department_id='${second.departmentId}'::uuid where employment_id in (${moved})`,
   `update attendance_overtime_calculation_evidence set ${to} where calculation_id in (${calculations})`,`update attendance_overtime_line set ${to} where calculation_id in (${calculations})`,
   `update overtime_source_settlement set ${to},payroll_batch_id=${run('payroll_batch_id::text')},owner_reference=jsonb_set(owner_reference,'{id}',to_jsonb(${run('payroll_batch_id::text')}::text)) where payroll_batch_id is not null and source_id in (${sources})`,`update attendance_overtime_calculation set ${to} where source_id in (${sources})`,`update attendance_overtime_source set ${to} where employment_id in (${moved})`,
   // The one who came from the first company.
   `update attendance_overtime_source set company_id='${f.b.companyId}'::uuid where attendance_date='${may(OVERTIME[0])}' and employment_id=(select id from employment where employee_code='SCALE00002')`])await tx.unsafe(statement);
 });
 for(const table of ['employment','assignment','attendance_overtime_source','attendance_overtime_calculation','attendance_overtime_calculation_evidence','attendance_overtime_line','overtime_source_settlement'])await owner.client.unsafe('analyze '+table);

 const whole:SessionContext={...await entitledCtx(f.b),grants:[{role:'hr_admin',companyId:null}]} as SessionContext,one=await personWith(f,'hr_admin',[second.companyId]),filter={companyIds:[second.companyId],payMonth:'2026-05'},report:Record<string,unknown>={};
 const page=(ctx:SessionContext,limit:number)=>attendancePayListPage(ctx,{...filter,page:parseKeysetPageQuery({size:String(limit)})});
 /** The middle of three, after one warm read. */
 const timed=async<T,>(name:string,work:()=>Promise<T>)=>{
  await work();const seen=[];for(let round=0;round<3;round++)seen.push(await observeStatements(work));
  const middle=seen.sort((a,b)=>a.ms-b.ms)[1];report[name]={ms:Math.round(middle.ms),statements:middle.statements.length};return middle;
 };
 const small=await timed('page of 50',()=>page(one,50)),large=await timed('page of 200',()=>page(one,200)),warning=await timed('warning',()=>attendancePayUnsentCompanies(one,filter));
 const shown=large.result.rows,single=await timed('one employee',()=>attendancePayEmployee(one,{...filter,employmentId:shown[0].employmentId}));
 report.slowest=(await explainStatements(large.statements,3)).sort((a,b)=>(b.executionMs??0)-(a.executionMs??0)).slice(0,6).map(row=>({sql:row.sql.replace(/\s+/g,' ').slice(0,160),ms:row.executionMs,planningMs:row.planningMs,hotspots:row.hotspots,...(row.error?{error:row.error}:{})}));
 console.log('ATTENDANCE_PAY_ONE_COMPANY '+JSON.stringify(report));
 if(process.env.AIHR_FOCUSED_EVIDENCE_DIR)writeFileSync(join(process.env.AIHR_FOCUSED_EVIDENCE_DIR,'77cc26d7-attendance-pay-one-company.json'),JSON.stringify(report,null,2));

 expect(small.result.rows).toHaveLength(50);expect(shown).toHaveLength(200);expect(shown[0].name).toBe('Fictional scale 00001');expect(small.result.rows).toEqual(shown.slice(0,50));
 const all=(await page(whole,200)).rows;expect(all.map(row=>row.employmentId)).toEqual(shown.map(row=>row.employmentId));
 // By hand: 2 hours on each of three dates, sent for everybody after the first 100.
 const overtime=(row:typeof shown[number])=>row.results.flatMap(result=>result.lines.filter(line=>line.category==='overtime').map(line=>line.posting.state));
 expect(shown.map(overtime)).toEqual(shown.map((_,at)=>Array.from({length:at===1?OVERTIME.length-1:OVERTIME.length},()=>at<UNSENT_THERE?'not_sent':'sent')));
 for(const [at,row] of shown.entries())expect(row,row.name).toEqual(all[at]);
 expect(warning.result).toEqual([expect.objectContaining({companyId:second.companyId,employees:UNSENT_THERE,days:UNSENT_THERE*OVERTIME.length-1})]);expect(single.result?.results).toEqual(shown[0].results);
 // Nobody of the other company.
 const [{id:elsewhere}]=await owner.client<{id:string}[]>`select id from employment where employee_code='SCALE04000'`;expect(await attendancePayEmployee(one,{...filter,employmentId:elsewhere})).toBeNull();

 // What a screen may take, as in the test of the whole customer. The warning gives up by itself after 4 seconds, so an answer is one in time.
 const atMost=(name:string,limit:number)=>expect((report[name] as {ms:number}).ms,`${name}, in ms`).toBeLessThanOrEqual(limit);
 atMost('page of 50',1_500);atMost('page of 200',3_000);atMost('warning',4_000);atMost('one employee',1_500);
 // Building the company takes about half a minute, and the reads less.
},600_000);
