/** Boards ae15b9d4 (Organisation & route) and 08405a0f (Eligibility & dates): the pure rules, no database.
 *  - v42's defaults and the settings checks (three cut-offs, ordered windows, PIP / ER before the Company CEO date, the
 *    route order), each with an independent fixture;
 *  - the route timeline geometry and v42 gShift;
 *  - PAT achievement %;
 *  - engine parity: a policy without the new keys, and one with them set to today's defaults, compute identically; a
 *    separate confirmation-with-pay-change date and a non-calendar performance year change only what they own; the
 *    exclusion window still excludes a basic changed inside it from the increment and its pool while the bonus uses the
 *    changed basic, and a record with no basic change (a lateral transfer, which the snapshot never lists) stays eligible;
 *  - the off-cycle readers fall back to today's fixed months and follow the settings when given;
 *  - the six locales carry the same keys for both new namespaces. */
import {describe,expect,it} from 'vitest';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import {calculateRewards} from '../packs/rewards/engine';
import {defaultPolicy,emptyFacts,emptyRecommendation,policySchema,type RewardEntry,type RewardPolicy} from '../packs/rewards/model';
import {REWARD_ROUTE_STEPS,rewardCycleSettingsDefaults,rewardCycleSettingsSchema,rewardEffectiveSettings,rewardPatAchievement,rewardRouteTimeline,rewardSettingsBanner,
 rewardSettingsIssues,rewardShiftRouteDue} from '../packs/rewards/organisation-model';
import {rewardOffcycleBlocked,rewardOffcycleNeedsEc,rewardOffcycleYearEndExclusion} from '../packs/rewards/organisation-offcycle';
import {offcycleBlackout,offcycleYearEndExclusion} from '../packs/rewards/offcycle';

const policy=():RewardPolicy=>({...defaultPolicy(2026),patActual:100,patTarget:100,multiplierBp:10000,ranges:{'12':[300000,500000,700000]}});
const entry=(id:string,over:Partial<RewardEntry['source']>={}):RewardEntry=>({id,source:{employmentId:id,personId:`p-${id}`,compensationId:`c-${id}`,gradeId:null,employeeCode:id,name:id,grade:'12',
 basicCents:500000,currency:'MYR',payMode:'monthly',hiredOn:'2020-01-01',confirmedOn:'2020-04-01',notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null,...over},
 facts:{...emptyFacts(),reviewed:true,talent:'SCORE',performance:'ME'},recommendation:emptyRecommendation()});

describe('settings defaults and checks',()=>{
 it('defaults to v42 SYS0 in the cycle year and to the engine defaults for the dates it already had',()=>{
  const d=rewardCycleSettingsDefaults(2026),p=defaultPolicy(2026);
  expect(rewardCycleSettingsSchema.parse(d)).toEqual(d);
  expect([d.joinedBefore,d.confirmedBy,d.blockedFrom,d.blockedTo]).toEqual([p.joinedBefore,p.confirmedBy,p.blockedFrom,p.blockedTo]);
  expect(d).toMatchObject({confirmationPayChangeFrom:'2026-10-01',offcycleBlockedFrom:'2026-10-01',offcycleBlockedTo:'2027-01-31',performanceYearFrom:'2026-01-01',performanceYearTo:'2026-12-31',
   snapshotDate:'2026-12-31',caseDecisionBy:'2026-12-10',offcycleEcGrade:22,
   due:{bu:'2026-12-11',returned:'2026-12-14',bg:'2026-12-15',gr:'2026-12-17',ctro:'2027-01-05',ec:'2027-01-11',payroll:'2027-01-25'}});
  expect(rewardSettingsIssues(d)).toEqual([]);
  expect(rewardSettingsBanner([])).toEqual({cutoffs:true,ranges:true,caseDate:true});
 });
 it('refuses a missing cut-off, a reversed window, a PIP / ER date on or after the Company CEO date and an unordered route',()=>{
  const d=rewardCycleSettingsDefaults(2026);
  expect(rewardSettingsIssues({...d,confirmedBy:''})).toEqual([{field:'confirmedBy',key:'missing'}]);
  // 182c7136: the review snapshot date is fixed at 31 December.
  expect(rewardSettingsIssues({...d,snapshotDate:'2026-11-30'})).toEqual([{field:'snapshotDate',key:'missing'}]);
  expect(rewardSettingsIssues({...d,offcycleBlockedFrom:'2027-01-31',offcycleBlockedTo:'2026-10-01'})).toEqual([{field:'offcycleBlockedFrom',key:'reversed',values:{from:'2027-01-31',to:'2026-10-01'}}]);
  expect(rewardSettingsIssues({...d,caseDecisionBy:'2026-12-12'})).toEqual([{field:'caseDecisionBy',key:'caseAfterBu',values:{date:'2026-12-11'}}]);
  expect(rewardSettingsIssues({...d,caseDecisionBy:'2026-12-11'})).toEqual([{field:'caseDecisionBy',key:'caseAfterBu',values:{date:'2026-12-11'}}]);
  // 0015f666: steps may overlap, so a due date before the previous step's is no longer an issue; a start after its end is.
  expect(rewardSettingsIssues({...d,due:{...d.due,gr:'2026-12-15'}})).toEqual([]);
  expect(rewardSettingsIssues({...d,start:{gr:'2026-12-20'}})).toEqual([{field:'start.gr',key:'startAfterEnd',values:{date:d.due.gr}}]);
  expect(rewardSettingsIssues({...d,start:{gr:d.due.gr,bu:null}})).toEqual([]);
  expect(rewardSettingsIssues({...d,due:{...d.due,returned:'2026-12-11'}})).toEqual([{field:'due.returned',key:'returnedOrder',values:{date:'2026-12-11'}}]);
  expect(rewardSettingsBanner(rewardSettingsIssues({...d,performanceYearTo:'2025-12-31'}))).toEqual({cutoffs:true,ranges:false,caseDate:true});
 });
 it('c0d8f827: keeps the window opening date optional and before the Company CEO due date',()=>{
  const d=rewardCycleSettingsDefaults(2026);
  // A cycle saved before the date existed (no key) stays valid, and the defaults do not invent one.
  expect('windowOpens' in d).toBe(false);
  expect(rewardCycleSettingsSchema.safeParse(d).success).toBe(true);expect(rewardSettingsIssues(d)).toEqual([]);
  expect(rewardCycleSettingsSchema.safeParse({...d,windowOpens:'2026-11-02'}).success).toBe(true);
  expect(rewardCycleSettingsSchema.safeParse({...d,windowOpens:'2 Nov'}).success).toBe(false);
  expect(rewardSettingsIssues({...d,windowOpens:'2026-11-02'})).toEqual([]);
  // On or after the Company CEO due date (11 Dec) is refused.
  expect(rewardSettingsIssues({...d,windowOpens:'2026-12-11'})).toEqual([{field:'windowOpens',key:'windowAfterBu',values:{date:'2026-12-11'}}]);
  expect(rewardSettingsIssues({...d,windowOpens:'2026-12-20'})).toEqual([{field:'windowOpens',key:'windowAfterBu',values:{date:'2026-12-11'}}]);
  expect(rewardSettingsIssues({...d,windowOpens:'2026-11-02',due:{...d.due,bu:'2026-11-01'}}).map(i=>i.key)).toContain('windowAfterBu');
  expect(rewardSettingsBanner(rewardSettingsIssues({...d,windowOpens:'2026-12-20'}))).toEqual({cutoffs:true,ranges:true,caseDate:true});
  expect(en.rewardEligibility.issues.windowAfterBu).toBe('Must be before the Company CEO due date{date}.');
 });
 it('shows the saved settings, else the current values with v42 defaults for the gaps',()=>{
  const d=rewardCycleSettingsDefaults(2026);
  expect(rewardEffectiveSettings(2026,d,null)).toEqual({settings:d,saved:true,fromDefaults:[]});
  const e=rewardEffectiveSettings(2026,null,{joinedBefore:'2026-09-01',confirmedBy:'2026-11-30',blockedFrom:'2026-10-01',blockedTo:'2026-12-31',confirmationPayChangeFrom:'2026-10-01',
   performanceYearFrom:'2026-01-01',performanceYearTo:'2026-12-31',snapshotDate:'2026-10-31',caseDecisionBy:null,due:{bu:'2026-12-01',bg:null}});
  expect(e.saved).toBe(false);
  // 182c7136: the snapshot date is fixed at 31 December of the reward year, whatever the reviews were created with.
  expect(e.settings).toMatchObject({joinedBefore:'2026-09-01',confirmedBy:'2026-11-30',snapshotDate:'2026-12-31',caseDecisionBy:'2026-12-10',due:{bu:'2026-12-01',bg:'2026-12-15'}});
  expect(rewardEffectiveSettings(2026,{...d,snapshotDate:'2026-12-10'},null).settings.snapshotDate).toBe('2026-12-31');
  expect(e.fromDefaults).toEqual(expect.arrayContaining(['caseDecisionBy','due.bg','offcycleBlockedFrom','offcycleBlockedTo']));
 });
});

describe('approval route timeline',()=>{
 const d=rewardCycleSettingsDefaults(2026);
 it('lays out v42 routeGantt: bars from the previous due date, days, months and the today marker',()=>{
  const g=rewardRouteTimeline(d.due,'2026-10-01','2026-12-10');
  expect(g.steps.map(s=>[s.key,s.days])).toEqual([['bu',71],['bg',4],['gr',2],['ctro',19],['ec',6],['payroll',14]]);
  expect(g.months.map(m=>m.iso)).toEqual(['2026-10-01','2026-11-01','2026-12-01','2027-01-01']);
  expect(g.span).toBe(119);expect(g.today).toBeCloseTo(70/119*100,5);
  expect(rewardRouteTimeline(d.due,'2026-10-01','2027-06-01').today).toBeNull();
 });
 it('0015f666: moves a due date anywhere (steps may run concurrently) and ignores an unchanged date',()=>{
  expect(rewardShiftRouteDue(d.due,'2026-10-01','gr','2026-12-20')).toBe('2026-12-20');
  expect(rewardShiftRouteDue(d.due,'2026-10-01','gr','2026-12-01')).toBe('2026-12-01');
  expect(rewardShiftRouteDue(d.due,'2026-10-01','gr','2027-02-01')).toBe('2027-02-01');
  expect(rewardShiftRouteDue(d.due,'2026-10-01','bu','2026-09-01')).toBe('2026-09-01');
  expect(rewardShiftRouteDue(d.due,'2026-10-01','payroll','2027-03-01')).toBe('2027-03-01');
  expect(rewardShiftRouteDue(d.due,'2026-10-01','ec','2027-01-11')).toBeNull();
  expect(REWARD_ROUTE_STEPS).toEqual(['bu','bg','gr','ctro','ec','payroll']);
 });
 it('works PAT achievement out as achieved ÷ target, two decimals (v42 demo values, board 27025296)',()=>{
  expect(rewardPatAchievement(4_800_000_000,4_560_000_000)).toEqual({pct:'95.00%',met:false});
  expect(rewardPatAchievement(3_000_000_000,3_120_000_000)).toEqual({pct:'104.00%',met:true});
  expect(rewardPatAchievement(2_600_000_000,2_650_000_000)).toEqual({pct:'101.92%',met:true});
  expect(rewardPatAchievement(1_800_000_000,1_580_000_000)).toEqual({pct:'87.78%',met:false});
  expect(rewardPatAchievement(null,100)).toBeNull();expect(rewardPatAchievement(100,null)).toBeNull();
 });
});

describe('engine eligibility parity and the new dates',()=>{
 const people=()=>[entry('a'),entry('joiner',{hiredOn:'2026-07-01',confirmedOn:'2026-07-01'}),entry('conf',{confirmedOn:'2026-11-01',confirmationPayChange:true}),
  entry('window',{payChanges:[{on:'2026-11-15',basicCents:550000,kind:null}]}),entry('late',{hiredOn:'2026-10-15',confirmedOn:'2026-10-15'})];
 it('computes identically with the new keys absent or set to today\'s defaults',()=>{
  const base=policy(),explicit={...base,confirmationPayChangeFrom:base.blockedFrom,performanceYearFrom:'2026-01-01',performanceYearTo:'2026-12-31'};
  expect(policySchema.parse(explicit)).toEqual(explicit);
  const a=calculateRewards(people(),base),b=calculateRewards(people(),explicit);
  expect(b.rows).toEqual(a.rows);expect(b.budgets).toEqual(a.budgets);expect(b.flags).toEqual(a.flags);
  expect(a.rows.find(r=>r.id==='conf')!.incrementReason).toBe('Confirmation included a pay change');
  expect(a.rows.find(r=>r.id==='window')!).toMatchObject({incrementReason:'Pay change in the exclusion window',bonusBasicCents:550000,incrementEligible:false,bonusEligible:true});
  expect(a.rows.find(r=>r.id==='late')!.incrementReason).toBe('Joined after the increment cutoff');
  // Excluded from the salary increase pool base (payroll), counted as excluded, but in the bonus payroll on the changed basic.
  expect(a.budgets.standard.excludedCount).toBe(2);
  expect(a.budgets.standard.bonusPayrollCents).toBe(500000+500000+550000+500000+500000);
  expect(a.budgets.standard.payrollCents).toBe(500000+500000);
 });
 it('reads a separate confirmation-with-pay-change date and leaves everyone else unchanged',()=>{
  const base=policy(),later={...base,confirmationPayChangeFrom:'2026-11-15'};
  const a=calculateRewards(people(),base),b=calculateRewards(people(),later);
  expect(b.rows.find(r=>r.id==='conf')!.incrementReason).toBe('');
  expect(b.rows.filter(r=>r.id!=='conf').map(r=>[r.id,r.incrementReason,r.bonusCents])).toEqual(a.rows.filter(r=>r.id!=='conf').map(r=>[r.id,r.incrementReason,r.bonusCents]));
 });
 it('prorates joiners over a non-calendar performance year',()=>{
  const base=policy(),fy={...base,performanceYearFrom:'2025-07-01',performanceYearTo:'2026-06-30'};
  const joiner=(p:RewardPolicy)=>calculateRewards([entry('j',{hiredOn:'2026-01-01',confirmedOn:'2026-01-01'})],p).rows[0];
  // Calendar year: 365 of 365 days. Financial year Jul–Jun: 181 of 365 days, worked by the engine's own ratio.
  const full=joiner(base).bonusCents,part=joiner(fy).bonusCents;
  expect(full).toBeGreaterThan(0);
  expect(joiner(fy).bonusMonthsBp).toBe(joiner(base).bonusMonthsBp);
  expect(part).toBeLessThan(full);expect(part).toBeGreaterThan(Math.floor(full*0.45));expect(part).toBeLessThan(Math.ceil(full*0.55));
  expect(()=>policySchema.parse({...base,performanceYearFrom:'2026-07-01'})).toThrow();
  expect(()=>policySchema.parse({...base,performanceYearFrom:'2026-07-01',performanceYearTo:'2026-06-30'})).toThrow();
 });
 it('keeps a person whose record changed without a basic change (a lateral transfer) eligible',()=>{
  const r=calculateRewards([entry('t',{payChanges:[]})],policy()).rows[0];
  expect(r).toMatchObject({incrementEligible:true,incrementReason:'',payChange:null,bonusBasicCents:500000});
 });
});

describe('off-cycle readers',()=>{
 it('fall back to today\'s fixed rules and follow the settings when given',()=>{
  for(const day of ['2026-09-30','2026-10-01','2027-01-31','2027-02-01'])expect(rewardOffcycleBlocked(null,day)).toBe(offcycleBlackout(day));
  for(const day of ['2026-09-30','2026-10-01','2026-12-31'])expect(rewardOffcycleYearEndExclusion(null,day)).toBe(offcycleYearEndExclusion(day));
  const s={...rewardCycleSettingsDefaults(2026),offcycleBlockedFrom:'2026-11-01',offcycleBlockedTo:'2027-02-28',blockedFrom:'2026-11-01',blockedTo:'2026-12-15',year:2026};
  expect(rewardOffcycleBlocked(s,'2026-10-15')).toBe(false);expect(rewardOffcycleBlocked(s,'2027-02-15')).toBe(true);
  expect(rewardOffcycleYearEndExclusion(s,'2026-10-15')).toBeNull();expect(rewardOffcycleYearEndExclusion(s,'2026-12-01')).toBe(2026);
  expect(rewardOffcycleNeedsEc(null,22)).toBe(true);expect(rewardOffcycleNeedsEc(null,21)).toBe(false);expect(rewardOffcycleNeedsEc({offcycleEcGrade:21},21)).toBe(true);
 });
});

describe('messages',()=>{
 const keys=(v:unknown,p=''):string[]=>v&&typeof v==='object'?Object.entries(v).flatMap(([k,x])=>keys(x,p+k+'.')):[p.slice(0,-1)];
 const args=(s:string)=>[...s.matchAll(/\{(\w+)/g)].map(m=>m[1]).filter((x,i,a)=>a.indexOf(x)===i).sort();
 it('carries the same keys and arguments in all six locales',()=>{
  for(const ns of ['rewardOrganisation','rewardEligibility'] as const){
   const ref=(en as Record<string,unknown>)[ns] as Record<string,unknown>;
   expect(keys(ref).length).toBeGreaterThan(40);
   for(const loc of [ms,zh,ta,th,vi]){
    const other=(loc as Record<string,unknown>)[ns] as Record<string,unknown>;
    expect(keys(other).sort(),ns).toEqual(keys(ref).sort());
    const get=(o:unknown,k:string)=>k.split('.').reduce((a,p)=>(a as Record<string,unknown>)[p],o) as string;
    for(const k of keys(ref))expect(args(get(other,k)).filter(a=>!['one','other','plural'].includes(a)),`${ns}.${k}`).toEqual(args(get(ref,k)).filter(a=>!['one','other','plural'].includes(a)));
   }
  }
  expect((en as {rewardOrganisation:{title:string}}).rewardOrganisation.title).toBe('Organisation & route');
  expect((en as {rewardEligibility:{title:string}}).rewardEligibility.title).toBe('Eligibility & dates');
 });
});
