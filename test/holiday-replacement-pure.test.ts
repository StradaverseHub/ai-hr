import {describe,expect,it} from 'vitest';
import {ALWAYS_ON_FROM,addHolidayDays,allocateReplacementHolidays,type OriginalHoliday,type ReplacementPolicy,type ReplacementDayKind} from '../lib/holiday-replacement';
// A Sunday before 01 Nov 2026: a saved version still decides those dates with its own terms (274894d1). From that day on see the last block.
const base='2025-07-06',day=(n:number)=>addHolidayDays(base,n);
const source=(id:string,n=0):OriginalHoliday=>({id,date:day(n),name:id,holidayType:'public',active:true,tentative:false});
const policy:ReplacementPolicy={id:'policy',effectiveFrom:day(-7),regime:'company_confirmed',confirmed:true,restMode:'scheduled_rest',halfEligible:false,searchDays:7};
function plan(kinds:ReplacementDayKind[],over:Partial<Parameters<typeof allocateReplacementHolidays>[0]>={}){
 const days=new Map(kinds.map((kind,n)=>[day(n),kind]));return allocateReplacementHolidays({sources:[source('original')],policies:[policy],days,reserved:new Set(),companyCountry:'MY',state:'Selangor',knownState:true,employmentFrom:day(-366),employmentTo:null,...over});
}
describe('replacement date decisions from original calendar and raw schedule',()=>{
 it('A: chooses the next normal working day',()=>expect(plan(['rest','full'])[0]).toMatchObject({status:'allocated',date:day(1)}));
 it('B: retains a following public holiday and searches beyond it',()=>expect(plan(['rest','full','full'],{sources:[source('original'),source('next holiday',1)]})[0]).toMatchObject({status:'allocated',date:day(2)}));
 it('C: retains consecutive rest days',()=>expect(plan(['rest','rest','full'])[0]).toMatchObject({status:'allocated',date:day(2)}));
 it('skips off days and disallowed half days',()=>expect(plan(['rest','off','half','full'])[0].date).toBe(day(3)));
 it('uses an explicitly eligible half day',()=>expect(plan(['rest','half','full'],{policies:[{...policy,halfEligible:true}]})[0].date).toBe(day(1)));
 it('allocates consecutive sources in stable order without collisions',()=>{
  const options={sources:[source('later',1),source('earlier')],reserved:new Set([day(2)])};
  const result=plan(['rest','rest','full','full','full'],options);
  expect(result.map(r=>[r.source.id,r.date])).toEqual([['earlier',day(3)],['later',day(4)]]);
  expect(plan(['rest','rest','full','full','full'],options)).toEqual(result);
 });
 it('does not let a previous date exemption reuse a date allocated earlier in the same pass',()=>{
  const result=plan(['rest','rest','rest','full','full'],{
   sources:[source('later',1),source('earlier')],
   existingDates:new Map([['earlier',day(2)],['later',day(3)]]),
  });
  expect(result.map(r=>[r.source.id,r.date])).toEqual([['earlier',day(3)],['later',day(4)]]);
  expect(new Set(result.map(r=>r.date)).size).toBe(2);
 });
 it.each([{policies:[]},{policies:[{...policy,confirmed:false}]}])('flags missing confirmation rather than choosing a date',opts=>expect(plan(['rest','full'],opts)[0]).toMatchObject({status:'review',date:null,reason:'policy_unconfirmed'}));
 it('does not infer an unknown jurisdiction or copy EA rules to Sabah',()=>{
  expect(plan(['rest','full'],{policies:[{...policy,regime:'MY_EA_60D'}],state:'Sabah'})[0].reason).toBe('jurisdiction_unclear');
  expect(plan(['rest','full'],{policies:[{...policy,regime:'MY_EA_60D'}],knownState:false})[0].reason).toBe('jurisdiction_unclear');
 });
 it('flags an unknown schedule and exhausted search',()=>{
  expect(plan(['rest','unknown','full'])[0].reason).toBe('unknown_schedule');
  expect(plan(['rest','off','full'],{policies:[{...policy,searchDays:1}]})[0].reason).toBe('search_exhausted');
 });
 it('retains manual reservations and allows their original owner to keep the date',()=>{
  const result=plan(['rest','full','full'],{reserved:new Set([day(1)]),retained:new Map([['original',day(1)]]),existingDates:new Map([['original',day(1)]])});expect(result[0].date).toBe(day(1));
 });
 it('a manual waiver does not occupy a phantom replacement date needed by another source',()=>{
  const result=plan(['rest','rest','full','full'],{sources:[source('original'),source('later',1)],retained:new Map([['original',null]])});
  expect(result.map(r=>[r.source.id,r.status,r.date])).toEqual([['original','not_required',null],['later','allocated',day(2)]]);
 });
 it('does not allocate outside tenure or treat an off day as statutory rest',()=>{
  expect(plan(['rest','full'],{employmentTo:day(0)})[0]).toMatchObject({status:'review',date:null});
  expect(plan(['off','full'])[0]).toMatchObject({status:'not_required',date:null});
  expect(plan(['rest','full'],{employmentFrom:day(1)})).toEqual([]);
 });
 it('uses the designated last weekly rest day only when explicitly selected',()=>{
  const dow=new Date(base+'T00:00:00Z').getUTCDay()||7,monday=addHolidayDays(base,1-dow),saturday=addHolidayDays(monday,5),sunday=addHolidayDays(monday,6);
  const days=new Map<string,ReplacementDayKind>([[saturday,'rest'],[sunday,'rest'],[addHolidayDays(sunday,1),'full']]);
  const sources=[{...source('Saturday'),date:saturday},{...source('Sunday'),date:sunday}];
  const result=plan([],{sources,days,policies:[{...policy,effectiveFrom:addHolidayDays(monday,-7),regime:'MY_EA_60D',restMode:'last_weekly_rest',halfEligible:true}]});
  expect(result.map(r=>[r.source.id,r.status,r.date])).toEqual([['Saturday','not_required',null],['Sunday','allocated',addHolidayDays(sunday,1)]]);
 });
 it('crosses a year boundary without changing the original identity',()=>{
  const originalDate=base.slice(0,4)+'-12-31',next=addHolidayDays(originalDate,1),holiday={...source('year-end'),date:originalDate};
  const result=plan([],{sources:[holiday],days:new Map([[originalDate,'rest'],[next,'full']])});expect(result[0]).toMatchObject({source:{id:'year-end',date:originalDate},date:next});
 });
 it('keeps distinct same-date original identities for review instead of guessing duplicate entitlement',()=>{
  const result=plan(['rest','full','full'],{sources:[source('first gazette'),source('second gazette')]});
  expect(result).toHaveLength(2);expect(result.every(r=>r.status==='review'&&r.date===null&&r.reason==='source_collision_unclear')).toBe(true);
 });
 it('selects only the original date’s proven company policy and does not carry allocation across a transfer',()=>{
  const sources=[{...source('original'),companyId:'A'}],policies=[{...policy,companyId:'A'},{...policy,id:'B-policy',companyId:'B',effectiveFrom:day(0),confirmed:false}];
  const companyCoverage=new Map([[day(0),{companyId:'A',reason:null}],[day(1),{companyId:'A',reason:null}]]);
  expect(plan(['rest','full'],{sources,policies,companyCoverage})[0]).toMatchObject({policyId:policy.id,status:'allocated',date:day(1)});
  companyCoverage.set(day(1),{companyId:'B',reason:null});
  expect(plan(['rest','full'],{sources,policies,companyCoverage})[0]).toMatchObject({policyId:policy.id,status:'review',date:null,reason:'company_coverage_unknown'});
 });
 it('requires tentative and inactive sources to be reviewed',()=>{
  for(const value of [{tentative:true},{active:false}])expect(plan(['rest','full'],{sources:[{...source('uncertain'),...value}]})[0].reason).toBe('source_unconfirmed');
 });
});
describe('from 01 Nov 2026 every public holiday on a rest day moves, whatever was saved (274894d1)',()=>{
 const sunday='2026-11-08',on=(n:number)=>addHolidayDays(sunday,n);
 const saved:ReplacementPolicy={...policy,effectiveFrom:'2026-06-01'};
 const from=(date:string,kinds:ReplacementDayKind[],policies:ReplacementPolicy[],over:Partial<Parameters<typeof allocateReplacementHolidays>[0]>={})=>
  plan([],{sources:[{...source('original'),date}],days:new Map(kinds.map((kind,n)=>[addHolidayDays(date,n),kind])),policies,...over})[0];
 it('starts on 01 Nov 2026',()=>expect(ALWAYS_ON_FROM).toBe('2026-11-01'));
 it('counts a half day and searches a year, also where the saved version says neither',()=>{
  expect(from(sunday,['rest','half','full'],[saved])).toMatchObject({status:'allocated',date:on(1)});
  expect(from(sunday,['rest',...Array<ReplacementDayKind>(20).fill('off'),'full'],[{...saved,searchDays:1}])).toMatchObject({status:'allocated',date:on(21)});
  // The day before the start: the same version, with its own terms. 31 Oct 2026.
  expect(from('2026-10-31',['rest','half','full'],[saved]).date).toBe('2026-11-02');
  expect(from('2026-10-31',['rest','off','full'],[{...saved,searchDays:1}]).reason).toBe('search_exhausted');
 });
 it('moves it on every rest day and in every state',()=>{
  const days:ReplacementDayKind[]=['rest','rest','full'];
  expect(from('2026-11-07',days,[{...saved,restMode:'last_weekly_rest'}])).toMatchObject({status:'allocated',date:'2026-11-09'});
  for(const state of ['Sabah','Sarawak','Selangor'])expect(from(sunday,['rest','full'],[{...saved,regime:'MY_EA_60D'}],{state})).toMatchObject({status:'allocated',date:on(1)});
 });
 it('takes no notice of a version that is switched off or of a company\u2019s own version',()=>{
  const off={...saved,id:'off',effectiveFrom:'2026-11-05',confirmed:false},own={...saved,id:'own',companyId:'A',effectiveFrom:'2026-11-05',confirmed:false};
  expect(from(sunday,['rest','full'],[saved,off,own],{sources:[{...source('original'),companyId:'A',date:sunday}]})).toMatchObject({policyId:'policy',status:'allocated',date:on(1)});
  // Without any confirmed version of the organisation nobody has decided; migration 11200 leaves no organisation like that.
  expect(from(sunday,['rest','full'],[off,own])).toMatchObject({status:'review',reason:'policy_unconfirmed'});
 });
});
describe('a public holiday that no version covers needs no decision, whatever is not known about its time (274894d1)',()=>{
 // 04 Oct 2026 is a Sunday. The version every organisation has starts on 01 Nov 2026.
 const early='2026-10-04',start:ReplacementPolicy={...policy,effectiveFrom:ALWAYS_ON_FROM},before={status:'review',date:null,policyId:null,reason:'policy_unconfirmed'};
 const ask=(over:Partial<Parameters<typeof allocateReplacementHolidays>[0]>={},date=early)=>
  plan([],{sources:[{...source('original'),date,companyId:'A'}],days:new Map([[date,'rest' as const],[addHolidayDays(date,1),'full' as const]]),policies:[start],...over})[0];
 const noSchedule=new Map<string,ReplacementDayKind>(),company=(companyId:string|null,reason:string|null,date=early)=>new Map([[date,{companyId,reason}],[addHolidayDays(date,1),{companyId,reason}]]);
 it('an unknown schedule or company does not ask HR',()=>{
  expect(ask()).toMatchObject(before);
  expect(ask({days:noSchedule})).toMatchObject(before);
  expect(ask({days:noSchedule,scheduleUnknownReasons:new Map([[early,'historical_schedule_policy_unknown']])})).toMatchObject(before);
  for(const coverage of [company(null,'assignment_missing'),company(null,'assignment_ambiguous'),company('B',null),new Map<string,{companyId:string|null;reason:string|null}>()])expect(ask({companyCoverage:coverage})).toMatchObject(before);
 });
 it('the day before the start and the start itself',()=>{
  expect(ask({days:noSchedule},'2026-10-31')).toMatchObject(before);
  expect(ask({days:noSchedule},'2026-11-01')).toMatchObject({status:'review',date:null,reason:'unknown_schedule'});
  expect(ask({companyCoverage:company(null,'assignment_missing','2026-11-01')},'2026-11-01')).toMatchObject({status:'review',date:null,reason:'company_coverage_unknown'});
 });
 it('a version that covers the date still asks HR, switched on or off',()=>{
  for(const confirmed of [true,false])expect(ask({days:noSchedule,policies:[start,{...policy,id:'earlier',effectiveFrom:'2026-10-01',confirmed}]})).toMatchObject({status:'review',policyId:'earlier',reason:'unknown_schedule'});
  expect(ask({policies:[start,{...policy,id:'earlier',effectiveFrom:'2026-10-01'}]})).toMatchObject({status:'allocated',date:'2026-10-05',policyId:'earlier'});
 });
 it('with an unknown company it asks when a company the employee is recorded in had a rule, and only then',()=>{
  const own:ReplacementPolicy={...policy,id:'own',companyId:'B',effectiveFrom:'2026-09-01'},unknown=company(null,'assignment_missing');
  expect(ask({companyCoverage:unknown,policies:[start,own],recordedCompanies:new Set(['A','B'])})).toMatchObject({status:'review',reason:'company_coverage_unknown'});
  expect(ask({companyCoverage:unknown,policies:[start,own],recordedCompanies:new Set(['A'])})).toMatchObject(before);
  // The company is known, and it had no rule: the rule of another one says nothing.
  expect(ask({companyCoverage:company('A',null),policies:[start,own],recordedCompanies:new Set(['A','B'])})).toMatchObject(before);
 });
 it('HR\u2019s own decision, a working day and an off day keep their answer',()=>{
  expect(ask({days:noSchedule,retained:new Map([['original','2026-10-06']])})).toMatchObject({status:'allocated',date:'2026-10-06',reason:'manual_retained'});
  expect(ask({days:noSchedule,retained:new Map([['original',null]])})).toMatchObject({status:'not_required',reason:'manual_waived'});
  expect(ask({days:new Map([[early,'full' as const]])}).reason).toBe('original_working_day');expect(ask({days:new Map([[early,'off' as const]])}).reason).toBe('original_off_day');
 });
});
