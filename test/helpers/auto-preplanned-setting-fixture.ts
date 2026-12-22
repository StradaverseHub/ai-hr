/** Board cd72cebb — Schedule Groups with a dated Overtime Setting for the Auto Pre-Planned Overtime suites, saved through the real
 * services. The Overtime Setting only accepts a future start by the database clock, so these suites use real dates counted from
 * today through the HR date owner (dayFromToday). All names are invented. */
import {randomUUID} from 'node:crypto';
import {expect} from 'vitest';
import {withTenant,type SessionContext} from '../../db/client';
import * as schema from '../../db/schema';
import {ATTENDANCE_POLICY_DAY_CLASSES} from '../../lib/attendance-group-policy';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {prepareOvertimeStarter} from '../../lib/overtime-pattern-starters';
import {addDaysIso} from '../../lib/roster-month';
import {defaultScheduleOvertimeSetting,type ScheduleOvertimeSetting} from '../../lib/schedule-overtime-setting';
import {requirePackFor} from '../../localization/registry';
import {activateOvertimePattern,checkInTx,checkOutTx,readOvertimeCalculationTx,saveOvertimePatternDraft,saveScheduleGroupOvertimeSetting,
 scheduleGroupOvertimeSetting,validateOvertimePatternActivation} from '../../packs/attendance/service';
import {createPayComponent} from '../../packs/payroll/service';
import {owner,type Base} from '../harness';

export const dayFromToday=(offset:number)=>addDaysIso(todayInKualaLumpur(),offset);

/** An activated fictional pattern (RM 12 an hour × 1.5) for the one company, from tomorrow. */
export async function activePattern(b:Base,ctx:SessionContext):Promise<string>{
 const pack=requirePackFor('MY'),seed=pack.payComponents.defaults.find(row=>row.code===pack.payComponents.backfillCodes.overtime)!;
 const earning=await createPayComponent(ctx,{...seed,code:'AUTO_OT',name:'Fictional overtime',label:'Fictional overtime'});
 const definition=prepareOvertimeStarter('ot15','day','earliest');definition.currency={code:'MYR',minorScale:2};
 definition.eligibility={id:'eligible',type:'constant',value:true};definition.rates[0].when={id:'rate_eligible',type:'constant',value:true};
 const tier=definition.rates[0].tiers[0];tier.mapping={earningItemId:earning.id,currency:'MYR'};
 if(tier.payment.method!=='hourly')throw Error('Retain the standard fixture formula');
 tier.payment.rate={id:'fictional_hourly',unit:'moneyPerHour',type:'literal',value:'12',currency:'MYR'};
 const draft=await saveOvertimePatternDraft(ctx,{draft:{code:'AUTO_'+randomUUID().slice(0,8),name:'Fictional pattern',creationCompanyId:b.companyId,companyIds:[b.companyId],definition}});
 const validation=await validateOvertimePatternActivation(ctx,{versionId:draft.versionId,expectedRevision:draft.revision});
 expect(validation.issues).toEqual([]);
 await activateOvertimePattern(ctx,{versionId:draft.versionId,expectedRevision:draft.revision,validationDigest:validation.validationDigest!,effectiveFrom:dayFromToday(1)});
 return draft.versionId;
}
/** Saves the group's Overtime Setting for the one company from `effectiveFrom`, and returns the id of its revision.
 *  `versionId` null is for Manual approval, which has no pattern. */
export async function saveOvertimeSetting(b:Base,ctx:SessionContext,p:{ruleId:string;versionId:string|null;effectiveFrom:string;over:Partial<ScheduleOvertimeSetting>}):Promise<string>{
 const setting:ScheduleOvertimeSetting={...defaultScheduleOvertimeSetting(p.versionId),approval:'auto',afterShift:true,roundingMode:'none',roundingStep:null,
  patternVersionIds:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,p.versionId])) as ScheduleOvertimeSetting['patternVersionIds'],...p.over};
 const view=await scheduleGroupOvertimeSetting(ctx,{ruleId:p.ruleId});
 const saved=await saveScheduleGroupOvertimeSetting(ctx,{ruleId:p.ruleId,scope:{kind:'companies',companyIds:[b.companyId]},effectiveFrom:p.effectiveFrom,setting,expectedToken:view.token,reason:'Fictional setting'});
 return saved.revisions[0].id;
}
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
