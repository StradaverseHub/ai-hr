/** Boards ce856fee, efe64e48 and f156ce40 (Reward Desk v42 stage 2, limits, Rules and Access): the pure parts.
 *  - Budgets & limits: the successor grade is a versioned key whose baseline (JG 16) reproduces today's outputs, versions
 *    saved before it existed still parse, and the page's keys are configurable limits.
 *  - Exemptions: the owner's exemption turns ONLY the pool and bonus-cap blocking flags into notes; every other check is
 *    unchanged, an explicit "not exempt" overrides an earlier review-level exemption, and a final pool still blocks.
 *  - Approval Matrix: the cells are derived from the enforced routes and match v42 where AIHR's route matches it.
 *  - Rules and Access: v42's 34 rules and the grouped grid cover their rows once; every message exists in six locales. */
import {describe,expect,it} from 'vitest';
import {calculateRewards} from '../packs/rewards/engine';
import {defaultPolicy,emptyFacts,emptyRecommendation,type RewardEntry} from '../packs/rewards/model';
import {
 baselineRewardLimitValues,baselineRewardLimits,rewardBudgetsLimitsKeys,rewardConfigurableLimitKeys,rewardLimitValuesSchema,versionRewardLimits,type RewardLimitValues,
} from '../packs/rewards/limit-controls-model';
import {offcycleRoute} from '../packs/rewards/offcycle';
import {REWARD_ANNUAL_ROUTE,rewardApprovalMatrix} from '../packs/rewards/approval-matrix-model';
import {permissionRows,rewardCellLock,rewardDefaultLevel,rewardLevelOptions} from '../packs/rewards/access-policy-model';
import {REWARD_RULE_CATEGORIES,rewardRulesValues} from '../app/rewards/rules/rules-model';
import {V42_GROUPS,V42_ROLE_ORDER,v42GroupedRows,v42RowKey} from '../app/admin/rewards/access/v42-grid';
import en from '../messages/en.json';import ms from '../messages/ms.json';import zh from '../messages/zh.json';import ta from '../messages/ta.json';import th from '../messages/th.json';import viCopy from '../messages/vi.json';

const policy=()=>({...defaultPolicy(2026),patActual:100,patTarget:100,ranges:{'12':[300000,500000,700000] as [number,number,number],'13':[300000,600000,900000] as [number,number,number],H:[100000,200000,300000] as [number,number,number]}});
const entry=(id:string,grade='12'):RewardEntry=>({id,source:{employmentId:id,personId:`person-${id}`,compensationId:`comp-${id}`,gradeId:null,employeeCode:id,name:id,grade,basicCents:500000,currency:'MYR',payMode:'monthly',
 hiredOn:'2020-01-01',confirmedOn:'2020-04-01',notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null},
 facts:{...emptyFacts(),reviewed:true,talent:'SCORE',performance:'ME'},recommendation:emptyRecommendation()} as RewardEntry);
const stored=(values:RewardLimitValues)=>Object.fromEntries(rewardConfigurableLimitKeys.map(key=>[key,values[key]]));

describe('Budgets & limits values',()=>{
 it('adds the successor grade at JG 16 and reads it from versions saved before it existed',()=>{
  expect(baselineRewardLimitValues()['promotion.successorFrom']).toEqual({value:16,type:'block'});
  const {['promotion.successorFrom']:_drop,...older}=stored(baselineRewardLimitValues());
  expect(rewardLimitValuesSchema.safeParse(older).success).toBe(true);
  const limits=versionRewardLimits({id:'v',revision:1,year:2026,values:older});
  expect(limits.values['promotion.successorFrom'].value).toBe(16);
  // Any other missing key is still refused.
  const {['bonus.poolCap']:_cap,...missing}=stored(baselineRewardLimitValues());
  expect(rewardLimitValuesSchema.safeParse(missing).success).toBe(false);
  expect(rewardLimitValuesSchema.safeParse({...stored(baselineRewardLimitValues()),'promotion.successorFrom':{value:30,type:'block'}}).success).toBe(false);
  expect(rewardLimitValuesSchema.safeParse({...stored(baselineRewardLimitValues()),'promotion.successorFrom':{value:16,type:'warning'}}).success).toBe(false);
 });
 it('shows v42 values only: every one is a configurable limit with v42 defaults',()=>{
  for(const key of rewardBudgetsLimitsKeys)expect(rewardConfigurableLimitKeys).toContain(key);
  const v=baselineRewardLimitValues();
  expect(rewardBudgetsLimitsKeys.map(k=>v[k].value)).toEqual([500,100,100,500,100,100,10000,8000,1000,16,1000,3000,9000]);
 });
 it('keeps baseline amounts and flags unchanged by the new key',()=>{
  const p=policy(),rows=[entry('a'),entry('b')];rows[1].recommendation.meritBp=1200;
  const legacy=calculateRewards(rows,p),versioned=calculateRewards(rows,p,{limits:versionRewardLimits({id:'v',revision:1,year:2026,values:stored(baselineRewardLimitValues())})});
  expect(versioned.rows.map(r=>r.newBasicCents)).toEqual(legacy.rows.map(r=>r.newBasicCents));
  expect(versioned.flags.filter(f=>f.code!=='BUD-03'&&f.code!=='PRO-01').map(f=>[f.code,f.severity])).toEqual(legacy.flags.map(f=>[f.code,f.severity]));
 });
});

describe('a budget-limit exemption from its owner',()=>{
 // Over every standard pool (a 20% merit on one person against a 5% pool) and over the bonus pool (multiplier 3.0).
 const overspend=()=>{const rows=[entry('a'),entry('b'),entry('c')];rows[0].recommendation.meritBp=2000;rows[0].recommendation.promotionGrade=null;return rows;};
 const p={...policy(),multiplierBp:30000};
 const codes=(flags:{code:string;severity:string}[])=>flags.map(f=>`${f.code}:${f.severity}`).sort();
 it('turns only the pool and bonus-cap blocks into notes',()=>{
  const plain=calculateRewards(overspend(),p,{limits:baselineRewardLimits(p)});
  expect(plain.flags).toContainEqual(expect.objectContaining({code:'POOL-03',severity:'block'}));
  expect(plain.flags).toContainEqual(expect.objectContaining({code:'BUD-01',severity:'block'}));
  const exempt=calculateRewards(overspend(),p,{limits:{...baselineRewardLimits(p),budgetExemption:true}});
  expect(exempt.flags.some(f=>f.code==='POOL-03'||f.code==='BUD-01')).toBe(false);
  expect(exempt.flags.filter(f=>f.code==='CFG-01').every(f=>f.severity==='review')).toBe(true);
  expect(exempt.flags.filter(f=>f.code==='CFG-01').length).toBe(plain.flags.filter(f=>f.code==='POOL-03'||f.code==='BUD-01').length);
  // Every other flag, amount and budget is identical.
  const others=(flags:{code:string;severity:string}[])=>codes(flags.filter(f=>!['POOL-03','BUD-01','CFG-01'].includes(f.code)));
  expect(others(exempt.flags)).toEqual(others(plain.flags));
  expect(others(exempt.flags)).toContain('INC-01:warning');
  expect(exempt.rows.map(r=>[r.newBasicCents,r.bonusCents])).toEqual(plain.rows.map(r=>[r.newBasicCents,r.bonusCents]));
  expect(exempt.budgets).toEqual(plain.budgets);
 });
 it('lets the owner say "not exempt" over an earlier review-level exemption, and falls back to it when the owner has no row',()=>{
  const legacy={...p,exemptReason:'Fictional earlier exemption on the review'};
  expect(calculateRewards(overspend(),legacy,{limits:{...baselineRewardLimits(p),budgetExemption:null}}).flags.some(f=>f.code==='CFG-01')).toBe(true);
  const removed=calculateRewards(overspend(),legacy,{limits:{...baselineRewardLimits(p),budgetExemption:false}});
  expect(removed.flags).toContainEqual(expect.objectContaining({code:'POOL-03',severity:'block'}));
  expect(removed.flags.some(f=>f.code==='CFG-01')).toBe(false);
 });
 it('still blocks a final bonus pool',()=>{
  const final=calculateRewards(overspend(),p,{poolStatus:'final',limits:{...baselineRewardLimits(p),budgetExemption:true}});
  expect(final.flags).toContainEqual(expect.objectContaining({code:'CFG-01',severity:'block'}));
 });
});

const ALL={annual:{ctro:true,ec:true},offcycle:{ctro:true,ec:true}};
describe('the Approval Matrix',()=>{
 const rows=rewardApprovalMatrix(ALL),cell=(cycle:string,key:string)=>rows.find(r=>r.cycle===cycle&&r.key===key)!.cells;
 it('derives each cycle from the enforced routes, in v42 order',()=>{
  expect(rows.map(r=>`${r.cycle}:${r.key}`)).toEqual(['yearEnd:pack','yearEnd:buReports','yearEnd:ecReports','midYear:set','midYear:buReports','adhoc:increment','adhoc:promotion','adhoc:buReports','adhoc:exception']);
  expect(cell('yearEnd','pack')).toEqual({bu:['R','S'],bg:['A'],gr:['X'],ctro:['A','O'],ec:['F','O']});
  expect(cell('yearEnd','buReports')).toEqual({bu:[],bg:['R'],gr:['X'],ctro:['A','O'],ec:['F','O']});
  expect(cell('yearEnd','ecReports')).toEqual({bu:[],bg:[],gr:[],ctro:[],ec:['N']});
  expect(cell('midYear','set')).toEqual({bu:['R','S'],bg:['A'],gr:['F'],ctro:['O'],ec:['O']});
  expect(cell('midYear','buReports')).toEqual({bu:[],bg:['R'],gr:['F'],ctro:['O'],ec:['O']});
  expect(cell('adhoc','increment')).toEqual({bu:['R','S'],bg:['A'],gr:['X'],ctro:['T','U'],ec:['E','O']});
  expect(cell('adhoc','promotion')).toEqual(cell('adhoc','increment'));
  expect(cell('adhoc','buReports')).toEqual({bu:[],bg:['R','S'],gr:['X'],ctro:['T','U'],ec:['E','O']});
  // AIHR's budget exception starts with the BU CEO (offcycleRoute) and always ends with the Executive Chairman.
  expect(cell('adhoc','exception')).toEqual({bu:[],bg:['R','S'],gr:['X'],ctro:['A'],ec:['Z','O']});
 });
 it('shows "Can override" only while the grid\'s override rows are on, and matches the routes the services use',()=>{
  const narrowed=rewardApprovalMatrix({annual:{ctro:false,ec:true},offcycle:{ctro:false,ec:false}});
  expect(narrowed.find(r=>r.key==='pack')!.cells.ctro).toEqual(['A']);expect(narrowed.find(r=>r.key==='pack')!.cells.ec).toEqual(['F','O']);
  expect(narrowed.find(r=>r.key==='set')!.cells.ctro).toEqual([]);expect(narrowed.find(r=>r.key==='increment')!.cells.ec).toEqual(['E']);
  expect(offcycleRoute('adhoc',{exceptionReason:'',bgOrigin:false},[{...entry('x','23')}])).toEqual(REWARD_ANNUAL_ROUTE);
 });
});

const copies={en,ms,zh,ta,th,vi:viCopy} as Record<string,Record<string,unknown>>;
const at=(messages:Record<string,unknown>,path:string)=>path.split('.').reduce<unknown>((node,key)=>(node as Record<string,unknown>|undefined)?.[key],messages);
describe('f156ce40 grid rows (8000)',()=>{
 it('gives each new row v42\'s level per role, with only narrower options',()=>{
  const roles=['bu','bg','gr','ctro','ec','pbp','payroll','proxy_bg','hr_admin'] as const;
  const row=(capability:Parameters<typeof rewardDefaultLevel>[1])=>Object.fromEntries(roles.map(r=>[r,rewardDefaultLevel(r,capability)]));
  expect(row('offcycle.view')).toEqual({bu:'full',bg:'full',gr:'full',ctro:'view',ec:'view',pbp:'view',payroll:'none',proxy_bg:'full',hr_admin:'none'});
  expect(row('budget.view')).toEqual({bu:'none',bg:'none',gr:'full',ctro:'full',ec:'full',pbp:'view',payroll:'none',proxy_bg:'none',hr_admin:'none'});
  expect(row('activity.view')).toEqual({bu:'none',bg:'none',gr:'view',ctro:'view',ec:'view',pbp:'view',payroll:'view',proxy_bg:'none',hr_admin:'none'});
  // Board 44c00a5d (8070): Group Rewards, CTRO and HR Admin always hold Full on the configuration and data rows.
  for(const c of ['datacentre.view','readiness.manage','eligibility.manage','approvalmatrix.view'] as const)expect(row(c)).toEqual({bu:'none',bg:'none',gr:'full',ctro:'full',ec:'none',pbp:'none',payroll:'none',proxy_bg:'none',hr_admin:'full'});
  for(const c of ['override.annual','override.midyear'] as const)expect(row(c)).toEqual({bu:'none',bg:'none',gr:'none',ctro:'full',ec:'full',pbp:'none',payroll:'none',proxy_bg:'none',hr_admin:'none'});
  expect(rewardLevelOptions('ctro','budget.view')).toEqual(['full','view','none']);expect(rewardLevelOptions('pbp','budget.view')).toEqual(['view','none']);
  expect(rewardLevelOptions('bu','offcycle.view')).toEqual(['full','view','none']);expect(rewardLevelOptions('gr','readiness.manage')).toEqual(['full']);expect(rewardCellLock('gr','readiness.manage')).toBe('alwaysFull');
  expect(rewardLevelOptions('ec','override.midyear')).toEqual(['full','none']);expect(rewardCellLock('bu','override.annual')).toBe('notApplicable');
  expect(rewardCellLock('payroll','activity.view')).toBeNull();
 });
});

describe('Rules and Access layout',()=>{
 it('lists v42\'s 34 rules, the two 8144aa3b eligibility rows and 189d139a\'s POOL-11 once each, with words in every locale',()=>{
  const keys=REWARD_RULE_CATEGORIES.flatMap(c=>c.rows.map(r=>r.key));
  expect(keys).toHaveLength(37);expect(new Set(keys).size).toBe(37);
  for(const [locale,messages] of Object.entries(copies)){
   for(const c of REWARD_RULE_CATEGORIES){expect(typeof at(messages,`rewardDeskRules.categories.${c.key}.title`),`${locale} ${c.key}`).toBe('string');
    for(const r of c.rows)for(const part of ['title','what','limit'])expect(typeof at(messages,`rewardDeskRules.rows.${r.key}.${part}`),`${locale} ${r.key}.${part}`).toBe('string');}
   for(const row of rewardApprovalMatrix(ALL))for(const part of ['label','note'])expect(typeof at(messages,`rewardDeskApprovalMatrix.rows.${row.cycle}.${row.key}.${part}`),`${locale} ${row.key}`).toBe('string');
   for(const id of v42GroupedRows())expect(typeof at(messages,`rewardDeskAccess.rows.${v42RowKey(id)}`),`${locale} ${id}`).toBe('string');
   for(const role of V42_ROLE_ORDER){expect(typeof at(messages,`rewardDeskAccess.roles.${role}`)).toBe('string');expect(typeof at(messages,`rewardDeskAccess.routeSteps.${role}`)).toBe('string');}
  }
 });
 it('fills the rule texts with the cycle\'s own values',()=>{
  const values=baselineRewardLimitValues();values['pool.standard.merit']={value:550,type:'block'};values['catchUp.crFloor']={value:8500,type:'note'};
  const v=rewardRulesValues(values,2026,{joinedBefore:'1 Oct',confirmedBy:'31 Dec',blockedFrom:'1 Oct',blockedTo:'31 Jan'},(n,d)=>d===undefined?String(Math.round(n*100)/100):n.toFixed(d));
  expect(v).toMatchObject({merit:'5.5',pool:'7.5',crFloor:'0.85',successor:'16',without:'10',with:'30',cap:'100',floor:'80',months:'2.0',year:'2026',nextYear:'2027',firstYear:'2024',ecGrade:'22'});
 });
 it('places every Role permissions row in exactly one v42 group',()=>{
  const grouped=V42_GROUPS.flatMap(g=>g.rows as readonly string[]);
  expect(new Set(grouped).size).toBe(grouped.length);
  expect([...grouped].sort()).toEqual(permissionRows.map(r=>r.id).sort());
 });
});
