/** Board 9f9e4adb — THE owner of which Pay Items may take the Late In / Early Out and the Absent deduction. The setting's list,
 * its save and the payroll run all ask here, so an item that is offered can be saved, and one that stops fitting is refused by
 * name. Names and reasons only, never a rate, a formula or an amount: the attendance screen shows this to people without payroll
 * rights. One statement, whatever the number of items. */
import {and,asc,eq,inArray,or} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {payComponent} from '../../db/schema';
import {BASIC_PAY_CODE,isEmployeeDailyRateRule,isStatutoryComponent,payRuleInputUnit,type PayRule} from '../../core/pay-rule';
import {overtimeFormulaAvailableSql} from '../../core/overtime-pattern-pay-item';
import type {AttendanceDeductionItemProblem} from '../../lib/attendance-deduction';

export type AttendanceDeductionItem={id:string;code:string;name:string;
 /** Why it cannot take each deduction; null when it can. */
 minutes:AttendanceDeductionItemProblem|null;absent:AttendanceDeductionItemProblem|null;
 /** The companies it is limited to; null when every company may use it. */
 companyIds:readonly string[]|null};
const MAX_ITEMS=2000;
type Facts={code:string;kind:string;archivedAt:Date|null;isNonPayable:boolean;pendingInputKind:string|null;rule:PayRule|null;formulaAvailable:boolean|null};
/** Why an item cannot take a deduction at all, whatever it is asked to price. */
function shared(item:Facts):AttendanceDeductionItemProblem|null{
 if(item.kind!=='deduction')return 'notDeduction';
 if(isStatutoryComponent(item.code,item.kind)||item.code.trim().toUpperCase()===BASIC_PAY_CODE)return 'reserved';
 if(item.archivedAt)return 'archived';
 return item.isNonPayable||item.pendingInputKind?'noAmount':null;
}
/** A Formula ID item takes the quantity as `{#Input}`. Minutes have no other price: every other rule is for an hour or a day, or
 * reads no quantity. Days may also use a fixed rate for each day, or a formula that reads days; the employee's own daily rate is
 * known only for somebody paid by the day, who gets no Absent line. */
const prices=(item:Facts,unit:'minutes'|'days')=>item.rule?.kind==='formula_builder'?item.formulaAvailable===true
 :unit==='days'&&!isEmployeeDailyRateRule(item.rule)&&payRuleInputUnit(item.rule)==='days';

/** The named items whatever their state, so that a saved item keeps its name; and, with `offered`, every deduction item in use. */
export async function attendanceDeductionItemsTx(tx:Tx,ctx:SessionContext,p:{itemIds:readonly string[];offered?:boolean}):Promise<AttendanceDeductionItem[]>{
 const itemIds=[...new Set(p.itemIds)];if(!itemIds.length&&!p.offered)return [];
 const rows=await tx.select({id:payComponent.id,code:payComponent.code,name:payComponent.name,kind:payComponent.kind,archivedAt:payComponent.archivedAt,isNonPayable:payComponent.isNonPayable,
   pendingInputKind:payComponent.pendingInputKind,rule:payComponent.rule,companyIds:payComponent.appliedCompanyIds,formulaAvailable:overtimeFormulaAvailableSql(payComponent.rule)})
  .from(payComponent).where(and(eq(payComponent.tenantId,ctx.tenantId),or(itemIds.length?inArray(payComponent.id,itemIds):undefined,p.offered?eq(payComponent.kind,'deduction'):undefined)))
  .orderBy(asc(payComponent.code),asc(payComponent.id)).limit(MAX_ITEMS+1);
 if(rows.length>MAX_ITEMS)throw new Error('There are more pay items than one list can hold. Archive the ones that are no longer used.');
 return rows.map(row=>{const item={...row,rule:row.rule as PayRule|null},stop=shared(item);
  return {id:row.id,code:row.code,name:row.name,companyIds:row.companyIds??null,minutes:stop??(prices(item,'minutes')?null:'noAmount'),absent:stop??(prices(item,'days')?null:'noAmount')};});
}
