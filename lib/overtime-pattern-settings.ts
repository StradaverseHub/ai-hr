/** Board 948d1662 (amends 4197534a) — Overtime Settings: a range table of overtime MINUTES projected onto the canonical
 * formula definition the evaluator already runs.
 *
 * Each row: From and To in whole minutes (To blank = no limit), Rounding and Round To (minutes), Convert unit
 * (Minutes, Hours or Days), the Pay Item the result is posted to, and an optional Remark. The pattern holds one rate
 * that applies to every ticked day type (the Day Types Included stay in the pattern eligibility; no copy per day type).
 *
 * Mapping: one rate 'ot_ranges', accumulation 'day', tierMode 'whole' (the day's whole eligible minutes select exactly
 * one range), each row a tier [from, To + 1) whose payment is {method:'quantity', unit} with no money, the row's own
 * rounding and Pay Item, and the row remark. Days convert by the pattern's dayMinutes (Hours in one day x 60), which HR
 * enters; the system never guesses it. The Pay Item's own quantity pricing turns hours or days into money in Payroll.
 *
 * Owner decisions kept from 4197534a: overtime is counted once per working day (eligibilityBasis 'day'), allocated
 * earliest-first, no time-of-day bands. A saved definition that does not fit (formula or flat payments, time bands,
 * pattern-level rounding, deductions, caps) projects to null: the editor shows it read-only and never rewrites it.
 * Earlier rate-table drafts (three hourly rates) project into this table: ranges and rounding are kept, the rates and
 * monthly hours are dropped, and the old payroll item is kept only when it can pay by hours.
 * Pure and client-safe. It never calculates money. */
import type {OvertimeCondition,OvertimePattern,OvertimeQuantityUnit,OvertimeRate,OvertimeTier} from './overtime-pattern-model';
import {OVERTIME_STARTERS} from './overtime-pattern-starters';
import {overtimeMinutesToDeduct} from './overtime-minute-deduction';
import type {OvertimeMinuteDeduction} from './overtime-pattern-calculation-rules';

export type OvertimeSettingsRounding='none'|'down'|'up';
export type OvertimeSettingsUnit=''|OvertimeQuantityUnit;
/** Values as typed: whole minutes; blank To = no limit; blank unit/Pay Item = not chosen yet. */
export type OvertimeSettingsRow={from:string;to:string;rounding:OvertimeSettingsRounding;roundTo:string;unit:OvertimeSettingsUnit;earningItemId:string;remark:string};
export type OvertimeSettings={rows:OvertimeSettingsRow[];dayHours:string};

export const OVERTIME_SETTINGS_RATE_ID='ot_ranges';
export const OVERTIME_SETTINGS_ROUNDING:readonly OvertimeSettingsRounding[]=['none','down','up'];
export const OVERTIME_SETTINGS_UNITS:readonly OvertimeQuantityUnit[]=['minutes','hours','days'];
export const OVERTIME_REMARK_MAX=500;
/** The Pay Item pricing a unit needs without conversion: Minutes and Hours by hours, Days by days. */
export function overtimePayItemUnitFor(unit:OvertimeQuantityUnit):'hours'|'days' {return unit==='days'?'days':'hours';}
/** How Payroll prices a chosen Pay Item: by hours, by days, by its Formula ID ('formula', c6abbfa9), null when it has no
 * rate set, undefined when unknown here. */
export type OvertimePayItemPricing=(earningItemId:string)=>'hours'|'days'|'formula'|null|undefined;
/** b6acf424: the unit a row is posted in when its Pay Item prices the other unit (null when no conversion applies).
 * Payroll converts with the hours in one day; the Pay Item's own rate then prices the converted quantity. c6abbfa9: a
 * Formula ID item is never converted: it receives the row's own Convert Unit. */
export function overtimeRowConversion(row:Pick<OvertimeSettingsRow,'unit'|'earningItemId'>,pricing:OvertimePayItemPricing):'hours'|'days'|null {
 const pricedBy=row.unit&&row.earningItemId?pricing(row.earningItemId):undefined;
 return pricedBy&&pricedBy!=='formula'&&row.unit&&overtimePayItemUnitFor(row.unit)!==pricedBy?pricedBy:null;
}
/** True when the hours in one day are needed: a range uses Days, or posts to a Pay Item priced by the day. */
export function overtimeSettingsNeedDayHours(settings:OvertimeSettings,pricing:OvertimePayItemPricing=()=>undefined):boolean {
 return settings.rows.some(row=>row.unit==='days'||overtimeRowConversion(row,pricing)==='days');
}

export function blankOvertimeSettingsRow(from=''):OvertimeSettingsRow {return {from,to:'',rounding:'none',roundTo:'',unit:'',earningItemId:'',remark:''};}
export function blankOvertimeSettings():OvertimeSettings {return {rows:[blankOvertimeSettingsRow('0')],dayHours:''};}

const WHOLE=/^\d{1,6}$/;
const shift=(text:string,by:1|-1)=>WHOLE.test(text)&&Number(text)+by>=0?String(Number(text)+by):text;
/** Hours in one day (up to 2 decimals) -> whole minutes, exactly; anything else is kept as typed so activation refuses it. */
export function overtimeDayHoursToMinutes(hours:string):string {
 const match=/^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(hours.trim());
 if(!match)return hours.trim();
 const hundredths=Number(match[1])*100+Number((match[2]??'').padEnd(2,'0'));
 return (hundredths*60)%100===0?String(hundredths*60/100):hours.trim();
}
export function overtimeDayMinutesToHours(minutes:string):string {
 if(!WHOLE.test(minutes))return '';
 const hundredths=Number(minutes)*100/60;
 if(!Number.isInteger(hundredths))return '';
 const whole=Math.floor(hundredths/100),fraction=String(hundredths%100).padStart(2,'0').replace(/0+$/,'');
 return fraction?`${whole}.${fraction}`:String(whole);
}

/** Replace only the rates (and the minutes in one day) of `base` with the table; currency and eligibility (day types)
 * are kept, and the owner-decided duration policies are set. */
export function overtimeSettingsToDefinition(base:OvertimePattern,settings:OvertimeSettings):OvertimePattern {
 const currency=base.currency.code;
 const tiers=settings.rows.map((row,i):OvertimeTier=>{
  const id=`${OVERTIME_SETTINGS_RATE_ID}_${i}`,remark=row.remark.trim();
  return {id,from:row.from.trim(),to:row.to.trim()===''?null:shift(row.to.trim(),1),
   payment:{method:'quantity',unit:row.unit as OvertimeQuantityUnit},
   mapping:{earningItemId:row.earningItemId,currency},
   ...(row.rounding==='none'?{}:{rounding:{step:row.roundTo.trim(),mode:row.rounding}}),
   ...(remark?{remark}:{})};
 });
 const rate:OvertimeRate={id:OVERTIME_SETTINGS_RATE_ID,name:'Overtime Settings',description:'',priority:0,when:{id:`${OVERTIME_SETTINGS_RATE_ID}_all`,type:'constant',value:true},timeBand:null,accumulation:'day',tierMode:'whole',tiers};
 const hours=settings.dayHours.trim();
 return {...base,eligibilityBasis:'day',durationAllocation:'earliest',definitions:[],eligibleMinutes:null,durationCap:null,durationRounding:null,deductions:[],paymentCap:null,rates:[rate],dayMinutes:hours?overtimeDayHoursToMinutes(hours):null};
}

function daysOf(condition:OvertimeCondition):string[]|null {
 if(condition.type==='group'&&condition.logic==='and'&&condition.children.length===1)return daysOf(condition.children[0]);
 if(condition.type==='selection'&&condition.field==='dayType'&&condition.operator==='in')return [...condition.values].sort();
 return null;
}
const allDays=(condition:OvertimeCondition)=>condition.type==='group'&&condition.logic==='and'&&condition.children.length===0||condition.type==='constant'&&condition.value;
const LEGACY_RATES=[['ot_normal',['workday']],['ot_rest',['off_day','rest_day']],['ot_holiday',['holiday']]] as const;
const roundingOf=(tier:OvertimeTier):Pick<OvertimeSettingsRow,'rounding'|'roundTo'>|null=>{
 if(!tier.rounding)return {rounding:'none',roundTo:''};
 return tier.rounding.mode==='down'||tier.rounding.mode==='up'?{rounding:tier.rounding.mode,roundTo:tier.rounding.step}:null;
};

/** The table a definition expresses, or null when it does not fit (shown read-only and kept byte-for-byte). A blank
 * definition, an unchanged starting template and an earlier rate-table draft project to an editable table.
 * `paysByHours` says whether an earlier payroll item can be kept (it can pay by hours); without it, it is dropped. */
export function definitionToOvertimeSettings(pattern:OvertimePattern,paysByHours:(earningItemId:string)=>boolean=()=>false):OvertimeSettings|null {
 if(pattern.definitions.length||pattern.eligibleMinutes||pattern.durationCap||pattern.durationRounding||pattern.deductions.length||pattern.paymentCap)return null;
 if(!pattern.rates.length)return blankOvertimeSettings();
 const fits=(rate:OvertimeRate)=>rate.timeBand===null&&rate.accumulation==='day'&&rate.tiers.length>0;
 const keep=(id:string)=>id&&paysByHours(id)?id:'';
 // The range table itself.
 if(pattern.rates.length===1&&pattern.rates[0].tiers.every(tier=>tier.payment.method==='quantity')){
  const rate=pattern.rates[0];
  if(!fits(rate)||rate.tierMode!=='whole'||!allDays(rate.when))return null;
  const rows:OvertimeSettingsRow[]=[];
  for(const tier of rate.tiers){
   const round=roundingOf(tier);if(!round||tier.payment.method!=='quantity')return null;
   rows.push({from:tier.from,to:tier.to===null?'':shift(tier.to,-1),...round,unit:tier.payment.unit,earningItemId:tier.mapping.earningItemId,remark:tier.remark??''});
  }
  return {rows,dayHours:pattern.dayMinutes?overtimeDayMinutesToHours(pattern.dayMinutes):''};
 }
 // A starting template: one rate for every day, one open hourly tier.
 if(pattern.rates.length===1&&OVERTIME_STARTERS.some(starter=>starter.name===pattern.rates[0].name)){
  const rate=pattern.rates[0],tier=rate.tiers[0];
  if(!fits(rate)||rate.tierMode!=='marginal'||!allDays(rate.when)||rate.tiers.length!==1||tier.to!==null||tier.rounding||tier.payment.method!=='hourly')return null;
  return {rows:[{...blankOvertimeSettingsRow(tier.from),earningItemId:keep(tier.mapping.earningItemId)}],dayHours:''};
 }
 // An earlier rate-table draft: three hourly rates (normal, rest/off, holiday) sharing the same rows.
 if(pattern.rates.length!==LEGACY_RATES.length)return null;
 const byId=new Map(pattern.rates.map(rate=>[rate.id,rate]));
 const rates=LEGACY_RATES.map(([id])=>byId.get(id));
 if(rates.some(rate=>!rate||!fits(rate)||rate.tierMode!=='marginal'||rate.tiers.some(tier=>tier.payment.method!=='hourly')))return null;
 if(LEGACY_RATES.some(([,days],i)=>JSON.stringify(daysOf(rates[i]!.when))!==JSON.stringify([...days].sort())))return null;
 const [normal,rest,holiday]=rates as OvertimeRate[];
 if(rest.tiers.length!==normal.tiers.length||holiday.tiers.length!==normal.tiers.length)return null;
 const rows:OvertimeSettingsRow[]=[];
 for(let i=0;i<normal.tiers.length;i++){
  const tiers=[normal.tiers[i],rest.tiers[i],holiday.tiers[i]];
  if(tiers.some(tier=>tier.from!==tiers[0].from||tier.to!==tiers[0].to||tier.mapping.earningItemId!==tiers[0].mapping.earningItemId||JSON.stringify(tier.rounding??null)!==JSON.stringify(tiers[0].rounding??null)))return null;
  const round=roundingOf(tiers[0]);if(!round)return null;
  rows.push({from:tiers[0].from,to:tiers[0].to===null?'':shift(tiers[0].to,-1),...round,unit:'',earningItemId:keep(tiers[0].mapping.earningItemId),remark:''});
 }
 return {rows,dayHours:''};
}

/** Editor-side checks shown next to the table (the activation validator remains the authority). */
export type OvertimeSettingsProblem='rowsRequired'|'whole'|'firstFrom'|'gap'|'order'|'openEnded'|'roundTo'|'unit'|'earningItem'|'dayHours'|'remark';
export function overtimeSettingsProblems(settings:OvertimeSettings,pricing:OvertimePayItemPricing=()=>undefined):OvertimeSettingsProblem[] {
 const problems=new Set<OvertimeSettingsProblem>();
 const whole=(text:string)=>WHOLE.test(text.trim())?Number(text.trim()):null;
 if(!settings.rows.length)problems.add('rowsRequired');
 settings.rows.forEach((row,i)=>{
  const from=whole(row.from),to=row.to.trim()===''?null:whole(row.to);
  if(from===null||row.to.trim()!==''&&to===null||row.rounding!=='none'&&whole(row.roundTo)===null)problems.add('whole');
  if(i===0&&from!==0)problems.add('firstFrom');
  if(i>0){const previous=settings.rows[i-1],end=whole(previous.to);if(previous.to.trim()===''||end===null||from!==end+1)problems.add('gap');}
  if(from!==null&&to!==null&&to<from)problems.add('order');
  if(row.rounding!=='none'&&!((whole(row.roundTo)??0)>0))problems.add('roundTo');
  if(!row.unit)problems.add('unit');
  if(!row.earningItemId)problems.add('earningItem');
  if(row.remark.length>OVERTIME_REMARK_MAX)problems.add('remark');
 });
 if(settings.rows.length&&settings.rows.at(-1)!.to.trim()!=='')problems.add('openEnded');
 if(overtimeSettingsNeedDayHours(settings,pricing)){
  const minutes=overtimeDayHoursToMinutes(settings.dayHours);
  if(!WHOLE.test(minutes)||Number(minutes)<=0||Number(minutes)>1440)problems.add('dayHours');
 }
 return [...problems];
}

/** Structural check of a posted table (strings within bounds, at most 64 rows). Values stay as typed: the draft
 * validator keeps them, and activation refuses what is not valid. */
export function parseOvertimeSettings(raw:unknown):OvertimeSettings {
 const invalid=():never=>{throw new RangeError('Invalid overtime settings');};
 if(!raw||typeof raw!=='object'||Array.isArray(raw))invalid();
 const r=raw as Record<string,unknown>;
 const str=(value:unknown,max=32)=>{if(typeof value!=='string'||value.length>max)invalid();return value as string;};
 if(!Array.isArray(r.rows)||r.rows.length>64)invalid();
 const rows=(r.rows as unknown[]).map(item=>{
  if(!item||typeof item!=='object'||Array.isArray(item))invalid();
  const row=item as Record<string,unknown>;
  if(Object.keys(row).some(key=>!['from','to','rounding','roundTo','unit','earningItemId','remark'].includes(key)))invalid();
  if(!OVERTIME_SETTINGS_ROUNDING.includes(row.rounding as OvertimeSettingsRounding))invalid();
  if(row.unit!==''&&!OVERTIME_SETTINGS_UNITS.includes(row.unit as OvertimeQuantityUnit))invalid();
  const earningItemId=str(row.earningItemId,64);
  if(earningItemId&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(earningItemId))invalid();
  return {from:str(row.from),to:str(row.to),rounding:row.rounding as OvertimeSettingsRounding,roundTo:str(row.roundTo),unit:row.unit as OvertimeSettingsUnit,earningItemId,remark:str(row.remark,OVERTIME_REMARK_MAX)};
 });
 return {rows,dayHours:str(r.dayHours,8)};
}

/** Preview (no money, no writes): the minutes left after the pattern's Overtime Minute Deduction (67038202, for a day without
 * another break), which range they fall into, the minutes after that range's rounding, the converted quantity and the Pay
 * Item it goes to — the same order the calculation uses. Rounding never pays more minutes than worked (a rounded-up value is held to the actual minutes, as in the calculation). */
export type OvertimeSettingsPreview=
 |{state:'notIncluded'}
 |{state:'incomplete'}
 |{state:'ready';row:number;from:string;to:string;/** 67038202: present when the pattern has an Overtime Minute Deduction. */afterDeduction?:number;rounded:number;unit:OvertimeQuantityUnit;quantity:string;earningItemId:string;posted?:{unit:'hours'|'days';quantity:string}};
/** Display only: an exact ratio to two decimals, half away from zero. */
const twoDecimals=(numerator:number,divisor:number)=>{const hundredths=Math.round(numerator*100/divisor);return `${Math.floor(hundredths/100)}.${String(hundredths%100).padStart(2,'0')}`;};
export function overtimeSettingsPreview(settings:OvertimeSettings,minutes:number,dayType:string,includedDayTypes:readonly string[]|null,pricing:OvertimePayItemPricing=()=>undefined,deduction?:OvertimeMinuteDeduction):OvertimeSettingsPreview {
 if(includedDayTypes&&!includedDayTypes.includes(dayType))return {state:'notIncluded'};
 if(!Number.isInteger(minutes)||minutes<0||overtimeSettingsProblems(settings,pricing).some(problem=>problem!=='earningItem'&&problem!=='remark'))return {state:'incomplete'};
 const afterDeduction=deduction?minutes-overtimeMinutesToDeduct(deduction,minutes):undefined;minutes=afterDeduction??minutes;
 const index=settings.rows.findIndex(row=>minutes>=Number(row.from)&&(row.to.trim()===''||minutes<=Number(row.to)));
 if(index<0)return {state:'incomplete'};
 const row=settings.rows[index],step=Number(row.roundTo);
 const rounded=row.rounding==='none'?minutes:Math.min(minutes,(row.rounding==='down'?Math.floor(minutes/step):Math.ceil(minutes/step))*step);
 const unit=row.unit as OvertimeQuantityUnit;
 const divisor=unit==='minutes'?1:unit==='hours'?60:Number(overtimeDayHoursToMinutes(settings.dayHours));
 // Display only, to two decimals (half away from zero on the exact integer ratio); Payroll prices the exact value.
 const quantity=unit==='minutes'?String(rounded):twoDecimals(rounded,divisor);
 // b6acf424: a Pay Item priced in the other unit receives the converted quantity (the same conversion Payroll makes).
 const converted=overtimeRowConversion(row,pricing);
 const posted=converted?{unit:converted,quantity:twoDecimals(rounded,converted==='hours'?60:Number(overtimeDayHoursToMinutes(settings.dayHours)))}:undefined;
 return {state:'ready',row:index,from:row.from,to:row.to,...(afterDeduction===undefined?{}:{afterDeduction}),rounded,unit,quantity,earningItemId:row.earningItemId,...(posted?{posted}:{})};
}
