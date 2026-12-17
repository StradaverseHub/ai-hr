/** Board c6abbfa9 — Overtime Patterns post to a Pay Formula Builder (Formula ID) Pay Item in the range's Convert Unit.
 * The pure owners: which Pay Items qualify and how they price (one owner for activation, the screen and posting), the
 * quantity a Formula ID item receives (never converted), the exact `{#Input}` text, the cents a formula amount gives,
 * the payslip's display quantity, and the screen's conversion and hours-in-a-day rules.
 * Every figure is an independent, hand-computed literal; every item is fictional. */
import {describe,expect,it} from 'vitest';
import {overtimeFormulaAmountCents,overtimeFormulaInputText,overtimeFormulaPostedQuantity,overtimePayItemFits,overtimePayItemPricing,overtimePayItemQuantityUnit,overtimePostedQuantity,overtimePostedQuantityDisplay,type OvertimePayItemFacts} from '../core/overtime-pattern-pay-item';
import {overtimeRowConversion,overtimeSettingsNeedDayHours,overtimeSettingsPreview,type OvertimeSettings} from '../lib/overtime-pattern-settings';
import type {OvertimeQuantity} from '../lib/overtime-pattern-model';

const uuid=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const formulaItem=(patch:Partial<OvertimePayItemFacts>={}):OvertimePayItemFacts=>({kind:'allowance',isNonPayable:false,archivedAt:null,pendingInputKind:null,
 rule:{kind:'formula_builder',formulaId:'FICTIONAL_OT',dependencies:[]},appliedCompanyIds:null,displayCategory:'overtime',formulaAvailable:true,...patch});
const rateItem=(rule:OvertimePayItemFacts['rule'],patch:Partial<OvertimePayItemFacts>={}):OvertimePayItemFacts=>({kind:'allowance',isNonPayable:false,archivedAt:null,pendingInputKind:null,rule,appliedCompanyIds:null,...patch});
const q=(unit:OvertimeQuantity['unit'],numerator:string,denominator='1'):OvertimeQuantity=>({unit,numerator,denominator});
const r=(n:number|bigint,d:number|bigint=1)=>({n:BigInt(n),d:BigInt(d)});

describe('which Pay Items price posted overtime, and how (board c6abbfa9)',()=>{
 it('accepts an Overtime-category Formula ID item whose formula is available, with no pricing unit of its own',()=>{
  expect(overtimePayItemPricing(formulaItem())).toEqual({kind:'formula_builder'});
  expect(overtimePayItemQuantityUnit(formulaItem())).toBeNull();
  expect(overtimePayItemFits(formulaItem(),[uuid(10)])).toBe(true);
  expect(overtimePayItemFits(formulaItem({appliedCompanyIds:[uuid(10)]}),[uuid(10),uuid(11)])).toBe(false);
  expect(overtimePayItemFits(formulaItem({appliedCompanyIds:[uuid(10),uuid(11)]}),[uuid(10),uuid(11)])).toBe(true);
 });
 it('keeps rate items exactly as before, in any Payroll Category (b6acf424)',()=>{
  expect(overtimePayItemPricing(rateItem({kind:'per_hour',rate:12}))).toEqual({kind:'rate',unit:'hours'});
  expect(overtimePayItemPricing(rateItem({kind:'per_day',rate:90}))).toEqual({kind:'rate',unit:'days'});
  expect(overtimePayItemPricing(rateItem({kind:'per_hour',rate:12},{displayCategory:'allowance'}))).toEqual({kind:'rate',unit:'hours'});
  expect(overtimePayItemQuantityUnit(rateItem({kind:'per_day',rate:90}))).toBe('days');
  expect(overtimePayItemFits(rateItem({kind:'per_hour',rate:12}),[uuid(10)])).toBe(true);
 });
 it.each([
  ['a Formula ID item outside the Overtime category',formulaItem({displayCategory:'allowance'})],
  ['a Formula ID item with no Payroll Category',formulaItem({displayCategory:null})],
  ['a Formula ID item whose formula is unavailable',formulaItem({formulaAvailable:false})],
  ['a Formula ID item whose formula availability is unknown',formulaItem({formulaAvailable:undefined})],
  ['an archived Formula ID item',formulaItem({archivedAt:new Date('2026-01-01')})],
  ['a non-payable Formula ID item',formulaItem({isNonPayable:true})],
  ['a Formula ID item with a pending input kind',formulaItem({pendingInputKind:'amount'})],
  ['a Formula ID deduction',formulaItem({kind:'deduction'})],
  ['a fixed amount',rateItem({kind:'fixed'})],
  ['no rule',rateItem(null)],
 ] as const)('refuses %s',(_label,value)=>{
  expect(overtimePayItemPricing(value)).toBeNull();
  expect(overtimePayItemQuantityUnit(value)).toBeNull();
  expect(overtimePayItemFits(value,[uuid(10)])).toBe(false);
 });
});

describe('the quantity a Formula ID item receives: the Convert Unit, never converted (board c6abbfa9)',()=>{
 it('posts Minute as minutes, Hours as hours and Days as days, exactly as recorded',()=>{
  expect(overtimeFormulaPostedQuantity(q('minutes','90'))).toEqual({unit:'minutes',value:r(90)});
  expect(overtimeFormulaPostedQuantity(q('hours','3','2'))).toEqual({unit:'hours',value:r(3,2)});
  expect(overtimeFormulaPostedQuantity(q('days','9','32'))).toEqual({unit:'days',value:r(9,32)});
  expect(overtimeFormulaPostedQuantity(q('minutes','180','2'))).toEqual({unit:'minutes',value:r(90)});
  // A rate item still converts (b6acf424): the same 90 minutes reach an hourly rate as 1.5 hours.
  expect(overtimePostedQuantity(q('minutes','90'),'hours',null)).toEqual({unit:'hours',value:r(3,2)});
 });
 it('refuses a malformed quantity',()=>{
  expect(overtimeFormulaPostedQuantity(q('minutes','-1'))).toBeNull();
  expect(overtimeFormulaPostedQuantity(q('minutes','90','0'))).toBeNull();
  expect(overtimeFormulaPostedQuantity(q('minutes','1.5'))).toBeNull();
  expect(overtimeFormulaPostedQuantity({unit:'weeks',numerator:'1',denominator:'1'} as unknown as OvertimeQuantity)).toBeNull();
 });
 it('writes the exact group quantity as the formula Input, to the formula language\'s twelve decimals',()=>{
  expect(overtimeFormulaInputText(r(90))).toBe('90');
  expect(overtimeFormulaInputText(r(3,2))).toBe('1.5');
  expect(overtimeFormulaInputText(r(9,32))).toBe('0.28125');
  expect(overtimeFormulaInputText(r(4,3))).toBe('1.333333333333');
  expect(overtimeFormulaInputText(r(2,3))).toBe('0.666666666667');
  // Half away from zero at the twelfth decimal; a value that shows as zero there is refused.
  expect(overtimeFormulaInputText(r(1,BigInt('2000000000000')))).toBe('0.000000000001');
  expect(overtimeFormulaInputText(r(1,BigInt('3000000000000')))).toBeNull();
  expect(overtimeFormulaInputText(r(0))).toBeNull();
  // The formula Input limit is 100,000,000.
  expect(overtimeFormulaInputText(r(100000000))).toBe('100000000');
  expect(overtimeFormulaInputText(r(100000001))).toBeNull();
 });
 it('reads the formula amount as exact cents, refusing anything negative or unrounded',()=>{
  expect(overtimeFormulaAmountCents('18.75')).toBe(BigInt(1875));
  expect(overtimeFormulaAmountCents('18.8')).toBe(BigInt(1880));
  expect(overtimeFormulaAmountCents('125')).toBe(BigInt(12500));
  expect(overtimeFormulaAmountCents('0')).toBe(BigInt(0));
  for(const refused of ['-1.00','1.234','1e3','',' 5',null,undefined])expect(overtimeFormulaAmountCents(refused)).toBeNull();
 });
 it('shows the posted quantity on the payslip to two decimals, half away from zero',()=>{
  expect(overtimePostedQuantityDisplay({numerator:'90',denominator:'1'})).toBe(90);
  expect(overtimePostedQuantityDisplay({numerator:'3',denominator:'2'})).toBe(1.5);
  expect(overtimePostedQuantityDisplay({numerator:'4',denominator:'3'})).toBe(1.33);
  expect(overtimePostedQuantityDisplay({numerator:'2',denominator:'3'})).toBe(0.67);
  expect(overtimePostedQuantityDisplay({numerator:'1',denominator:'8'})).toBe(0.13);
 });
});

describe('the Overtime Settings screen with a Formula ID item (board c6abbfa9)',()=>{
 const fx=uuid(40),hourly=uuid(41);
 const pricing=(id:string)=>id===fx?'formula' as const:id===hourly?'hours' as const:undefined;
 const settings=(unit:'minutes'|'hours'|'days',earningItemId=fx,dayHours=''):OvertimeSettings=>({rows:[{from:'0',to:'',rounding:'none',roundTo:'',unit,earningItemId,remark:''}],dayHours});
 it('never converts a Formula ID row, whatever its unit',()=>{
  for(const unit of ['minutes','hours','days'] as const)expect(overtimeRowConversion(settings(unit).rows[0],pricing)).toBeNull();
  // A rate item in the other unit is still converted.
  expect(overtimeRowConversion(settings('days',hourly).rows[0],pricing)).toBe('hours');
 });
 it('asks for the hours in one day only for a Days range, not for a Minute or Hours range to a Formula ID item',()=>{
  expect(overtimeSettingsNeedDayHours(settings('minutes'),pricing)).toBe(false);
  expect(overtimeSettingsNeedDayHours(settings('hours'),pricing)).toBe(false);
  expect(overtimeSettingsNeedDayHours(settings('days'),pricing)).toBe(true);
 });
 it('previews the range quantity as posted, with no converted figure',()=>{
  const minutes=overtimeSettingsPreview(settings('minutes'),90,'workday',null,pricing);
  expect(minutes).toMatchObject({state:'ready',row:0,rounded:90,unit:'minutes',quantity:'90',earningItemId:fx});
  expect(minutes).not.toHaveProperty('posted');
  const days=overtimeSettingsPreview(settings('days',fx,'8'),135,'workday',null,pricing);
  expect(days).toMatchObject({state:'ready',unit:'days',quantity:'0.28',earningItemId:fx});
  expect(days).not.toHaveProperty('posted');
 });
});
