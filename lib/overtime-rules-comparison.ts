/** Board 94b2edd0 — the check HR reads before a company takes its overtime rules from Overtime Patterns: its stored shapes
 * (tables of migration 10440) and the list of what each Schedule Group needs. No minutes or money are worked out here. */
import {ATTENDANCE_POLICY_DAY_CLASSES,attendanceGroupPolicyCalculationRules,type AttendanceGroupPolicy,type AttendancePolicyDayClass} from './attendance-group-policy';
import type {OvertimePatternCalculationRules} from './overtime-pattern-calculation-rules';

export const OVERTIME_RULES_COMPARISON_JOB='overtime_rules_comparison';
/** Why a recorded day could not be worked out the proposed way. `noSetting`: no Overtime Setting applied to its Schedule Group yet;
 * `manualThen`: the group was on Manual on that day. `dayChanged`: its schedule or records are not the ones it was calculated
 * from; `notPriced`: the minutes are known, the money is not. */
export const OVERTIME_DAY_UNAVAILABLE=['noSetting','manualThen','noPattern','patternConflict','rulesMissing','dayChanged','notPriced','notRecalculated'] as const;
export type OvertimeDayUnavailable=typeof OVERTIME_DAY_UNAVAILABLE[number];
/** Overtime of one pay item that Payroll prices from minutes, hours or days: the quantity paid, and with the pattern's rules. `paid`
 * is null when a day's overtime was recorded without an amount, so what was paid is not known. */
export type OvertimeRulesQuantity={componentId:string;unit:'minutes'|'hours'|'days';paid:number|null;proposed:number};
/** One recorded day compared (packs/attendance/overtime-comparison.ts). Money is in minor units of the company's currency; null
 * when it is not known, as for a day with `quantities`, which only Payroll prices. A day with no proposed minutes was not
 * compared: `reason` says why. `groupId` is the Schedule Group the day belongs to. */
export type OvertimeComparedDay={date:string;groupId:string|null;paidMinutes:number;proposedMinutes:number|null;paidMinorUnits:number|null;proposedMinorUnits:number|null;
 amount:'same'|'different'|'unavailable';reason?:OvertimeDayUnavailable;quantities?:OvertimeRulesQuantity[];
 /** 67038202: the minutes the pattern's Overtime Minute Deduction takes off this day; absent when it takes none. The day was compared,
  * so this is not a `reason`: it only says where the difference comes from. */
 minutesDeducted?:number};
/** One attendance day of the stored report that would not come out the same. It holds no money: the month's amounts are kept
 * apart for payroll administrators. `reason` is set when the day could not be worked out again. */
export type OvertimeRulesComparedDay=Pick<OvertimeComparedDay,'date'|'paidMinutes'|'proposedMinutes'|'amount'|'reason'|'minutesDeducted'>;
/** The days of a month that were not compared, counted by reason. */
export type OvertimeRulesNotCompared=Partial<Record<OvertimeDayUnavailable,number>>;
export type OvertimeRulesMonth={paidMinutes:number;proposedMinutes:number;daysCompared:number;daysDiffering:number;daysUnavailable:number;
 amountState:'same'|'different'|'unavailable';paidMinorUnits:number|null;proposedMinorUnits:number|null;days:OvertimeRulesComparedDay[];
 notCompared:OvertimeRulesNotCompared;/** Compared days per Schedule Group. */groupDays:Record<string,number>;quantities:OvertimeRulesQuantity[]};
const notCompared=(day:OvertimeComparedDay)=>day.proposedMinutes===null;
const wasPaid=(day:OvertimeComparedDay)=>day.paidMinutes>0||day.paidMinorUnits!==0;
const dayDiffers=(day:OvertimeComparedDay)=>notCompared(day)?wasPaid(day):day.amount!=='same'||day.proposedMinutes!==day.paidMinutes;
const rounded=(value:number)=>Math.round(value*10_000)/10_000;
/** Whether a compared day's amount is known: as money, or as quantities that Payroll prices. */
const paidKnown=(day:OvertimeComparedDay)=>day.paidMinorUnits!==null||!!day.quantities?.length&&day.quantities.every(row=>row.paid!==null);
const proposedKnown=(day:OvertimeComparedDay)=>day.proposedMinorUnits!==null||!!day.quantities?.length;
/** An employee's month from its days. Only a day with proposed minutes is a compared day. Every other day is counted with its
 * reason, never as "no difference"; when something was paid for it, it is listed as well and needs a reason to be accepted. */
export function overtimeRulesMonth(all:readonly OvertimeComparedDay[]):OvertimeRulesMonth{
 // A day nobody paid and nobody compared says nothing about the month's minutes or money.
 const days=all.filter(day=>!notCompared(day)||wasPaid(day)),compared=days.filter(day=>!notCompared(day)),differing=days.filter(dayDiffers);
 const sum=(pick:(day:OvertimeComparedDay)=>number|null)=>days.reduce((total,day)=>total+(pick(day)??0),0);
 const left:OvertimeRulesNotCompared={},groupDays:Record<string,number>={},quantities=new Map<string,OvertimeRulesQuantity>();
 for(const day of all)if(notCompared(day)&&day.reason)left[day.reason]=(left[day.reason]??0)+1;
 for(const day of compared)if(day.groupId)groupDays[day.groupId]=(groupDays[day.groupId]??0)+1;
 // Quantities are the month's totals: one day without a proposed amount leaves none, and one day whose paid amount is not known
 // leaves the paid total unknown, never smaller than it was.
 const allPaid=days.every(paidKnown);
 if(days.every(proposedKnown))for(const row of days.flatMap(day=>day.quantities??[])){
  const key=row.componentId+':'+row.unit,total=quantities.get(key)??{...row,paid:allPaid?0:null,proposed:0};
  quantities.set(key,{...total,paid:total.paid===null||row.paid===null?null:total.paid+row.paid,proposed:total.proposed+row.proposed});
 }
 return {paidMinutes:Math.round(sum(day=>day.paidMinutes)),proposedMinutes:Math.round(sum(day=>day.proposedMinutes)),daysCompared:compared.length,
  daysDiffering:differing.length,daysUnavailable:days.filter(day=>day.reason!==undefined).length,
  amountState:days.some(day=>day.amount==='unavailable')?'unavailable':days.some(day=>day.amount==='different')?'different':'same',
  paidMinorUnits:days.some(day=>day.paidMinorUnits===null)?null:sum(day=>day.paidMinorUnits),
  proposedMinorUnits:days.some(day=>day.proposedMinorUnits===null)?null:sum(day=>day.proposedMinorUnits),
  days:differing.map(({date,paidMinutes,proposedMinutes,amount,reason,minutesDeducted})=>({date,paidMinutes,proposedMinutes,amount,...(reason?{reason}:{}),...(minutesDeducted?{minutesDeducted}:{})})).slice(0,31),
  notCompared:left,groupDays,quantities:[...quantities.values()].map(row=>({...row,paid:row.paid===null?null:rounded(row.paid),proposed:rounded(row.proposed)}))
   .sort((a,b)=>a.componentId<b.componentId?-1:a.componentId>b.componentId?1:a.unit<b.unit?-1:1)};
}

/** One Overtime Pattern a Schedule Group uses today, and whether its own Calculation Rules already say what the group's do.
 * `missing`: it has no Calculation Rules, or it does not apply on the start date.
 * `copy`: another Schedule Group uses the same pattern with different rules, so this group needs its own copy. */
export type OvertimeRulesPlanPattern={patternId:string;versionId:string;name:string;dayClasses:AttendancePolicyDayClass[];
 state:'same'|'different'|'missing';copy:boolean};
export type OvertimeRulesPlanGroup={ruleId:string;name:string;revisionId:string;rules:OvertimePatternCalculationRules;patterns:OvertimeRulesPlanPattern[]};
/** The Schedule Groups of the company whose overtime is calculated automatically, as the check found them. */
export type OvertimeRulesPlan={version:1;groups:OvertimeRulesPlanGroup[]};
/** Whether an automatic group could work out overtime after the switch: every pattern it uses is active with Calculation Rules. The
 * database asks the same of a switch (app.guard_overtime_rules_switch(), migration 10440). */
export const overtimeRulesGroupReady=(group:OvertimeRulesPlanGroup)=>group.patterns.length>0&&group.patterns.every(pattern=>pattern.state!=='missing');
const rulesKey=(rules:OvertimePatternCalculationRules)=>JSON.stringify([rules.beforeShift,rules.afterShift,rules.splitAtMidnight,rules.offsetLateness,
 rules.offsetLateness&&rules.showLatenessExceptionAfterOffset===true,rules.rounding.mode,rules.rounding.step,
 // 67038202: a Schedule Group never had a deduction of its own, so a pattern with one is different from it.
 ...(rules.minuteDeduction?[rules.minuteDeduction]:[])]);
/** Lists, for each Schedule Group on Auto, the patterns it uses, the rules they would need and where one pattern would have to
 * be two. `named` are the versions the groups' settings name; `live` the versions of the same patterns that apply on the
 * start date, with their Calculation Rules (null when they have none). */
export function overtimeRulesPlanGroups(p:{groups:readonly {ruleId:string;name:string;revisionId:string;policy:AttendanceGroupPolicy}[];
 named:readonly {versionId:string;patternId:string;name:string}[];
 live:readonly {versionId:string;patternId:string;name:string;rules:OvertimePatternCalculationRules|null}[]}):OvertimeRulesPlanGroup[]{
 const named=new Map(p.named.map(row=>[row.versionId,row]));
 const groups=p.groups.filter(group=>group.policy.overtime.enabled).map(group=>{
  const rules=attendanceGroupPolicyCalculationRules(group.policy),uses=new Map<string,{versionId:string;dayClasses:AttendancePolicyDayClass[]}>();
  for(const key of ATTENDANCE_POLICY_DAY_CLASSES){
   const versionId=group.policy.overtime.days[key].patternVersionId;if(!versionId)continue;
   const patternId=named.get(versionId)?.patternId??versionId,use=uses.get(patternId)??{versionId,dayClasses:[]};
   use.dayClasses.push(key);uses.set(patternId,use);
  }
  return {group,rules,key:rulesKey(rules),uses};
 });
 // The rule set that keeps the pattern: the one its Calculation Rules already hold, else the first group's. Others need a copy.
 const keeps=new Map<string,string>();
 for(const {key,uses} of groups)for(const patternId of uses.keys()){
  const held=p.live.filter(row=>row.patternId===patternId&&row.rules).map(row=>rulesKey(row.rules!));
  if(!keeps.has(patternId)||held.includes(key)&&!held.includes(keeps.get(patternId)!))keeps.set(patternId,key);
 }
 return groups.map(({group,rules,key,uses})=>({ruleId:group.ruleId,name:group.name,revisionId:group.revisionId,rules,
  patterns:[...uses].map(([patternId,use])=>{
   const live=p.live.filter(row=>row.patternId===patternId);
   return {patternId,versionId:live[0]?.versionId??use.versionId,name:live[0]?.name??named.get(use.versionId)?.name??'',dayClasses:use.dayClasses,
    state:!live.length||live.some(row=>!row.rules)?'missing' as const:live.every(row=>rulesKey(row.rules!)===key)?'same' as const:'different' as const,
    copy:keeps.get(patternId)!==key};
  })}));
}
