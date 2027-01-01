/** Board 77cc26d7 — a fictional company of thousands of employees with attendance on every one of the 31 days of May 2026, for the scale tests
 * of Attendance Payroll Results (step 1) and of closing attendance (step 2).
 *
 * ONE real employee is clocked and one real overtime day is worked out, sent and one left unsent by the real services; the other rows are
 * copies of those records (test data only, triggers off), so every stored shape is the real one. Counted by hand, for each employee: 25
 * minutes late and early on each of 6 dates (150), no record on one date (1 day absent), and 2 hours of overtime on each of 3 dates (6 hours).
 * The first `unsent` of them have all three overtime dates unsent. Every twelfth day before May also has overtime, all of it sent, `history`
 * times, so that a read which walks through the years of a company shows in its time. */
import {expect} from 'vitest';
import * as s from '../../db/schema';
import {setPayrollConfig} from '../../core/payroll-config';
import {owner} from '../harness';
import {clocked,daysItem,deductionBase,may,minutesItem,savedSetting,worker,type Deductions} from './attendance-deduction-fixture';
import {hourPattern,limitGroup,limitWorker,openCutOffPeriod,openRun,overtimeDay,sendDays} from './overtime-limit-fixture';
import {pricedEarning,type FixtureScope} from './overtime-rules-fixture';
import {copies,madeId as id} from './table-copies';

export const LATE=[4,5,6,7,8,9],OVERTIME=[11,12,13],ABSENT=20;
/** `day`: a day from today on, of the pinned HR day. The copied employees have the codes SCALE00001 and on. */
export async function attendancePayScale(p:{employees:number;unsent:number;history:number;day:(offset:number)=>string}):Promise<{f:Deductions;modelId:string;buildMs:number}>{
 const {employees,unsent,history}=p;
 const f=await deductionBase(),scope:FixtureScope={b:f.b,ctx:f.ctx,day:p.day};
 const normal=await pricedEarning(scope,{code:'OTN',name:'Fictional Normal Overtime',rule:{kind:'per_hour',rate:40}}),period=await openCutOffPeriod(scope),versionId=await hourPattern(scope,{name:'Fictional hours',itemId:normal});
 const ruleId=await limitGroup(scope,{name:'Fictional scale group'});await savedSetting(f,{ruleId,from:may(1),minutes:await minutesItem(f),absent:await daysItem(f)});
 // The two fixtures number their fictional identity cards alike, so the first employee gets another one.
 const overtime=await limitWorker(scope,{ruleId,versionId,name:'Fictional overtime model'});await owner.db.update(s.employeeStatutoryMy).set({icNumber:'900202029999'});
 const model=await worker(f,{ruleId,name:'Fictional model',shift:{weeklyPattern:[1,2,3,4,5,6,7]}});await clocked(f,model.employmentId,may(4),'09:10','17:45');await clocked(f,model.employmentId,may(5),'09:00','18:00');
 const [kept,paid]=[period.on(0),period.on(1)];
 await overtimeDay(scope,overtime,kept,120);await overtimeDay(scope,overtime,paid,120);const run=await openRun(f.ctx,f.b.companyId,period.period);await sendDays(f.ctx,run,overtime,[paid]);
 // The cut-off of this company was moved for the overtime of the model only: May is a calendar month again.
 await setPayrollConfig(f.ctx,{companyId:f.b.companyId});

 const building=performance.now(),all=`generate_series(1,${employees}) n`,ofModel=`t.employment_id='${model.employmentId}'::uuid`,employment=id('e','n');
 await copies('person',`t.id='${model.personId}'::uuid`,all,{id:id('p','n'),full_name:`'Fictional scale '||lpad(n::text,5,'0')`,primary_email:`'scale'||n||'@fixture.invalid'`});
 await copies('employment',`t.id='${model.employmentId}'::uuid`,all,{id:employment,person_id:id('p','n'),employee_code:`'SCALE'||lpad(n::text,5,'0')`});
 const own=['assignment','compensation','employment_shift_arrangement'];
 for(const table of own)await copies(table,ofModel,all,{id:id(table,'n'),employment_id:employment});
 const day=`('2026-05-01'::date+d.d-1)`,dates=(list:string)=>`${all} cross join (select unnest(array[${list}])) d(d)`,key=['n','d.d'],numbers=Array.from({length:31},(_,at)=>at+1);
 const plain=numbers.filter(one=>!LATE.includes(one)&&!OVERTIME.includes(one)&&one!==ABSENT);
 const attendance=(list:readonly number[])=>copies('attendance',`${list===LATE?`${ofModel} and t.attendance_date='${may(4)}'`:`${ofModel} and t.attendance_date='${may(5)}'`}`,dates(list.join(',')),{id:id('a',...key),employment_id:employment,attendance_date:day});
 await attendance(LATE);await attendance(plain);
 const ofOvertime=(date:string,alias='t')=>`${alias}.employment_id='${overtime}'::uuid and ${alias}.attendance_date='${date}'`;
 for(const [date,from,to] of [[kept,1,unsent],[paid,unsent+1,employees]] as const){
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
 const before=`${all} cross join generate_series(1,${history}) d(d)`,earlier=`('2026-05-01'::date-12*d.d)`,sent=`(select current_calculation_id from attendance_overtime_source x where ${ofOvertime(paid,'x')})`;
 await copies('attendance_overtime_source',ofOvertime(paid),before,{id:id('hs',...key),employment_id:employment,attendance_id:id('ha',...key),attendance_date:earlier,current_calculation_id:id('hc',...key)});
 await copies('attendance_overtime_calculation',`t.id=${sent}`,before,{id:id('hc',...key),source_id:id('hs',...key)});
 await copies('overtime_source_settlement',`t.source_id=(select id from attendance_overtime_source x where ${ofOvertime(paid,'x')})`,before,{id:id('hx',...key),source_id:id('hs',...key),calculation_id:id('hc',...key),coverage_employment_id:employment,coverage_calculation_id:id('hc',...key),
  reservation_coverage:`'{['||(1000000+d.d*10000)||','||(1000000+d.d*10000+120)||')}'`});
 for(const table of ['person','employment','attendance','attendance_overtime_source','attendance_overtime_calculation','attendance_overtime_calculation_evidence','attendance_overtime_line','overtime_source_settlement',...own])await owner.client.unsafe('analyze '+table);
 const [stored]=await owner.client<{employees:number;days:number;sources:number;settled:number}[]>`select (select count(*)::int from employment where employee_code like 'SCALE%') as employees,(select count(*)::int from attendance a join employment e on e.id=a.employment_id where e.employee_code like 'SCALE%') as days,
  (select count(*)::int from attendance_overtime_source x join employment e on e.id=x.employment_id where e.employee_code like 'SCALE%') as sources,(select count(*)::int from overtime_source_settlement) as settled`;
 expect(stored).toEqual({employees:employees,days:employees*30,sources:employees*(3+history),settled:(employees-unsent)*3+employees*history+1});
 return {f,modelId:model.employmentId,buildMs:Math.round(performance.now()-building)};
}
