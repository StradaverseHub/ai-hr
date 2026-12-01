/** Board 2a0572ae: the pure rules of the Reward Desk Home (packs/rewards/home-model.ts) against independent expected
 * values: the v42 due chip (wording and colour thresholds), the stage map, the headline role, Payroll alone, the
 * business-unit grouping order and the off-cycle tile counts. All names are invented. */
import {describe,expect,it} from 'vitest';
import {REWARD_HOME_STAGE_TONE,compareRewardHomeRows,rewardHomeCompanies,rewardHomeDue,rewardHomeGroups,rewardHomeOffcycleSummary,rewardHomePayrollOnly,
 rewardHomeRoles,rewardHomeShareBp,rewardHomeStage,rewardHomeStepSeat,type RewardHomeRow} from '../packs/rewards/home-model';

describe('v42 due chip',()=>{
 const today='2026-12-10';
 it.each([
  ['2026-12-07',-3,'overdue','block'],['2026-12-09',-1,'overdue','block'],['2026-12-10',0,'today','warn'],['2026-12-11',1,'tomorrow','warn'],
  ['2026-12-12',2,'in','mute'],['2026-12-15',5,'in','mute'],['2027-01-11',32,'in','mute'],
 ] as const)('%s is %i days away: %s, %s',(date,days,wording,tone)=>{
  expect(rewardHomeDue(date,today)).toEqual({date,days,wording,tone});
 });
 it('has no chip without a calendar date',()=>expect(rewardHomeDue(null,today)).toBeNull());
 it('counts calendar days across a month and year end',()=>{
  expect(rewardHomeDue('2027-01-01','2026-12-31')).toMatchObject({days:1,wording:'tomorrow'});
  expect(rewardHomeDue('2026-02-28','2026-03-01')).toMatchObject({days:-1,wording:'overdue',tone:'block'});
 });
});

describe('stage map',()=>{
 it('maps the stored status, the derived return and release to the v42 labels and colours',()=>{
  expect(rewardHomeStage('draft',false,true)).toBe('draft');
  expect(rewardHomeStage('draft',true,true)).toBe('returned');
  expect(['bg','gr','ctro','ec','approved','posted'].map(s=>rewardHomeStage(s,false,true))).toEqual(['bg','gr','ctro','ec','approved','posted']);
  expect(rewardHomeStage('gr',false,false)).toBe('preparing');
  expect(rewardHomeStage('withdrawn',false,true)).toBeNull();
  expect(REWARD_HOME_STAGE_TONE).toEqual({preparing:'mute',draft:'mute',returned:'warn',bg:'info',gr:'info',ctro:'info',ec:'exc',approved:'ok',posted:'ok'});
 });
 it('names the seat that acts at each stage',()=>{
  expect((['draft','returned','bg','gr','ctro','ec','approved','posted','preparing'] as const).map(rewardHomeStepSeat)).toEqual(['bu','bu','bg','gr','ctro','ec',null,null,null]);
 });
});

describe('roles',()=>{
 it('orders roles widest first and drops unknown codes',()=>{
  expect(rewardHomeRoles(['payroll','bu','bg','admin','gr'])).toEqual(['gr','bg','bu','payroll']);
  expect(rewardHomeRoles(new Set(['pbp']))).toEqual(['pbp']);
 });
 it('treats a viewer as Payroll alone only when every role is payroll',()=>{
  expect(rewardHomePayrollOnly(['payroll'])).toBe(true);
  expect(rewardHomePayrollOnly(['payroll','pbp'])).toBe(false);
  expect(rewardHomePayrollOnly([])).toBe(false);
 });
});

describe('grouping and order',()=>{
 const row=(id:string,businessUnit:string,company:string,headcount:number|null=3):RewardHomeRow=>({id,companyId:`c-${company}`,company,businessUnitId:`b-${businessUnit}`,businessUnit,
  stage:'draft',exempt:false,due:null,payrollDue:null,expectedRelease:null,headcount,waiting:false,roles:['gr']});
 it('orders by business unit, then company, and groups under each business unit',()=>{
  const rows=[row('4','BU Gamma','PPCH Sdn Bhd'),row('1','BU Alpha','Company 02'),row('3','BU Beta','Company 03'),row('2','BU Alpha','Company 01'),row('5','BU Gamma','Company 06')].sort(compareRewardHomeRows);
  expect(rows.map(r=>r.company)).toEqual(['Company 01','Company 02','Company 03','Company 06','PPCH Sdn Bhd']);
  expect(rewardHomeGroups(rows).map(g=>[g.label,g.rows.map(r=>r.id)])).toEqual([['BU Alpha',['2','1']],['BU Beta',['3']],['BU Gamma',['5','4']]]);
 });
 it('adds the visible people of a company over its reviews, and keeps an unknown count unknown',()=>{
  expect(rewardHomeCompanies([row('1','BU A','Fictional One',4),row('2','BU B','Fictional One',2),row('3','BU A','Fictional Two',null)]))
   .toEqual([{id:'c-Fictional One',label:'Fictional One',headcount:6},{id:'c-Fictional Two',label:'Fictional Two',headcount:null}]);
 });
});

describe('off-cycle tiles',()=>{
 const r=(id:string,kind:'adhoc'|'midyear',status:string,due:string|null=null)=>({id,kind,exception:false,status,returned:false,company:'Fictional Co',unit:'Unit',due,people:1});
 it('counts open requests by step, the ones waiting on the viewer and the next due date',()=>{
  const requests=[r('a','adhoc','bg','2026-12-15'),r('b','adhoc','gr','2026-12-12'),r('c','adhoc','ctro'),r('d','adhoc','ec'),r('e','adhoc','draft'),r('f','adhoc','approved','2026-12-01'),r('m','midyear','gr','2026-12-11')];
  expect(rewardHomeOffcycleSummary(requests,new Set(['b','m']),'adhoc')).toMatchObject({waiting:1,withBg:1,withGr:1,withCtroEc:2,draft:1,nextDue:'2026-12-12'});
  expect(rewardHomeOffcycleSummary(requests,new Set(['b','m']),'adhoc').open.map(x=>x.id)).toEqual(['a','b','c','d','e']);
  expect(rewardHomeOffcycleSummary(requests,new Set(['b','m']),'midyear')).toMatchObject({waiting:1,withGr:1,nextDue:'2026-12-11'});
 });
 it('shares in basis points, with no share of an empty budget',()=>{
  expect(rewardHomeShareBp(136500,268790)).toBe(5078);
  expect(rewardHomeShareBp(5,0)).toBeNull();
 });
});
