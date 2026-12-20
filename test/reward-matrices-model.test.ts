/** Board 5cbc73b6 — Matrices validation, the salary-range resolution order, branch-factor pricing by the bonus
 *  structure flag (never the company name), the PPCH-01 / DM blocking codes, and parity with Reward Desk v42 for merit
 *  by matrix, bonus months and branch factors. Expected figures are worked out here with v42's own formulas
 *  (calcUnit: Math.round(basic × merit% / 100) and Math.floor(basic × months × proration × factor)) on v42 SEED values
 *  (MMX0, BMX0, PPF0), independently of the engine. Board e19d105a — the Data check vocabulary. */
import {describe,expect,it} from 'vitest';
import {calculateRewards,rewardBonusStructure} from '../packs/rewards/engine';
import {defaultPolicy,emptyFacts,emptyRecommendation,rewardCaseUndecided,type RewardEntry} from '../packs/rewards/model';
import {DEFAULT_BRANCH_FACTORS,DEFAULT_MERIT_MATRIX,MATRIX_GRADES,RewardMatrixError,bonusMonthsIssues,branchFactorIssues,defaultBonusMonths,resolveRewardSalaryRange,
 resolvedRewardRanges,salaryStructureIssues,validateMeritMatrix,validateSalaryOverride} from '../packs/rewards/matrices-model';
import {validateRewardLibrary} from '../packs/rewards/setup-model';
import {rewardCaseStrip,rewardDataBlockerHref,rewardDataCheckD07,rewardIncrementState} from '../packs/rewards/data-check-model';
import {rewardReadinessChecks} from '../packs/rewards/readiness-model';

const v42 = {
 MMX0:{SSTAR:[10,8,8],STAR:[8,6,6],SCORE:[6,4.5,3],IMPRO:[0,0,0],PIP:[0,0,0]} as Record<string,number[]>,
 BMX0:(g:string)=>g==='H'?[0,.5,1,1.5,2]:['12','13','14','15'].includes(g)?[0,.5,1.5,2.25,3]:['16','17','18','19'].includes(g)?[0,.5,2.5,3.5,4.5]:['20','21'].includes(g)?[0,.5,3,4,5]:[0,.5,4,5,6],
 PPF0:{'Sales':[0,.3,.5,.65,.8],'Non-sales':[.25,.4,.5,.6,.7],'Non-exec':[.4,.55,.9,.6,.75]} as Record<string,number[]>,
 PERF:['UA','BE','ME','AE','OU'],
};
const range=(min:number,mid:number,max:number):[number,number,number]=>[min*100,mid*100,max*100];
const policy=()=>({...defaultPolicy(2026),patActual:100,patTarget:100,multiplierBp:10000,
 bonusMatrix:Object.fromEntries([...MATRIX_GRADES,'23'].map(g=>[g,defaultBonusMonths(g==='23'?'22':g)])),
 ranges:{'13':range(3440,4300,5380),'14':range(4080,5100,6380),'15':range(4800,6000,7500)}});
const person=(id:string,grade:string,basic:number,talent:'SSTAR'|'STAR'|'SCORE'|'IMPRO'|'PIP',performance:'UA'|'BE'|'ME'|'AE'|'OU',extra:Partial<RewardEntry['facts']>={}):RewardEntry=>({id,
 source:{employmentId:id,personId:`p-${id}`,compensationId:`c-${id}`,gradeId:null,employeeCode:id,name:id,grade,basicCents:basic*100,currency:'MYR',payMode:'monthly',hiredOn:'2018-02-01',confirmedOn:'2018-05-01',
  notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null},
 facts:{...emptyFacts(),reviewed:true,talent,performance,...extra},recommendation:emptyRecommendation()});

describe('5cbc73b6 validation in the library service',()=>{
 it('accepts the v42 merit matrix and refuses missing rows, negatives, more than 100 % and more than one decimal (e87723c4)',()=>{
  expect(validateMeritMatrix(DEFAULT_MERIT_MATRIX)).toEqual(DEFAULT_MERIT_MATRIX);
  expect(Object.fromEntries(Object.entries(DEFAULT_MERIT_MATRIX).map(([k,v])=>[k,v.map(x=>x/100)]))).toEqual(v42.MMX0);
  const {PIP:_p,...missing}=DEFAULT_MERIT_MATRIX;
  for(const bad of [missing,{...DEFAULT_MERIT_MATRIX,STAR:[-1,0,0]},{...DEFAULT_MERIT_MATRIX,STAR:[10001,0,0]},{...DEFAULT_MERIT_MATRIX,STAR:[450.5,0,0]},{...DEFAULT_MERIT_MATRIX,STAR:[455,0,0]}])
   expect(()=>validateMeritMatrix(bad)).toThrow(RewardMatrixError);
 });
 it('bonus months: UA is 0, months rise UA to OU, two decimals, every grade JG H to 22',()=>{
  const rows=Object.fromEntries(MATRIX_GRADES.map(g=>[g,defaultBonusMonths(g)]));
  expect(bonusMonthsIssues(rows)).toEqual([]);
  expect(Object.fromEntries(MATRIX_GRADES.map(g=>[g,rows[g].map(x=>x/10000)]))).toEqual(Object.fromEntries(MATRIX_GRADES.map(g=>[g,v42.BMX0(g)])));
  expect(bonusMonthsIssues({...rows,'14':[100,5000,15000,22500,30000]})).toEqual(['14:ua']);
  expect(bonusMonthsIssues({...rows,'14':[0,5000,15000,12500,30000]})).toEqual(['14:order']);
  expect(bonusMonthsIssues({...rows,'14':[0,5050,15000,22500,30000]})).toEqual(['14:missing']);
  const {'22':_g,...short}=rows;expect(bonusMonthsIssues(short)).toEqual(['22:missing']);
 });
 it('branch factors: three segments, five factors, 0 to 10, two decimals; v42 PPF0 carries a factor at branch UA',()=>{
  expect(branchFactorIssues(DEFAULT_BRANCH_FACTORS)).toEqual([]);
  expect(Object.fromEntries(Object.entries(DEFAULT_BRANCH_FACTORS).map(([k,v])=>[k,v.map(x=>x/10000)]))).toEqual(v42.PPF0);
  expect(branchFactorIssues({...DEFAULT_BRANCH_FACTORS,Sales:[0,3000,5050,6500,8000]})).toEqual(['Sales:invalid']);
  const {'Non-exec':_n,...two}=DEFAULT_BRANCH_FACTORS;expect(branchFactorIssues(two)).toEqual(['Non-exec:invalid']);
  // The bonus library now accepts a non-zero UA factor (v42), and still refuses UA months above zero.
  const grades=['H','12','13','14','15','16','17','18','19','20','21','22','23'].map((grade,i)=>({gradeId:`00000000-0000-4000-8000-0000000000${String(i).padStart(2,'0')}`,grade,months:defaultBonusMonths(grade==='23'?'22':grade)}));
  expect(validateRewardLibrary({kind:'bonus',type:'branch',rows:grades,segments:Object.entries(DEFAULT_BRANCH_FACTORS).map(([name,factors])=>({name,factors}))}).kind).toBe('bonus');
  expect(()=>validateRewardLibrary({kind:'bonus',type:'standard',segments:[],rows:grades.map(r=>r.grade==='13'?{...r,months:[100,5000,15000,22500,30000]}:r)})).toThrow(/UA must be zero/);
 });
 it('salary structure: min < mid < max, midpoints rising by grade, and an override sets only its own grades',()=>{
  const ok={minimumCents:300000,midpointCents:400000,maximumCents:500000};
  expect(salaryStructureIssues({'12':ok,'13':{minimumCents:350000,midpointCents:450000,maximumCents:560000}})).toEqual([]);
  expect(salaryStructureIssues({'12':{...ok,midpointCents:300000}})).toEqual(['12:order']);
  expect(salaryStructureIssues({'12':ok,'13':{minimumCents:350000,midpointCents:390000,maximumCents:560000}})).toEqual(['13:midpoint']);
  expect(validateSalaryOverride({rows:{'14':ok}}).rows['14']).toEqual(ok);
  for(const bad of [{rows:{}},{rows:{'23':ok}},{rows:{'14':{...ok,maximumCents:400000}}},{rows:{'14':{minimumCents:300000,midpointCents:400000}}}])expect(()=>validateSalaryOverride(bad)).toThrow(RewardMatrixError);
 });
});

describe('5cbc73b6 salary range resolution: company, else business unit, else group',()=>{
 const group={'14':{minimumCents:400000,midpointCents:500000,maximumCents:600000},'15':{minimumCents:480000,midpointCents:600000,maximumCents:750000}};
 const businessUnit={rows:{'14':{minimumCents:390000,midpointCents:490000,maximumCents:610000}}};
 const company={rows:{'15':{minimumCents:470000,midpointCents:585000,maximumCents:730000}}};
 it('takes the company range first, then the business unit, then the group (v42 rgOf)',()=>{
  expect(resolveRewardSalaryRange('15',{company,businessUnit,group})).toEqual({range:company.rows['15'],source:'company'});
  expect(resolveRewardSalaryRange('14',{company,businessUnit,group})).toEqual({range:businessUnit.rows['14'],source:'businessUnit'});
  expect(resolveRewardSalaryRange('14',{group})).toEqual({range:group['14'],source:'group'});
  expect(resolveRewardSalaryRange('16',{company,businessUnit,group})).toBeNull();
  expect(resolvedRewardRanges({company,businessUnit,group})).toEqual({'14':[390000,490000,610000],'15':[470000,585000,730000]});
 });
});

describe('5cbc73b6 parity with Reward Desk v42 (same inputs, same figures)',()=>{
 it('merit by matrix and bonus months match v42 calcUnit',()=>{
  // v42 SEED people (E6004 Grace Whitlock JG 15 STAR AE 5900; a JG 14 SCORE ME 5100; a JG 13 SSTAR OU below the minimum).
  const rows=[person('grace','15',5900,'STAR','AE'),person('score','14',5100,'SCORE','ME'),person('below','13',3300,'SSTAR','OU')];
  const r=calculateRewards(rows,policy());
  const pos=(basic:number,[min,,max]:number[])=>basic*100<min?0:basic*100>max?2:1;
  for(const [i,[basic,grade,talent,perf]] of ([[5900,'15','STAR','AE'],[5100,'14','SCORE','ME'],[3300,'13','SSTAR','OU']] as const).entries()){
   const merit=v42.MMX0[talent][pos(basic,policy().ranges[grade])];
   expect(r.rows[i].meritCents,`${talent} merit`).toBe(Math.round(basic*merit/100)*100);
   expect(r.rows[i].standardBonusCents,`${grade} ${perf} bonus`).toBe(Math.floor(basic*v42.BMX0(grade)[v42.PERF.indexOf(perf)]*1)*100);
  }
 });
 it('branch factors price by segment × branch rating, UA included, as v42 (PPF0)',()=>{
  const p={...policy(),bonusStructure:'branch' as const,branchFactors:DEFAULT_BRANCH_FACTORS,branchRatings:{'Kuching Branch':'AE' as const,'Miri Branch':'ME' as const,'Sibu Branch':'UA' as const}};
  const cases=[['Sales','Kuching Branch'],['Non-sales','Miri Branch'],['Non-exec','Sibu Branch'],['Non-sales','Sibu Branch']] as const;
  const rows=cases.map(([segment,branch],i)=>person(`b${i}`,'13',3550,'SCORE','ME',{segment,branch}));
  const r=calculateRewards(rows,p);
  cases.forEach(([segment,branch],i)=>{
   const factor=v42.PPF0[segment][v42.PERF.indexOf(p.branchRatings[branch])];
   expect(r.rows[i].bonusCents,`${segment} ${branch}`).toBe(Math.floor(3550*1.5*factor)*100);
   expect(r.rows[i].bonusMultiplierBp).toBe(Math.round(factor*10000));
  });
  expect(r.flags.filter(f=>f.code==='PPCH-01')).toEqual([]);
 });
 it('reads branch factors by the bonus structure flag, not the company name, and keeps PPCH-01',()=>{
  const named={...policy(),branchFactors:DEFAULT_BRANCH_FACTORS,branchRatings:{'Kuching Branch':'AE' as const}};
  const ppchByName=[person('n','13',3550,'SCORE','ME',{segment:'Sales',branch:'Kuching Branch'})];
  // A standard structure prices with the company multiplier whatever the company is called.
  expect(calculateRewards(ppchByName,named).rows[0].bonusMultiplierBp).toBe(10000);
  // The company flag (Organisation & route, through the accessor) switches the same review to branch factors.
  expect(rewardBonusStructure(named,'branch')).toBe('branch');expect(rewardBonusStructure(named,null)).toBe('standard');
  expect(calculateRewards(ppchByName,named,{bonusStructure:'branch'}).rows[0].bonusMultiplierBp).toBe(6500);
  // No segment, or a branch without a rating, blocks submission (PPCH-01).
  const blocked=calculateRewards([person('x','13',3550,'SCORE','ME',{segment:'',branch:'Kuching Branch'}),person('y','13',3550,'SCORE','ME',{segment:'Sales',branch:'Miri Branch'})],named,{bonusStructure:'branch'});
  expect(blocked.flags.filter(f=>f.code==='PPCH-01').map(f=>[f.severity,f.entryId])).toEqual([['block','x'],['block','y']]);
  // DATA-03 / DATA-04 (the DM checks) still block a grade without a range or a bonus row.
  const noRange=calculateRewards([person('z','16',7200,'SCORE','ME')],{...named,bonusMatrix:{}});
  expect(noRange.flags.filter(f=>['DATA-03','DATA-04'].includes(f.code)).map(f=>f.code).sort()).toEqual(['DATA-03','DATA-04']);
 });
});

describe('e19d105a / 112d05a0 Data check vocabulary',()=>{
 it('derives the increment pill, the decision strip, where blockers are fixed and readiness D07',()=>{
  const row=(reason:string|null,c:Partial<{er:boolean;pip:boolean;erDecision:string;pipDecision:string}>={})=>({incrementReason:reason as never,case:{er:false,pip:false,erDecision:'pending',pipDecision:'pending',reason:null,decidedAt:null,decidedByName:null,agreedWith:null,...c} as never});
  expect(rewardIncrementState(row(null))).toBe('eligible');
  expect(rewardIncrementState(row('pipCase',{pip:true}))).toBe('decide');
  expect(rewardIncrementState(row('pipCase',{pip:true,pipDecision:'confirm'}))).toBe('nil');
  expect(rewardIncrementState(row('joined'))).toBe('out');
  expect(rewardCaseStrip({total:3,decided:1,due:'2026-12-10'},'2026-12-07')).toMatchObject({open:2,daysLeft:3,overdue:false});
  expect(rewardCaseStrip({total:3,decided:1,due:'2026-12-10'},'2026-12-11')).toMatchObject({open:2,daysLeft:-1,overdue:true});
  expect(rewardCaseStrip({total:3,decided:3,due:'2026-12-10'},'2026-12-11').overdue).toBe(false);
  expect(rewardDataBlockerHref('costCentre','e1')).toBe('/admin/personnel/e1');
  expect(rewardDataBlockerHref('branchCode','e1')).toBe('/admin/settings/system-labels');
  expect(rewardDataBlockerHref('case','e1')).toBeNull();
  expect(rewardDataCheckD07({blockers:0,certified:true})).toEqual({blockers:0,certified:true,done:true});
  const checks=(facts:object)=>rewardReadinessChecks(facts as never,2026).D07;
  expect(checks({d07:0,d07Blockers:2,d07Certified:false})).toEqual({status:'issue',count:2,messages:[{key:'D07.blockers',values:{count:2}}]});
  expect(checks({d07:0,d07Blockers:0,d07Certified:false})).toEqual({status:'issue',count:1,messages:[{key:'D07.uncertified'}]});
  expect(checks({d07:5,d07Blockers:0,d07Certified:true})).toEqual({status:'ok',count:0,messages:[{key:'D07.certified'}]});
  expect(checks({d07:1}).status).toBe('issue');
 });
 it('treats a PIP or ER case without an outcome or a 10-character reason as undecided',()=>{
  const f=emptyFacts();
  expect(rewardCaseUndecided(f)).toBe(false);
  expect(rewardCaseUndecided({...f,pipCase:true})).toBe(true);
  expect(rewardCaseUndecided({...f,pipCase:true,pipDecision:'confirm',caseReason:'too short'})).toBe(true);
  expect(rewardCaseUndecided({...f,pipCase:true,pipDecision:'confirm',caseReason:'Agreed with the PBP after review'})).toBe(false);
  expect(rewardCaseUndecided({...f,erCase:true,erDecision:'out',caseReason:'Agreed with the PBP after review'})).toBe(false);
 });
});
