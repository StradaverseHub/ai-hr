/** Board 948d1662 (amended by b6acf424) — which Pay Items an Overtime Settings range may post to, and in what unit.
 *
 * A range posts minutes, hours or days; the Pay Item turns that quantity into money with its OWN quantity pricing,
 * the same owner a one-off transaction uses (`deriveIndividualTxnAmountTx`): a `per_hour` or `per_day` rule, or a
 * "Calculated by Formula" rule that reads hours or days (`payRuleInputUnit`). A Formula ID (Pay Formula Builder) item,
 * a fixed amount, a quantity x rate item or any other kind cannot price a posted quantity.
 *
 * b6acf424: the screen offers Pay Items by their Payroll Category (Overtime), not by unit. The range's unit no longer
 * has to match: when they differ, Payroll converts the posted quantity into the unit the Pay Item prices, using the
 * pattern's minutes in one day (overtimePostedQuantity). An item that cannot price any quantity ("no rate set") may be
 * chosen and saved, but activation refuses it. Pure. */
import {payRuleInputUnit,type PayRule} from './pay-rule';
import {payComponentAppliesToCompany} from '../lib/pay-component-company';
import type {OvertimeQuantity} from '../lib/overtime-pattern-model';

export type OvertimePayItemFacts={kind:string|null;isNonPayable:boolean;archivedAt:Date|null;pendingInputKind:string|null;rule:PayRule|null;appliedCompanyIds:readonly string[]|null};
/** The quantity this Pay Item prices ('hours' or 'days'), or null when it cannot take a posted overtime quantity. */
export function overtimePayItemQuantityUnit(item:OvertimePayItemFacts):'hours'|'days'|null {
 if(item.kind!=='allowance'||item.isNonPayable||item.archivedAt||item.pendingInputKind||!item.rule||item.rule.kind==='formula_builder')return null;
 return payRuleInputUnit(item.rule);
}
/** True when the item prices a quantity (by hours or by days) and applies to every one of the companies. The range's
 * unit is not compared (b6acf424): a different unit is converted when the overtime is posted. */
export function overtimePayItemFits(item:OvertimePayItemFacts,companyIds:readonly string[]):boolean {
 return overtimePayItemQuantityUnit(item)!==null&&companyIds.every(id=>payComponentAppliesToCompany(item,id));
}

/** An exact non-negative rational, reduced. */
export type OvertimeRational={n:bigint;d:bigint};
const gcd=(a:bigint,b:bigint):bigint=>{while(b){const c=a%b;a=b;b=c;}return a<BigInt(0)?-a:a;};
const reduce=(n:bigint,d:bigint):OvertimeRational=>{const g=gcd(n,d)||BigInt(1);return {n:n/g,d:d/g};};
/** Whole or decimal minutes ('480', '450.5') as an exact rational; null when it is not a positive decimal. */
function minutesRational(text:string|null|undefined):OvertimeRational|null {
 const match=/^(\d{1,9})(?:\.(\d{1,9}))?$/.exec(text??'');if(!match)return null;
 const fraction=match[2]??'',value=reduce(BigInt(match[1]+fraction),BigInt('1'+'0'.repeat(fraction.length)));
 return value.n>BigInt(0)?value:null;
}
/** The unit a range's quantity is priced in when it needs no conversion: Minutes and Hours by hours, Days by days. */
export function overtimeNaturalPricingUnit(unit:OvertimeQuantity['unit']):'hours'|'days' {return unit==='days'?'days':'hours';}
/**
 * b6acf424 — the exact quantity a range line posts, in the unit its Pay Item prices.
 *
 * Same unit (Minutes or Hours to an hourly item, Days to a daily item): exactly the value posted before this change.
 * Different unit: the quantity goes back to minutes and forward to the priced unit with the pattern's minutes in one
 * day (hours = days x day minutes / 60; days = minutes / day minutes). No rounding here: the Pay Item's own pricing
 * rounds once. Null when the quantity is malformed or a needed day length is missing, which the caller refuses.
 */
export function overtimePostedQuantity(quantity:OvertimeQuantity,pricedBy:'hours'|'days',dayMinutes:string|null|undefined):{unit:'hours'|'days';value:OvertimeRational}|null {
 if(!/^\d{1,78}$/.test(quantity.numerator)||!/^[1-9]\d{0,77}$/.test(quantity.denominator))return null;
 const value=reduce(BigInt(quantity.numerator),BigInt(quantity.denominator)),sixty=BigInt(60);
 if(overtimeNaturalPricingUnit(quantity.unit)===pricedBy)return {unit:pricedBy,value:quantity.unit==='minutes'?reduce(value.n,value.d*sixty):value};
 const day=minutesRational(dayMinutes);if(!day)return null;
 // Different units: days -> hours, or minutes/hours -> days.
 if(pricedBy==='hours')return {unit:'hours',value:reduce(value.n*day.n,value.d*day.d*sixty)};
 const minutes=quantity.unit==='hours'?reduce(value.n*sixty,value.d):value;
 return {unit:'days',value:reduce(minutes.n*day.d,minutes.d*day.n)};
}
