// @vitest-environment jsdom
/** Board 6cf6ad1c (Reward Desk v42 Team Review): the company form as each v42 user sees it, rendered from a fictional
 * review projection. The header (Team Review, company, business unit, stage and due date), the company tabs, Sections 1–3,
 * the Flags panel, the role actions with their gating and return targets, the BU CEO direct-report note, the CTRO override
 * note, the preparation notice and the old-link redirects. The behaviour behind them is tested on the database in
 * test/reward-desk-team-db.test.ts. */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider,createTranslator} from 'next-intl';
import en from '../messages/en.json';
import {defaultPolicy} from '../packs/rewards/model';
const ports=vi.hoisted(()=>({read:vi.fn(),tabs:vi.fn(async()=>[] as unknown[]),preparation:vi.fn<(...args:unknown[])=>Promise<{required:boolean;released:boolean;setupVisible:boolean;isGr:boolean;preparation:null|{releasedAt:string};expectedRelease?:string}>>(async()=>({required:false,released:true,setupVisible:false,isGr:false,preparation:null})),redirect:vi.fn((href:string)=>{throw new Error(href);})}));
vi.mock('next/link',()=>({default:({children,scroll:_s,replace:_r,...props}:any)=><a {...props}>{children}</a>}));
vi.mock('next/navigation',()=>({redirect:ports.redirect,usePathname:()=>'/rewards/unit',useRouter:()=>({replace:vi.fn(),refresh:vi.fn(),push:vi.fn()}),useSearchParams:()=>new URLSearchParams()}));
vi.mock('next-intl/server',()=>({getLocale:async()=>'en',getTranslations:async(namespace:string)=>createTranslator({locale:'en',messages:en,namespace:namespace as 'rewards'})}));
vi.mock('../lib/scope',()=>({scopedSession:async()=>({s:{tenantId:'t',userId:'actor'},scopeIds:['company']}),getScopeIds:async(ids:string[])=>ids}));
vi.mock('../lib/authz',()=>({requireModule:vi.fn()}));
vi.mock('../packs/rewards/service',async()=>({RewardError:class RewardError extends Error{},getRewardUnit:ports.read,getRewardPreparationStatus:ports.preparation,rewardPayrollChoices:async()=>[],rewardSetupChoices:async()=>({companies:[]}),rewardPersonHistory:async()=>[]}));
vi.mock('../packs/rewards/access-policy',()=>({rewardVisibleCompanies:async()=>[{id:'company',wholeGroup:false}]}));
vi.mock('../packs/rewards/team-review',async()=>({...await vi.importActual<typeof import('../packs/rewards/team-review-model')>('../packs/rewards/team-review-model'),rewardTeamPeople:async()=>({}),rewardTeamTabs:ports.tabs}));
vi.mock('../app/rewards/actions',()=>({importOnehrAction:vi.fn(),decideAction:vi.fn(),importFactsAction:vi.fn(),offcycleAction:vi.fn(),postAction:vi.fn(),saveRewardCell:vi.fn()}));
vi.mock('../app/rewards/[unitId]/team/team-actions',()=>({requestDataRefreshAction:vi.fn(async()=>({ok:true,request:{state:'pending'}})),dataRefreshStatusAction:vi.fn(async()=>({ok:true,line:null})),confirmDataChangeAction:vi.fn(async()=>({ok:true,revision:2})),applyTeamDataCorrectionAction:vi.fn(),lumpPlanAction:vi.fn(),decideTeamAction:vi.fn(),saveTeamCell:vi.fn(),searchSuccessorsAction:vi.fn()}));
vi.mock('../components/shell-approval-facts',()=>({useShellApprovalFacts:()=>null}));
vi.mock('../components/ui/toast-trigger',()=>({useActionFeedbackToast:()=>()=>undefined}));
vi.mock('../app/rewards/[unitId]/lump-sum',()=>({UnitLumpSum:()=> <div>Existing lump-sum owner</div>}));
vi.mock('../app/rewards/[unitId]/pay-window',()=>({PayWindowTag:()=>null,PayWindowExcluded:()=>null}));
vi.mock('../app/rewards/[unitId]/source-refresh',()=>({SourceRefresh:()=>null}));
import RewardUnitPage from '../app/rewards/[unitId]/page';
const t=en.rewardTeamReview;
const budget={excludedCount:0,excludedPayrollCents:0,payrollCents:0,pools:[0,0,0],used:[0,0,0],bonusPayrollCents:0,bonusPoolCents:0,bonusUsedCents:0,standardBonusCents:0,increasesCents:0,reductionsCents:0,lumpCents:0,lumpCount:0,balanceCents:0};
const view=(over:Record<string,unknown>={})=>({unit:{id:'unit',companyId:'company',businessUnitId:'bu',revision:1,kind:'annual',status:'draft',snapshotDate:'2026-12-10',policy:defaultPolicy(2026)},cycle:{name:'2026/27'},name:'Fictional BU Alpha',companyName:'Fictional Company 01',roles:['bu'],route:['bu','bg','gr','ctro','ec'],rows:[],flags:[{code:'POOL-03',severity:'block',message:'Standard promotion exceeds its separate pool.'}],decisions:[],budgets:{standard:budget,h:budget},bonusCounts:{standard:null,h:null},payWindow:{standard:null,h:null},lumpDecision:null,suggestedLumpCents:0,lumpUnitCents:0,lumpWorking:[],suggestedMultiplierBp:10000,suggestion:null,returned:null,due:null,hiddenCount:0,bgHiddenCount:0,overrideStep:false,ec:null,canEdit:true,canConfigure:false,posting:'not-approved',fullView:false,seniorAmountsVisible:false,uploaded:false,...over});
const show=async(searchParams:Record<string,string>={})=>{const element=await RewardUnitPage({params:Promise.resolve({unitId:'unit'}),searchParams:Promise.resolve(searchParams)});return render(<NextIntlClientProvider locale="en" messages={en}>{element}</NextIntlClientProvider>);};
afterEach(()=>{cleanup();vi.clearAllMocks();ports.preparation.mockResolvedValue({required:false,released:true,setupVisible:false,isGr:false,preparation:null});ports.tabs.mockResolvedValue([]);});

describe('Team Review company form (v42)',()=>{
 it('shows the v42 header, company tabs, the three sections in order and the Flags panel',async()=>{
  ports.tabs.mockResolvedValue([{id:'unit',company:'Fictional Company 01',businessUnit:'Fictional BU Alpha',headcount:19,waiting:true},{id:'other',company:'Fictional Company 02',businessUnit:'Fictional BU Alpha',headcount:7,waiting:false}]);
  ports.read.mockResolvedValue(view({due:'2026-12-11'}));await show();
  expect(screen.getByRole('heading',{level:1,name:t.title})).toBeTruthy();
  expect(screen.getByText('Fictional Company 01 · Fictional BU Alpha · 2026/27')).toBeTruthy();
  expect(screen.getAllByText(en.rewardHome.stage.draft).length).toBeGreaterThan(0);
  const tabs=within(screen.getByRole('navigation',{name:t.tabs.label}));
  expect(tabs.getByRole('link',{name:/Fictional Company 01/}).getAttribute('aria-current')).toBe('page');
  expect(tabs.getByRole('link',{name:/Fictional Company 02/}).getAttribute('href')).toBe('/rewards/other');
  expect(tabs.getByText('7 people')).toBeTruthy();
  const salary=screen.getByRole('heading',{name:t.salary.title}),bonus=screen.getByRole('heading',{name:t.bonus.title}),people=screen.getByRole('heading',{name:t.people.title});
  // 251eb59b rev 2: the budget tiles carry Salary increase detail and Bonus detail (closed), then the People table.
  const tiles=screen.getByRole('heading',{name:en.rewards.desk.tiles.salary});
  expect(tiles.compareDocumentPosition(salary)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(salary.compareDocumentPosition(bonus)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(bonus.compareDocumentPosition(people)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(document.querySelector('[data-team-details]')).toBeNull();
  expect((document.getElementById('salary-increase') as HTMLDetailsElement).open).toBe(false);
  expect((document.getElementById('bonus') as HTMLDetailsElement).open).toBe(false);
  expect(screen.queryByText(/^Showing:/)).toBeNull();
  expect(screen.queryByRole('complementary')).toBeNull();
  // Flags open as a side drawer from the header's Flags (n) button.
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Flags · 1'}));
  const flags=within(screen.getByRole('dialog'));
  expect(flags.getByRole('heading',{name:'Flags · 1'})).toBeTruthy();
  expect(flags.getByText('1 blocking')).toBeTruthy();
 });
 it('keeps Submit to BU CEO on the right, disabled with the reason while a blocking flag is open',async()=>{
  ports.read.mockResolvedValue(view({flags:[{code:'SAL-01',severity:'block',message:'Salary reductions are not allowed in the salary review.',entryId:'a'},{code:'POOL-03',severity:'block',message:'Standard merit exceeds its separate pool.'}]}));await show();
  expect((screen.getByRole('button',{name:t.actions.submitToBu}) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText('Clear the 2 blocking flags first')).toBeTruthy();
 });
 it('asks the BU CEO for a note when warnings are open and posts the current revision',async()=>{
  ports.read.mockResolvedValue(view({unit:{...view().unit as object,revision:7,status:'bg'},roles:['bg'],flags:[{code:'BUD-07',severity:'warning',message:'Standard bonus budget is less than 80% utilised.'}]}));await show();
  fireEvent.click(screen.getByRole('button',{name:t.actions.approve}));
  const dialog=within(screen.getByRole('alertdialog'));
  const confirm=dialog.getByRole('button',{name:t.actions.approve}) as HTMLButtonElement;expect(confirm.disabled).toBe(true);
  fireEvent.change(dialog.getByLabelText(t.dialog.note),{target:{value:'Fictional warning accepted for this company.'}});
  expect(confirm.disabled).toBe(false);
  expect((document.querySelector('input[name="revision"]') as HTMLInputElement).value).toBe('7');
  expect((document.querySelector('input[name="action"]') as HTMLInputElement).value).toBe('approve');
 });
 it.each([
  ['Company CEO','bu','draft',t.actions.submitToBu,[] as string[]],
  ['BU CEO','bg','bg',t.actions.approve,[t.actions.returnTo.bu]],
  ['Group Rewards','gr','gr',t.actions.sendToCtro,[t.actions.return]],
  ['CTRO','ctro','ctro',t.actions.sendToEc,[t.actions.return]],
  ['Executive Chairman','ec','ec',t.actions.finalApprove,[t.actions.return]],
  ['PBP','pbp','bg',null,[] as string[]],
  ['Payroll','payroll','approved',null,[] as string[]],
 ] as const)('renders the %s actions at its step',async(_label,role,stage,forward,returns)=>{
  ports.read.mockResolvedValue(view({unit:{...view().unit as object,status:stage},roles:[role],flags:[],canEdit:!['pbp','payroll'].includes(role),fullView:['gr','ctro','ec'].includes(role)}));await show();
  for(const name of [t.actions.submitToBu,t.actions.approve,t.actions.sendToCtro,t.actions.sendToEc,t.actions.finalApprove])expect(Boolean(screen.queryByRole('button',{name})),name).toBe(name===forward);
  for(const name of [t.actions.return,t.actions.returnTo.bu,t.actions.returnTo.bg])expect(Boolean(screen.queryByRole('button',{name})),name).toBe((returns as readonly string[]).includes(name));
  if(role==='pbp'||role==='payroll')expect(screen.getByRole('note').textContent).toContain(role==='pbp'?t.notes.viewOnlyRole:t.notes.viewOnlyRole);
 });
 it('lets Group Rewards return to the BU CEO or the Company CEO with a reason of at least 10 characters',async()=>{
  ports.read.mockResolvedValue(view({unit:{...view().unit as object,status:'gr'},roles:['gr'],flags:[],fullView:true}));await show();
  fireEvent.click(screen.getByRole('button',{name:t.actions.return}));
  const dialog=within(screen.getByRole('alertdialog'));
  expect((dialog.getByLabelText(t.actions.returnTo.bg) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(dialog.getByLabelText(t.actions.returnTo.bu));
  expect((document.querySelector('input[name="returnTo"]') as HTMLInputElement).value).toBe('bu');
  const confirm=dialog.getByRole('button',{name:t.actions.returnTo.bu}) as HTMLButtonElement;expect(confirm.disabled).toBe(true);
  fireEvent.change(dialog.getByLabelText(t.dialog.returnReason),{target:{value:'Too short'}});expect(confirm.disabled).toBe(true);
  fireEvent.change(dialog.getByLabelText(t.dialog.returnReason),{target:{value:'Please lower the merit for two people.'}});expect(confirm.disabled).toBe(false);
 });
 it('tells the Company CEO how many BU CEO direct reports are not listed, and keeps PIP / ER lines off their Flags panel',async()=>{
  ports.read.mockResolvedValue(view({bgHiddenCount:1,flags:[{code:'ELIG-02',severity:'block',message:'Record the BU CEO and PBP case decision.',entryId:'private'}]}));await show();
  expect(screen.getByText('1 BG CEO direct report is not listed here. The BG CEO sets their recommendation; the company budget totals include it.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Flags · 1'}));
  const flags=within(screen.getByRole('dialog'));
  expect(flags.getByText(t.flags.caseWaiting)).toBeTruthy();
  expect(flags.queryAllByRole('link').some(link=>link.getAttribute('href')?.includes('private'))).toBe(false);
 });
 it('shows the CTRO the override note and asks for a reason before changes are saved',async()=>{
  ports.read.mockResolvedValue(view({unit:{...view().unit as object,status:'ctro'},roles:['ctro'],flags:[],fullView:true,overrideStep:true}));await show();
  expect(screen.getByText(t.override.note)).toBeTruthy();
  expect(screen.getByLabelText(t.override.reason)).toBeTruthy();
  expect(screen.getByText(t.override.reasonMin)).toBeTruthy();
 });
 it('renders only the preparation notice before asking the financial review owner for data',async()=>{
  ports.preparation.mockResolvedValue({required:true,released:false,setupVisible:false,isGr:false,preparation:null,expectedRelease:'2026-11-30'});await show();
  expect(screen.getByRole('status')).toHaveTextContent(en.rewardsPreparation.preparing);
  expect(ports.read).not.toHaveBeenCalled();
 });
 it('redirects old annual budget and set-up links to their new places',async()=>{
  ports.read.mockResolvedValue(view());
  await expect(RewardUnitPage({params:Promise.resolve({unitId:'unit'}),searchParams:Promise.resolve({view:'budget',q:'Fictional person'})})).rejects.toThrow('/rewards/unit?q=Fictional+person#salary-increase');
  await expect(RewardUnitPage({params:Promise.resolve({unitId:'unit'}),searchParams:Promise.resolve({view:'excluded'})})).rejects.toThrow('/admin/rewards/review-setup/unit?step=excluded');
 });
});
