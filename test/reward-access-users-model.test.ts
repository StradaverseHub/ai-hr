/** Boards 5785648f and b47378d2: the Reward Desk users count, the cycle year label, the user rows and the coverage banner (pure). */
import {describe,expect,it} from 'vitest';
import {accessCoverageBanner,buildAccessUserRows,currentAccessCycle,rewardActiveAccessUserCount,rewardActiveAccessUserIds} from '../packs/rewards/access-users-model';
import {rewardCycleLabel} from '../packs/rewards/cycle-label';

describe('rewardActiveAccessUserCount',()=>{
 it('counts every active user once, whole-group holders included, never revoked or ineligible ones',()=>{
  const members=[{userId:'wai',disabled:false},{userId:'wai',disabled:false},{userId:'gone',disabled:true}];
  const wholeGroup=[{userId:'irwin',active:true,eligible:true},{userId:'irwin',active:true,eligible:true},{userId:'wai',active:true,eligible:true},
   {userId:'revoked',active:false,eligible:true},{userId:'leaver',active:true,eligible:false}];
  expect(rewardActiveAccessUserCount(members,wholeGroup)).toBe(2);
  expect([...rewardActiveAccessUserIds(members,wholeGroup)].sort()).toEqual(['irwin','wai']);
  expect(rewardActiveAccessUserCount([],[{userId:'irwin',active:true,eligible:true}])).toBe(1);
 });
});
describe('rewardCycleLabel',()=>{
 it('shows the cycle year in front of the name without a typed leading year',()=>{
  expect(rewardCycleLabel('2025 Annual Compensation Review',2026)).toBe('2026 · Annual Compensation Review');
  expect(rewardCycleLabel('2026 · Annual review',2026)).toBe('2026 · Annual review');
  expect(rewardCycleLabel('Annual cycle',2026)).toBe('2026 · Annual cycle');
  expect(rewardCycleLabel('2025',2026)).toBe('2026');
  expect(rewardCycleLabel('20250 bonus plan',2026)).toBe('2026 · 20250 bonus plan');
  expect(rewardCycleLabel(null,2026)).toBe('2026');
 });
});

describe('b47378d2 user rows and coverage banner',()=>{
 const review=(id:string,companyId:string,unit:string,cycleId:string,year:number,missing:string[])=>({id,companyId,company:`Company ${companyId}`,businessUnitId:`bu-${unit}`,unit:`BU ${unit}`,cycleId,year,kind:'annual',status:'draft',coverage:{missing}});
 const reviews=[review('r1','01','Alpha','c26',2026,['bu']),review('r2','02','Beta','c26',2026,['bg','payroll']),review('r3','03','Gamma','c25',2025,['bu','bg','gr'])];
 it('describes the latest annual cycle by company and Business Unit, and the whole-group roles once',()=>{
  expect(currentAccessCycle(reviews)).toBe('c26');
  expect(accessCoverageBanner(reviews,'c26')).toEqual({reviews:2,companies:['Company 01'],units:['BU Beta'],group:[{role:'payroll',reviews:1}]});
  expect(accessCoverageBanner(reviews,null)).toEqual({reviews:0,companies:[],units:[],group:[]});
 });
 it('marks a leaver, a missing sign-in, a dated grant and old per-review access, and sorts revoked people last',()=>{
  const rows=buildAccessUserRows({reviews,today:'2026-12-02',cycleId:'c26',pageLabel:(c,co)=>`${c} · ${co}`,
   members:[{userId:'old',unitId:'r1',role:'pbp',name:'Old Seat',email:null,disabled:false,source:'access'},{userId:'old',unitId:'r3',role:'pbp',name:'Old Seat',email:null,disabled:false,source:'access'},
    {userId:'proj',unitId:'r1',role:'payroll',name:'Projected',email:null,disabled:false,source:'scope_grant'}],
   wholeGroup:[{userId:'gone',name:'Gone GR',email:null,role:'gr',active:true,eligible:false,revision:1,changedOn:null},{userId:'rev',name:'Revoked EC',email:null,role:'ec',active:false,eligible:true,revision:2,changedOn:null}],
   scope:{conflicts:[],org:[{seat:'bu',scopeId:'01',scopeName:'Company 01',name:'No Login',email:null,employed:true,since:'2026-10-01',userId:null,logins:0},
     {seat:'bu',scopeId:'02',scopeName:'Company 02',name:'Two Logins',email:null,employed:true,since:'2026-10-01',userId:null,logins:2}],
    grants:[{id:'g',userId:'later',name:'Later PBP',email:null,role:'pbp',coversUserId:null,coversName:null,wholeGroup:false,companies:[{id:'01',name:'Company 01'}],units:[],validFrom:'2027-01-01',validTo:null,status:'active',revision:1,reason:'x',eligible:true}]},
   pages:[{userId:'later',companyId:'01',capability:'analytics.view',active:true},{userId:'later',companyId:'02',capability:'rules.view',active:false}]});
  expect(rows.map(r=>[r.name,r.role,r.status,r.notes])).toEqual([
   ['No Login','bu','inactive',['orgRoute','noLogin']],['Two Logins','bu','inactive',['orgRoute','severalLogins']],
   ['Gone GR','gr','inactive',['left']],['Later PBP','pbp','inactive',['notYet']],['Old Seat','pbp','active',['oldSetup']],['Revoked EC','ec','revoked',[]]]);
  expect(rows.find(r=>r.name==='Later PBP')!.extra).toEqual(['analytics.view · Company 01']);
  // Old access counts only this cycle's reviews; projected rows are not old access.
  expect(rows.find(r=>r.name==='Old Seat')!.scope).toEqual(['Company 01']);
  expect(rows.some(r=>r.name==='Projected')).toBe(false);
 });
});

describe('df0567ea Group Rewards, HR Admin and CTRO in the user table',()=>{
 it('shows dated whole-group grants, platform HR Admins read only and old company-scoped set-up grants, and counts current ones',()=>{
  const base={email:null,eligible:true,changedOn:'2026-11-06',reason:'x',companyId:null,companyName:null,setupId:null};
  const wholeGroup=[
   {...base,userId:'wai',name:'Wai GR',role:'gr' as const,active:true,revision:1,validFrom:'2026-11-06',validTo:null,source:'grant' as const,current:true},
   {...base,userId:'mei',name:'Mei HR',role:'hr_admin' as const,active:true,revision:1,validFrom:'2027-01-01',validTo:'2027-03-31',source:'grant' as const,current:false},
   {...base,userId:'ended',name:'Ended CTRO',role:'ctro' as const,active:true,revision:2,validFrom:'2026-01-01',validTo:'2026-09-30',source:'grant' as const,current:false},
   {...base,userId:'dan',name:'Dan HR',role:'hr_admin' as const,active:true,revision:0,validFrom:null,validTo:null,changedOn:null,reason:null,source:'security' as const,current:true},
   {...base,userId:'farah',name:'Farah Old',role:'gr' as const,active:true,revision:3,validFrom:'2026-06-01',validTo:null,source:'setup' as const,setupId:'s1',companyId:'01',companyName:'Company 01',current:true},
  ];
  const rows=buildAccessUserRows({reviews:[],members:[],wholeGroup,scope:{grants:[],org:[],conflicts:[]},pages:[],cycleId:null,today:'2026-12-02',pageLabel:c=>c});
  expect(rows.map(r=>[r.name,r.role,r.source,r.status,r.notes,r.wholeGroup,r.scope,r.validFrom,r.validTo])).toEqual([
   ['Farah Old','gr','setup','active',['oldSetupGrant'],false,['Company 01'],'2026-06-01',null],
   ['Wai GR','gr','group','active',[],true,[],'2026-11-06',null],
   ['Ended CTRO','ctro','group','inactive',['ended'],true,[],'2026-01-01','2026-09-30'],
   ['Dan HR','hr_admin','security','active',['security'],true,[],null,null],
   ['Mei HR','hr_admin','group','inactive',['notYet'],true,[],'2027-01-01','2027-03-31'],
  ]);
  expect(rows.find(r=>r.name==='Farah Old')!.setup).toEqual({id:'s1',revision:3,companyId:'01'});
  expect(rows.find(r=>r.name==='Wai GR')!.group).toEqual({revision:1,active:true,validFrom:'2026-11-06',validTo:null});
  // Only grants current today count as users.
  expect([...rewardActiveAccessUserIds([],wholeGroup)].sort()).toEqual(['dan','farah','wai']);
 });
});
