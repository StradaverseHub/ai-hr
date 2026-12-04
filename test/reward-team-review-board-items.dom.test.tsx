// @vitest-environment jsdom
/** Rewards › Team Review board items, rendered from a fictional review projection through the real page (as
 * test/rewards-desk-step2.dom.test.tsx does). 4f76a39f: "Range missing" with no increase input, history years from the
 * review's own reward year with "This review" last (moving forward with the year), the header's reward year, Reset only
 * on a changed value, the person card's history years, and lump-sum wording that names the company. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cleanup,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider,createTranslator} from 'next-intl';
import en from '../messages/en.json';
import {defaultPolicy} from '../packs/rewards/model';
const ports=vi.hoisted(()=>({read:vi.fn(),history:vi.fn(),replace:vi.fn(),save:vi.fn(),people:vi.fn(async()=>({}) as Record<string,unknown>),redirect:vi.fn((href:string)=>{throw new Error(href);})}));
vi.mock('next/link',()=>({default:({children,scroll:_s,replace:_r,prefetch:_p,...props}:any)=><a {...props}>{children}</a>}));
vi.mock('next/navigation',()=>({redirect:ports.redirect,notFound:()=>{throw new Error('not-found');},useRouter:()=>({replace:ports.replace,refresh:vi.fn(),push:vi.fn()}),usePathname:()=>'/rewards/unit',useSearchParams:()=>new URLSearchParams()}));
vi.mock('next-intl/server',()=>({getLocale:async()=>'en',getTranslations:async(namespace:string)=>createTranslator({locale:'en',messages:en,namespace:namespace as 'rewards'})}));
vi.mock('../lib/scope',()=>({scopedSession:async()=>({s:{tenantId:'t',userId:'actor'},scopeIds:['company']}),getScopeIds:async(ids:string[])=>ids}));
vi.mock('../lib/authz',()=>({requireModule:vi.fn()}));
vi.mock('../packs/rewards/service',async()=>({getRewardUnit:ports.read,getRewardPreparationStatus:async()=>({required:false,released:true,setupVisible:false,isGr:false,preparation:null}),rewardPayrollChoices:async()=>[],rewardPersonHistory:ports.history,rewardSetupChoices:async()=>({companies:[]})}));
vi.mock('../packs/rewards/access-policy',()=>({rewardVisibleCompanies:async()=>[{id:'company',wholeGroup:false}]}));
vi.mock('../packs/rewards/team-review',async()=>({...await vi.importActual<typeof import('../packs/rewards/team-review-model')>('../packs/rewards/team-review-model'),rewardTeamPeople:ports.people,rewardTeamTabs:async()=>[]}));
vi.mock('../app/rewards/actions',()=>({entryAction:vi.fn(),importOnehrAction:vi.fn(),decideAction:vi.fn(),importFactsAction:vi.fn(),offcycleAction:vi.fn(),postAction:vi.fn(),saveRewardCell:ports.save,lumpAction:vi.fn(),previewRewardLumpAction:vi.fn(()=>new Promise(()=>{}))}));
vi.mock('../app/rewards/[unitId]/team/team-actions',()=>({decideTeamAction:vi.fn(),saveTeamCell:vi.fn(),searchSuccessorsAction:vi.fn(async()=>({ok:true,people:[]}))}));
vi.mock('../components/shell-approval-facts',()=>({useShellApprovalFacts:()=>null}));
vi.mock('../components/ui/toast-trigger',()=>({useActionFeedbackToast:()=>()=>undefined}));
vi.mock('../app/rewards/[unitId]/unit-multiplier',()=>({UnitMultiplier:()=> <div>Existing multiplier owner</div>}));
vi.mock('../app/rewards/[unitId]/pay-window',()=>({PayWindowTag:()=>null,PayWindowExcluded:()=>null}));
vi.mock('../app/rewards/[unitId]/source-refresh',()=>({SourceRefresh:()=>null}));
import RewardUnitPage from '../app/rewards/[unitId]/page';
const t=en.rewardTeamReview;
const budget={excludedCount:0,excludedPayrollCents:0,payrollCents:0,pools:[0,0,0],used:[0,0,0],bonusPayrollCents:0,bonusPoolCents:0,bonusUsedCents:0,standardBonusCents:0,increasesCents:0,reductionsCents:0,lumpCents:0,lumpCount:0,balanceCents:0};
const recommendation={meritBp:null,promotionGrade:null,promotionBp:null,specialBp:null,multiplierBp:null,bonusCents:null,lumpCents:null,reason:'',currentRoleSummary:'',proposedRoleSummary:''};
const row=(id:string,name:string,over:Record<string,unknown>={})=>({id,plan:'standard',source:{name,employeeCode:`E-${id}`,grade:'14',basicCents:500000,leftOn:null},facts:{reviewed:true,talent:'STAR',performance:'ME',seniorPlan:false},recommendation,meritBp:500,promotionBp:0,specialBp:250,meritCents:25000,promotionCents:0,specialCents:12500,newBasicCents:537500,bonusBasicCents:500000,bonusMultiplierBp:15000,bonusMonthsBp:22500,bonusCents:1200000,paidBonusMonthsBp:24000,suggestedMeritBp:500,suggestedPromotionBp:1000,suggestedSpecialBp:250,suggestedSpecialCents:12500,suggestedMultiplierBp:15000,suggestedLumpCents:0,allowedPromotionGrades:['15'],rangePosition:'in',rangeMissing:false,lumpCents:0,incrementReason:'',incrementEligible:true,bonusReason:'',bonusEligible:true,lumpEligible:false,payChange:null,crBeforeBp:9500,crAfterBp:10213,totalIncreaseBp:750,...over});
const view=(year=2026,over:Record<string,unknown>={})=>({unit:{id:'unit',companyId:'company',businessUnitId:'bu',revision:4,kind:'annual',status:'draft',snapshotDate:`${year}-12-10`,policy:{...defaultPolicy(year),ranges:{'14':[400000,526000,650000],'15':[450000,560000,700000]}}},cycle:{name:'Fictional cycle name'},name:'Fictional BU Alpha',companyName:'Fictional Company Sdn Bhd',roles:['bu'],route:['bu','bg','gr','ctro','ec'],
  rows:[row('a','Fictional Alpha'),row('m','Fictional Missing',{source:{name:'Fictional Missing',employeeCode:'E-m',grade:'13',basicCents:731300,leftOn:null},meritBp:0,specialBp:0,meritCents:0,specialCents:0,newBasicCents:731300,suggestedMeritBp:0,suggestedSpecialBp:0,rangeMissing:true,totalIncreaseBp:0,crBeforeBp:null,crAfterBp:null}),
   row('s','Fictional Same',{recommendation:{...recommendation,meritBp:500}}),row('d','Fictional Different',{recommendation:{...recommendation,meritBp:600},meritBp:600,meritCents:30000})],
  flags:[{code:'DATA-03',severity:'block',message:'Configure the salary range for this grade.',entryId:'m'}],
  decisions:[],budgets:{standard:budget,h:budget},bonusCounts:{standard:null,h:null},payWindow:{standard:null,h:null},lumpDecision:null,suggestedLumpCents:30000,lumpUnitCents:null,lumpWorking:[],suggestedMultiplierBp:10000,suggestion:null,returned:null,due:null,hiddenCount:0,bgHiddenCount:0,overrideStep:false,ec:null,canEdit:true,canConfigure:false,posting:'not-approved',seniorAmountsVisible:false,fullView:false,uploaded:false,...over});
const show=async(searchParams:Record<string,string>={},year=2026,over:Record<string,unknown>={})=>{ports.read.mockResolvedValue(view(year,over));const element=await RewardUnitPage({params:Promise.resolve({unitId:'unit'}),searchParams:Promise.resolve(searchParams)});return render(<NextIntlClientProvider locale="en" messages={en}>{element}</NextIntlClientProvider>);};
const table=()=>within(document.querySelector('[data-team-people]') as HTMLElement);
const personRow=(name:string)=>within(table().getByRole('link',{name}).closest('tr')!);
const historyYears=()=>[...document.querySelectorAll('[data-team-people] thead [data-history-year]')].map(node=>node.textContent);
beforeEach(()=>{ports.history.mockResolvedValue([]);ports.people.mockResolvedValue({a:{title:null,department:null,location:null,costCentre:null,ratings:[{year:2025,talent:'SSTAR',performance:'OU'},{year:2024,talent:'SCORE',performance:'ME'}],successor:null}});});
afterEach(()=>{cleanup();vi.clearAllMocks();});

describe('4f76a39f Team Review fixes',()=>{
 it('shows "Range missing" with no increase input for a person whose grade has no salary range',async()=>{
  await show();
  const missing=personRow('Fictional Missing');
  expect(missing.getByText(t.people.rangeMissing)).toBeTruthy();
  expect(missing.queryByRole('textbox',{name:`${t.people.merit} · Fictional Missing`})).toBeNull();
  expect(missing.queryByRole('textbox',{name:`${t.people.special} · Fictional Missing`})).toBeNull();
  expect(personRow('Fictional Alpha').getByRole('textbox',{name:`${t.people.merit} · Fictional Alpha`})).toBeTruthy();
 });
 it('labels the history columns from the review year, the last one "This review", and moves them forward with a new year',async()=>{
  await show();
  expect(historyYears()).toEqual(['’24','’25','’26'+t.people.thisReview]);
  // The current column carries this cycle's ratings; earlier columns the person's final ratings.
  expect(personRow('Fictional Alpha').getByText(/SSTAR/)).toBeTruthy();
  expect(screen.getByText(t.rewardYear.replace('{year}','2026'))).toBeTruthy();
  cleanup();
  await show({},2027);
  expect(historyYears()).toEqual(['’25','’26','’27'+t.people.thisReview]);
  expect(screen.getByText(t.rewardYear.replace('{year}','2027'))).toBeTruthy();
 });
 it('offers Reset only where the stored figure differs from the calculated one',async()=>{
  await show();
  expect(personRow('Fictional Same').queryByRole('button',{name:en.rewards.desk.cell.reset})).toBeNull();
  expect(personRow('Fictional Different').getByRole('button',{name:en.rewards.desk.cell.reset})).toBeTruthy();
 });
 it('uses the same three years in the person card history',async()=>{
  await show({person:'a'});
  const card=within(screen.getByRole('dialog'));
  const years=card.getAllByRole('rowheader').map(cell=>cell.textContent?.slice(0,4)).filter(text=>/^\d{4}$/.test(text??''));
  expect(years).toEqual(['2026','2025','2024']);
 });
 it('names the company, not the business unit, in the lump-sum choices',async()=>{
  await show();
  expect(screen.getByText(en.rewards.lumpChoice.withhold)).toBeTruthy();
  expect(en.rewards.lumpChoice.withhold).toBe('Withhold for this company');
  expect(screen.getByText(en.rewards.lumpChoice.setHelp)).toBeTruthy();
  expect(screen.getByRole('button',{name:'Save lump sum for Fictional Company Sdn Bhd'})).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/this BU/);
 });
});
