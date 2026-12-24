/** Board 948d1662 (amended by b6acf424 and c6abbfa9) — which Pay Items an Overtime Settings range may post to, and how.
 *
 * A range posts minutes, hours or days; the Pay Item turns that quantity into money with its OWN pricing:
 *  - a rate item: a `per_hour` or `per_day` rule, or a "Calculated by Formula" rule that reads hours or days
 *    (`payRuleInputUnit`), priced by the one-off transaction's owner (`deriveIndividualTxnAmountTx`);
 *  - c6abbfa9: a Formula ID (Pay Formula Builder) item in the Overtime Payroll Category whose saved formula is available,
 *    priced by the Formula Builder entry-pricing owner (packs/payroll/individual-calculation.ts) with the range's
 *    quantity as its `{#Input}`.
 * A fixed amount, a quantity x rate item, a Formula ID item outside the Overtime category or with no available formula,
 * or any other kind cannot price a posted quantity.
 *
 * b6acf424: the screen offers Pay Items by their Payroll Category (Overtime), not by unit. The range's unit no longer
 * has to match a rate item: when they differ, Payroll converts the posted quantity into the unit the rate prices, using
 * the pattern's minutes in one day (overtimePostedQuantity). c6abbfa9: a Formula ID item receives the range's quantity in
 * the range's own Convert Unit (Minute as minutes, Hours as hours, Days as days) with no conversion; its formula decides
 * the money. An item that cannot price any quantity ("no rate set") may be chosen and saved, but activation refuses it.
 * Pure, apart from the one SQL fragment the readers embed (overtimeFormulaAvailableSql). */
import {sql,type SQL,type SQLWrapper} from 'drizzle-orm';
import {payRuleInputUnit,type PayRule} from './pay-rule';
import {payComponentAppliesToCompany} from '../lib/pay-component-company';
import {PAY_FORMULA_EVALUATOR_VERSION} from '../lib/pay-formula-language';
import {PAY_FORMULA_REGISTRY_VERSION} from '../lib/pay-formula-registry';
import type {OvertimeQuantity} from '../lib/overtime-pattern-model';

export type OvertimePayItemFacts={kind:string|null;isNonPayable:boolean;archivedAt:Date|null;pendingInputKind:string|null;rule:PayRule|null;appliedCompanyIds:readonly string[]|null;
 /** c6abbfa9 — the Payroll Category (`pay_component.display_category`). A Formula ID item qualifies only in Overtime. */
 displayCategory?:string|null;
 /** c6abbfa9 — a Formula ID item's saved formula is available (overtimeFormulaAvailableSql). Absent or false refuses
 * the item. Posting passes true: there the Formula Builder pricing owner loads the formula and refuses it itself. */
 formulaAvailable?:boolean|null};
/** c6abbfa9 — how Payroll prices a Pay Item's posted overtime: a rate by hours or by days, or the item's Formula ID. */
export type OvertimePayItemPricingKind={kind:'rate';unit:'hours'|'days'}|{kind:'formula_builder'};
/** c6abbfa9 — THE owner of whether, and how, a Pay Item can price a posted overtime quantity; null when it cannot. Rate
 * items are exactly the items 948d1662/b6acf424 accepted, with the same unit. */
export function overtimePayItemPricing(item:OvertimePayItemFacts):OvertimePayItemPricingKind|null {
 if(item.kind!=='allowance'||item.isNonPayable||item.archivedAt||item.pendingInputKind||!item.rule)return null;
 if(item.rule.kind==='formula_builder')return item.displayCategory==='overtime'&&item.formulaAvailable===true?{kind:'formula_builder'}:null;
 const unit=payRuleInputUnit(item.rule);
 return unit?{kind:'rate',unit}:null;
}
/** The unit a RATE item prices ('hours' or 'days'), or null for any other item. A Formula ID item has no pricing unit:
 * it receives the range's own unit (overtimePayItemPricing). */
export function overtimePayItemQuantityUnit(item:OvertimePayItemFacts):'hours'|'days'|null {
 const pricing=overtimePayItemPricing(item);
 return pricing?.kind==='rate'?pricing.unit:null;
}
/** True when the item prices a posted quantity (a rate by hours or days, or an available Overtime Formula ID) and applies
 * to every one of the companies. The range's unit is not compared (b6acf424): a rate in another unit is converted when
 * the overtime is posted, and a Formula ID item takes the range's unit as it is (c6abbfa9). */
export function overtimePayItemFits(item:OvertimePayItemFacts,companyIds:readonly string[]):boolean {
 return overtimePayItemPricing(item)!==null&&companyIds.every(id=>payComponentAppliesToCompany(item,id));
}
/** The statutory settings of a Pay Item, and of the country's own overtime item, that decide which contributions its money
 * counts for. */
export type OvertimeStatutoryTreatment={kind:string|null;isNonPayable:boolean;includedInEpf:boolean;includedInSocsoEis:boolean;includedInPcb:boolean;includedInHrdfBase:boolean};
/** THE owner of "is this item taxed and contributed on exactly as overtime": the posting check every overtime earning item
 * has always had (core/payroll-overtime-pattern.ts), shared with the monthly limit's list and save (e51a0471).
 *
 * `exemptionLimits` is the country's own list of tax codes with their yearly limits. The Pay Items screen asks for a code
 * whenever the item is taxed, so an ordinary overtime item carries one: the code whose limit is 0, which exempts nothing.
 * It is taxed like an item without a code. A code that exempts any amount, or one the country does not know, is not. */
export function overtimePayItemTreatmentMatches(item:OvertimeStatutoryTreatment&{epfBonus2012?:boolean|null;pcbExemptionCode?:string|null;pcbRemunerationType?:string|null},overtime:OvertimeStatutoryTreatment,exemptionLimits:Readonly<Record<string,number>>):boolean {
 return item.kind===overtime.kind&&item.isNonPayable===overtime.isNonPayable&&item.includedInEpf===overtime.includedInEpf&&item.includedInSocsoEis===overtime.includedInSocsoEis
  &&item.includedInPcb===overtime.includedInPcb&&item.includedInHrdfBase===overtime.includedInHrdfBase&&!item.epfBonus2012
  &&(!item.pcbExemptionCode||exemptionLimits[item.pcbExemptionCode]===0)&&item.pcbRemunerationType!=='optional_deduction'&&item.pcbRemunerationType!=='normal';
}
/** c6abbfa9 — one boolean column for a reader's existing Pay Item statement (no extra statement): the item is a Formula ID
 * item whose saved formula exists, is not deleted and was saved for the current evaluator and registry (the conditions
 * `loadSavedFormulaProgramTx` refuses on). Evaluated only for Formula ID rows. */
export function overtimeFormulaAvailableSql(rule:SQLWrapper):SQL<boolean> {
 return sql<boolean>`(case when ${rule}->>'kind'='formula_builder' then exists(select 1 from app.pay_formula_saved(${rule}->>'formulaId') saved where saved.evaluator_version=${PAY_FORMULA_EVALUATOR_VERSION} and saved.registry_version=${PAY_FORMULA_REGISTRY_VERSION}) else false end)`;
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

/** c6abbfa9 — the exact quantity a Formula ID item receives: the range's own quantity in the range's own unit (Minute as
 * minutes, Hours as hours, Days as days), never converted. Null when the quantity is malformed, which the caller refuses. */
export function overtimeFormulaPostedQuantity(quantity:OvertimeQuantity):{unit:OvertimeQuantity['unit'];value:OvertimeRational}|null {
 if(!/^\d{1,78}$/.test(quantity.numerator)||!/^[1-9]\d{0,77}$/.test(quantity.denominator))return null;
 if(quantity.unit!=='minutes'&&quantity.unit!=='hours'&&quantity.unit!=='days')return null;
 return {unit:quantity.unit,value:reduce(BigInt(quantity.numerator),BigInt(quantity.denominator))};
}
const FORMULA_SCALE=BigInt('1000000000000'),FORMULA_INPUT_MAX=BigInt(100000000);
/** c6abbfa9 — a positive exact quantity as the `{#Input}` text the Formula Builder reads: the decimal to the formula
 * language's own 12 fractional digits (exact whenever it ends within them, as 90, 1.5 or 0.1875 do; otherwise half away
 * from zero at the 12th digit, the language's own precision). Null for zero, a value too small to show at that precision,
 * or one above the formula input limit (100,000,000). */
export function overtimeFormulaInputText(value:OvertimeRational):string|null {
 if(value.n<=BigInt(0)||value.d<=BigInt(0))return null;
 const scaled=value.n*FORMULA_SCALE,whole=scaled/value.d,rest=scaled%value.d;
 const units=whole+(rest*BigInt(2)>=value.d?BigInt(1):BigInt(0));
 if(units<=BigInt(0)||units>FORMULA_INPUT_MAX*FORMULA_SCALE)return null;
 const fraction=(units%FORMULA_SCALE).toString().padStart(12,'0').replace(/0+$/,'');
 return (units/FORMULA_SCALE).toString()+(fraction?'.'+fraction:'');
}
/** c6abbfa9 — a formula's payable amount text (at most two decimals, as the Formula Builder rounds it) as exact cents;
 * null for anything else (a negative, non-finite or unrounded figure), which the caller refuses. */
export function overtimeFormulaAmountCents(amount:string|null|undefined):bigint|null {
 const match=/^(\d{1,16})(?:\.(\d{1,2}))?$/.exec(amount??'');
 return match?BigInt(match[1])*BigInt(100)+BigInt((match[2]??'').padEnd(2,'0')):null;
}
/** c6abbfa9 — display only: a posted quantity to two decimals (half away from zero) for the payslip line ("90 minutes",
 * "1.33 hours"). The amount was priced from the exact quantity. */
export function overtimePostedQuantityDisplay(quantity:{numerator:string;denominator:string}):number {
 const n=BigInt(quantity.numerator),d=BigInt(quantity.denominator),hundredths=(n*BigInt(200)+d)/(d*BigInt(2));
 return Number(hundredths)/100;
}
