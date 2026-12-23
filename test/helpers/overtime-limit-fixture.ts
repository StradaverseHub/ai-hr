/** Board e51a0471 — the shared fictional setup of the Limitation of Overtime Work tests: one Schedule Group on Auto whose
 * setting may hold a monthly maximum, one Overtime Pattern with a range by the hour, a company with its own overtime cut-off
 * period, and real clocks, transfers and payslips. The shift is 09:00 to 18:00 every day; time before and after it counts. */
import {and,eq} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../../db/client';
import * as s from '../../db/schema';
import {setAttendancePolicy} from '../../core/attendance';
import {setPayrollConfig} from '../../core/payroll-config';
import {assignDefaultShift,createShift,setEmploymentScheduleGroup,setRestDay} from '../../core/roster';
import {saveScheduleGroupControl} from '../../core/schedule-group-controls';
import {payItemLinesForBuckets,storedComponentLines} from '../../core/payslip-earning-lines';
import {setStatutoryProfileMY} from '../../localization/my/statutory';
import {addCalendarDays} from '../../lib/hr-date-calendar';
import type {OvertimeSettingsRow} from '../../lib/overtime-pattern-settings';
import {createBatch,transferOvertimePatternToPayroll} from '../../packs/payroll/service';
import {readOvertimeCalculationTx} from '../../packs/attendance/service';
import {owner} from '../harness';
import {PLAIN_RULES,assignPattern,clock,insertRevision,rulesPattern,rulesWorker,scheduleGroup,versionTwo,type FixtureScope} from './overtime-rules-fixture';

export const REASON='Fictional overtime limit day';
/** One overtime cut-off period of a month: `on(0)` is its first day. */
export type LimitWindow={from:string;to:string;period:string;on:(offset:number)=>string};
const nextMonth=(month:string)=>{const [y,m]=month.split('-').map(Number);return m===12?`${y+1}-01`:`${y}-${String(m+1).padStart(2,'0')}`;};
export const cutOffWindow=(from:string):LimitWindow=>{const period=nextMonth(from.slice(0,7)),on=(offset:number)=>addCalendarDays(from,offset);
 return {from,to:addCalendarDays(period+from.slice(7),-1),period,on};};
/** Gives the company an overtime cut-off period that starts two to five days from now, so that everything in it is saved ahead of
 * it, and returns that period. It crosses a month end on every date but the 1st. */
export async function openCutOffPeriod(f:FixtureScope,companyId=f.b.companyId):Promise<LimitWindow>{
 const from=[2,3,4,5].map(f.day).find(date=>Number(date.slice(8))<=28)!;
 await setPayrollConfig(f.ctx,{companyId,overtimeCutOffDay:Number(from.slice(8))});
 return cutOffWindow(from);
}
export const byHour=(earningItemId:string):OvertimeSettingsRow=>({from:'0',to:'',rounding:'none',roundTo:'',unit:'hours',earningItemId,remark:''});
export const limitOf=(hours:number,excessPayItemId:string)=>({monthlyLimit:{maximumMinutes:hours*60,excessPayItemId}});
/** The setting as saved for a company that takes its rules from Overtime Patterns; without a limit it writes no key at all. */
export function settingPolicy(limit?:ReturnType<typeof limitOf>){const policy=versionTwo();return {...policy,overtime:{...policy.overtime,...limit}};}
export async function limitGroup(f:FixtureScope,p:{name:string;limit?:ReturnType<typeof limitOf>;companyId?:string}){
 const ruleId=await scheduleGroup(f,p.name);
 await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:f.day(1),policy:settingPolicy(p.limit),...(p.companyId?{companyId:p.companyId}:{})});
 return ruleId;
}
export function hourPattern(f:FixtureScope,p:{name:string;itemId:string;rows?:OvertimeSettingsRow[];dayHours?:string;companyIds?:string[]}){
 return rulesPattern(f,{earningId:'',name:p.name,rules:{...PLAIN_RULES,beforeShift:true},ranges:{rows:p.rows??[byHour(p.itemId)],dayHours:p.dayHours??''},...(p.companyIds?{companyIds:p.companyIds}:{})});
}
let person=1000;
export async function limitWorker(f:FixtureScope,p:{ruleId:string;versionId:string;name:string;companyId?:string;departmentId?:string}){
 const employmentId=await rulesWorker(f,p.ruleId,p.name,{companyId:p.companyId,departmentId:p.departmentId});await assignPattern(f,p.versionId,[employmentId]);
 const [row]=await owner.db.select({personId:s.employment.personId}).from(s.employment).where(eq(s.employment.id,employmentId));
 await setStatutoryProfileMY(f.ctx,{personId:row.personId,icNumber:'90010101'+String(++person)});
 return employmentId;
}
const clockText=(minutes:number)=>`${String(Math.floor(minutes/60)).padStart(2,'0')}:${String(minutes%60).padStart(2,'0')}:00`;
/** Clocks a day with exactly these minutes outside the shift: after 18:00 first, and before 09:00 once the evening is full at 23:45.
 * A day with both is recorded as two parts, the morning first, and each part is a line of its own. */
export async function overtimeDay(f:FixtureScope,employmentId:string,date:string,minutes:number){
 const evening=Math.min(minutes,345),morning=minutes-evening;
 await clock(f,employmentId,date,'in',clockText(540-morning));await clock(f,employmentId,date,'out',clockText(1080+evening));
}
/** Clocks an evening only, from 18:00 for whole hours: the same time however the day is measured, inside or outside a shift. */
export async function evening(f:FixtureScope,employmentId:string,date:string,hours:number){
 await clock(f,employmentId,date,'in','18:00:00');await clock(f,employmentId,date,'out',clockText(1080+hours*60));
}
/** The company's working day, 09:00 to 18:00 without a break: what a day without a shift of its own is measured by. */
export const companyDay=(f:FixtureScope)=>setAttendancePolicy(f.ctx,{companyId:f.b.companyId,workStart:'09:00',workEnd:'18:00',breakMinutes:0,lateAfter:'09:00',halfDayBefore:'13:00',workingDays:[1,2,3,4,5,6,7]});
let shiftNumber=0;
/** A 09:00 to 18:00 shift of a group; on `offOn` it has its weekly Off Day. */
export async function groupShift(f:FixtureScope,ruleId:string,offOn?:string){
 const off=offOn?new Date(offOn+'T00:00:00Z').getUTCDay()||7:0,index=++shiftNumber;
 return (await createShift(f.ctx,{code:'LIMIT_'+index,name:'Fictional limit shift '+index,startTime:'09:00',endTime:'18:00',breakMinutes:0,weeklyPattern:[1,2,3,4,5,6,7].filter(n=>n!==off),...(off?{offPattern:[off]}:{}),ruleId})).id;
}
/** Gives an employee a shift with a weekly Off Day on this date. In the group in their own right, the group's setting works that day
 * out; in it through their shift only, their own pattern does, because a day off has no shift to bring the group with it. */
export async function weeklyOffDay(f:FixtureScope,ruleId:string,employmentId:string,date:string,inGroup:'ownRight'|'throughShift'){
 await companyDay(f);if(inGroup==='ownRight')await setEmploymentScheduleGroup(f.ctx,{employmentId,attendanceRuleId:ruleId});
 await assignDefaultShift(f.ctx,{employmentId,shiftId:await groupShift(f,ruleId,date)});
}
/** Days on the shift of a group that has no Overtime Setting: their overtime is worked out by the employee's own pattern. On
 * `offOn`, one of them, HR marks an Off Day. Payroll keeps three days from the start of such a day apart from days under a setting
 * (overtime_policy_legacy_possible_overlap), so the next day under one is at least three days later. */
export async function daysWithoutSetting(f:FixtureScope,employmentId:string,dates:readonly string[],offOn:string){
 const shiftId=await groupShift(f,await scheduleGroup(f,'Fictional group without a setting')),of={tenantId:f.b.tenantId,employmentId};
 await companyDay(f);await owner.db.insert(s.rosterAssignment).values(dates.map(shiftDate=>({...of,shiftId,shiftDate})));
 await owner.db.insert(s.attendanceDayAdjustment).values({...of,attendanceDate:offOn,dayKind:'off_day',reason:REASON,updatedBy:'fixture'});
}
/** How a recorded day was worked out and what its schedule was. */
export async function recordedAs(employmentId:string,date:string){
 const [row]=await owner.client<{kind:string;day:string;source:string|null}[]>`select c.binding_kind as kind,a.day_type::text as day,a.calc_trace#>>'{schedule,source}' as source from attendance a
  join attendance_overtime_source o on o.attendance_id=a.id join attendance_overtime_calculation c on c.id=o.current_calculation_id where a.employment_id=${employmentId}::uuid and a.attendance_date=${date}::date`;
 return row&&{...row};
}
/** A rostered rest day of an employee who is in the group in their own right, as well as through their shift. It has no shift of its
 * own, so its hours lie on the company's working day, which has no break here: all of 09:00 to 18:00 is rest-day overtime. */
export async function ownRestDay(f:FixtureScope,ruleId:string,employmentId:string,date:string){
 await companyDay(f);
 await setEmploymentScheduleGroup(f.ctx,{employmentId,attendanceRuleId:ruleId});await saveScheduleGroupControl(f.ctx,{ruleId,kind:'duty',enabled:true});await setRestDay(f.ctx,{employmentId,shiftDate:date});
}
/** The day as recorded, for a transfer and for comparing it before and after payroll. */
export async function recordedDay(ctx:SessionContext,employmentId:string,date:string){
 const read=await withTenant(ctx,tx=>readOvertimeCalculationTx(tx,ctx,{employmentId,date}));if(!read?.calculation)throw Error('Expected a recorded calculation on '+date);
 return {id:read.calculation.id,revision:read.source.revision,minutes:read.calculation.payableNumerator+'/'+read.calculation.payableDenominator};
}
export const openRun=async(ctx:SessionContext,companyId:string,payPeriod:string)=>(await createBatch(ctx,{companyId,payPeriod})).batchId;
export async function sendDays(ctx:SessionContext,batchId:string,employmentId:string,dates:readonly string[]){
 for(const date of dates){const at=await recordedDay(ctx,employmentId,date);
  await transferOvertimePatternToPayroll(ctx,{employmentId,date,expectedCalculationId:at.id,expectedSourceRevision:at.revision,batchId,reason:REASON});}
}
/** Clocks the days (offsets in the period, with their minutes) and sends them to the run. */
export async function workAndSend(f:FixtureScope,batchId:string,employmentId:string,days:readonly (readonly [string,number])[]){
 for(const [date,minutes] of days)await overtimeDay(f,employmentId,date,minutes);
 await sendDays(f.ctx,batchId,employmentId,days.map(([date])=>date));
}
export async function payslipOf(batchId:string,employmentId:string){
 const [row]=await owner.db.select().from(s.payslip).where(and(eq(s.payslip.batchId,batchId),eq(s.payslip.employmentId,employmentId)));if(!row)throw Error('Expected a payslip');
 return row;
}
/** The overtime lines of a payslip as its screens and its file read them, added up per pay item: hours (or days) and ringgit. */
export function overtimeItems(statutory:unknown){
 const out:Record<string,{qty:number|null;unit:string|null;amount:string;lines:number}>={};
 for(const line of payItemLinesForBuckets(storedComponentLines(statutory),['ot'])){
  const known=out[line.code!],shown=line.detail??line.inputQuantity??null,cents=Math.round(Number(known?.amount??0)*100)+Math.round(line.amount*100);
  const qty=!shown||known&&known.qty===null?null:Math.round(((known?.qty??0)+shown.qty)*100)/100;
  out[line.code!]={qty,unit:shown?.unit??known?.unit??null,amount:(cents/100).toFixed(2),lines:(known?.lines??0)+1};
 }
 return out;
}
