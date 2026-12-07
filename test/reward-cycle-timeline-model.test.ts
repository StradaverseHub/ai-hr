/** Board 0015f666 — the cycle timeline's pure rules, no database: each step's planned start, overlapping rows, the
 *  warnings that replaced the step-order block, the fixed 31 December snapshot, who an item applies to, overdue rows,
 *  the bar geometry, Copy from last year's one-year shift, the reminders shape and the six locales. Hand-worked values
 *  on fictional dates. */
import {describe,expect,it} from 'vitest';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import {rewardCycleSettingsDefaults} from '../packs/rewards/organisation-model';
import {rewardRouteWarnings,rewardStepStarts,rewardTimelineApplies,rewardTimelineCopySettings,rewardTimelineGeometry,rewardTimelineItemsFrom,
 rewardTimelineRemindersFrom,rewardTimelineRows,rewardTimelineShiftYear,type RewardStepDates,type RewardTimelineItem} from '../packs/rewards/timeline-model';

// The v42 defaults for 2026: 11 Dec, 15 Dec, 17 Dec, 5 Jan, 11 Jan, 25 Jan.
const due:RewardStepDates={bu:'2026-12-11',bg:'2026-12-15',gr:'2026-12-17',ctro:'2027-01-05',ec:'2027-01-11',payroll:'2027-01-25'};
const item=(id:string,extra:Partial<RewardTimelineItem>):RewardTimelineItem=>({id,kind:'activity',stepKey:null,name:id,ownerRole:'gr',start:'2026-12-01',end:'2026-12-05',
 applies:{all:true},note:null,position:6010,doneAt:null,revision:1,...extra});

describe('0015f666 step starts',()=>{
 it('uses a step\'s own start, else the previous due date (the window start for the first), never after its own end',()=>{
  expect(rewardStepStarts(due,null,'2026-10-01')).toEqual({bu:'2026-10-01',bg:'2026-12-11',gr:'2026-12-15',ctro:'2026-12-17',ec:'2027-01-05',payroll:'2027-01-11'});
  // A BU CEO step planned to start 8 Dec, while the Company CEO step still runs to 11 Dec: they overlap.
  expect(rewardStepStarts(due,{bg:'2026-12-08',gr:null},'2026-10-01')).toMatchObject({bg:'2026-12-08',gr:'2026-12-15'});
  // A previous due date after this step's end (out of order) is clamped to the end.
  expect(rewardStepStarts({...due,gr:'2026-12-14'},null,'2026-10-01').gr).toBe('2026-12-14');
 });
});

describe('0015f666 warnings instead of the order block',()=>{
 it('warns on a step ending before the one ahead of it, and on a step ending after the payroll date',()=>{
  expect(rewardRouteWarnings(due)).toEqual({});
  expect(rewardRouteWarnings({...due,gr:'2026-12-14'})).toEqual({gr:['beforePrevious']});
  expect(rewardRouteWarnings({...due,ec:'2027-01-26'})).toEqual({ec:['afterPayroll'],payroll:['beforePrevious']});
  expect(rewardRouteWarnings({...due,ctro:'2026-12-01',ec:'2027-02-01'})).toEqual({ctro:['beforePrevious'],ec:['afterPayroll'],payroll:['beforePrevious']});
 });
});

describe('0015f666 rows',()=>{
 const starts=rewardStepStarts(due,{bg:'2026-12-08'},'2026-10-01');
 it('keeps the six steps in route order, places items by position and puts the fixed snapshot before the first step due after 31 December',()=>{
  const items=[item('Calibration close',{position:1500,start:'2026-12-01',end:'2026-12-09'}),item('CEO briefing',{kind:'milestone',position:2500,start:'2026-12-16',end:'2026-12-16'}),
   item('Payroll cut-off',{kind:'milestone',position:6010,start:'2027-01-20',end:'2027-01-20',ownerRole:'payroll'}),
   // Stored places that would put the steps out of order are ignored for the steps.
   item('s-gr',{kind:'step',stepKey:'gr',name:'Group Rewards check',position:100})];
  const rows=rewardTimelineRows({due,starts,items,year:2026,today:'2026-12-10'});
  // Group Rewards' stored place (100) is ignored: it stays just after BU CEO (2000), so before the briefing (2500).
  expect(rows.map(r=>r.key)).toEqual(['step:bu','Calibration close','step:bg','step:gr','CEO briefing','snapshot','step:ctro','step:ec','step:payroll','Payroll cut-off']);
  expect(rows.find(r=>r.key==='step:gr')).toMatchObject({name:'Group Rewards check',from:'2026-12-15',to:'2026-12-17',days:2,id:'s-gr'});
  expect(rows.find(r=>r.key==='snapshot')).toMatchObject({kind:'snapshot',from:'2026-12-31',to:'2026-12-31',fixed:true,done:false});
  // Company CEO 1 Oct – 11 Dec and BU CEO 8 Dec – 15 Dec run side by side (the plan's example, on these dates).
  expect(rows.find(r=>r.key==='step:bg')).toMatchObject({from:'2026-12-08',to:'2026-12-15',days:7});
  expect(rows.find(r=>r.key==='CEO briefing')).toMatchObject({kind:'milestone',from:'2026-12-16',to:'2026-12-16',days:0});
 });
 it('marks overdue items (end passed, not done) and overdue steps (due passed while a company in view is there)',()=>{
  const items=[item('late',{end:'2026-12-05'}),item('done late',{end:'2026-12-05',doneAt:'2026-12-06T01:00:00Z'}),item('later',{start:'2026-12-20',end:'2026-12-22'})];
  const rows=rewardTimelineRows({due,starts,items,year:2026,today:'2026-12-16',atStep:new Set(['bg','gr'] as const)});
  const by=Object.fromEntries(rows.map(r=>[r.key,r]));
  expect([by.late.overdue,by['done late'].overdue,by['done late'].done,by.later.overdue]).toEqual([true,false,true,false]);
  // BU CEO was due 15 Dec and a company is still there; Group Rewards is due 17 Dec; nobody is at Company CEO.
  expect([by['step:bu'].overdue,by['step:bg'].overdue,by['step:gr'].overdue]).toEqual([false,true,false]);
  // The snapshot is done once 31 December has passed.
  expect(rewardTimelineRows({due,starts,items:[],year:2026,today:'2027-01-02'}).find(r=>r.kind==='snapshot')!.done).toBe(true);
 });
 it('shows only the items for the Dates for scope',()=>{
  const items=[item('all',{}),item('unit',{applies:{units:['u1']}}),item('company',{applies:{companies:['c1']}}),item('other',{applies:{companies:['c2']}})];
  const keys=(scope:{companyId?:string|null;businessUnitId?:string|null}|null)=>rewardTimelineRows({due,starts,items,year:2026,today:'2026-12-01',scope}).filter(r=>r.kind==='activity').map(r=>r.key);
  expect(keys(null)).toEqual(['all','unit','company','other']);
  expect(keys({businessUnitId:'u1'})).toEqual(['all','unit']);
  expect(keys({companyId:'c1',businessUnitId:'u1'})).toEqual(['all','unit','company']);
  expect(keys({companyId:'c2',businessUnitId:'u2'})).toEqual(['all','other']);
  expect(rewardTimelineApplies({units:['u1']},{companyId:'c9',businessUnitId:null})).toBe(false);
 });
});

describe('0015f666 geometry',()=>{
 it('spans from the first of the month of the earliest date to three days after the latest, with the Today line',()=>{
  const rows=[{from:'2026-10-15',to:'2026-12-11'},{from:'2026-12-08',to:'2027-01-25'}];
  const g=rewardTimelineGeometry(rows,'2026-12-10');
  // 1 Oct 2026 to 28 Jan 2027 is 119 days.
  expect([g.start,g.stop,g.span]).toEqual(['2026-10-01','2027-01-28',119]);
  expect(g.months.map(m=>m.iso)).toEqual(['2026-10-01','2026-11-01','2026-12-01','2027-01-01']);
  expect(g.today).toBeCloseTo(70/119*100,6);
  expect(g.bars[0].left).toBeCloseTo(14/119*100,6);expect(g.bars[0].width).toBeCloseTo(57/119*100,6);
  expect(g.at(0)).toBe('2026-10-01');expect(g.at(1)).toBe('2027-01-28');expect(g.at(70/119)).toBe('2026-12-10');expect(g.at(2)).toBe('2027-01-28');
  expect(rewardTimelineGeometry(rows,'2027-03-01').today).toBeNull();
  // A one-day item still shows a visible bar.
  expect(rewardTimelineGeometry([{from:'2026-12-01',to:'2026-12-01'},{from:'2026-10-01',to:'2027-01-25'}],'2026-12-01').bars[0].width).toBe(0.8);
 });
});

describe('0015f666 Copy from last year',()=>{
 it('moves every date on by one year, 29 February to 28 February',()=>{
  expect(rewardTimelineShiftYear('2025-12-11')).toBe('2026-12-11');
  expect(rewardTimelineShiftYear('2028-02-29')).toBe('2029-02-28');
  expect(rewardTimelineShiftYear('2027-02-28')).toBe('2028-02-28');
  expect(rewardTimelineShiftYear('2023-02-28')).toBe('2024-02-28');
 });
 it('takes last year\'s step dates (due, resubmission and starts) into this year\'s settings, and nothing without them',()=>{
  const current=rewardCycleSettingsDefaults(2026),previous={...rewardCycleSettingsDefaults(2025),due:{bu:'2025-12-10',returned:'2025-12-12',bg:'2025-12-16',gr:'2025-12-18',ctro:'2026-01-06',ec:'2026-01-12',payroll:'2026-01-26'},
   start:{bg:'2025-12-08',gr:null}};
  const copied=rewardTimelineCopySettings(current,previous)!;
  expect(copied.due).toEqual({bu:'2026-12-10',returned:'2026-12-12',bg:'2026-12-16',gr:'2026-12-18',ctro:'2027-01-06',ec:'2027-01-12',payroll:'2027-01-26'});
  expect(copied.start).toEqual({bg:'2026-12-08'});
  expect(copied.joinedBefore).toBe(current.joinedBefore);expect(copied.snapshotDate).toBe('2026-12-31');
  expect(rewardTimelineCopySettings(current,null)).toBeNull();
  expect(rewardTimelineCopySettings(current,{due:{bu:'2025-12-10'}})).toBeNull();
 });
});

describe('0015f666 read shapes',()=>{
 it('keeps only known kinds and roles, and steps with a known step',()=>{
  const items=rewardTimelineItemsFrom([{id:'a',kind:'activity',name:'A',ownerRole:'finance',start:'2026-12-01',end:'2026-12-02',applies:{units:['u1']},position:10,revision:2},
   {id:'b',kind:'step',stepKey:'nope'},{id:'c',kind:'other'},{id:'d',kind:'step',stepKey:'bg',name:null,position:2000,revision:1}]);
  expect(items.map(i=>[i.id,i.kind,i.ownerRole,i.stepKey])).toEqual([['a','activity',null,null],['d','step',null,'bg']]);
  expect(items[0].applies).toEqual({units:['u1']});
  expect(rewardTimelineRemindersFrom([{id:'r',cycleId:'c',year:2026,kind:'milestone',name:'PAT sign-off',ownerRole:'ctro',start:'2026-12-01',end:'2026-12-01',overdue:true},
   {id:'x',kind:'step',name:'n',ownerRole:'gr',start:'2026-12-01',end:'2026-12-01'}])).toEqual([{id:'r',cycleId:'c',year:2026,kind:'milestone',name:'PAT sign-off',ownerRole:'ctro',start:'2026-12-01',end:'2026-12-01',overdue:true}]);
 });
});

describe('0015f666 locales',()=>{
 const keys=(o:unknown,prefix=''):string[]=>o&&typeof o==='object'?Object.entries(o as Record<string,unknown>).flatMap(([k,v])=>keys(v,`${prefix}${k}.`)):[prefix.slice(0,-1)];
 it('carries the same timeline, Home and readiness keys in all six locales',()=>{
  const pick=(m:typeof en)=>[...keys(m.rewardOrganisation.route).map(k=>`route.${k}`),...keys(m.rewardHome.reminders).map(k=>`home.${k}`),
   ...keys(m.rewardReadiness.timeline).map(k=>`ready.${k}`),`org.${m.rewardOrganisation.issues.startAfterEnd?'startAfterEnd':''}`,`elig.${m.rewardEligibility.issues.startAfterEnd?'startAfterEnd':''}`].sort();
  const base=pick(en);
  expect(base).toEqual(expect.arrayContaining(['route.add','route.copy','route.warnings.beforePrevious','route.warnings.afterPayroll','route.roles.pbp','route.errors.stepFixed',
   'home.title','ready.title','org.startAfterEnd','elig.startAfterEnd']));
  for(const [name,m] of Object.entries({ms,zh,ta,th,vi}))expect(pick(m as typeof en),name).toEqual(base);
  // The old order rule is gone from the help.
  expect(en.rewardOrganisation.route.helpEdit).not.toMatch(/cannot end before/);
 });
});
