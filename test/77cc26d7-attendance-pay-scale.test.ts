/** Board 77cc26d7 — Attendance Payroll Results for a company of 5,000 employees with attendance on every one of the 31 days of May
 * 2026: the page, its filters, the warning of Payroll Process, one employee and the whole file.
 *
 * ONE real employee is clocked and one real overtime day is worked out, sent and one left unsent by the real services; the other
 * rows are copies of those records (test data only, triggers off), so every stored shape is the real one. Counted by hand, for each of
 * the 5,000: 25 minutes late and early on each of 6 dates (150), no record on one date (1 day absent), and 2 hours of overtime on
 * each of 3 dates (6 hours). 1,000 of them have all three overtime dates unsent: 3,000 dates. Every twelfth day of the year before also
 * has overtime, all of it sent (150,000 dates), so that a read which walks through the years of a company shows in its time.
 *
 * It proves that a page costs the same statements for 50 and for 200 employees, that no read takes an exclusive lock, and prints the
 * times as ATTENDANCE_PAY_SCALE. All names are invented. */
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {finished} from 'node:stream/promises';
import {afterAll,beforeAll,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {attendancePayWorkbook} from '../core/attendance-pay-export';
import {setPayrollConfig} from '../core/payroll-config';
import {attendancePayTotals} from '../lib/attendance-pay-results';
import {parseKeysetPageQuery} from '../lib/pagination';
import {attendancePayEmployee,attendancePayFilters,attendancePayListPage,attendancePayUnsentCompanies,attendancePayUnsentPossible} from '../packs/attendance/service';
import {closeAll,entitledCtx,migrateTestDb,owner} from './harness';
import {clocked,daysItem,deductionBase,may,minutesItem,savedSetting,worker} from './helpers/attendance-deduction-fixture';
import {hourPattern,limitGroup,limitWorker,openCutOffPeriod,openRun,overtimeDay,sendDays} from './helpers/overtime-limit-fixture';
import {pricedEarning,type FixtureScope} from './helpers/overtime-rules-fixture';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {explainStatements,observeStatements,type Captured} from './helpers/statement-observer';

const EMPLOYEES=5_000,UNSENT=1_000,LATE=[4,5,6,7,8,9],OVERTIME=[11,12,13],ABSENT=20,HISTORY=30;
const hrDay=createPinnedHrDay();
beforeAll(migrateTestDb);afterAll(async()=>{hrDay.release();await closeAll();});

/** Copies of the rows of `table` that `where` chooses, one for each row of `over`, with the columns of `set` replaced. */
async function copies(table:string,where:string,over:string,set:Record<string,string>){
 const names=(await owner.client<{name:string}[]>`select column_name as name from information_schema.columns where table_schema='public' and table_name=${table} and is_generated='NEVER' and is_identity='NO' order by ordinal_position`).map(row=>`"${row.name}"`).join(',');
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  await tx.unsafe(`insert into ${table}(${names}) select ${names.split(',').map(name=>`r.${name}`).join(',')} from ${table} t cross join ${over} cross join lateral jsonb_populate_record(t,jsonb_build_object(${Object.entries(set).flatMap(([name,value])=>[`'${name}'`,value]).join(',')})) r where ${where}`);
 });
}
const id=(kind:string,...parts:string[])=>`md5('${kind}'||${parts.join("||'|'||")})::uuid`;
const settled=(statements:readonly Captured[])=>statements.map(one=>one.sql).filter(text=>/pg_(try_)?advisory(_xact)?_lock\s*\(|for update|lock table/i.test(text));

it('5,000 employees and 31 days: fixed statements, no exclusive lock, and the times of the page, the warning and the file',async()=>{
 hrDay.pin();const f=await deductionBase(),scope:FixtureScope={b:f.b,ctx:f.ctx,day:hrDay.day};
 const normal=await pricedEarning(scope,{code:'OTN',name:'Fictional Normal Overtime',rule:{kind:'per_hour',rate:40}}),period=await openCutOffPeriod(scope),versionId=await hourPattern(scope,{name:'Fictional hours',itemId:normal});
 const ruleId=await limitGroup(scope,{name:'Fictional scale group'});await savedSetting(f,{ruleId,from:may(1),minutes:await minutesItem(f),absent:await daysItem(f)});
 // The two fixtures number their fictional identity cards alike, so the first employee gets another one.
 const overtime=await limitWorker(scope,{ruleId,versionId,name:'Fictional overtime model'});await owner.db.update(s.employeeStatutoryMy).set({icNumber:'900202029999'});
 const model=await worker(f,{ruleId,name:'Fictional model',shift:{weeklyPattern:[1,2,3,4,5,6,7]}});await clocked(f,model.employmentId,may(4),'09:10','17:45');await clocked(f,model.employmentId,may(5),'09:00','18:00');
 const [kept,paid]=[period.on(0),period.on(1)];
 await overtimeDay(scope,overtime,kept,120);await overtimeDay(scope,overtime,paid,120);const run=await openRun(f.ctx,f.b.companyId,period.period);await sendDays(f.ctx,run,overtime,[paid]);
 // The cut-off of this company was moved for the overtime of the model only: May is a calendar month again.
 await setPayrollConfig(f.ctx,{companyId:f.b.companyId});

 let step='building';const begun=performance.now(),say=(text:string)=>console.log(`ATTENDANCE_PAY_STEP ${Math.round((performance.now()-begun)/1000)}s ${text}`);
 const watch=setInterval(()=>void owner.client<{age:number;query:string}[]>`select extract(epoch from now()-query_start)::int as age,left(regexp_replace(query,'\s+',' ','g'),400) as query from pg_stat_activity where state='active' and pid<>pg_backend_pid() and datname=current_database()`.then(rows=>say(`${step}: ${JSON.stringify(rows)}`)),20_000);
 try{
 const building=performance.now(),all=`generate_series(1,${EMPLOYEES}) n`,ofModel=`t.employment_id='${model.employmentId}'::uuid`,employment=id('e','n');
 await copies('person',`t.id='${model.personId}'::uuid`,all,{id:id('p','n'),full_name:`'Fictional scale '||lpad(n::text,5,'0')`,primary_email:`'scale'||n||'@fixture.invalid'`});
 await copies('employment',`t.id='${model.employmentId}'::uuid`,all,{id:employment,person_id:id('p','n'),employee_code:`'SCALE'||lpad(n::text,5,'0')`});
 const own=['assignment','compensation','employment_shift_arrangement'];
 for(const table of own)await copies(table,ofModel,all,{id:id(table,'n'),employment_id:employment});
 const day=`('2026-05-01'::date+d.d-1)`,dates=(list:string)=>`${all} cross join (select unnest(array[${list}])) d(d)`,key=['n','d.d'],numbers=Array.from({length:31},(_,at)=>at+1);
 const plain=numbers.filter(one=>!LATE.includes(one)&&!OVERTIME.includes(one)&&one!==ABSENT);
 const attendance=(list:readonly number[])=>copies('attendance',`${list===LATE?`${ofModel} and t.attendance_date='${may(4)}'`:`${ofModel} and t.attendance_date='${may(5)}'`}`,dates(list.join(',')),{id:id('a',...key),employment_id:employment,attendance_date:day});
 await attendance(LATE);await attendance(plain);
 const ofOvertime=(date:string,alias='t')=>`${alias}.employment_id='${overtime}'::uuid and ${alias}.attendance_date='${date}'`;
 for(const [date,from,to] of [[kept,1,UNSENT],[paid,UNSENT+1,EMPLOYEES]] as const){
  const rows=dates(OVERTIME.join(',')).replace(all,`generate_series(${from},${to}) n`),source=`(select id from attendance_overtime_source x where ${ofOvertime(date,'x')})`,calculation=`(select current_calculation_id from attendance_overtime_source x where ${ofOvertime(date,'x')})`;
  await copies('attendance',ofOvertime(date),rows,{id:id('a',...key),employment_id:employment,attendance_date:day});
  await copies('attendance_overtime_source',ofOvertime(date),rows,{id:id('s',...key),employment_id:employment,attendance_id:id('a',...key),attendance_date:day,current_calculation_id:id('c',...key)});
  await copies('attendance_overtime_calculation',`t.id=${calculation}`,rows,{id:id('c',...key),source_id:id('s',...key)});
  await copies('attendance_overtime_calculation_evidence',`t.calculation_id=${calculation}`,rows,{calculation_id:id('c',...key)});
  await copies('attendance_overtime_line',`t.calculation_id=${calculation}`,rows,{id:id('l',...key,'t.id::text'),calculation_id:id('c',...key)});
  await copies('overtime_source_settlement',`t.source_id=${source}`,rows,{id:id('x',...key),source_id:id('s',...key),calculation_id:id('c',...key),coverage_employment_id:employment,coverage_calculation_id:id('c',...key),
   // The minutes a settlement covers must not overlap those of the employee's other dates.
   reservation_coverage:`'{['||(d.d*10000)||','||(d.d*10000+120)||')}'`});
 }
 const before=`${all} cross join generate_series(1,${HISTORY}) d(d)`,earlier=`('2026-05-01'::date-12*d.d)`,sent=`(select current_calculation_id from attendance_overtime_source x where ${ofOvertime(paid,'x')})`;
 await copies('attendance_overtime_source',ofOvertime(paid),before,{id:id('hs',...key),employment_id:employment,attendance_id:id('ha',...key),attendance_date:earlier,current_calculation_id:id('hc',...key)});
 await copies('attendance_overtime_calculation',`t.id=${sent}`,before,{id:id('hc',...key),source_id:id('hs',...key)});
 await copies('overtime_source_settlement',`t.source_id=(select id from attendance_overtime_source x where ${ofOvertime(paid,'x')})`,before,{id:id('hx',...key),source_id:id('hs',...key),calculation_id:id('hc',...key),coverage_employment_id:employment,coverage_calculation_id:id('hc',...key),
  reservation_coverage:`'{['||(1000000+d.d*10000)||','||(1000000+d.d*10000+120)||')}'`});
 say('rows copied');for(const table of ['person','employment','attendance','attendance_overtime_source','attendance_overtime_calculation','attendance_overtime_calculation_evidence','attendance_overtime_line','overtime_source_settlement',...own])await owner.client.unsafe('analyze '+table);
 const [stored]=await owner.client<{employees:number;days:number;sources:number;settled:number}[]>`select (select count(*)::int from employment where employee_code like 'SCALE%') as employees,(select count(*)::int from attendance a join employment e on e.id=a.employment_id where e.employee_code like 'SCALE%') as days,
  (select count(*)::int from attendance_overtime_source x join employment e on e.id=x.employment_id where e.employee_code like 'SCALE%') as sources,(select count(*)::int from overtime_source_settlement) as settled`;
 expect(stored).toEqual({employees:EMPLOYEES,days:EMPLOYEES*30,sources:EMPLOYEES*(3+HISTORY),settled:(EMPLOYEES-UNSENT)*3+EMPLOYEES*HISTORY+1});

 const report:Record<string,unknown>={employees:EMPLOYEES,attendanceRows:EMPLOYEES*30,overtimeDays:EMPLOYEES*3,earlierOvertimeDays:EMPLOYEES*HISTORY,buildMs:Math.round(performance.now()-building)};
 const ctx:SessionContext={...await entitledCtx(f.b),grants:[{role:'hr_admin',companyId:null}]} as SessionContext,companyIds=[f.b.companyId],filter={companyIds,payMonth:'2026-05'};
 const [{id:named0}]=await owner.client<{id:string}[]>`select id from employment where employee_code='SCALE04999'`;
 const page=(limit:number,more:Partial<Parameters<typeof attendancePayListPage>[1]>={})=>attendancePayListPage(ctx,{...filter,page:parseKeysetPageQuery({size:String(limit)}),...more});
 /** The middle of three, after one warm read. */
 const timed=async<T,>(name:string,work:()=>Promise<T>)=>{
  step=name;await work();say(`${name}: first read`);const seen=[];for(let round=0;round<3;round++)seen.push(await observeStatements(work));
  seen.sort((a,b)=>a.ms-b.ms);const middle=seen[1];expect(settled(middle.statements),`${name} takes no exclusive lock`).toEqual([]);
  report[name]={ms:Math.round(middle.ms),statements:middle.statements.length,transactions:middle.transactions};say(`${name}: ${JSON.stringify(report[name])}`);return middle;
 };
 // EXPERIMENT: the same reads with the row rule of today, once, and then with the rule asked once for a statement.
 const once=async(name:string,work:()=>Promise<unknown>)=>{step=name;const at=performance.now();try{await Promise.race([work(),new Promise((_,stop)=>setTimeout(()=>stop(new Error('more than 90 s')),90_000))]);say(`BEFORE ${name}: ${Math.round(performance.now()-at)} ms`);}
  catch(error){say(`BEFORE ${name}: ${String(error).slice(0,200)}`);await owner.client`select pg_cancel_backend(pid) from pg_stat_activity where state='active' and pid<>pg_backend_pid() and datname=current_database()`;await new Promise(go=>setTimeout(go,500));}};
 await once('one employee',()=>attendancePayEmployee(ctx,{employmentId:named0,companyIds,payMonth:'2026-05'}));await once('page of 50',()=>page(50));await once('warning',()=>attendancePayUnsentCompanies(ctx,{companyIds,payMonth:'2026-05'}));
 await owner.client.unsafe(`alter policy overtime_source_subject on attendance_overtime_source using (tenant_id=app.current_tenant_id() and (employment_id = any((select app.visible_employment_ids())::uuid[]) or app.can_admin_payroll_employment(employment_id) or app.can_admin_payroll_for(company_id)))`);
 say('the rule is asked once for a statement');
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
 const unsent=await timed('page of 50, overtime not sent',()=>page(50,{unsentOnly:true}));expect(unsent.result.total).toMatchObject({count:UNSENT});expect(unsent.result.rows.every(row=>attendancePayTotals(row.results[0]).unsentDays===3)).toBe(true);
 const named=await timed('page of 50, name',()=>page(50,{q:'scale 04999'}));expect(named.result.rows.map(row=>row.name)).toEqual(['Fictional scale 04999']);
 await timed('filters',()=>attendancePayFilters(ctx,{companyIds,payMonth:'2026-05',payMonths:['2026-06','2026-05','2026-04']}));
 const warning=await timed('warning',()=>attendancePayUnsentCompanies(ctx,{companyIds,payMonth:'2026-05'}));expect(warning.result).toMatchObject([{employees:UNSENT,days:UNSENT*3}]);
 // What the screen of a processed payroll asks within its first read, where nothing is missing: every overtime date of two months is looked at.
 const missing=(payMonth:string)=>withTenant(ctx,async tx=>(await tx.execute<{missing:boolean}>(sql`select ${attendancePayUnsentPossible({companyId:f.b.companyId,payMonth})} as missing`))[0].missing);
 expect((await timed('screen of a payroll, nothing missing',()=>missing('2026-03'))).result).toBe(false);expect((await timed('screen of a payroll, some missing',()=>missing('2026-05'))).result).toBe(true);
 const one=await timed('one employee',()=>attendancePayEmployee(ctx,{employmentId:named.result.rows[0].employmentId,companyIds,payMonth:'2026-05'}));expect(one.result?.results[0].lines).toHaveLength(10);

 step='file';const started=performance.now(),file=await attendancePayWorkbook(ctx,filter,'en');let bytes=0;file.stream.on('data',(part:Buffer)=>{bytes+=part.length;});await finished(file.stream);
 const {rows}=await file.done;report.file={ms:Math.round(performance.now()-started),rows,bytes};
 // Ten lines for each copied employee, and the two of the clocked model employee and more for its days without a record.
 expect(rows).toBeGreaterThanOrEqual(EMPLOYEES*10);

 report.slowest=(await explainStatements(large.statements,3)).sort((a,b)=>(b.executionMs??0)-(a.executionMs??0)).slice(0,6).map(row=>({sql:row.sql.replace(/\s+/g,' ').slice(0,160),ms:row.executionMs,hotspots:row.hotspots,...(row.error?{error:row.error}:{})}));
 console.log('ATTENDANCE_PAY_SCALE '+JSON.stringify(report));
 if(process.env.AIHR_FOCUSED_EVIDENCE_DIR)writeFileSync(join(process.env.AIHR_FOCUSED_EVIDENCE_DIR,'77cc26d7-attendance-pay-scale.json'),JSON.stringify(report,null,2));
 // Far above what was measured: they stop a read that starts to grow with the company, not a slow runner.
 expect((report['page of 50'] as {ms:number}).ms).toBeLessThan(5_000);expect((report.warning as {ms:number}).ms).toBeLessThan(5_000);
 }finally{clearInterval(watch);}
},900_000);
