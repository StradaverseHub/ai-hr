/** Board b0cdd1da — the shift and the Schedule Group of a day are worked out twice for OT Claimable Condition: for one employee and many
 * dates when a request is filed (core/attendance.ts overtimeClaimsForDatesTx), and for many employees on one day in "Check matches"
 * (overtimeClaimSchedulesSql). This holds the two equal for every way a day gets its shift, and checks both against the answer
 * written here by hand. A real migrated database; every name is invented. */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {overtimeClaimSchedulesSql} from '../core/attendance';
import {createAttendanceRule,type AttendanceRuleInput} from '../core/attendance-rule';
import {getScheduleRotation,saveScheduleRotation} from '../core/attendance-rotation';
import {hireEmployee} from '../core/org';
import {assignDefaultShift,assignShift,createShift,setRestDay} from '../core/roster';
import {assignEmployeeShiftDated} from '../core/shift-arrangement';
import {ensureStandardRule} from '../packs/attendance/service';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {day} from './helpers/overtime-application-fixture';
import {claimsOf,template} from './helpers/overtime-claim-fixture';

const rule=(name:string):AttendanceRuleInput=>({name,lateGracePeriodMinutes:0,lateAfterMinutes:0,lateDeductMinutes:0,includeGraceInLateness:false,earlyGracePeriodMinutes:0,
 earlyAfterMinutes:0,earlyDeductMinutes:0,includeGraceInEarlyOut:false,applyToEarlyOt:false,otRows:[]});
let b:Base,hr:SessionContext;
const people:Record<string,string>={},named:Record<string,string>={};
const DATES=[8,9,10,11,12].map(day);
/** By person: the shift and the Schedule Group of each of DATES. */
const expected:Record<string,[string|null,string][]>={
 'no shift at all':DATES.map(()=>[null,'Standard']),
 'the usual shift':DATES.map(()=>['Day','Standard']),
 'the usual shift of a group':DATES.map(()=>['Night','Night group']),
 'their own group':DATES.map(()=>['Day','Own group']),
 'a roster, a rest day and an adjustment':[['Night','Night group'],['Day','Standard'],['Night','Night group'],['Day','Standard'],['Day','Standard']],
 'a dated arrangement':[['Day','Standard'],['Day','Standard'],['Night','Night group'],['Night','Night group'],['Night','Night group']],
 // The product's own rule for a date before the first recorded arrangement: the earliest one answers (core/shift-arrangement-resolve.ts).
 'an arrangement that starts later':DATES.map(()=>['Night','Night group']),
 'a rotation':[['Early','Rotating group'],['Late','Rotating group'],['Early','Rotating group'],['Early','Rotating group'],['Early','Rotating group']],
};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'attendance','active');hr={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]};
 const group=async(name:string)=>{const made=await createAttendanceRule(hr,rule(name));named[made.id]=name;return made.id;};
 const standard=(await ensureStandardRule(hr)).id;named[standard]='Standard';
 const night=await group('Night group'),own=await group('Own group'),rotating=await group('Rotating group');
 const shift=async(name:string,startTime:string,endTime:string,ruleId:string)=>{
  const made=await createShift(hr,{code:name.toUpperCase(),name,startTime,endTime,breakMinutes:0,weeklyPattern:[1,2,3,4,5,6,7],ruleId});named[made.id]=name;return made.id;
 };
 // A roster is only written for a group that has Duty Roster Control on.
 await withTenant(hr,tx=>tx.update(s.attendanceRule).set({dutyRosterControl:true}));
 const dayShift=await shift('Day','09:00','18:00',standard),nightShift=await shift('Night','20:00','23:00',night);
 const early=await shift('Early','06:00','14:00',rotating),late=await shift('Late','14:00','22:00',rotating);
 const hire=async(name:string,shiftId:string|null)=>{
  const {employmentId}=await hireEmployee(hr,{person:{fullName:`Fictional ${name}`,primaryEmail:`${randomUUID()}@fixture.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:day(-400)});
  people[name]=employmentId;if(shiftId)await assignDefaultShift(hr,{employmentId,shiftId});return employmentId;
 };
 await hire('no shift at all',null);await hire('the usual shift',dayShift);await hire('the usual shift of a group',nightShift);
 await owner.db.update(s.employment).set({attendanceRuleId:own}).where(eq(s.employment.id,await hire('their own group',dayShift)));
 const rostered=await hire('a roster, a rest day and an adjustment',dayShift);
 await assignShift(hr,{employmentId:rostered,shiftDate:DATES[0],shiftId:nightShift});
 await setRestDay(hr,{employmentId:rostered,shiftDate:DATES[1]});
 await owner.db.insert(s.attendanceDayAdjustment).values({tenantId:b.tenantId,employmentId:rostered,attendanceDate:DATES[2],shiftId:nightShift,reason:'Fictional change of shift',updatedBy:'fixture'});
 const arranged=await hire('a dated arrangement',null);
 await assignEmployeeShiftDated(hr,{employmentId:arranged,shiftId:dayShift,shiftType:'fixed',effectiveFrom:day(-30)});
 await assignEmployeeShiftDated(hr,{employmentId:arranged,shiftId:nightShift,shiftType:'fixed',effectiveFrom:DATES[2]});
 await assignEmployeeShiftDated(hr,{employmentId:await hire('an arrangement that starts later',dayShift),shiftId:nightShift,shiftType:'fixed',effectiveFrom:DATES[2]});
 const turning=await hire('a rotation',early);
 await owner.db.update(s.employment).set({attendanceRuleId:rotating}).where(eq(s.employment.id,turning));
 await saveScheduleRotation(hr,{ruleId:rotating,expectedRevision:(await getScheduleRotation(hr,rotating)).revision,allowedShiftIds:[early,late],
  cycle:{unit:'day',length:4,effectiveFrom:DATES[0],anchorDate:DATES[0],days:[{kind:'full',shiftId:early},{kind:'full',shiftId:late},{kind:'off',shiftId:null},{kind:'rest',shiftId:null}]}});
 // A template that asks for a shift and a group, so that both are read for every request; it matches nobody here.
 await template(hr,{entitlement:'none',shiftIds:[dayShift],criteria:{employmentTypes:['intern']}});
 await template(hr,{entitlement:'none',scheduleGroupIds:[own],criteria:{employmentTypes:['intern']}});
},240_000);
afterAll(closeAll);

const label=(shiftId:string|null,groupId:string|null)=>[shiftId===null?null:named[shiftId]??shiftId,groupId===null?null:named[groupId]??groupId];

describe('the shift and the Schedule Group of a day',()=>{
 it('are the ones a request is decided by',async()=>{
  const answers:Record<string,unknown>={};
  for(const [name,employmentId] of Object.entries(people)){
   const claims=await claimsOf(hr,employmentId,...DATES);
   answers[name]=DATES.map(date=>{const claim=claims.get(date)!;return label(claim.shiftId,claim.scheduleGroupId);});
  }
  expect(answers).toEqual(expected);
 },120_000);
 it('are the same in "Check matches", for every employee on each date',async()=>{
  const answers:Record<string,unknown[]>=Object.fromEntries(Object.keys(people).map(name=>[name,[]]));
  for(const date of DATES){
   const rows=await withTenant(hr,async tx=>{
    const day=await overtimeClaimSchedulesSql(tx,date);
    return Array.from(await tx.execute<{id:string;shift_id:string|null;group_id:string|null}>(sql`select employment.id::text,${day.shiftId}::text as shift_id,${day.scheduleGroupId}::text as group_id from employment ${day.join}`));
   });
   for(const [name,employmentId] of Object.entries(people)){const [row,...more]=rows.filter(one=>one.id===employmentId);expect(more,name).toEqual([]);answers[name].push(label(row.shift_id,row.group_id));}
  }
  expect(answers).toEqual(expected);
 },120_000);
});
