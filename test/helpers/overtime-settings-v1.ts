/** Board 948d1662 — the earlier (4197534a) Overtime Settings rate table, kept only as a test fixture builder. Versions
 * activated from it before 948d1662 keep paying exactly as they did, so tests still build those definitions; the
 * editor now saves the minute-range table (lib/overtime-pattern-settings.ts). Pure; it never calculates money. */
import type {OvertimeCondition,OvertimeExpression,OvertimePattern,OvertimeRate,OvertimeTier} from '../../lib/overtime-pattern-model';
import {overtimeClockToMinutes} from '../../lib/overtime-pattern-guided';

export type OvertimeSettingsV1Row={from:string;to:string;rate:string;restRate:string;phRate:string;rounding:'none'|'down'|'up';roundTo:string};
export type OvertimeSettingsV1={rows:OvertimeSettingsV1Row[];monthlyHours:string;earningItemId:string};

const RATES=[
 {id:'ot_normal',days:['workday'],column:'rate'},
 {id:'ot_rest',days:['off_day','rest_day'],column:'restRate'},
 {id:'ot_holiday',days:['holiday'],column:'phRate'},
] as const;
/** Monthly hours (up to 2 decimals) -> divisor minutes, exactly. */
export function overtimeHoursToMinutesV1(hours:string):string {
 const match=/^(\d{1,4})(?:\.(\d{1,2}))?$/.exec(hours.trim());
 if(!match)return hours.trim();
 const scaled=(BigInt(match[1])*BigInt(100)+BigInt((match[2]??'').padEnd(2,'0')))*BigInt(60);
 const whole=scaled/BigInt(100),fraction=String(scaled%BigInt(100)).padStart(2,'0').replace(/0+$/,'');
 return fraction?`${whole}.${fraction}`:String(whole);
}
const dayCondition=(id:string,days:readonly string[]):OvertimeCondition=>({id:id+'_days',type:'group',logic:'and',children:[{id:id+'_day_type',type:'selection',field:'dayType',operator:'in',values:[...days]}]});
function hourlyRate(tierId:string,divisorMinutes:string):OvertimeExpression {
 return {id:tierId+'_rate',unit:'moneyPerHour',type:'hourlyRate',base:{id:tierId+'_base',unit:'money',type:'field',field:'calculationBase'},divisorMinutes:{id:tierId+'_divisor',unit:'minutes',type:'literal',value:divisorMinutes}};
}
/** The definition the 4197534a editor saved: three hourly rates (one per kind of day) with the same marginal rows. */
export function overtimeSettingsV1ToDefinition(base:OvertimePattern,settings:OvertimeSettingsV1):OvertimePattern {
 const divisor=overtimeHoursToMinutesV1(settings.monthlyHours),currency=base.currency.code;
 const rates:OvertimeRate[]=RATES.map((rate,index)=>({
  id:rate.id,name:rate.id,description:'',priority:index,when:dayCondition(rate.id,rate.days),timeBand:null,accumulation:'day',tierMode:'marginal',
  tiers:settings.rows.map((row,i):OvertimeTier=>{
   const multiplier=(rate.column==='rate'?row.rate:row[rate.column].trim()||row.rate).trim(),tierId=`${rate.id}_${i}`;
   return {id:tierId,from:overtimeClockToMinutes(row.from.trim()),to:row.to.trim()===''?null:overtimeClockToMinutes(row.to.trim()),
    payment:{method:'hourly',rate:hourlyRate(tierId,divisor),multiplier:{id:tierId+'_multiplier',unit:'scalar',type:'literal',value:multiplier}},
    mapping:{earningItemId:settings.earningItemId,currency},
    ...(row.rounding==='none'?{}:{rounding:{step:overtimeClockToMinutes(row.roundTo.trim()),mode:row.rounding}})};
  }),
 }));
 return {...base,eligibilityBasis:'day',durationAllocation:'earliest',definitions:[],eligibleMinutes:null,durationCap:null,durationRounding:null,deductions:[],paymentCap:null,rates};
}
