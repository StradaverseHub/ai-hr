import {describe,it,expect} from 'vitest';
import {calculateDatedToilCredit,datedCreditShortfall,remainingDatedToilCredit,unsettledRosterDates,type DatedToilCreditEvidence,type DatedToilCreditInput} from '../lib/toil-dated-credit';
import {firstConversionTables} from '../lib/replacement-credit-conversion';
import {twoStepRules} from './helpers/credit-rules';
const policy={extendedHoursEnabled:true,...twoStepRules()};
const FIRST='00000000-0000-4000-8000-00000000000a',LATER='00000000-0000-4000-8000-00000000000b';
const part=(sequence:number,date:string,dayClass:DatedToilCreditInput['dayClass'],minutes:number,afterShiftMinutes:number|null=null)=>
 ({sequence,date,dayClass,minutes,afterShiftMinutes});
describe('dated TOIL credit rule owner',()=>{
 // cc6006e7 plan point 8: a rest day or a holiday was minutes over eight hours, times a premium (120 minutes gave 0.50 and 0.75).
 it('reads each date from its own table and version, and keeps PH versus replacement provenance',()=>{
  const versions=[{id:FIRST,startsOn:null,tables:firstConversionTables()},
   {id:LATER,startsOn:'2026-10-24',tables:{...firstConversionTables(),holiday:[{from:120,days:0.25},{from:300,days:0.75}]}}];
  const rows=[part(0,'2026-10-23','rest',300),part(1,'2026-10-24','replacementHoliday',120)],before=structuredClone(rows);
  const result=calculateDatedToilCredit(rows,{...policy,versions},'roster');
  expect(result.days).toBe(0.75);
  expect(result.parts.map(p=>[p.dayClass,p.rule,p.days,p.versionId,p.fromMinutes])).toEqual([['rest','tableRestDay',0.5,FIRST,240],['replacementHoliday','tableHoliday',0.25,LATER,120]]);
  expect(rows).toEqual(before);
 });
 it('gives a short rest day or holiday nothing, and says where its own table starts',()=>{
  const result=calculateDatedToilCredit([part(0,'2026-10-23','rest',120),part(1,'2026-10-24','replacementHoliday',120)],policy,'roster');
  expect(result.days).toBe(0);expect(result.parts.map(p=>[p.versionId,p.fromMinutes])).toEqual([[null,null],[null,null]]);
  expect(datedCreditShortfall(result.parts,policy)).toEqual([{workedDate:'2026-10-23',dayType:'rest_day',countedMinutes:120,earnsFrom:240},{workedDate:'2026-10-24',dayType:'holiday',countedMinutes:120,earnsFrom:240}]);
 });
 it('names the rest days and holidays a roster credit would leave neither credited nor paid, and no other date',()=>{
  const of=(rows:DatedToilCreditInput[],path:'roster'|'claim')=>unsettledRosterDates(calculateDatedToilCredit(rows,policy,path).parts).map(p=>p.date);
  expect(of([part(0,'2026-10-23','rest',120),part(1,'2026-10-24','publicHoliday',480)],'roster')).toEqual(['2026-10-23']);
  expect(of([part(0,'2026-10-23','rest',240),part(1,'2026-10-24','publicHoliday',480)],'roster')).toEqual([]);
  expect(of([part(0,'2026-10-23','rest',480),part(1,'2026-10-24','publicHoliday',0)],'roster')).toEqual([]);
  // As before the tables: a normal working day below its first step, and a request, which always read half and whole days.
  expect(of([part(0,'2026-10-23','normal',120,120),part(1,'2026-10-24','rest',480)],'roster')).toEqual([]);
  expect(of([part(0,'2026-10-23','rest',120),part(1,'2026-10-24','publicHoliday',480)],'claim')).toEqual([]);
 });
 it('takes break and grace off every date on its own',()=>{
  const result=calculateDatedToilCredit([part(0,'2026-10-23','rest',285),part(1,'2026-10-24','publicHoliday',284)],{...policy,extendedBreakMinutes:30,extendedGraceMinutes:15},'roster');
  expect(result.parts.map(p=>[p.countedMinutes,p.days])).toEqual([[240,0.5],[239,0]]);
 });
 it('uses ordinary post-shift tiers beside the other dated class rule',()=>{
  const result=calculateDatedToilCredit([part(0,'2026-10-23','normal',300,240),part(1,'2026-10-24','rest',240)],policy,'roster');
  expect(result.days).toBe(1);expect(result.parts.map(p=>p.countedMinutes)).toEqual([240,240]);
 });
 it('does not combine two below-threshold claim dates into an earned credit',()=>{
  const result=calculateDatedToilCredit([part(0,'2026-10-23','normal',120,120),part(1,'2026-10-24','off',120)],policy,'claim');
  expect(result.days).toBe(0);expect(result.parts.map(p=>p.days)).toEqual([0,0]);
 });
 it('retains the existing off-day roster refusal while allowing its claim-window rule',()=>{
  const rows=[part(0,'2026-10-23','off',240)];
  expect(()=>calculateDatedToilCredit(rows,policy,'roster')).toThrow('Off-day roster');
  expect(calculateDatedToilCredit(rows,policy,'claim').days).toBe(0.5);
 });
 it('refuses duplicate dated classifications and absent ordinary post-shift evidence',()=>{
  expect(()=>calculateDatedToilCredit([part(0,'2026-10-23','rest',120),part(1,'2026-10-23','publicHoliday',120)],policy,'roster')).toThrow();
  expect(()=>calculateDatedToilCredit([part(0,'2026-10-23','normal',240)],policy,'claim')).toThrow();
 });
 it('retains full source minutes while limiting a mixed claim to its proven dated window',()=>{
  const rows=[{...part(0,'2026-10-23','normal',480,240),claimMinutes:300},{...part(1,'2026-10-24','off',480),claimMinutes:120}];
  const result=calculateDatedToilCredit(rows,policy,'claim');
  expect(result.days).toBe(0.5);expect(result.parts.map(p=>[p.sourceMinutes,p.qualifyingMinutes,p.days])).toEqual([[480,240,0.5],[480,120,0]]);
  expect(()=>calculateDatedToilCredit([{...rows[1],claimMinutes:481}],policy,'claim')).toThrow('claim subset');
 });
 // Written out: evidence kept from before the tables has the old rule names and no version, and must be read as it always was.
 it.each([
  ['before the tables',{rule:'measuredRestDay' as const},{rule:'measuredHoliday' as const}],
  ['from the tables',{rule:'tableRestDay' as const,versionId:FIRST,fromMinutes:240},{rule:'tableHoliday' as const,versionId:FIRST,fromMinutes:240}],
 ])('uses the earliest dated credits before valuing a partially used mixed lot granted %s',(_when,rest,holiday)=>{
  const credit={days:2,countedMinutes:480,parts:[
   {sequence:0,date:'2026-10-23',dayClass:'rest' as const,sourceMinutes:240,qualifyingMinutes:240,countedMinutes:240,days:0.5,...rest},
   {sequence:1,date:'2026-10-24',dayClass:'replacementHoliday' as const,sourceMinutes:240,qualifyingMinutes:240,countedMinutes:240,days:1.5,...holiday}]};
  const evidence:DatedToilCreditEvidence={v:1,sourceDate:'2026-10-23',calculationId:'00000000-0000-4000-8000-000000000001',sourceRevision:1,
   durationDigest:'a'.repeat(64),path:'roster',consumptionOrder:'earliestDateFirst',sourceMinutes:480,...credit};
  const before=structuredClone(evidence);
  expect(remainingDatedToilCredit(evidence,1.25).map(p=>[p.dayClass,p.remainingDays])).toEqual([['rest',0],['replacementHoliday',1.25]]);
  expect(remainingDatedToilCredit(evidence,2).map(p=>p.remainingDays)).toEqual([0.5,1.5]);
  expect(evidence).toEqual(before);
  expect(()=>remainingDatedToilCredit(evidence,3)).toThrow();
  const forged=structuredClone(evidence);forged.parts[1].days=2;
  expect(()=>remainingDatedToilCredit(forged,1)).toThrow('totals changed');
  const relabelled=structuredClone(evidence);relabelled.parts[0].rule=holiday.rule;
  expect(()=>remainingDatedToilCredit(relabelled,1)).toThrow('partition changed');
 });

});
