/**
 * Board 2431c098 — Recalculate Income Tax: a month without Pay Item lines no longer holds the whole employee. A zero month
 * (saved gross pay and other deductions both 0.00) is recalculated as zero; a month that paid something keeps its saved
 * basis unchanged, and its saved exemption usage still counts against the annual limits of the later months. Without a
 * saved basis the month is refused with the unchanged message. Pure country-pack replay; fictional figures only.
 */
import {describe,expect,it} from 'vitest';
import {replayMyTaxBasis,type TaxBasisItemSetting,type TaxBasisReplayInput} from '../localization/my/tax-basis-replay';
import type {TaxBasisValue} from '../lib/payroll-tax-basis';
import {DEFAULT_MY_STATUTORY} from '../localization/my/statutory-tables';

const basic:TaxBasisItemSetting={id:'basic',code:'BASIC',name:'Basic salary',kind:'earning',includedInPcb:true,pcbRemunerationType:'normal',pcbExemptionCode:null,isNonPayable:false,epfBonus2012:false};
const travel:TaxBasisItemSetting={...basic,id:'travel',code:'TRAVEL',name:'Travel allowance',pcbExemptionCode:'PCB_TRA_BUSINESS'};
const MONTHS=['01','02','03'];
function input(keep=true):TaxBasisReplayInput{
 return {year:2026,upToMonth:3,settings:[basic,travel],openingExemptionUsed:{PCB_TRA_BUSINESS:5250},ledger:true,...(keep?{keepUnitemised:true}:{}),
  rulesByPeriod:Object.fromEntries(MONTHS.map(m=>[`2026-${m}`,{rules:DEFAULT_MY_STATUTORY,hash:`verified-${m}`}])),
  slips:MONTHS.map(m=>({id:`slip-${m}`,period:`2026-${m}`,runOrder:1,sourceLines:[{code:'BASIC',amount:5000,direction:'earning' as const},{code:'TRAVEL',amount:500,direction:'earning' as const}],
   statutory:{pcb:10,epfEmployee:550,lp:0,zakat:0},expectedGross:5500,expectedOtherDeductions:0}))};
}
/** February paid RM4,200.00 but kept no Pay Item lines; payroll saved RM3,900.00 taxable and RM300.00 travel exemption. */
const savedFebruary=():TaxBasisValue=>({version:1,period:'2026-02',pcb:3900,exempt:300,lp:0,exemptionUsed:{PCB_TRA_BUSINESS:300},items:[],rulesHash:'saved-as-processed'});
function withoutFebruaryLines(p:TaxBasisReplayInput,kept:TaxBasisValue|null=savedFebruary()){
 p.slips[1]={...p.slips[1],sourceLines:[],expectedGross:4200,...(kept?{keptBasis:kept}:{})};
 return p;
}

describe('2431c098 months without Pay Item lines',()=>{
 it('refuses a month without lines exactly as before when the caller has not opted in',()=>{
  expect(()=>replayMyTaxBasis(withoutFebruaryLines(input(false)))).toThrow(/^2026-02: original Pay Item lines are unavailable\.$/);
  const zero=input(false);zero.slips[1]={...zero.slips[1],sourceLines:[],expectedGross:0};
  expect(()=>replayMyTaxBasis(zero)).toThrow(/^2026-02: original Pay Item lines are unavailable\.$/);
 });

 it('treats a month with no lines and saved gross and deductions of 0.00 as a verified zero month',()=>{
  const p=input();p.slips[1]={...p.slips[1],sourceLines:[],expectedGross:0,expectedOtherDeductions:0};
  const rows=replayMyTaxBasis(p);
  expect(rows.map(row=>row.provenance??'recalculated')).toEqual(['recalculated','zero_month','recalculated']);
  expect(rows[1].basis).toMatchObject({period:'2026-02',pcb:0,normal:0,additional:0,exempt:0,exemptionUsed:{},items:[]});
  // Nothing was used in February, so March has the headroom January left: 6,000 - 5,250 - 500 = 250.
  expect(rows.map(row=>[row.basis.pcb,row.basis.exempt])).toEqual([[5000,500],[0,0],[5250,250]]);
 });

 it('is not a zero month when only the saved other deductions are non-zero, and then needs a saved basis',()=>{
  const p=input();p.slips[1]={...p.slips[1],sourceLines:[],expectedGross:0,expectedOtherDeductions:100};
  expect(()=>replayMyTaxBasis(p)).toThrow(/^2026-02: original Pay Item lines are unavailable\.$/);
 });

 it('never substitutes zero for a paid month without a saved basis: the month is refused with the unchanged message',()=>{
  expect(()=>replayMyTaxBasis(withoutFebruaryLines(input(),null))).toThrow(/^2026-02: original Pay Item lines are unavailable\.$/);
 });

 it('keeps the saved basis of a paid month unchanged and carries its exemption usage into the later months',()=>{
  const p=withoutFebruaryLines(input()),original=structuredClone(p);
  const rows=replayMyTaxBasis(p);
  expect(rows.map(row=>row.provenance??'recalculated')).toEqual(['recalculated','kept_as_processed','recalculated']);
  // The kept month is the saved basis, byte for byte.
  expect(rows[1].basis).toEqual(savedFebruary());
  // January uses 500 of the 750 left after the opening (5,250); February's saved 300 takes the limit past 6,000, so
  // March's travel is fully taxable. Had February been read as zero, March would have been 250 exempt.
  expect(rows.map(row=>[row.basis.pcb,row.basis.exempt])).toEqual([[5000,500],[3900,300],[5500,0]]);
  const march=(rows[2].basis.exemptionLedger as {entries:{usedBefore:number;exempt:number}[]}).entries;
  expect(march).toEqual([expect.objectContaining({usedBefore:6050,exempt:0})]);
  // Inputs are never modified.
  expect(p).toEqual(original);
  // Deterministic: the same input gives the same result.
  expect(replayMyTaxBasis(structuredClone(original))).toEqual(rows);
 });

 it('keeps two months independently',()=>{
  const p=withoutFebruaryLines(input());
  p.slips[2]={...p.slips[2],sourceLines:[],expectedGross:5500,keptBasis:{...savedFebruary(),period:'2026-03',pcb:5500,exempt:0,exemptionUsed:{}}};
  const rows=replayMyTaxBasis(p);
  expect(rows.map(row=>row.provenance??'recalculated')).toEqual(['recalculated','kept_as_processed','kept_as_processed']);
  expect(rows.map(row=>[row.basis.pcb,row.basis.exempt])).toEqual([[5000,500],[3900,300],[5500,0]]);
 });

 it('ignores a saved basis for a month that has its Pay Item lines: that month is recalculated',()=>{
  const p=input();p.slips[1]={...p.slips[1],keptBasis:savedFebruary()};
  const rows=replayMyTaxBasis(p);
  expect(rows.every(row=>row.provenance===undefined)).toBe(true);
  expect(rows.map(row=>[row.basis.pcb,row.basis.exempt])).toEqual([[5000,500],[5250,250],[5500,0]]);
 });

 it('refuses a saved basis that does not validate rather than guessing',()=>{
  for(const broken of [{...savedFebruary(),period:'2026-01'},{...savedFebruary(),exemptionUsed:{TRAVEL:300}},{...savedFebruary(),exemptionUsed:{PCB_TRA_BUSINESS:-1}},{...savedFebruary(),version:2 as unknown as 1}]){
   expect(()=>replayMyTaxBasis(withoutFebruaryLines(input(),broken as TaxBasisValue))).toThrow(/^2026-02: /);
  }
  expect(()=>replayMyTaxBasis(withoutFebruaryLines(input(),{...savedFebruary(),pcbNonCash:{version:2}}))).toThrow(/noncash ownership is malformed/);
 });

 it('leaves every other refusal unchanged',()=>{
  // Lines that do not reconcile to the saved totals still fail with their own message.
  let p=withoutFebruaryLines(input());p.slips[2].expectedGross=5600;
  expect(()=>replayMyTaxBasis(p)).toThrow(/2026-03: source Pay Item amounts do not reconcile to original payroll totals\./);
  // A Pay Item that no longer exists still names the month and the item.
  p=withoutFebruaryLines(input());p.settings=[basic];
  expect(()=>replayMyTaxBasis(p)).toThrow(/January 2026: the Pay Item TRAVEL used on this payslip no longer exists/);
 });
});
