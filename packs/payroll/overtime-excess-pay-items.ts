/** Board e51a0471 — Limitation of Overtime Work: THE owner of which Pay Items may take the working-day overtime above a
 * Schedule Group's monthly maximum. The setting's list, its save and the payroll posting all ask here, so an item that is
 * offered can be saved, and one that is saved is refused by name the day it stops fitting.
 *
 * An item fits a company when it can price overtime hours and applies to that company (overtimePayItemFits: a rate by hours
 * or days, or an available Overtime Formula ID), and it is taxed and contributed on exactly as that company's country
 * treats overtime (overtimePayItemTreatmentMatches). Two statements, whatever the number of companies and items. */
import {and,asc,eq,inArray,isNull,or} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {company,payComponent} from '../../db/schema';
import {packFor} from '../../localization/registry';
import type {PayRule} from '../../core/pay-rule';
import {overtimeFormulaAvailableSql,overtimePayItemFits,overtimePayItemPricing,overtimePayItemTreatmentMatches,type OvertimePayItemPricingKind} from '../../core/overtime-pattern-pay-item';

export type OvertimeExcessPayItem={id:string;code:string;name:string;
 /** How it prices the hours; null when it cannot. */
 pricing:OvertimePayItemPricingKind|null;
 /** The companies asked about that it does not fit. Empty: it may be used for every one of them. */
 unfitCompanyIds:string[]};
const MAX_ITEMS=2000;
/** The named items, whatever their state, so that a saved item that stopped fitting still has its name; and, with `offered`,
 * every earning item in use as well. Each comes with the companies it does not fit. An id nobody can read is absent. */
export async function overtimeExcessPayItemsTx(tx:Tx,ctx:SessionContext,p:{companyIds:readonly string[];itemIds:readonly string[];offered?:boolean}):Promise<OvertimeExcessPayItem[]>{
 const companyIds=[...new Set(p.companyIds)],itemIds=[...new Set(p.itemIds)];if(!companyIds.length||!itemIds.length&&!p.offered)return [];
 const companies=await tx.select({id:company.id,country:company.country}).from(company).where(and(eq(company.tenantId,ctx.tenantId),inArray(company.id,companyIds)));
 const overtimeOf=new Map(companies.map(row=>{const pack=packFor(row.country);
  const seed=pack?.payComponents.defaults.find(row=>row.code===pack.payComponents.backfillCodes.overtime);
  return [row.id,pack&&seed?{seed,exemptionLimits:pack.payroll.pcbExemptionCodesFor('additional')}:null];}));
 const items=await tx.select({id:payComponent.id,code:payComponent.code,name:payComponent.name,kind:payComponent.kind,isNonPayable:payComponent.isNonPayable,archivedAt:payComponent.archivedAt,
   pendingInputKind:payComponent.pendingInputKind,rule:payComponent.rule,appliedCompanyIds:payComponent.appliedCompanyIds,displayCategory:payComponent.displayCategory,
   includedInEpf:payComponent.includedInEpf,includedInSocsoEis:payComponent.includedInSocsoEis,includedInPcb:payComponent.includedInPcb,includedInHrdfBase:payComponent.includedInHrdfBase,
   epfBonus2012:payComponent.epfBonus2012,pcbExemptionCode:payComponent.pcbExemptionCode,pcbRemunerationType:payComponent.pcbRemunerationType,
   formulaAvailable:overtimeFormulaAvailableSql(payComponent.rule)})
  .from(payComponent).where(and(eq(payComponent.tenantId,ctx.tenantId),or(itemIds.length?inArray(payComponent.id,itemIds):undefined,
   p.offered?and(isNull(payComponent.archivedAt),isNull(payComponent.pendingInputKind),eq(payComponent.kind,'allowance'),eq(payComponent.isNonPayable,false)):undefined)))
  .orderBy(asc(payComponent.code),asc(payComponent.id)).limit(MAX_ITEMS+1);
 if(items.length>MAX_ITEMS)throw new Error('There are more pay items than one list can hold. Archive the ones that are no longer used.');
 return items.map(row=>{const item={...row,rule:row.rule as PayRule|null};
  return {id:item.id,code:item.code,name:item.name,pricing:overtimePayItemPricing(item),unfitCompanyIds:companyIds.filter(id=>{const overtime=overtimeOf.get(id);
   return !overtime||!overtimePayItemFits(item,[id])||!overtimePayItemTreatmentMatches(item,overtime.seed,overtime.exemptionLimits);})};});
}
