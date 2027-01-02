/** Board 67038202 — Overtime Minute Deduction: the one sum, and the figures a day keeps of it.
 *
 * The setting lives in an Overtime Pattern's Calculation Rules (lib/overtime-pattern-calculation-rules.ts). The attendance duration
 * owner (packs/attendance/policy-duration.ts) applies it and records the figures; every screen, export and payslip detail reads
 * those recorded figures and never works a deduction out again. Pure and client-safe; minutes only, never money. */
import {OVERTIME_MINUTE_DEDUCTION_MAX,type OvertimeMinuteDeduction} from './overtime-pattern-calculation-rules';

/** The day's figures, before the range and the rounding. `actual`: the overtime really worked, less the shift's own unpaid break and
 * before any limit; a switched-over day records it nowhere else. `eligible`: the day's overtime after the approved limit,
 * the minimum and the maximum. `breakAlreadyOut`: break minutes the overtime had already lost, to the shift's own unpaid break or to a clock-out.
 * `deducted`: what this rule took off. `result` = eligible - deducted. */
export type OvertimeDeductionFigures={condition:'upTo'|'always';configured:number;upTo:number|null;actual:number;eligible:number;breakAlreadyOut:number;deducted:number;result:number};

/** Minutes to take off a day's overtime (D2 to D4): the configured minutes less the break that is already out, while the day is within
 * the limit, and never more than the day has. */
export function overtimeMinutesToDeduct(rule:OvertimeMinuteDeduction,eligible:number,breakAlreadyOut=0):number{
 if(rule.condition==='upTo'&&eligible>rule.upToMinutes)return 0;
 return Math.min(eligible,Math.max(0,rule.minutes-breakAlreadyOut));
}

const count=(value:unknown,max:number):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<=max;
/** Reads recorded figures back (a day's mark, or the calculation's evidence). Anything that does not add up is not shown. */
export function readOvertimeDeductionFigures(raw:unknown):OvertimeDeductionFigures|null{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
 const {condition,configured,upTo,actual,eligible,breakAlreadyOut,deducted,result}=raw as Record<string,unknown>;
 if(condition!=='upTo'&&condition!=='always'||!count(configured,OVERTIME_MINUTE_DEDUCTION_MAX)||configured<1||!count(actual,4320)||!count(eligible,4320)
  ||!count(breakAlreadyOut,4320)||!count(deducted,configured)||!count(result,4320)||result!==eligible-deducted)return null;
 if(condition==='upTo'?!count(upTo,OVERTIME_MINUTE_DEDUCTION_MAX)||upTo<1:upTo!==null)return null;
 return {condition,configured,upTo:upTo as number|null,actual,eligible,breakAlreadyOut,deducted,result};
}

/** What one day's figures say, for the sentence beside its payable overtime. Null when the day had no overtime to take anything from.
 * `rounded`: the payable minutes differ from the result, so the rounding that followed is named too. */
export type OvertimeDeductionNote=
 |{kind:'deducted';eligible:number;deducted:number;breakAlreadyOut:number;rounded:boolean}
 |{kind:'overLimit';upTo:number}
 |{kind:'alreadyOut';breakAlreadyOut:number};
export function overtimeDeductionNote(figures:OvertimeDeductionFigures,payableMinutes:number|null):OvertimeDeductionNote|null{
 if(figures.eligible===0)return null;
 if(figures.deducted>0)return {kind:'deducted',eligible:figures.eligible,deducted:figures.deducted,breakAlreadyOut:figures.breakAlreadyOut,
  rounded:payableMinutes!==null&&payableMinutes!==figures.result};
 if(figures.upTo!==null&&figures.eligible>figures.upTo)return {kind:'overLimit',upTo:figures.upTo};
 return {kind:'alreadyOut',breakAlreadyOut:figures.breakAlreadyOut};
}
