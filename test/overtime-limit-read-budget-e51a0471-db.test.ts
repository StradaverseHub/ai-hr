/** Board e51a0471 — Limitation of Overtime Work at group scale (ADR 0181 read budgets; docs/SCALE-AND-RELEASE-RULES.md).
 *
 * The split of a payroll run is measured on a company of 1,000 employees with a month of attendance each, and on 10 of them:
 *  - the statements are the same for both, within BUDGET, so nothing is read per employee, per day or per line;
 *  - where no setting of the company has a limit, it is one statement;
 *  - every employee is cut at the maximum, and what is recorded is what is posted.
 * The Overtime Setting with its list of pay items, and a save with a limit, cost 71 companies what they cost one.
 * Measurements are printed as `OVERTIME_LIMIT_BUDGET {json}`. All names are invented. */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {overtimeLimitHoursText} from '../lib/overtime-monthly-limit';
import {overtimeLineKey,type PayrollOvertimePatternLine,type PreparedOvertimeLines} from '../core/payroll-overtime-pattern';
import {applyOvertimeMonthlyLimitsTx} from '../packs/payroll/overtime-limit';
import {adminCtx,closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {defaultScheduleOvertimeSetting} from '../lib/schedule-overtime-setting';
import {saveScheduleGroupOvertimeSetting,scheduleGroupOvertimeSetting} from '../packs/attendance/service';
import {explainStatements,observeStatements} from './helpers/statement-observer';
import {pricedEarning,scheduleGroup,type FixtureScope} from './helpers/overtime-rules-fixture';
import {limitGroup,limitOf,openCutOffPeriod,openRun,type LimitWindow} from './helpers/overtime-limit-fixture';

/** Statements of the split, the transaction's own identity statement not counted. Only goes down. */
const BUDGET=12,EMPLOYEES=1000,DAYS=20;
let b:Base,ctx:SessionContext,f:FixtureScope,period:LimitWindow,normal:string,batch:typeof s.payrollBatch.$inferSelect;
const employees:string[]=[],hrDay=createPinnedHrDay();
const chunk=<T,>(rows:T[],size=500)=>Array.from({length:Math.ceil(rows.length/size)},(_,index)=>rows.slice(index*size,(index+1)*size));

beforeAll(async()=>{
 await migrateTestDb();hrDay.pin();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'payroll','active');
 ctx=await entitledCtx(b);f={b,ctx,day:hrDay.day};period=await openCutOffPeriod(f);
 normal=await pricedEarning(f,{code:'OTN',name:'Fictional Normal Overtime',rule:{kind:'per_hour',rate:40}});
 const rows=Array.from({length:EMPLOYEES},(_,index)=>({index,person:randomUUID(),employment:randomUUID()}));
 for(const part of chunk(rows)){
  await owner.db.insert(s.person).values(part.map(row=>({id:row.person,tenantId:b.tenantId,fullName:`Fictional Limit Person ${String(row.index).padStart(4,'0')}`,primaryEmail:`limit-${row.index}@fixture.invalid`})));
  await owner.db.insert(s.employment).values(part.map(row=>({id:row.employment,tenantId:b.tenantId,personId:row.person,companyId:b.companyId,employeeCode:`FL-${String(row.index).padStart(4,'0')}`,hiredOn:'2022-01-01'})));
  await owner.db.insert(s.assignment).values(part.map(row=>({tenantId:b.tenantId,employmentId:row.employment,companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time' as const,validFrom:'2022-01-01'})));
 }
 employees.push(...rows.map(row=>row.employment).sort());
 const run=await openRun(ctx,b.companyId,period.period);[batch]=await owner.db.select().from(s.payrollBatch).where(eq(s.payrollBatch.id,run));
},300_000);
afterAll(async()=>{hrDay.release();await closeAll();});

/** The overtime of a run as it is before anything is priced: 6 hours on each of the period's first days, 120 hours a person. */
function prepared(ids:readonly string[]):PreparedOvertimeLines[]{
 return ids.flatMap(employmentId=>Array.from({length:DAYS},(_,index)=>{
  const line={sourceId:randomUUID(),calculationId:randomUUID(),sourceRevision:1,settlementId:randomUUID(),employmentId,date:period.on(index),dayType:'workday',lineId:'range-1',earningItemId:normal,earningItemCode:'OTN',
   earningItemName:'Fictional Normal Overtime',payableMinutes:{unit:'minutes',numerator:'360',denominator:'1'},currency:'MYR',minorScale:2,amountMinorUnits:'0',evidence:{rateId:'rate'}} as unknown as PayrollOvertimePatternLine;
  const key=overtimeLineKey(line);
  // Every second day comes from an individually assigned pattern, which leaves an Off Day to be looked up.
  return {lines:[line],floors:[{keys:[key],minimumMinor:0}],quantities:new Map([[key,{pricing:'rate' as const,unit:'hours' as const,value:{n:BigInt(6),d:BigInt(1)}}]]),
   counting:new Map([[key,{dayClass:index%2?null:'normal' as const,sourceDate:period.on(index),sequence:0,index:0,dayMinutes:null}]])};
 }));
}
async function measured(ids:readonly string[]){
 const lines=prepared(ids),seen=await observeStatements(()=>withTenant(ctx,tx=>applyOvertimeMonthlyLimitsTx(tx,ctx,batch,lines)));
 return {limits:seen.result,lines,statements:seen.statements.length-seen.transactions,ms:Math.round(seen.ms),captured:seen.statements};
}

describe('e51a0471 · the split reads a whole run at once',()=>{
 it('asks one question where no setting has a limit',async()=>{
  await limitGroup(f,{name:'Fictional group without a limit'});
  const all=await measured(employees);
  console.log('OVERTIME_LIMIT_BUDGET '+JSON.stringify({case:'no limit',employees:EMPLOYEES,statements:all.statements,ms:all.ms}));
  expect(all.limits.size).toBe(0);expect(all.statements).toBe(1);
  expect(all.lines.every(row=>row.lines.length===1&&!row.lines[0].monthlyLimit)).toBe(true);
 },120_000);
 it('1,000 employees cost the statements of 10, and each is paid 104 hours and 16',async()=>{
  const excess=await pricedEarning(f,{code:'OTX',name:'Fictional OT Excess Allowance',rule:{kind:'per_hour',rate:25}}),ruleId=await limitGroup(f,{name:'Fictional limited group',limit:limitOf(104,excess)});
  const trace=JSON.stringify({v:1,schedule:{ruleId,source:'default-shift'}});
  await owner.client.unsafe(`insert into attendance(tenant_id,employment_id,attendance_date,status,day_type,calc_trace)
   select e.tenant_id,e.id,$1::date+n,'present','workday',$2::jsonb from employment e cross join generate_series(-2,27) n where e.employee_code like 'FL-%'`,[period.from,trace]);
  await owner.client.unsafe('analyze attendance');
  const few=await measured(employees.slice(0,10)),all=await measured(employees);
  const slowest=(await explainStatements(all.captured,3)).filter(row=>row.executionMs!==null).sort((x,y)=>y.executionMs!-x.executionMs!).slice(0,3).map(row=>({ms:row.executionMs,sql:row.sql.replace(/\s+/g,' ').slice(0,160)}));
  console.log('OVERTIME_LIMIT_BUDGET '+JSON.stringify({case:'limit',few:few.statements,all:all.statements,fewMs:few.ms,allMs:all.ms,slowest}));
  expect(few.limits.size).toBe(10);expect(all.limits.size).toBe(EMPLOYEES);
  expect(all.statements,'the statements do not grow with the employees').toBe(few.statements);expect(all.statements).toBeLessThanOrEqual(BUDGET);
  for(const limit of all.limits.values())expect([limit.worked,limit.within,limit.above].map(overtimeLimitHoursText)).toEqual(['120.00','104.00','16.00']);
  const sum=(part:'within'|'above'|undefined)=>all.lines.flatMap(row=>row.lines).filter(line=>line.monthlyLimit?.part===part).reduce((total,line)=>total+Number(line.payableMinutes.numerator)/Number(line.payableMinutes.denominator),0);
  // 17 whole days, 2 hours of the 18th, then 4 hours of it and 2 whole days above.
  expect([sum(undefined),sum('within'),sum('above')]).toEqual([EMPLOYEES*17*360,EMPLOYEES*120,EMPLOYEES*960]);
 },240_000);
});

describe('e51a0471 · the setting reads all its companies at once',()=>{
 it('the page and a save with a limit cost 71 companies the statements of one',async()=>{
  const item=await pricedEarning(f,{code:'OTZ',name:'Fictional shared excess item',rule:{kind:'per_hour',rate:25}});
  const [user]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:'user_'+randomUUID(),personId:null}).returning({id:s.appUser.id});
  await owner.db.insert(s.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,companyId:b.companyId,role:'hr_admin'});
  const single:SessionContext={...adminCtx(b),userId:user.id,grants:[{role:'hr_admin',companyId:b.companyId}]},group:SessionContext={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]};
  await owner.db.insert(s.company).values(Array.from({length:70},(_,index)=>({tenantId:b.tenantId,legalName:`Fictional Company ${String(index).padStart(2,'0')} Sdn Bhd`})));
  const cost=async(as:SessionContext)=>{
   const ruleId=await scheduleGroup(f,'Fictional prepared group '+randomUUID().slice(0,8)),read=await observeStatements(()=>scheduleGroupOvertimeSetting(as,{ruleId}));
   expect(read.result.excessPayItems.find(row=>row.id===item)).toMatchObject({fits:true});
   const saved=await observeStatements(()=>saveScheduleGroupOvertimeSetting(as,{ruleId,setting:{...defaultScheduleOvertimeSetting('manual'),...limitOf(104,item)},expectedToken:read.result.token,reason:'Fictional setting'}));
   return {companies:saved.result.revisions.length,read:read.statements.length-read.transactions,save:saved.statements.length-saved.transactions};
  };
  const one=await cost(single),all=await cost(group);
  console.log('OVERTIME_LIMIT_BUDGET '+JSON.stringify({case:'setting',one,all}));
  expect([one.companies,all.companies]).toEqual([1,71]);expect([all.read,all.save]).toEqual([one.read,one.save]);
 },180_000);
});
