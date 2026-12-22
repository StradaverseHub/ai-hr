/** Board 94b2edd0 — the ranges of an Overtime Pattern that posts a quantity (Overtime Settings, board 948d1662), without its
 * Pay Items and units: where each range starts and ends, and the rounding it does itself. The minutes of a day are decided
 * from this table alone, so the duration owner, Payroll and Replacement Credit never need the money side of the pattern. */
import {overtimeQuantityPattern,type OvertimePattern} from './overtime-pattern-model';

/** Whole minutes [from, to); `to` is null for an open-ended last range. `rounding` is null for No Rounding. */
export type OvertimePatternRange={tierId:string;from:number;to:number|null;rounding:{mode:'down'|'up';step:number}|null};
/** The range a day's minutes chose, and the minutes that chose it: after the approved limit, minimum and maximum, before any
 * rounding. `roundedBy` says which single rounding followed. */
export type OvertimeSelectedRange=Pick<OvertimePatternRange,'tierId'|'from'|'to'>&{minutes:number;roundedBy:'range'|'calculationRules'};

/** The range table of a validated definition, or null for a pattern that prices money itself. */
export function overtimePatternRanges(pattern:Pick<OvertimePattern,'rates'>):OvertimePatternRange[]|null{
 if(!overtimeQuantityPattern(pattern))return null;
 return pattern.rates.flatMap(rate=>rate.tiers.map((tier):OvertimePatternRange=>({tierId:tier.id,from:Number(tier.from),to:tier.to===null?null:Number(tier.to),
  rounding:tier.rounding?{mode:tier.rounding.mode==='up'?'up':'down',step:Number(tier.rounding.step)}:null})));
}
/** The one range [from, to) that holds these minutes. */
export function overtimeRangeOf(ranges:readonly OvertimePatternRange[],minutes:number):OvertimePatternRange|null{
 return ranges.find(range=>minutes>=range.from&&(range.to===null||minutes<range.to))??null;
}
/** A range's own rounding. It never exceeds the minutes themselves, as in lib/overtime-pattern-evaluate.ts. */
export function overtimeRangeRounded(rounding:NonNullable<OvertimePatternRange['rounding']>,minutes:number):number{
 return Math.min(minutes,(rounding.mode==='up'?Math.ceil(minutes/rounding.step):Math.floor(minutes/rounding.step))*rounding.step);
}
