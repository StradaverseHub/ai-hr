/** Board e87723c4 — the engine side of the versioned merit matrix and the catch-up change (owner plan rev 1,
 * 2 December 2026; docs/adr/2026-11-30-reward-desk-data-centre-matrices.md, amendment of 2 December 2026):
 *  - golden pre-fill: a review bound to a Matrices version prices merit from that version, for every talent rating ×
 *    range position (cells chosen so no two are equal), and a different individual % raises POOL-05;
 *  - catch-up: STAR / SSTAR below the CR floor are flagged CATCHUP-01 (non-blocking) and get no catch-up amount;
 *    the top-up to the range minimum is unchanged; reviews released before the change ('cohort') keep the earlier
 *    special-pool catch-up exactly;
 *  - the merit facts helpers: no binding keeps the review's own matrix; unknown facts keep the earlier catch-up.
 * Expected values are worked out here from the inputs, independently of the engine. Fictional people only. */
import {describe,expect,it} from 'vitest';
import {calculateRewards,increase} from '../packs/rewards/engine';
import {defaultPolicy,emptyFacts,emptyRecommendation,talents,type RewardEntry} from '../packs/rewards/model';
import {rewardCatchUpMode,rewardMeritBinding,withBoundMerit,type RewardMeritFacts} from '../packs/rewards/merit-binding';
import type {MeritMatrix} from '../packs/rewards/matrices-model';

const RANGE:[number,number,number]=[400000,500000,600000];
const policy=()=>({...defaultPolicy(2026),patActual:100,patTarget:100,ranges:{'12':RANGE,'13':[450000,560000,680000] as [number,number,number]}});
/** A bound version whose 15 cells all differ from each other and from the shipped defaults. */
const BOUND:MeritMatrix={SSTAR:[1210,1110,1010],STAR:[970,870,770],SCORE:[730,630,530],IMPRO:[90,70,50],PIP:[40,30,20]};
const facts=(version:MeritMatrix|null,catchUpLegacy=false):RewardMeritFacts=>({catchUpLegacy,version:version?{id:'00000000-0000-4000-8000-000000000001',year:2026,revision:2,state:'active',data:version}:null});
let n=0;
function person(talent:typeof talents[number],basicCents:number,extra:Partial<RewardEntry['recommendation']>={}):RewardEntry{
 const id=`p${++n}`;
 return{id,source:{employmentId:id,personId:`person-${id}`,compensationId:`comp-${id}`,gradeId:null,employeeCode:id,name:id,grade:'12',basicCents,currency:'MYR',payMode:'monthly',
  hiredOn:'2020-01-01',confirmedOn:'2020-04-01',notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null} as RewardEntry['source'],
  facts:{...emptyFacts(),reviewed:true,talent,performance:'ME'},recommendation:{...emptyRecommendation(),...extra}};
}
/** Basic pay that lands in each position of RANGE: below the minimum, inside, above the maximum. */
const BASIC={below:380000,in:520000,above:620000} as const;

describe('e87723c4 merit pre-fill from the bound Matrices version',()=>{
 it('prices every talent rating × range position from the bound version (golden cells)',()=>{
  const entries=talents.flatMap(t=>(['below','in','above'] as const).map(pos=>person(t,BASIC[pos])));
  const r=calculateRewards(entries,withBoundMerit(policy(),facts(BOUND)),{catchUp:'flag'});
  let i=0;
  for(const t of talents)for(const [k,pos] of (['below','in','above'] as const).entries()){
   const row=r.rows[i++];
   expect(row.rangePosition,`${t} ${pos}`).toBe(pos);
   const expected=t==='IMPRO'||t==='PIP'?0:BOUND[t][k];
   expect(row.suggestedMeritBp,`${t} ${pos} pre-fill`).toBe(expected);
   expect(row.meritBp,`${t} ${pos} merit`).toBe(expected);
   // Whole RM, rounded half up: basic × % (independent arithmetic).
   expect(row.meritCents,`${t} ${pos} amount`).toBe(Math.round(BASIC[pos]*expected/1_000_000)*100);
  }
  expect(r.flags.filter(f=>f.code==='POOL-05')).toEqual([]);
 });
 it('IMPRO and PIP stay nil increment (the eligibility rule), whatever the version holds',()=>{
  const r=calculateRewards([person('IMPRO',BASIC.in),person('PIP',BASIC.in)],withBoundMerit(policy(),facts(BOUND)),{catchUp:'flag'});
  expect(r.rows.map(x=>[x.incrementReason,x.meritCents])).toEqual([['Nil increment rating',0],['Nil increment rating',0]]);
 });
 it('a different % for one person is an exception (POOL-05); the same % is not',()=>{
  const r=calculateRewards([person('SCORE',BASIC.in,{meritBp:700}),person('SCORE',BASIC.in,{meritBp:630})],withBoundMerit(policy(),facts(BOUND)),{catchUp:'flag'});
  expect(r.rows.map(x=>x.meritBp)).toEqual([700,630]);
  expect(r.flags.filter(f=>f.code==='POOL-05').map(f=>[f.entryId,f.severity])).toEqual([[r.rows[0].id,'exception']]);
 });
 it('a review without a binding keeps the matrix in its own policy',()=>{
  const own=policy();
  expect(withBoundMerit(own,facts(null))).toBe(own);expect(withBoundMerit(own,null)).toBe(own);
  const r=calculateRewards([person('SCORE',BASIC.in)],withBoundMerit(own,facts(null)));
  expect(r.rows[0].suggestedMeritBp).toBe(own.meritMatrix.SCORE[1]);
  expect(rewardMeritBinding(facts(null))).toBeNull();
  expect(rewardMeritBinding(facts(BOUND))).toEqual({versionId:'00000000-0000-4000-8000-000000000001',year:2026,revision:2,state:'active'});
 });
});

describe('e87723c4 catch-up candidates are flagged, not priced',()=>{
 // CR floor 0.90 on the baseline: below 0.9 × midpoint (450000) is a candidate.
 const star=()=>person('STAR',440000),sstar=()=>person('SSTAR',430000),score=()=>person('SCORE',430000),starAbove=()=>person('STAR',460000);
 it('flags STAR and SSTAR below CR 0.90 (review severity) and adds no catch-up amount',()=>{
  const entries=[star(),sstar(),score(),starAbove()];
  // A 10 % merit pool: with the baseline 5 % pool these four matrix increases (about 6.1 % of payroll) raise the
  // plan-level POOL-03 block, which is a budget check unrelated to catch-up.
  const r=calculateRewards(entries,{...policy(),standardPools:[1000,100,100]},{catchUp:'flag'});
  const flagged=r.flags.filter(f=>f.code==='CATCHUP-01');
  expect(flagged.map(f=>f.entryId)).toEqual([entries[0].id,entries[1].id]);
  expect(flagged.every(f=>f.severity==='review')).toBe(true);
  expect(r.rows.map(x=>[x.suggestedSpecialCents,x.specialCents])).toEqual([[0,0],[0,0],[0,0],[0,0]]);
  expect(r.budgets.standard.used[2]).toBe(0);
  expect(r.flags.filter(f=>f.severity==='block')).toEqual([]);
  // With the baseline pools the only block is that merit-pool check.
  expect(calculateRewards(entries,policy(),{catchUp:'flag'}).flags.filter(f=>f.severity==='block').map(f=>f.code)).toEqual(['POOL-03']);
 });
 it('flag mode is the default',()=>{
  const r=calculateRewards([star()],policy());
  expect(r.flags.map(f=>f.code)).toContain('CATCHUP-01');expect(r.rows[0].specialCents).toBe(0);
 });
 it('keeps the top-up to the range minimum, for candidates and others alike',()=>{
  // Below the minimum (400000): merit SCORE below-min 600 bp of 300000 = 18000; top-up = ceil((400000-300000-18000)/100)*100.
  const low=person('SCORE',300000),lowStar=person('STAR',300000);
  const r=calculateRewards([low,lowStar],policy(),{catchUp:'flag'});
  const meritLow=increase(300000,policy().meritMatrix.SCORE[0]),meritStar=increase(300000,policy().meritMatrix.STAR[0]);
  expect(r.rows[0].specialCents).toBe(Math.ceil((400000-300000-meritLow)/100)*100);
  expect(r.rows[1].specialCents).toBe(Math.ceil((400000-300000-meritStar)/100)*100);
  expect(r.rows.map(x=>x.newBasicCents>=400000)).toEqual([true,true]);
  expect(r.flags.filter(f=>f.code==='CATCHUP-01').map(f=>f.entryId)).toEqual([lowStar.id]);
  // The non-candidate's top-up is the same in either mode.
  const cohort=calculateRewards([low,lowStar],policy(),{catchUp:'cohort'});
  expect(cohort.rows[0].specialCents).toBe(r.rows[0].specialCents);
  expect(cohort.rows[1].newBasicCents).toBeGreaterThanOrEqual(400000);
 });
 it("'cohort' (reviews released before the change) keeps the special-pool catch-up and raises no CATCHUP-01",()=>{
  // Basic pay low enough that the matrix merit leaves both below the CR floor (450000), so the cohort has a need:
  // STAR 410000 + 6 % = 434600, SSTAR 405000 + 8 % = 437400.
  const STAR=410000,SSTAR=405000,SCORE=430000;
  const entries=[person('STAR',STAR),person('SSTAR',SSTAR),person('SCORE',SCORE)];
  const r=calculateRewards(entries,policy(),{catchUp:'cohort'});
  expect(r.flags.some(f=>f.code==='CATCHUP-01')).toBe(false);
  // Worked out here: the special pool (1 % of payroll) funds whole 0.5-point steps for the STAR/SSTAR cohort, capped
  // at the largest need to reach the floor. 1 % of 1,245,000 = 12450; 12450 / 815000 = 152 bp; needs 375 and 311 bp;
  // so 150 bp, capped per person at 10 % less their merit %.
  const p=policy(),payroll=STAR+SSTAR+SCORE,pool=Math.floor(payroll*p.standardPools[2]/10000),starPayroll=STAR+SSTAR;
  const meritOf=(basic:number,bp:number)=>increase(basic,bp);
  const need=Math.max(...[[STAR,p.meritMatrix.STAR[1]],[SSTAR,p.meritMatrix.SSTAR[1]]].map(([basic,bp])=>Math.floor(Math.max(0,450000-basic-meritOf(basic,bp))*10000/basic)));
  const cohortBp=Math.floor(Math.min(Math.floor(pool*10000/starPayroll),need)/50)*50;
  expect([pool,need,cohortBp]).toEqual([12450,375,150]);
  const catchUp=(basic:number,meritBp:number)=>increase(basic,Math.min(cohortBp,Math.max(0,1000-meritBp)));
  expect(r.rows[0].specialCents).toBe(catchUp(STAR,p.meritMatrix.STAR[1]));expect(r.rows[0].specialCents).toBe(6200);
  expect(r.rows[1].specialCents).toBe(catchUp(SSTAR,p.meritMatrix.SSTAR[1]));expect(r.rows[1].specialCents).toBe(6100);
  expect(r.rows[2].specialCents).toBe(0);
  // The same people in flag mode: flagged, no catch-up.
  const flagged=calculateRewards(entries,policy(),{catchUp:'flag'});
  expect(flagged.flags.filter(f=>f.code==='CATCHUP-01').map(f=>f.entryId)).toEqual([entries[0].id,entries[1].id]);
  expect(flagged.rows.map(x=>x.specialCents)).toEqual([0,0,0]);
  expect(r.rows[0].suggestedSpecialCents).toBe(r.rows[0].specialCents);
 });
 it('a keyed catch-up is a special adjustment that differs from the calculated amount (POOL-05)',()=>{
  const s=person('STAR',440000,{specialBp:200});
  const r=calculateRewards([s],policy(),{catchUp:'flag'});
  expect(r.rows[0].specialCents).toBe(increase(440000,200));
  expect(r.flags.filter(f=>f.entryId===s.id).map(f=>f.code).sort()).toEqual(['CATCHUP-01','POOL-05']);
 });
 it('unknown merit facts keep the earlier catch-up; a review released before the change keeps it; new ones flag',()=>{
  expect(rewardCatchUpMode(null)).toBe('cohort');expect(rewardCatchUpMode(undefined)).toBe('cohort');
  expect(rewardCatchUpMode(facts(null,true))).toBe('cohort');expect(rewardCatchUpMode(facts(BOUND,false))).toBe('flag');expect(rewardCatchUpMode(facts(null,false))).toBe('flag');
 });
});
