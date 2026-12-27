/** Board e51a0471 — which tax codes an overtime pay item may carry. The Pay Items screen asks for one whenever PCB is ticked, so
 * an ordinary overtime item has the code that exempts nothing. Pure, on Malaysia's own list of codes and limits. */
import {describe,expect,it} from 'vitest';
import {validateStatutoryClassification} from '../core/pay-components';
import {overtimePayItemTreatmentMatches} from '../core/overtime-pattern-pay-item';
import {requirePackFor} from '../localization/registry';

const pack=requirePackFor('MY'),overtime=pack.payComponents.defaults.find(row=>row.code===pack.payComponents.backfillCodes.overtime)!;
const limits=pack.payroll.pcbExemptionCodesFor('additional');
const fits=(change:Partial<Parameters<typeof overtimePayItemTreatmentMatches>[0]>)=>overtimePayItemTreatmentMatches({...overtime,...change},overtime,limits);

describe('e51a0471 · the tax code of an overtime pay item',()=>{
 it('the screen cannot save a taxed item without a code, so the plain code must fit',()=>{
  const taxed={includedInEpf:overtime.includedInEpf,includedInPcb:overtime.includedInPcb,pcbRemunerationType:'additional' as const};
  expect(overtime.includedInPcb).toBe(true);
  expect(validateStatutoryClassification({...taxed,pcbExemptionCode:null})).toEqual({ok:false,code:'pcbExemptionTypeRequired'});
  expect(validateStatutoryClassification({...taxed,pcbExemptionCode:'PCB_TAXABLE'})).toEqual({ok:true});
  expect(fits({pcbRemunerationType:'additional',pcbExemptionCode:'PCB_TAXABLE'})).toBe(true);
 });
 it('an item without a code still fits, and of all the codes only the one that exempts nothing does',()=>{
  expect(fits({})).toBe(true);expect(fits({pcbRemunerationType:'additional',pcbExemptionCode:null})).toBe(true);
  expect(Object.keys(limits).length).toBeGreaterThan(5);
  expect(Object.keys(limits).filter(pcbExemptionCode=>fits({pcbRemunerationType:'additional',pcbExemptionCode}))).toEqual(['PCB_TAXABLE']);
 });
 it('a code of another list, an unknown one, and every other difference from overtime are refused as before',()=>{
  const deductions=Object.keys(pack.payroll.pcbExemptionCodesFor('optional_deduction'));expect(deductions.length).toBeGreaterThan(5);
  for(const pcbExemptionCode of [...deductions,'FICTIONAL_CODE','constructor','pcb_taxable'])expect(fits({pcbExemptionCode}),pcbExemptionCode).toBe(false);
  const code={pcbExemptionCode:'PCB_TAXABLE'};
  for(const change of [{pcbRemunerationType:'normal'},{pcbRemunerationType:'optional_deduction'},{epfBonus2012:true},{includedInEpf:!overtime.includedInEpf},{includedInSocsoEis:!overtime.includedInSocsoEis},
   {includedInPcb:!overtime.includedInPcb},{includedInHrdfBase:!overtime.includedInHrdfBase},{isNonPayable:true},{kind:'deduction'}])expect(fits({...code,...change}),JSON.stringify(change)).toBe(false);
 });
});
