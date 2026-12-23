/** Existing TOIL credit arithmetic, with an explicit per-date/class partition. This
 * owns credit quantities only; the banking owner still proves source, consent,
 * statutory eligibility, duplicate settlement, permissions and closed Payroll.
 *
 * cc6006e7 stage 2 (plan point 8): every part is read from the conversion table of its OWN date and day type. A roster or
 * automatic credit on a rest day or a holiday used to be the minutes over eight hours, multiplied by the premium when the company
 * chose that basis; that calculation is gone. Such a part now carries the rule name tableRestDay or tableHoliday, and
 * measuredRestDay and measuredHoliday keep meaning the old calculation on the credits that were granted under it. */
import {creditShortfall,replacementCreditFor,type ConversionDayType,type ReplacementCreditRules} from './replacement-credit-conversion';
export const TOIL_STANDARD_DAY_MINUTES=480;
export type DatedToilCreditInput={sequence:number;date:string;dayClass:'normal'|'off'|'rest'|'publicHoliday'|'replacementHoliday';
 minutes:number;afterShiftMinutes:number|null;claimMinutes?:number};
/** `versionId` and `fromMinutes`: the version of the tables and the step the days were read from, null on a date that earned
 * nothing and absent on a credit granted before the tables. */
export type DatedToilCredit={sequence:number;date:string;dayClass:DatedToilCreditInput['dayClass'];
 rule:'extendedHours'|'measuredRestDay'|'measuredHoliday'|'tableRestDay'|'tableHoliday'|'claimWindow';sourceMinutes:number;qualifyingMinutes:number;countedMinutes:number;days:number;
 versionId?:string|null;fromMinutes?:number|null};
/** Which table a day class reads. A replacement holiday uses the Public Holiday table. */
export const DAY_CLASS_TABLE:Record<DatedToilCreditInput['dayClass'],ConversionDayType>={normal:'workday',off:'off_day',rest:'rest_day',publicHoliday:'holiday',replacementHoliday:'holiday'};
/** Each date reads its own day type's table, on the version of that date. Break/grace and the cap run
 * on that date alone. No aggregate threshold or invented mixed day classification. */
export function calculateDatedToilCredit(rows:readonly DatedToilCreditInput[],policy:ReplacementCreditRules&{
 extendedHoursEnabled:boolean},path:'roster'|'claim'):{parts:DatedToilCredit[];days:number;countedMinutes:number}{
 if(!rows.length||rows.length>3||!['roster','claim'].includes(path))throw Error('Complete dated TOIL allocation required.');
 if([policy.extendedBreakMinutes,policy.extendedGraceMinutes].some(n=>!Number.isSafeInteger(n)||n<0)
  ||rows.reduce((n,r)=>n+r.minutes,0)>4320)throw Error('Invalid dated TOIL policy or total.');
 const dates=new Set<string>();let previous='',previousSequence=-1;const parts:DatedToilCredit[]=[];
 for(const row of rows){
  if(!Number.isSafeInteger(row.sequence)||row.sequence<=previousSequence||row.sequence>2||!/^\d{4}-\d{2}-\d{2}$/.test(row.date)||!Number.isFinite(Date.parse(row.date+'T00:00:00Z'))
   ||new Date(row.date+'T00:00:00Z').toISOString().slice(0,10)!==row.date||row.date<=previous||dates.has(row.date)
   ||!['normal','off','rest','publicHoliday','replacementHoliday'].includes(row.dayClass)
   ||!Number.isSafeInteger(row.minutes)||row.minutes<0||row.minutes>4320)throw Error('Invalid dated TOIL partition.');
  previous=row.date;previousSequence=row.sequence;dates.add(row.date);
  if(Date.parse(row.date+'T00:00:00Z')-Date.parse(rows[0].date+'T00:00:00Z')>2*86400000)throw Error('Dated TOIL exceeds its source horizon.');
  const ordinary=row.dayClass==='normal';
  if(ordinary&&(!policy.extendedHoursEnabled||row.afterShiftMinutes===null||!Number.isSafeInteger(row.afterShiftMinutes)
   ||row.afterShiftMinutes<0||row.afterShiftMinutes>row.minutes))throw Error('Recorded ordinary-day post-shift qualification required.');
  if(row.claimMinutes!==undefined&&(!Number.isSafeInteger(row.claimMinutes)||row.claimMinutes<0||row.claimMinutes>row.minutes))throw Error('Invalid dated claim subset.');
  const qualifyingMinutes=ordinary?row.afterShiftMinutes!:path==='claim'?(row.claimMinutes??row.minutes):row.minutes;
  // The roster election still excludes Off days. The employee/HR claim path retains every class.
  if(path==='roster'&&row.dayClass==='off')throw Error('Off-day roster TOIL is unavailable under the existing credit rule.');
  const credit=replacementCreditFor({minutes:qualifyingMinutes,workedDate:row.date,dayType:DAY_CLASS_TABLE[row.dayClass]},policy);
  parts.push({sequence:row.sequence,date:row.date,dayClass:row.dayClass,
   rule:path==='claim'?'claimWindow':ordinary?'extendedHours':row.dayClass==='rest'?'tableRestDay':'tableHoliday',
   sourceMinutes:row.minutes,qualifyingMinutes,countedMinutes:credit.countedMinutes,days:credit.days,versionId:credit.versionId,fromMinutes:credit.fromMinutes});
 }
 return {parts,days:Math.round(parts.reduce((n,p)=>n+p.days,0)*100)/100,countedMinutes:parts.reduce((n,p)=>n+p.countedMinutes,0)};
}

/** For a refusal: what each date counted and where its own table starts to earn. */
export const datedCreditShortfall=(parts:readonly Pick<DatedToilCredit,'date'|'dayClass'|'countedMinutes'>[],rules:ReplacementCreditRules)=>
 parts.map(part=>creditShortfall(rules,{workedDate:part.date,dayType:DAY_CLASS_TABLE[part.dayClass],countedMinutes:part.countedMinutes}));

/** The rest days and holidays of a roster or automatic credit that earn nothing while another date of the same work does. One
 * credit settles the whole attendance record, so those hours would be neither credited nor paid. The old proportional calculation
 * gave every one of them something, so this arises only with the tables: the owner refuses the credit and all of it stays payable.
 * A normal working day's minutes below its table, and every request or Add, are settled as they were before the tables. */
export const unsettledRosterDates=<P extends Pick<DatedToilCredit,'rule'|'sourceMinutes'|'days'>>(parts:readonly P[]):P[]=>
 parts.filter(part=>['tableRestDay','tableHoliday'].includes(part.rule)&&part.sourceMinutes>0&&part.days<=0);

/** Frozen banking/expiry basis, never a caller-supplied grant or current duration capability. */
export type DatedToilCreditEvidence={v:1;sourceDate:string;calculationId:string;sourceRevision:number;durationDigest:string;
 path:'roster'|'claim';claimWindow?:{start:string;end:string};consumptionOrder:'earliestDateFirst';sourceMinutes:number;countedMinutes:number;days:number;parts:DatedToilCredit[]};

/** Consume dated credits in the owner's explicit earliest-date-first order. Use
 * integer hundredths of a credit day so partially used lots retain exact balances. */
export function remainingDatedToilCredit(evidence:DatedToilCreditEvidence,remaining:number){
 const cents=(n:number)=>{if(typeof n!=='number'||!Number.isFinite(n)||n<0||n>9999.99||Math.abs(n*100-Math.round(n*100))>0.000001)throw Error('Invalid dated credit day balance.');return Math.round(n*100);};
 if(!evidence||evidence.v!==1||evidence.consumptionOrder!=='earliestDateFirst'||!['roster','claim'].includes(evidence.path)
  ||!Array.isArray(evidence.parts)||!evidence.parts.length||evidence.parts.length>3
  ||!Number.isSafeInteger(evidence.sourceRevision)||evidence.sourceRevision<1||!/^[0-9a-f]{64}$/.test(evidence.durationDigest))throw Error('Invalid retained dated TOIL credit.');
 let previous='',sequence=-1,days=0,sourceMinutes=0,countedMinutes=0;
 for(const part of evidence.parts){
  if(!Number.isSafeInteger(part.sequence)||part.sequence<=sequence||part.sequence>2||part.date<=previous
   ||!/^\d{4}-\d{2}-\d{2}$/.test(part.date)||!Number.isFinite(Date.parse(part.date+'T00:00:00Z'))
   ||new Date(part.date+'T00:00:00Z').toISOString().slice(0,10)!==part.date||part.date<evidence.sourceDate
   ||Date.parse(part.date+'T00:00:00Z')-Date.parse(evidence.sourceDate+'T00:00:00Z')>2*86400000
   ||![part.sourceMinutes,part.qualifyingMinutes,part.countedMinutes].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=4320)
   ||part.countedMinutes>part.qualifyingMinutes||part.qualifyingMinutes>part.sourceMinutes
   ||!['normal','off','rest','publicHoliday','replacementHoliday'].includes(part.dayClass)
   ||(evidence.path==='claim'?part.rule!=='claimWindow':!((part.rule==='extendedHours'&&part.dayClass==='normal')
    ||(['measuredRestDay','tableRestDay'].includes(part.rule)&&part.dayClass==='rest')
    ||(['measuredHoliday','tableHoliday'].includes(part.rule)&&['publicHoliday','replacementHoliday'].includes(part.dayClass)))))throw Error('Dated credit partition changed.');
  previous=part.date;sequence=part.sequence;days+=cents(part.days);sourceMinutes+=part.sourceMinutes;countedMinutes+=part.countedMinutes;
 }
 if(days!==cents(evidence.days)||sourceMinutes!==evidence.sourceMinutes||countedMinutes!==evidence.countedMinutes||sourceMinutes>4320)throw Error('Dated credit totals changed.');
 let used=days-cents(remaining);if(used<0)throw Error('Dated credit remainder exceeds its original grant.');
 return evidence.parts.map(part=>{const original=cents(part.days),taken=Math.min(used,original);used-=taken;return {...part,remainingDays:(original-taken)/100};});
}
