/** Board item c05796a3 — a company's legacy BASIC Pay Item never decides how a native payslip's basic salary is replayed.
 * Payroll pays basic only from the Personnel Basic Salary record (feedback 64fb5e48) and taxes it as normal remuneration,
 * so the income tax correction replays the saved paid basic under the built-in basic identity. Fictional data only. */
import {describe,expect,it} from 'vitest';
import {replayMyTaxBasis,boundMyTaxBasis,taxBasisSettingsByCode,SYSTEM_BASIC_SETTING_ID,type TaxBasisReplayInput,type TaxBasisItemSetting} from '../localization/my/tax-basis-replay';
import {SYSTEM_BASIC_TAX_SETTING} from '../lib/payroll-import-tax-input';
import {DEFAULT_MY_STATUTORY} from '../localization/my/statutory-tables';

const system:TaxBasisItemSetting={...SYSTEM_BASIC_TAX_SETTING};
// A legacy company item deliberately unlike payroll's treatment: no tax classification and excluded from income tax.
const companyBasic:TaxBasisItemSetting={id:'company-basic',code:'BASIC',name:'Basic salary (legacy)',kind:'allowance',includedInPcb:false,pcbRemunerationType:null,pcbExemptionCode:null,isNonPayable:false,epfBonus2012:false};
const travel:TaxBasisItemSetting={id:'travel',code:'TRAVEL',name:'Fictional travel',kind:'allowance',includedInPcb:true,pcbRemunerationType:'normal',pcbExemptionCode:null,isNonPayable:false,epfBonus2012:false};
function input(settings:TaxBasisItemSetting[],basicSettingId?:string,sourceKind:'native'|'import'='native'):TaxBasisReplayInput{
 return {year:2026,upToMonth:1,settings,openingExemptionUsed:{},rulesByPeriod:{'2026-01':{rules:DEFAULT_MY_STATUTORY,hash:'verified-01'}},
  slips:[{id:'slip-01',period:'2026-01',runOrder:1,sourceKind,sourceLines:[{code:'BASIC',amount:5000,direction:'earning',...(basicSettingId?{settingId:basicSettingId}:{})},{code:'TRAVEL',amount:500,direction:'earning'}],statutory:{pcb:10,epfEmployee:550,lp:0,zakat:0},expectedGross:5500,expectedOtherDeductions:0}]};
}

describe('c05796a3 native basic salary beside a legacy BASIC Pay Item',()=>{
 it('names the same identity as the import and payroll paths',()=>{
  expect(SYSTEM_BASIC_SETTING_ID).toBe(SYSTEM_BASIC_TAX_SETTING.id);
  expect(SYSTEM_BASIC_TAX_SETTING).toMatchObject({code:'BASIC',includedInPcb:true,pcbRemunerationType:'normal',pcbExemptionCode:null,isNonPayable:false,epfBonus2012:false});
 });

 it('taxes the saved basic as normal remuneration whatever the legacy item says',()=>{
  const [row]=replayMyTaxBasis(input([companyBasic,travel,system],SYSTEM_BASIC_SETTING_ID));
  expect(row.basis.pcb).toBe(5500);expect(row.basis.normal).toBe(5500);expect(row.basis.exempt).toBe(0);
  expect(row.basis.items.find(item=>item.code==='BASIC')).toMatchObject({name:'Basic salary',taxable:5000,exempt:0,latestTreatment:'Taxable · normal'});
 });

 it('gives the same result as a company with no BASIC Pay Item, line for line',()=>{
  const pinned=replayMyTaxBasis(input([companyBasic,travel,system],SYSTEM_BASIC_SETTING_ID));
  const without=replayMyTaxBasis(input([travel,system]));
  const withoutNamed=replayMyTaxBasis(input([travel,system],SYSTEM_BASIC_SETTING_ID));
  expect(pinned).toEqual(without);expect(withoutNamed).toEqual(without);
 });

 it('keeps the company BASIC item for a line that does not name the built-in identity',()=>{
  // An imported history row mapped to the company item, or a legacy itemised BASIC line, follows that item as before.
  expect(()=>replayMyTaxBasis(input([{...companyBasic,includedInPcb:true},travel,system],undefined,'import'))).toThrow(/needs an explicit supported tax classification/);
  const [row]=replayMyTaxBasis(input([{...companyBasic,includedInPcb:true,pcbRemunerationType:'normal'},travel,system],'company-basic','import'));
  expect(row.basis.items.find(item=>item.code==='BASIC')?.name).toBe('Basic salary (legacy)');
 });

 it('sets the built-in identity aside without hiding real ambiguity',()=>{
  const both=taxBasisSettingsByCode([companyBasic,system]);
  expect(both.byCode.get('BASIC')?.id).toBe('company-basic');expect(both.systemBasic?.id).toBe(SYSTEM_BASIC_SETTING_ID);
  expect(taxBasisSettingsByCode([system]).byCode.get('BASIC')?.id).toBe(SYSTEM_BASIC_SETTING_ID);
  expect(()=>taxBasisSettingsByCode([companyBasic,{...companyBasic,id:'company-basic-2'}])).toThrow(/ambiguous/);
  expect(()=>taxBasisSettingsByCode([system,{...system}])).toThrow(/ambiguous/);
  expect(()=>taxBasisSettingsByCode([{...system,code:'BASIC_PAY'}])).toThrow(/ambiguous/);
 });

 it('review ranges replay the same pinned basic',()=>{
  const bounds=boundMyTaxBasis(input([companyBasic,travel,system],SYSTEM_BASIC_SETTING_ID));
  expect(bounds.months[0].items.find(item=>item.code==='BASIC')).toMatchObject({exact:true,taxableMin:5000});
 });

 it('names the month and the Pay Item when an item on the payslip is gone or archived',()=>{
  expect(()=>replayMyTaxBasis(input([system],SYSTEM_BASIC_SETTING_ID))).toThrow('January 2026: the Pay Item TRAVEL used on this payslip no longer exists. Restore it under Pay Items, then preview again.');
  expect(()=>replayMyTaxBasis(input([system,{...travel,archivedAt:'2026-03-01'}],SYSTEM_BASIC_SETTING_ID))).toThrow('January 2026: the Pay Item TRAVEL (Fictional travel) used on this payslip is archived. Restore it under Pay Items, then preview again.');
 });
});
