/** Board b6acf424 — Overtime Settings: Pay Items are offered by Payroll Category (Overtime) whatever their unit; a unit
 * that differs from the Pay Item's pricing is converted when posted, with the pattern's hours in one day; No Rounding has
 * no Round To. Pure (no database). Every figure is invented. */
import {describe,expect,it} from 'vitest';
import {overtimePostedQuantity} from '../core/overtime-pattern-pay-item';
import {blankOvertimePattern} from '../lib/overtime-pattern-editor-scope';
import {withOvertimeDayTypes} from '../lib/overtime-pattern-guided';
import {definitionToOvertimeSettings,overtimeRowConversion,overtimeSettingsNeedDayHours,overtimeSettingsPreview,overtimeSettingsProblems,overtimeSettingsToDefinition,type OvertimePayItemPricing,type OvertimeSettings} from '../lib/overtime-pattern-settings';

const hourly='00000000-0000-4000-8000-000000000020',daily='00000000-0000-4000-8000-000000000021',noRate='00000000-0000-4000-8000-000000000022';
const pricing:OvertimePayItemPricing=id=>({[hourly]:'hours',[daily]:'days',[noRate]:null} as Record<string,'hours'|'days'|null>)[id];
const one=(unit:'minutes'|'hours'|'days',earningItemId:string,dayHours='8'):OvertimeSettings=>({rows:[{from:'0',to:'',rounding:'none',roundTo:'',unit,earningItemId,remark:''}],dayHours});
const value=(q:ReturnType<typeof overtimePostedQuantity>)=>q&&{unit:q.unit,n:q.value.n.toString(),d:q.value.d.toString()};

describe('the quantity posted to the Pay Item (b6acf424)',()=>{
 it('posts exactly what it posted before when the units already match',()=>{
  expect(value(overtimePostedQuantity({unit:'minutes',numerator:'90',denominator:'1'},'hours',null))).toEqual({unit:'hours',n:'3',d:'2'});
  expect(value(overtimePostedQuantity({unit:'hours',numerator:'10',denominator:'1'},'hours',null))).toEqual({unit:'hours',n:'10',d:'1'});
  expect(value(overtimePostedQuantity({unit:'days',numerator:'5',denominator:'4'},'days',null))).toEqual({unit:'days',n:'5',d:'4'});
 });
 it('converts with the minutes in one day when they differ, in both directions',()=>{
  // 1 day at 8 hours = 8 hours; 1.25 days = 10 hours.
  expect(value(overtimePostedQuantity({unit:'days',numerator:'1',denominator:'1'},'hours','480'))).toEqual({unit:'hours',n:'8',d:'1'});
  expect(value(overtimePostedQuantity({unit:'days',numerator:'5',denominator:'4'},'hours','480'))).toEqual({unit:'hours',n:'10',d:'1'});
  // 10 hours (or 600 minutes) at 8 hours a day = 1.25 days; 7.5-hour days stay exact (450 minutes).
  expect(value(overtimePostedQuantity({unit:'hours',numerator:'10',denominator:'1'},'days','480'))).toEqual({unit:'days',n:'5',d:'4'});
  expect(value(overtimePostedQuantity({unit:'minutes',numerator:'600',denominator:'1'},'days','480'))).toEqual({unit:'days',n:'5',d:'4'});
  expect(value(overtimePostedQuantity({unit:'hours',numerator:'5',denominator:'1'},'days','450'))).toEqual({unit:'days',n:'2',d:'3'});
 });
 it('refuses a conversion without a day length, and a malformed quantity',()=>{
  expect(overtimePostedQuantity({unit:'hours',numerator:'10',denominator:'1'},'days',null)).toBeNull();
  expect(overtimePostedQuantity({unit:'days',numerator:'1',denominator:'1'},'hours','0')).toBeNull();
  expect(overtimePostedQuantity({unit:'hours',numerator:'-1',denominator:'1'},'hours',null)).toBeNull();
  expect(overtimePostedQuantity({unit:'hours',numerator:'1',denominator:'0'},'hours',null)).toBeNull();
 });
});

describe('the editor rules (b6acf424)',()=>{
 it('names the conversion a row needs, and none for a matching or a no-rate item',()=>{
  expect(overtimeRowConversion(one('hours',daily).rows[0],pricing)).toBe('days');
  expect(overtimeRowConversion(one('days',hourly).rows[0],pricing)).toBe('hours');
  expect(overtimeRowConversion(one('minutes',hourly).rows[0],pricing)).toBeNull();
  expect(overtimeRowConversion(one('hours',noRate).rows[0],pricing)).toBeNull();
 });
 it('requires the hours in one day when a Minutes or Hours range posts to a day-priced item',()=>{
  expect(overtimeSettingsNeedDayHours(one('hours',daily,''),pricing)).toBe(true);
  expect(overtimeSettingsProblems(one('hours',daily,''),pricing)).toContain('dayHours');
  expect(overtimeSettingsProblems(one('hours',daily,'8'),pricing)).not.toContain('dayHours');
  expect(overtimeSettingsProblems(one('hours',hourly,''),pricing)).not.toContain('dayHours');
 });
 it('previews the converted quantity the Pay Item receives (135 minutes: 0.28 days = 2.25 hours; 600 minutes = 1.25 days)',()=>{
  expect(overtimeSettingsPreview(one('days',hourly),135,'workday',null,pricing)).toMatchObject({state:'ready',unit:'days',quantity:'0.28',posted:{unit:'hours',quantity:'2.25'}});
  expect(overtimeSettingsPreview(one('hours',daily),600,'workday',null,pricing)).toMatchObject({state:'ready',unit:'hours',quantity:'10.00',posted:{unit:'days',quantity:'1.25'}});
  expect(overtimeSettingsPreview(one('hours',hourly),600,'workday',null,pricing)).not.toHaveProperty('posted');
 });
 it('saves no Round To for No Rounding, and refuses an interval-less Round Up or Down',()=>{
  const typed:OvertimeSettings={rows:[{from:'0',to:'',rounding:'none',roundTo:'15',unit:'hours',earningItemId:hourly,remark:''}],dayHours:''};
  const definition=overtimeSettingsToDefinition(withOvertimeDayTypes(blankOvertimePattern({code:'MYR',minorScale:2}),['workday']),typed);
  expect(definition.rates[0].tiers[0]).not.toHaveProperty('rounding');
  expect(definitionToOvertimeSettings(definition)?.rows[0]).toMatchObject({rounding:'none',roundTo:''});
  for(const rounding of ['up','down'] as const)expect(overtimeSettingsProblems({...typed,rows:[{...typed.rows[0],rounding,roundTo:''}]})).toContain('roundTo');
 });
});
