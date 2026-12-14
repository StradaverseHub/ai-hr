/** Board 948d1662 — which Pay Items an Overtime Settings range may post to, and in what unit.
 *
 * A range posts minutes, hours or days; the Pay Item turns that quantity into money with its OWN quantity pricing,
 * the same owner a one-off transaction uses (`deriveIndividualTxnAmountTx`): a `per_hour` or `per_day` rule, or a
 * "Calculated by Formula" rule that reads hours or days (`payRuleInputUnit`). A Formula ID (Pay Formula Builder) item,
 * a fixed amount, a quantity x rate item or any other kind cannot price a posted quantity and is never offered.
 * Minutes and Hours post to an item that pays by hours; Days to one that pays by days. Pure. */
import {payRuleInputUnit,type PayRule} from './pay-rule';
import {payComponentAppliesToCompany} from '../lib/pay-component-company';
import type {OvertimeQuantityUnit} from '../lib/overtime-pattern-model';

export type OvertimePayItemFacts={kind:string|null;isNonPayable:boolean;archivedAt:Date|null;pendingInputKind:string|null;rule:PayRule|null;appliedCompanyIds:readonly string[]|null};
/** The quantity this Pay Item prices ('hours' or 'days'), or null when it cannot take a posted overtime quantity. */
export function overtimePayItemQuantityUnit(item:OvertimePayItemFacts):'hours'|'days'|null {
 if(item.kind!=='allowance'||item.isNonPayable||item.archivedAt||item.pendingInputKind||!item.rule||item.rule.kind==='formula_builder')return null;
 return payRuleInputUnit(item.rule);
}
/** True when the item can take this range's unit for every one of the companies. */
export function overtimePayItemFits(item:OvertimePayItemFacts,unit:OvertimeQuantityUnit,companyIds:readonly string[]):boolean {
 const priced=overtimePayItemQuantityUnit(item);
 return priced!==null&&priced===(unit==='days'?'days':'hours')&&companyIds.every(id=>payComponentAppliesToCompany(item,id));
}
