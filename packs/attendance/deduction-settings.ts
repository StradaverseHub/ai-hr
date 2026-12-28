/** Board 9f9e4adb — what a Schedule Group deducts from pay for Late In, Early Out and Absent: the one reader and the one writer
 * of attendance_deduction_revision. Rows are only added. Each says from which day it applies, today or later, so attendance of an
 * earlier day never gets a deduction from it (standingDeductionSettings in lib/attendance-deduction.ts says which row decides a
 * day). The Pay Items are judged by Payroll (attendanceDeductionItemsTx); names and reasons come back, never an amount.
 *
 * WHO. Everybody who may open the Schedule Group sees it; only an HR administrator, who may save the Attendance section, saves
 * it. The table's own row security says the same. */
import {eq} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../../db/client';
import {actorOf,appendEvent} from '../../db/events';
import {attendanceDeductionRevision,attendanceRule} from '../../db/schema';
import {lockAccessConfigurationWriteTx} from '../../core/access-configuration-lock';
import {isModuleEnabled,settingEnabled} from '../../core/entitlements';
import {isAdmin} from '../../lib/authz-model';
import {isCalendarDate} from '../../lib/calendar-date';
import {addCalendarMonths,todayInKualaLumpur} from '../../lib/hr-date';
import {attendanceDeductionSettingOn,isAttendanceDeductionMethod,standingDeductionSettings,type AttendanceDeductionItemProblem,type AttendanceDeductionMethod,type AttendanceDeductionSetting} from '../../lib/attendance-deduction';
import {attendanceDeductionItemsTx,type AttendanceDeductionItem} from '../payroll/service';
import {attendanceDeductionRevisionsTx} from './deduction-days';

/** A Pay Item as the attendance screen shows it: its code and name, and nothing else of it. */
export type AttendanceDeductionChoice={id:string;code:string;name:string;
 /** Only some companies may use it. */
 limited:boolean};
export type SavedAttendanceDeductionItem=AttendanceDeductionChoice&{problem:AttendanceDeductionItemProblem|null};
export type AttendanceDeductionView={id:string;effectiveFrom:string;savedOn:string;minutes:SavedAttendanceDeductionItem|null;method:AttendanceDeductionMethod|null;absent:SavedAttendanceDeductionItem|null;
 /** current: decides today. scheduled: starts later. earlier: decided the days before. replaced: another save came before it started. */
 state:'current'|'scheduled'|'earlier'|'replaced'};
export type AttendanceDeductionSettings={ruleId:string;today:string;
 /** What was saved last; the form starts from it. Null: nothing was ever saved, so nothing is deducted. */
 latest:AttendanceDeductionView|null;
 /** Every save, the newest first. */
 history:AttendanceDeductionView[];
 minutesItems:AttendanceDeductionChoice[];absentItems:AttendanceDeductionChoice[];
 /** Deduction items in use that cannot work out an amount from minutes, or from days. */
 minutesLeftOut:string[];absentLeftOut:string[];
 /** false: Payroll does not add one-off transactions to payslips here, so nothing would be deducted. */
 payable:boolean};

/** Whether a line of Payroll Transaction Entry reaches the payslip at all. Without it a saved setting would deduct nothing. */
export const attendanceDeductionPayable=(ctx:SessionContext)=>settingEnabled(ctx,'payroll.individual_txn_pay_enabled')&&isModuleEnabled(ctx,'typed_pay_components');

export type AttendanceDeductionSettingProblem=
 |{field:'minutes'|'absent';reason:'required'|'notFound'|AttendanceDeductionItemProblem;item?:string}
 |{field:'method'|'effectiveFrom';reason:'invalid'}
 |{field:'effectiveFrom';reason:'past'}
 |{field:'form';reason:'changed'|'notPayable'};
export class AttendanceDeductionSettingError extends Error{
 constructor(readonly problem:AttendanceDeductionSettingProblem){super(`Attendance deduction refused: ${problem.field} ${problem.reason}.`);this.name='AttendanceDeductionSettingError';}
}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const label=(item:{code:string;name:string})=>`${item.code} · ${item.name}`;

export function attendanceDeductionSettings(ctx:SessionContext,ruleId:string):Promise<AttendanceDeductionSettings>{return withTenant(ctx,tx=>attendanceDeductionSettingsTx(tx,ctx,ruleId));}
/** Two statements. */
export async function attendanceDeductionSettingsTx(tx:Tx,ctx:SessionContext,ruleId:string):Promise<AttendanceDeductionSettings>{
 const today=todayInKualaLumpur(),rows=await attendanceDeductionRevisionsTx(tx,ctx,ruleId);
 const items=await attendanceDeductionItemsTx(tx,ctx,{offered:true,itemIds:rows.flatMap(row=>[row.minutesComponentId,row.absentComponentId]).filter((id):id is string=>!!id)});
 const byId=new Map(items.map(item=>[item.id,item])),standing=standingDeductionSettings(rows),current=attendanceDeductionSettingOn(rows)(ruleId,today);
 const choice=(item:AttendanceDeductionItem):AttendanceDeductionChoice=>({id:item.id,code:item.code,name:item.name,limited:item.companyIds!==null});
 const saved=(id:string|null,kind:'minutes'|'absent'):SavedAttendanceDeductionItem|null=>{const item=id?byId.get(id):undefined;return item?{...choice(item),problem:item[kind]}:null;};
 const view=(row:AttendanceDeductionSetting):AttendanceDeductionView=>({id:row.id,effectiveFrom:row.effectiveFrom,savedOn:row.savedOn,minutes:saved(row.minutesComponentId,'minutes'),method:row.minutesMethod,absent:saved(row.absentComponentId,'absent'),
  state:!standing.includes(row)?'replaced':row===current?'current':row.effectiveFrom>today?'scheduled':'earlier'});
 const history=rows.map(view).reverse(),offered=(kind:'minutes'|'absent')=>items.filter(item=>item[kind]===null).map(choice);
 // Only the items somebody might look for: a deduction item in use, that has no way to work out an amount.
 const leftOut=(kind:'minutes'|'absent')=>items.filter(item=>item[kind]==='noAmount').map(label);
 return {ruleId,today,latest:history[0]??null,history,minutesItems:offered('minutes'),absentItems:offered('absent'),minutesLeftOut:leftOut('minutes'),absentLeftOut:leftOut('absent'),payable:attendanceDeductionPayable(ctx)};
}

export type AttendanceDeductionInput={ruleId:string;
 /** The save the form was opened on (AttendanceDeductionSettings.latest); null when there was none. */
 expectedRevisionId:string|null;
 minutesComponentId:string|null;minutesMethod:string|null;deductAbsent:boolean;absentComponentId:string|null;effectiveFrom:string};
/** Save a group's setting from a day, today or later. Nothing is written when nothing changed, so the rest of the section can be
 * saved without choosing a date again. Payroll that was processed already is not touched: it uses the new setting for the days
 * it applies to when it is processed again, and closed payroll never. */
export async function saveAttendanceDeductionSettingTx(tx:Tx,ctx:SessionContext,p:AttendanceDeductionInput):Promise<{changed:boolean;effectiveFrom:string|null}>{
 if(!isAdmin(ctx))throw new Error('Only an HR administrator can change Schedule Group settings.');
 const refuse:(problem:AttendanceDeductionSettingProblem)=>never=problem=>{throw new AttendanceDeductionSettingError(problem);};
 // The locks of every other save of the group (updateAttendanceRuleSection), in its order.
 await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
 const [rule]=await tx.select({id:attendanceRule.id}).from(attendanceRule).where(eq(attendanceRule.id,p.ruleId)).limit(1).for('update');
 if(!rule)throw new Error('Schedule Group not found.');
 const today=todayInKualaLumpur(),latest=(await attendanceDeductionRevisionsTx(tx,ctx,p.ruleId)).at(-1)??null;
 const minutes=p.minutesComponentId||null,absent=p.deductAbsent?p.absentComponentId||null:null;
 if(p.deductAbsent&&!absent)refuse({field:'absent',reason:'required'});
 const method=minutes?isAttendanceDeductionMethod(p.minutesMethod)?p.minutesMethod:refuse({field:'method',reason:'invalid'}):null;
 const same=latest?latest.minutesComponentId===minutes&&latest.minutesMethod===method&&latest.absentComponentId===absent:!minutes&&!absent;
 // A setting that has started goes on; only one that has not started can be given another first day.
 if(same&&(!latest||latest.effectiveFrom<=today||latest.effectiveFrom===p.effectiveFrom))return {changed:false,effectiveFrom:latest?.effectiveFrom??null};
 if((latest?.id??null)!==p.expectedRevisionId)refuse({field:'form',reason:'changed'});
 // A year such as 2926 would switch the deduction off for good without a word.
 if(!isCalendarDate(p.effectiveFrom)||p.effectiveFrom>addCalendarMonths(today,24))refuse({field:'effectiveFrom',reason:'invalid'});
 if(p.effectiveFrom<today)refuse({field:'effectiveFrom',reason:'past'});
 if((minutes||absent)&&!attendanceDeductionPayable(ctx))refuse({field:'form',reason:'notPayable'});
 const items=new Map((await attendanceDeductionItemsTx(tx,ctx,{itemIds:[minutes,absent].filter((id):id is string=>!!id&&UUID.test(id))})).map(item=>[item.id,item]));
 for(const [field,id] of [['minutes',minutes],['absent',absent]] as const){
  if(!id)continue;const item=items.get(id.toLowerCase());
  if(!item)return refuse({field,reason:'notFound'});
  const reason=item[field];if(reason)refuse({field,reason,item:label(item)});
 }
 const [saved]=await tx.insert(attendanceDeductionRevision).values({tenantId:ctx.tenantId,ruleId:p.ruleId,ordinal:(latest?.ordinal??0)+1,effectiveFrom:p.effectiveFrom,savedOn:today,
  minutesComponentId:minutes,minutesMethod:method,absentComponentId:absent,createdBy:ctx.userId!}).returning({id:attendanceDeductionRevision.id});
 const facts=(row:{effectiveFrom:string;minutesComponentId:string|null;minutesMethod:string|null;absentComponentId:string|null})=>({effectiveFrom:row.effectiveFrom,minutesPayItemId:row.minutesComponentId,method:row.minutesMethod,absentPayItemId:row.absentComponentId});
 await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'attendance-rule',aggregateId:p.ruleId,eventType:'attendance-rule.payroll-deduction.saved',actor:actorOf(ctx),
  payload:{revisionId:saved.id,before:latest?{revisionId:latest.id,...facts(latest)}:null,after:facts({effectiveFrom:p.effectiveFrom,minutesComponentId:minutes,minutesMethod:method,absentComponentId:absent})}});
 return {changed:true,effectiveFrom:p.effectiveFrom};
}
