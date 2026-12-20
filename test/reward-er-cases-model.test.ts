/** Boards 5932fc04 + 8144aa3b — IR / ER cases applied automatically, without a database (docs/adr/
 * 2026-11-30-reward-desk-data-centre-matrices.md, amendment of 5 December 2026). Fictional people only.
 *  - the engine per effect: no increment (merit, promotion and special 0, salary out of the pool base), no bonus (bonus
 *    and lump sum 0, salary out of the eligible bonus payroll), no promotion (nomination removed and flagged); a closed
 *    case (all effects false) restores eligibility and the case list then governs over the earlier ER mark;
 *  - the words the business sees ("Not eligible – IR / ER case", "Nomination removed – IR / ER case") carry no case
 *    detail and are not hidden from the Company CEO (IRER-01, not ELIG-02);
 *  - an undecided PIP still blocks the company form from opening; an ER mark under the case list no longer does;
 *  - the upload file parser and the save schema;
 *  - the Rules page rows (8144aa3b): ELIG-02 / ELIG-06 / ELIG-07, no duplicate references, in v42's categories.
 * Expected values are worked out here from the inputs, independently of the engine. */
import {describe,expect,it} from 'vitest';
import {calculateRewards} from '../packs/rewards/engine';
import {defaultPolicy,emptyFacts,emptyRecommendation,rewardCaseUndecided,rewardIrErActive,type RewardEntry,type RewardIrErEffects} from '../packs/rewards/model';
import {REWARD_ER_CASE_TEMPLATE_HEADERS,REWARD_IR_ER_NOMINATION_REMOVED,REWARD_IR_ER_NOT_ELIGIBLE,rewardErCaseSaveSchema,rewardErCaseTemplateCsv,rewardErCaseUploadFromCells} from '../packs/rewards/er-case-model';
import {flagText} from '../app/rewards/[unitId]/desk/flag-text';
import {rewardRuleReference} from '../packs/rewards/applied-rules-model';
import {REWARD_RULE_CATEGORIES} from '../app/rewards/rules/rules-model';
import {buildRewardAdvisorCandidates} from '../packs/rewards/advisor-model';

const RANGE:[number,number,number]=[300000,450000,600000];
const policy=()=>({...defaultPolicy(2026),patActual:100,patTarget:100,ranges:{'12':RANGE,'13':[350000,500000,650000] as [number,number,number]}});
let n=0;
function person(basicCents:number,over:{effects?:RewardIrErEffects|null;erCase?:boolean;promotionGrade?:string|null}={}):RewardEntry{
 const id=`ir${++n}`;
 return{id,source:{employmentId:id,personId:`person-${id}`,compensationId:`comp-${id}`,gradeId:null,employeeCode:id,name:`Fictional ${id}`,grade:'12',basicCents,currency:'MYR',payMode:'monthly',
  hiredOn:'2020-01-01',confirmedOn:'2020-04-01',notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null} as RewardEntry['source'],
  facts:{...emptyFacts(),reviewed:true,talent:'STAR',performance:'ME',erCase:!!over.erCase,erDecision:'pending'},
  recommendation:{...emptyRecommendation(),...(over.promotionGrade?{promotionGrade:over.promotionGrade}:{})},
  caseEffects:over.effects};
}
const ALL={promotion:true,bonus:true,increment:true},NONE={promotion:false,bonus:false,increment:false};

describe('5932fc04 engine: an active IR / ER case applies by itself',()=>{
 it('removes the increment and takes the salary out of the pool base',()=>{
  const clean=person(400000),inc=person(500000,{effects:{...NONE,increment:true}});
  const r=calculateRewards([clean,inc],policy());
  const [a,b]=r.rows;
  expect(a.incrementEligible).toBe(true);expect(a.meritBp).toBeGreaterThan(0);
  expect(b).toMatchObject({incrementEligible:false,incrementReason:'IR / ER case',meritBp:0,promotionBp:0,meritCents:0,promotionCents:0,bonusEligible:true});
  // The pool base is the clean person's salary alone (independent of the engine: 400,000 cents at the plan's percentages).
  const std=r.budgets.standard;
  expect(std.irErCount).toBe(1);expect(std.irErPayrollCents).toBe(500000);
  expect(std.payrollCents).toBe(400000);
  expect(std.pools).toEqual(policy().standardPools.map(bp=>Math.floor(400000*bp/10000)));
  // The bonus is untouched by an increment-only case.
  expect(b.bonusCents).toBeGreaterThan(0);
 });
 it('removes the bonus and the lump sum and takes the salary out of the eligible bonus payroll',()=>{
  const clean=person(400000),bon=person(500000,{effects:{...NONE,bonus:true}});
  const r=calculateRewards([clean,bon],policy());
  const b=r.rows[1];
  expect(b).toMatchObject({bonusEligible:false,bonusReason:'IR / ER case',bonusCents:0,lumpCents:0,lumpEligible:false,incrementEligible:true});
  expect(r.budgets.standard.bonusPayrollCents).toBe(400000);
  expect(r.budgets.standard.irErCount).toBe(1);
 });
 it('removes a calibration nomination, offers no promotion grade and flags it in the business\'s words',()=>{
  const nominated=person(400000,{effects:{...NONE,promotion:true},promotionGrade:'13'});
  const r=calculateRewards([nominated],policy());
  const row=r.rows[0];
  expect(row.recommendation.promotionGrade).toBeNull();expect(row.promotionBp).toBe(0);
  expect(row.promotionOptions).toEqual([]);expect(row.allowedPromotionGrades).toEqual([]);
  const mine=r.flags.filter(f=>f.entryId===row.id).map(f=>[f.code,f.severity,f.message]);
  expect(mine).toContainEqual(['IRER-01','review',REWARD_IR_ER_NOMINATION_REMOVED]);
  expect(mine).toContainEqual(['IRER-01','review',REWARD_IR_ER_NOT_ELIGIBLE]);
  // No PRO-03 "not eligible for a promotion award" block: the nomination is already gone.
  expect(mine.some(([code])=>code==='PRO-03')).toBe(false);
  // Merit is untouched by a promotion-only case.
  expect(row.incrementEligible).toBe(true);
 });
 it('applies all three effects together and never carries case details in a flag',()=>{
  const r=calculateRewards([person(400000,{effects:ALL,promotionGrade:'13'})],policy());
  const row=r.rows[0];
  expect([row.incrementReason,row.bonusReason,row.meritBp,row.bonusCents,row.lumpCents,row.recommendation.promotionGrade]).toEqual(['IR / ER case','IR / ER case',0,0,0,null]);
  for(const f of r.flags.filter(x=>x.code==='IRER-01'))expect([REWARD_IR_ER_NOT_ELIGIBLE,REWARD_IR_ER_NOMINATION_REMOVED]).toContain(f.message);
 });
 it('restores eligibility once the case is closed, and the case list governs over the earlier ER mark',()=>{
  const closed=person(400000,{effects:NONE,erCase:true}),legacy=person(400000,{effects:null,erCase:true}),plain=person(400000);
  const r=calculateRewards([closed,legacy,plain],policy());
  const [c,l,p]=r.rows;
  expect([c.incrementEligible,c.bonusEligible,c.meritBp]).toEqual([true,true,p.meritBp]);
  expect(r.flags.some(f=>f.entryId===c.id&&(f.code==='IRER-01'||f.code==='ELIG-02'))).toBe(false);
  // No case on the list (NULL): the earlier mark reads exactly as before (held, awaiting a decision, a blocker).
  expect(l.incrementReason).toBe('IR / ER case held or awaiting decision');
  expect(r.flags.some(f=>f.entryId===l.id&&f.code==='ELIG-02'&&f.severity==='block')).toBe(true);
  expect(r.budgets.standard.irErCount).toBe(0);
 });
 it('reads active only when an effect is on',()=>{
  expect([rewardIrErActive(null),rewardIrErActive(undefined),rewardIrErActive(NONE),rewardIrErActive({...NONE,bonus:true})]).toEqual([false,false,false,true]);
 });
 it('tells the AI Advisor only the closed reference "ineligible", never the case',()=>{
  const {candidates}=buildRewardAdvisorCandidates([person(400000,{effects:ALL})],policy());
  expect(candidates[0].missing).toContain('ineligible');
  expect(JSON.stringify([candidates[0].missing,candidates[0].reasons])).not.toMatch(/IR \/ ER|case/i);
 });
});

describe('8144aa3b PIP stays a decision: an undecided PIP blocks the company form from opening',()=>{
 const f=(over:Partial<ReturnType<typeof emptyFacts>>)=>({...emptyFacts(),...over});
 it('blocks on an undecided PIP, with or without an IR / ER case',()=>{
  expect(rewardCaseUndecided(f({pipCase:true,pipDecision:'pending'}))).toBe(true);
  expect(rewardCaseUndecided(f({pipCase:true,pipDecision:'pending'}),ALL)).toBe(true);
  expect(rewardCaseUndecided(f({pipCase:true,pipDecision:'confirm',caseReason:'Agreed with the PBP after calibration'}))).toBe(false);
  expect(rewardCaseUndecided(f({pipCase:true,pipDecision:'confirm',caseReason:'short'}))).toBe(true);
 });
 it('never blocks on an ER mark that the case list governs',()=>{
  expect(rewardCaseUndecided(f({erCase:true,erDecision:'pending'}))).toBe(true);
  expect(rewardCaseUndecided(f({erCase:true,erDecision:'pending'}),NONE)).toBe(false);
  expect(rewardCaseUndecided(f({erCase:true,erDecision:'pending'}),ALL)).toBe(false);
 });
 it('blocks the engine\'s submission on an undecided PIP (ELIG-02), never on an IR / ER case alone',()=>{
  const pip={...person(400000),facts:{...emptyFacts(),reviewed:true,talent:'STAR' as const,performance:'ME' as const,pipCase:true,pipDecision:'pending' as const}};
  const r=calculateRewards([pip,person(400000,{effects:ALL})],policy());
  expect(r.flags.filter(x=>x.severity==='block'&&x.code==='ELIG-02').map(x=>x.entryId)).toEqual([pip.id]);
 });
});

describe('8144aa3b words the business sees',()=>{
 it('maps IRER-01 to its plain-language keys and to the ELIG-02 rule row',()=>{
  expect(flagText({code:'IRER-01',message:REWARD_IR_ER_NOT_ELIGIBLE})).toEqual({key:'irErNotEligible'});
  expect(flagText({code:'IRER-01',message:REWARD_IR_ER_NOMINATION_REMOVED})).toEqual({key:'irErNominationRemoved'});
  expect(rewardRuleReference({code:'IRER-01',message:REWARD_IR_ER_NOT_ELIGIBLE})).toBe('ELIG-02');
  expect(REWARD_IR_ER_NOT_ELIGIBLE).toBe('Not eligible – IR / ER case');expect(REWARD_IR_ER_NOMINATION_REMOVED).toBe('Nomination removed – IR / ER case');
 });
 it('lists the eligibility rules in the agreed order with unique references',()=>{
  const eligibility=REWARD_RULE_CATEGORIES.find(c=>c.key==='eligibility')!;
  expect(eligibility.rows).toEqual([{key:'cases',ref:'ELIG-02',control:'rule'},{key:'notEligible',ref:'ELIG-03',control:'rule'},
   {key:'pipCases',ref:'ELIG-06',control:'hard'},{key:'bonusEligibility',ref:'ELIG-07',control:'rule'}]);
  const refs=REWARD_RULE_CATEGORIES.flatMap(c=>c.rows.map(r=>r.ref)).filter(ref=>ref.startsWith('ELIG'));
  expect(new Set(refs).size).toBe(refs.length);
  // ELIG-05 keeps meaning the off-cycle Year-end review row.
  expect(REWARD_RULE_CATEGORIES.find(c=>c.key==='offcycle')!.rows.find(r=>r.ref==='ELIG-05')?.key).toBe('ocYearEnd');
 });
});

describe('5932fc04 upload file and save schema',()=>{
 const header=[...REWARD_ER_CASE_TEMPLATE_HEADERS];
 it('ships a template whose header the parser accepts',()=>{
  const lines=rewardErCaseTemplateCsv().replace(/^﻿/,'').trim().split(/\r\n/).map(l=>l.split(','));
  expect(lines[0]).toEqual(header);
  expect(rewardErCaseUploadFromCells(lines).problem).toBeNull();
 });
 it('reads each row and keeps the line numbers',()=>{
  const parsed=rewardErCaseUploadFromCells([header,['E1','IR-1','15/10/2026','2026','Y','n','yes','Active','Fictional note'],[],['E2','IR-2','2026-02-30','2026','Y','Y','Y','closed','']],[1,2,3,5]);
  expect(parsed.problem).toBeNull();
  expect(parsed.rows).toEqual([
   {line:2,employeeCode:'E1',caseRef:'IR-1',recordedOn:'2026-10-15',rewardYear:'2026',promotion:true,bonus:false,increment:true,status:'active',note:'Fictional note'},
   {line:5,employeeCode:'E2',caseRef:'IR-2',recordedOn:null,rewardYear:'2026',promotion:true,bonus:true,increment:true,status:'closed',note:null}]);
 });
 it('refuses a file without the template header, an empty file and more than 2,000 rows',()=>{
  expect(rewardErCaseUploadFromCells([['Name','Ref']]).problem).toBe('header');
  expect(rewardErCaseUploadFromCells([header,['','']]).problem).toBe('empty');
  expect(rewardErCaseUploadFromCells([header,...Array.from({length:2001},(_,i)=>[`E${i}`,'IR','2026-01-01','2026','Y','Y','Y','',''])]).problem).toBe('tooMany');
 });
 it('needs an employee, an effect and, for a change, a reason',()=>{
  const base={id:null,revision:0,employmentId:'00000000-0000-4000-8000-0000000000e1',rewardYear:2026,caseRef:'IR-1',recordedOn:'2026-10-15',promotion:true,bonus:true,increment:true,note:'',reason:''};
  expect(rewardErCaseSaveSchema.safeParse(base).success).toBe(true);
  expect(rewardErCaseSaveSchema.safeParse({...base,promotion:false,bonus:false,increment:false}).success).toBe(false);
  expect(rewardErCaseSaveSchema.safeParse({...base,employmentId:null}).success).toBe(false);
  expect(rewardErCaseSaveSchema.safeParse({...base,id:'00000000-0000-4000-8000-0000000000c1',revision:1}).success).toBe(false);
  expect(rewardErCaseSaveSchema.safeParse({...base,id:'00000000-0000-4000-8000-0000000000c1',revision:1,reason:'Fictional reason for the change'}).success).toBe(true);
 });
});
