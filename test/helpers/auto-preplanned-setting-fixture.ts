/** Board cd72cebb — Schedule Groups with a dated Overtime Setting for the Auto Pre-Planned Overtime suites, saved through the real
 * services. A setting only accepts a future start by the database clock, so these suites use real dates counted from the day the
 * file started (dayFromToday), and `onDay` moves the process clock ahead for a later save. All names are invented. */
import {randomUUID} from 'node:crypto';
import {expect} from 'vitest';
import {withTenant,type SessionContext} from '../../db/client';
import * as schema from '../../db/schema';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {addDaysIso} from '../../lib/roster-month';
import {defaultScheduleOvertimeSetting,type ScheduleOvertimeSetting} from '../../lib/schedule-overtime-setting';
import {checkInTx,checkOutTx,readOvertimeCalculationTx,saveOvertimePatternAssignment,saveScheduleGroupOvertimeSetting,scheduleGroupOvertimeSetting} from '../../packs/attendance/service';
import {owner,type Base} from '../harness';
import {clockAt} from './auto-preplanned-fixture';
import {PLAIN_RULES,insertRevision,overtimeEarning,rulesPattern,versionOne,type FixtureOvertime} from './overtime-rules-fixture';

/** Read once, by the real clock: a test that moves the clock still counts its days from here. */
const STARTED=todayInKualaLumpur();
export const dayFromToday=(offset:number)=>addDaysIso(STARTED,offset);
/** Moves the process clock to 09:00 Kuala Lumpur, `offset` days on. The database clock stays; vi.useRealTimers() undoes it. */
export const onDay=(offset:number)=>clockAt(dayFromToday(offset));

/** An active fictional pattern (RM 12 an hour × 1.5, overtime after the shift) for everyone in the given companies, else the one company, from tomorrow. */
export async function activePattern(b:Base,ctx:SessionContext,companyIds?:string[]):Promise<string>{
 const scope={b,ctx,day:dayFromToday},versionId=await rulesPattern(scope,{earningId:await overtimeEarning(scope),name:'Fictional pattern',rules:PLAIN_RULES,...(companyIds?{companyIds}:{})});
 await saveOvertimePatternAssignment(ctx,{versionId,target:{type:'group',condition:{id:'everyone',type:'constant',value:true}},priority:100,from:dayFromToday(1),to:null});
 return versionId;
}
/** Saves the group's Overtime Setting, which starts the next day, and returns the id of the one company's revision. */
export async function saveOvertimeSetting(b:Base,ctx:SessionContext,p:{ruleId:string;over:Partial<ScheduleOvertimeSetting>}):Promise<string>{
 const setting:ScheduleOvertimeSetting={...defaultScheduleOvertimeSetting('auto'),...p.over},view=await scheduleGroupOvertimeSetting(ctx,{ruleId:p.ruleId});
 const saved=await saveScheduleGroupOvertimeSetting(ctx,{ruleId:p.ruleId,setting,expectedToken:view.token,reason:'Fictional setting'});
 const mine=saved.revisions.find(row=>row.companyId===b.companyId);
 expect(mine,'the setting of the one company').toBeDefined();
 return mine!.id;
}
/** The setting of a company that has not been switched over: it still holds its own calculation rules (version 1). */
export const ownRulesSetting=(b:Base,ctx:SessionContext,p:{ruleId:string;versionId:string;effectiveFrom:string;over:FixtureOvertime})=>
 insertRevision({b,ctx,day:dayFromToday},{ruleId:p.ruleId,ordinal:1,effectiveFrom:p.effectiveFrom,policy:versionOne(p.versionId,p.over)});
export async function clockOnSetting(b:Base,ctx:SessionContext,employmentId:string,date:string,direction:'in'|'out',time:string){
 const [capture]=await owner.db.insert(schema.attendanceClockCapture).values({tenantId:b.tenantId,employmentId,attendanceDate:date,direction,requestId:randomUUID(),
  commandDigest:'a'.repeat(64),serverRecordedAt:new Date(Date.parse(`${date}T${time}+08:00`))}).returning();
 return (direction==='in'?checkInTx:checkOutTx)(ctx,{employmentId,date,time,clockCaptureId:capture.id,preciseOrder:true});
}
/** What the Overtime Setting counts for one day; null when no dated setting counts it. */
export async function countedOvertime(ctx:SessionContext,employmentId:string,date:string){
 const row=(await withTenant(ctx,tx=>readOvertimeCalculationTx(tx,ctx,{employmentId,date})))?.calculation;
 return row?{outcome:row.outcome,durationOutcome:row.durationOutcome,payable:row.payableNumerator,transferable:row.transferable}:null;
}
export const transferableMinutes=(row:Awaited<ReturnType<typeof countedOvertime>>)=>row?.transferable?Number(row.payable):0;
