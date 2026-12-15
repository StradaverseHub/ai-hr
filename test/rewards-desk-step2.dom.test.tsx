// @vitest-environment jsdom
/** Board 6cf6ad1c (Reward Desk v42 Team Review): Section 3 People and the person card, rendered from a fictional review
 * projection. The v42 table (three-year ratings, current basic and CR, merit, promotion, special, total, new basic, bonus),
 * in-row editing through the review owner with the server's recalculated figures, the chips and paging, the person card with
 * Previous / Next and the promotion rules (allowed grades, talent calibration, successor, business case), and the separate
 * full-person route for Group Rewards, CTRO and EC. Behaviour on the database: test/reward-desk-team-db.test.ts. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider,createTranslator} from 'next-intl';
import en from '../messages/en.json';
import {defaultPolicy} from '../packs/rewards/model';
const ports=vi.hoisted(()=>({read:vi.fn(),history:vi.fn(),replace:vi.fn(),save:vi.fn(),people:vi.fn(async()=>({}) as Record<string,unknown>),redirect:vi.fn((href:string)=>{throw new Error(href);})}));
vi.mock('next/link',()=>({default:({children,scroll:_s,replace:_r,...props}:any)=><a {...props}>{children}</a>}));
vi.mock('next/navigation',()=>({redirect:ports.redirect,notFound:()=>{throw new Error('not-found');},useRouter:()=>({replace:ports.replace,refresh:vi.fn(),push:vi.fn()}),usePathname:()=>'/rewards/unit',useSearchParams:()=>new URLSearchParams('person=b')}));
vi.mock('next-intl/server',()=>({getLocale:async()=>'en',getTranslations:async(namespace:string)=>createTranslator({locale:'en',messages:en,namespace:namespace as 'rewards'})}));
vi.mock('../lib/scope',()=>({scopedSession:async()=>({s:{tenantId:'t',userId:'actor'},scopeIds:['company']}),getScopeIds:async(ids:string[])=>ids}));
vi.mock('../lib/authz',()=>({requireModule:vi.fn()}));
vi.mock('../packs/rewards/service',async()=>({RewardError:class RewardError extends Error{},getRewardUnit:ports.read,getRewardPreparationStatus:async()=>({required:false,released:true,setupVisible:false,isGr:false,preparation:null}),rewardPayrollChoices:async()=>[],rewardPersonHistory:ports.history,rewardSetupChoices:async()=>({companies:[]})}));
vi.mock('../packs/rewards/access-policy',()=>({rewardVisibleCompanies:async()=>[{id:'company',wholeGroup:false}]}));
vi.mock('../packs/rewards/team-review',async()=>({...await vi.importActual<typeof import('../packs/rewards/team-review-model')>('../packs/rewards/team-review-model'),rewardTeamPeople:ports.people,rewardTeamTabs:async()=>[]}));
vi.mock('../app/rewards/actions',()=>({entryAction:vi.fn(),importOnehrAction:vi.fn(),decideAction:vi.fn(),importFactsAction:vi.fn(),offcycleAction:vi.fn(),postAction:vi.fn(),saveRewardCell:ports.save}));
vi.mock('../app/rewards/[unitId]/team/team-actions',()=>({requestDataRefreshAction:vi.fn(async()=>({ok:true,request:{state:'pending'}})),dataRefreshStatusAction:vi.fn(async()=>({ok:true,line:null})),confirmDataChangeAction:vi.fn(async()=>({ok:true,revision:2})),applyTeamDataCorrectionAction:vi.fn(),lumpPlanAction:vi.fn(),decideTeamAction:vi.fn(),saveTeamCell:vi.fn(),searchSuccessorsAction:vi.fn(async()=>({ok:true,people:[{employmentId:'00000000-0000-4000-8000-000000000001',name:'Fictional Successor',title:'Fictional Analyst',grade:'15',company:'Fictional Company'}]}))}));
vi.mock('../components/shell-approval-facts',()=>({useShellApprovalFacts:()=>null}));
vi.mock('../components/ui/toast-trigger',()=>({useActionFeedbackToast:()=>()=>undefined}));
vi.mock('../app/rewards/[unitId]/lump-sum',()=>({UnitLumpSum:()=> <div>Existing lump-sum owner</div>}));
vi.mock('../app/rewards/[unitId]/unit-multiplier',()=>({UnitMultiplier:()=> <div>Existing multiplier owner</div>}));
vi.mock('../app/rewards/[unitId]/pay-window',()=>({PayWindowTag:()=>null,PayWindowExcluded:()=>null}));
vi.mock('../app/rewards/[unitId]/source-refresh',()=>({SourceRefresh:()=>null}));
import RewardUnitPage from '../app/rewards/[unitId]/page';
import RewardPersonPage from '../app/rewards/[unitId]/people/[entryId]/page';
const t=en.rewardTeamReview;
const budget={excludedCount:0,excludedPayrollCents:0,payrollCents:0,pools:[0,0,0],used:[0,0,0],bonusPayrollCents:0,bonusPoolCents:0,bonusUsedCents:0,standardBonusCents:0,increasesCents:0,reductionsCents:0,lumpCents:0,lumpCount:0,balanceCents:0};
const recommendation={meritBp:null,promotionGrade:null,promotionBp:null,specialBp:null,multiplierBp:null,bonusCents:null,lumpCents:null,reason:'',currentRoleSummary:'',proposedRoleSummary:''};
const row=(id:string,name:string,over:Record<string,unknown>={})=>({id,plan:'standard',source:{name,employeeCode:`E-${id}`,grade:'14',basicCents:500000,leftOn:null},facts:{reviewed:true,talent:'STAR',performance:'ME',seniorPlan:false},recommendation,meritBp:500,promotionBp:0,specialBp:250,meritCents:25000,promotionCents:0,specialCents:12500,newBasicCents:537500,bonusBasicCents:500000,bonusMultiplierBp:15000,bonusMonthsBp:22500,bonusCents:1200000,paidBonusMonthsBp:24000,suggestedMeritBp:500,suggestedPromotionBp:1000,suggestedSpecialBp:250,suggestedSpecialCents:12500,suggestedMultiplierBp:15000,suggestedLumpCents:0,allowedPromotionGrades:['15'],rangePosition:'in',lumpCents:0,incrementReason:'',incrementEligible:true,bonusReason:'',bonusEligible:true,lumpEligible:false,payChange:null,crBeforeBp:9500,crAfterBp:10213,totalIncreaseBp:750,...over});
const view=(over:Record<string,unknown>={})=>({unit:{id:'unit',companyId:'company',businessUnitId:'bu',revision:4,kind:'annual',status:'draft',snapshotDate:'2026-12-10',policy:{...defaultPolicy(2026),ranges:{'14':[400000,526000,650000],'15':[450000,560000,700000],'16':[450000,560000,700000],'17':[450000,560000,700000]}}},cycle:{name:'2026/27'},name:'Fictional BU Alpha',companyName:'Fictional Company',roles:['bu'],route:['bu','bg','gr','ctro','ec'],
  rows:[row('a','Fictional Alpha'),row('b','Fictional Bravo',{recommendation:{...recommendation,promotionGrade:'15',reason:'',note:'Fictional note for Bravo.'},promotionBp:1000,promotionCents:50000,totalIncreaseBp:1750}),row('c','Fictional Charlie',{facts:{reviewed:true,talent:'SCORE',performance:'BE',seniorPlan:true},meritBp:0,specialBp:0,totalIncreaseBp:null,crBeforeBp:null,crAfterBp:null})],
  flags:[{code:'INC-01',severity:'warning',message:'Increase exceeds the individual review threshold.',entryId:'b'},{code:'PRO-02',severity:'block',message:'A promotion needs a business case of at least 30 characters.',entryId:'b'}],
  decisions:[],budgets:{standard:budget,h:budget},bonusCounts:{standard:null,h:null},payWindow:{standard:null,h:null},lumpDecision:null,suggestedLumpCents:0,lumpUnitCents:0,lumpWorking:[],suggestedMultiplierBp:10000,suggestion:null,returned:null,due:null,hiddenCount:2,bgHiddenCount:0,overrideStep:false,ec:null,canEdit:true,canConfigure:false,posting:'not-approved',seniorAmountsVisible:false,fullView:false,uploaded:false,...over});
const show=async(searchParams:Record<string,string>={},over:Record<string,unknown>={})=>{ports.read.mockResolvedValue(view(over));const element=await RewardUnitPage({params:Promise.resolve({unitId:'unit'}),searchParams:Promise.resolve(searchParams)});return render(<NextIntlClientProvider locale="en" messages={en}>{element}</NextIntlClientProvider>);};
const table=()=>within(document.querySelector('[data-team-people]') as HTMLElement);
beforeEach(()=>{ports.history.mockResolvedValue([]);ports.people.mockResolvedValue({b:{title:'Fictional Sales Executive',department:'Fictional Sales',location:'Fictional Branch',costCentre:'CC-1',ratings:[{year:2025,talent:'SSTAR',performance:'OU'}],successor:null}});});
afterEach(()=>{cleanup();vi.clearAllMocks();});

describe('Team Review · People (v42)',()=>{
 it('lists one row per person with three-year ratings, pay now and after, and the flag dot',async()=>{
  await show();
  // 251eb59b: Special adjustment starts hidden (Columns menu); every other column shows.
  expect(table().queryByRole('columnheader',{name:new RegExp(t.people.special)})).toBeNull();
  for(const name of [t.people.employee,t.people.currentGrade,t.people.newGrade,t.people.currentBasic,t.people.merit,t.people.promotion,t.people.total,t.people.newBasic,t.people.bonus])expect(table().getAllByRole('columnheader',{name:new RegExp(name.replace('.','\\.'))}).length).toBeGreaterThan(0);
  const bravo=within(table().getByRole('link',{name:'Fictional Bravo'}).closest('tr')!);
  expect(bravo.getByText('Fictional Sales Executive · Fictional Sales')).toBeTruthy();
  expect(bravo.getByText(/SSTAR/)).toBeTruthy();
  expect(bravo.getByText('+17.5%')).toBeTruthy();expect(bravo.getByText('MYR 5,375.00')).toBeTruthy();expect(bravo.getByText('MYR 12,000.00')).toBeTruthy();
  // 045cfc16: where the viewer may edit, the row carries the successor picker itself (optional below JG 16).
  expect(bravo.getByRole('button',{name:new RegExp(t.card.pickOptional)})).toBeTruthy();
  expect(bravo.getByLabelText('2 flags')).toBeTruthy();
  expect(table().getByRole('link',{name:'Fictional Bravo'}).getAttribute('href')).toBe('/rewards/unit?person=b');
  const charlie=within(table().getByRole('link',{name:'Fictional Charlie'}).closest('tr')!);
  expect(charlie.queryByRole('textbox')).toBeNull();expect(charlie.getByText(t.tags.senior)).toBeTruthy();
  expect(table().getByText('Total · 3 people')).toBeTruthy();
 });
 it('saves an edited merit cell through the review owner and shows the server figures with the new revision',async()=>{
  await show();
  const merit=table().getByRole('textbox',{name:`${t.people.merit} · Fictional Alpha`}) as HTMLInputElement;
  ports.save.mockResolvedValueOnce({ok:false,stale:true,error:en.rewards.desk.cell.stale});
  await act(async()=>{fireEvent.change(merit,{target:{value:'6'}});fireEvent.blur(merit);});
  expect(ports.save).toHaveBeenCalledWith('unit',4,'a','meritBp','6',{});
  expect(screen.getAllByRole('alert').some(node=>node.textContent?.includes(en.rewards.desk.save.stale))).toBe(true);
  // A pending or failed save keeps the decision disabled.
  expect((screen.getByRole('button',{name:t.actions.submitToBu}) as HTMLButtonElement).disabled).toBe(true);
 });
 it('offers no inputs once the Company CEO has submitted, and inputs to the BU CEO at their own step',async()=>{
  await show({},{unit:{...view().unit as object,status:'bg'},roles:['bu'],canEdit:false});
  expect(table().queryByRole('textbox')).toBeNull();
  cleanup();
  await show({},{unit:{...view().unit as object,status:'bg'},roles:['bg'],canEdit:true});
  expect(table().getByRole('textbox',{name:`${t.people.merit} · Fictional Alpha`})).toBeTruthy();
 });
 it('filters with the v42 chips and pages large reviews at 50 people',async()=>{
  const many=Array.from({length:60},(_,i)=>row(`p${i}`,`Fictional Person ${String(i).padStart(2,'0')}`));
  await show({page:'1'},{rows:many,flags:[{code:'INC-01',severity:'warning',message:'Increase exceeds the individual review threshold.',entryId:'p55'}]});
  expect(table().getAllByRole('row').filter(r=>r.closest('tbody')).length).toBe(10);
  expect(screen.getByText('Page 2 of 2 · 60 people')).toBeTruthy();
  const chips=within(screen.getByRole('navigation',{name:t.filters.label}));
  expect(chips.getByRole('link',{name:/Flagged/}).getAttribute('href')).toBe('/rewards/unit?f=flags');
  cleanup();
  await show({f:'flags'},{rows:many,flags:[{code:'INC-01',severity:'warning',message:'Increase exceeds the individual review threshold.',entryId:'p55'}]});
  expect(table().getAllByRole('link').map(a=>a.textContent)).toEqual(expect.arrayContaining(['Fictional Person 55']));
  expect(table().getAllByRole('row').filter(r=>r.closest('tbody')).length).toBe(1);
 });
});

describe('Team Review · person card (v42)',()=>{
 it('opens over the form with Previous / Next and shows the promotion rules',async()=>{
  await show({person:'b'});
  const card=within(screen.getByRole('dialog'));
  expect(card.getByRole('heading',{name:'Fictional Bravo'})).toBeTruthy();
  expect(card.getByText('2 of 3')).toBeTruthy();
  expect(card.getByRole('link',{name:/Previous/}).getAttribute('href')).toBe('/rewards/unit?person=a');
  expect(card.getByRole('link',{name:/Next/}).getAttribute('href')).toBe('/rewards/unit?person=c');
  expect(card.getByText(t.card.notNominated)).toBeTruthy();
  expect(card.getByText(t.card.successorOptional)).toBeTruthy();
  expect(card.getByText(t.card.caseRequired)).toBeTruthy();
  expect(card.getByText(t.card.caseMin)).toBeTruthy();
  expect(card.getByText('Allowed: JG 15')).toBeTruthy();
  fireEvent.keyDown(window,{key:'ArrowRight'});
  expect(ports.replace).toHaveBeenCalledWith('/rewards/unit?person=c',{scroll:false});
 });
 it('requires a successor from JG 16 and asks no business case for a talent calibration nominee',async()=>{
  const senior=row('b','Fictional Bravo',{source:{name:'Fictional Bravo',employeeCode:'E-b',grade:'16',basicCents:500000,leftOn:null,onehr:{promotion:true}},recommendation:{...recommendation,promotionGrade:'17',reason:''},allowedPromotionGrades:['17'],promotionBp:1000});
  await show({person:'b'},{rows:[row('a','Fictional Alpha'),senior]});
  const card=within(screen.getByRole('dialog'));
  expect(card.getByText(t.card.nominated.replace('{year}','2026'))).toBeTruthy();
  expect(card.getByText(t.card.successorRequired.replace('{bu}','Fictional BU Alpha'))).toBeTruthy();
  expect(card.getByText(t.card.caseNotNeeded)).toBeTruthy();
  expect(card.queryByText(t.card.caseMin)).toBeNull();
  fireEvent.click(card.getByRole('button',{name:new RegExp(t.card.pickRequired)}));
  expect(await card.findByRole('button',{name:'Fictional Successor · Fictional Analyst · JG 15 · Fictional Company'})).toBeTruthy();
 });
 it('ignores a ?person the viewer cannot see',async()=>{
  await show({person:'not-visible'});expect(screen.queryByRole('dialog')).toBeNull();
 });
});

describe('the separate full-person route',()=>{
 it.each(['bu','bg','proxy_bg'])('refuses annual full-person routes for %s reviewers',async role=>{
  ports.read.mockResolvedValue(view({roles:[role],fullView:false}));
  await expect(RewardPersonPage({params:Promise.resolve({unitId:'unit',entryId:'b'})})).rejects.toThrow('not-found');
 });
 it.each(['gr','ctro','ec'])('retains full-person routes and a bounded grade dropdown for %s',async role=>{
  ports.read.mockResolvedValue(view({roles:[role],fullView:true}));
  const element=await RewardPersonPage({params:Promise.resolve({unitId:'unit',entryId:'b'})});
  render(<NextIntlClientProvider locale="en" messages={en}>{element}</NextIntlClientProvider>);
  expect(screen.getByRole('heading',{name:'Fictional Bravo'})).toBeTruthy();
  const grade=screen.getByRole('combobox',{name:en.rewards.promotionGrade});
  expect(within(grade).getByRole('option',{name:'To JG 15'})).toBeTruthy();
 });
 it('preserves the separate off-cycle person page for reviewers',async()=>{
  ports.read.mockResolvedValue(view({fullView:false,unit:{...view().unit as object,kind:'adhoc'}}));
  const element=await RewardPersonPage({params:Promise.resolve({unitId:'unit',entryId:'b'})});
  render(<NextIntlClientProvider locale="en" messages={en}>{element}</NextIntlClientProvider>);
  expect(screen.getByRole('heading',{name:'Fictional Bravo'})).toBeTruthy();
 });
});
