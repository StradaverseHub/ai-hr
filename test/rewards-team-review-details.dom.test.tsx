// @vitest-environment jsdom
/** Board a96e7457 — Team Review without duplicate sections, rendered from a fictional review projection: the summary tiles
 * stay the only used / pool and lump-sum totals; Salary increase detail and Bonus detail are closed by default and hold one
 * Standard / JG H side-by-side table each (a plan without funding keeps its column); "How the pool is built" appears once,
 * for Group Rewards, the CTRO and EC only, with PAT for Group Rewards only; the lump-sum choices open from the Lump sum
 * tile on the review's current revision; an amount that rounds to zero reads "MYR 0.00". */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider,createTranslator} from 'next-intl';
import en from '../messages/en.json';
import zh from '../messages/zh.json';
import {defaultPolicy} from '../packs/rewards/model';
const ports=vi.hoisted(()=>({read:vi.fn(),lump:vi.fn()}));
vi.mock('next/link',()=>({default:({children,href,className,'aria-current':current,'aria-label':label,title}:{children?:React.ReactNode;href:string;className?:string;'aria-current'?:'page'|'true';'aria-label'?:string;title?:string})=><a href={href} className={className} aria-current={current} aria-label={label} title={title}>{children}</a>}));
vi.mock('next/navigation',()=>({redirect:vi.fn((href:string)=>{throw new Error(href);}),usePathname:()=>'/rewards/unit',useRouter:()=>({replace:vi.fn(),refresh:vi.fn(),push:vi.fn()}),useSearchParams:()=>new URLSearchParams()}));
vi.mock('next-intl/server',()=>({getLocale:async()=>'en',getTranslations:async(namespace:string)=>createTranslator({locale:'en',messages:en,namespace:namespace as 'rewards'})}));
vi.mock('../lib/scope',()=>({scopedSession:async()=>({s:{tenantId:'t',userId:'actor'},scopeIds:['company']}),getScopeIds:async(ids:string[])=>ids}));
vi.mock('../lib/authz',()=>({requireModule:vi.fn()}));
vi.mock('../packs/rewards/service',async()=>({getRewardUnit:ports.read,getRewardPreparationStatus:async()=>({required:false,released:true,setupVisible:false,isGr:false,preparation:null}),rewardPayrollChoices:async()=>[],rewardSetupChoices:async()=>({companies:[]}),rewardPersonHistory:async()=>[]}));
vi.mock('../packs/rewards/access-policy',()=>({rewardVisibleCompanies:async()=>[{id:'company',wholeGroup:false}]}));
vi.mock('../packs/rewards/team-review',async()=>({...await vi.importActual<typeof import('../packs/rewards/team-review-model')>('../packs/rewards/team-review-model'),rewardTeamPeople:async()=>({}),rewardTeamTabs:async()=>[]}));
vi.mock('../app/rewards/actions',()=>({importOnehrAction:vi.fn(),decideAction:vi.fn(),importFactsAction:vi.fn(),offcycleAction:vi.fn(),postAction:vi.fn(),saveRewardCell:vi.fn()}));
vi.mock('../app/rewards/[unitId]/team/team-actions',()=>({decideTeamAction:vi.fn(),saveTeamCell:vi.fn(),searchSuccessorsAction:vi.fn()}));
vi.mock('../components/shell-approval-facts',()=>({useShellApprovalFacts:()=>null}));
vi.mock('../components/ui/toast-trigger',()=>({useActionFeedbackToast:()=>()=>undefined}));
// The lump-sum owner itself (choices, preview, save) is tested in rewards-lump-sum.dom.test.tsx; here: what the tile hands it.
vi.mock('../app/rewards/[unitId]/lump-sum',()=>({UnitLumpSum:(props:{value:{revision:number;editable:boolean;companyName:string}})=>{ports.lump(props.value);return <div>Lump-sum choices · revision {props.value.revision}</div>;}}));
vi.mock('../app/rewards/[unitId]/pay-window',()=>({PayWindowTag:()=>null,PayWindowExcluded:()=>null}));
vi.mock('../app/rewards/[unitId]/source-refresh',()=>({SourceRefresh:()=>null}));
import RewardUnitPage from '../app/rewards/[unitId]/page';
import {ReviewDeskProvider} from '../app/rewards/[unitId]/desk/review-desk';
import {deskSummary,type RewardView} from '../app/rewards/[unitId]/desk/desk-model';
import {BonusTypeTable,SalaryDetailTable,poolShare} from '../app/rewards/[unitId]/team/detail-tables';
import {deskMoney} from '../app/rewards/[unitId]/desk/salary-increase-table';

const t=en.rewardTeamReview,r=en.rewards;
const blank={excludedCount:0,excludedPayrollCents:0,irErCount:0,irErPayrollCents:0,payrollCents:0,pools:[0,0,0],used:[0,0,0],bonusPayrollCents:0,bonusPoolCents:0,bonusUsedCents:0,standardBonusCents:0,increasesCents:0,reductionsCents:0,lumpCents:0,lumpCount:0,balanceCents:0};
// Standard is funded; JG H has no funding at all (no payroll, no pools).
const standard={...blank,payrollCents:1000000,pools:[50000,10000,5000],used:[30000,12000,2000],bonusPayrollCents:1000000,bonusPoolCents:200000,bonusUsedCents:180000,standardBonusCents:170000,increasesCents:10000,reductionsCents:0,lumpCents:0,balanceCents:20000};
const policy={...defaultPolicy(2026),patTarget:4800000000,patActual:4320000000,targetMonthsBp:20000};
const suggestion={patActualMissing:false,achievementBp:9000,targetMonthsBp:20000,poolMultiplierBp:18000,affordableBp:{standard:10000,h:null}};
const view=(over:Record<string,unknown>={})=>({unit:{id:'unit',companyId:'company',businessUnitId:'bu',revision:4,kind:'annual',status:'draft',snapshotDate:'2026-12-10',policy},cycle:{name:'2026/27'},name:'Fictional BU Alpha',companyName:'Fictional Company 01',roles:['bu'],route:['bu','bg','gr','ctro','ec'],rows:[],flags:[],decisions:[],budgets:{standard,h:blank},bonusCounts:{standard:{eligible:4,increases:1,reductions:0,lump:0},h:{eligible:0,increases:0,reductions:0,lump:0}},payWindow:{standard:null,h:null},lumpDecision:null,suggestedLumpCents:30000,lumpUnitCents:null,lumpWorking:[],suggestedMultiplierBp:10000,suggestion,returned:null,due:null,hiddenCount:0,bgHiddenCount:0,overrideStep:false,ec:null,canEdit:true,canConfigure:false,posting:'not-approved',fullView:false,seniorAmountsVisible:false,uploaded:false,...over});
const show=async(v:Record<string,unknown>,searchParams:Record<string,string>={})=>{ports.read.mockResolvedValue(v);const element=await RewardUnitPage({params:Promise.resolve({unitId:'unit'}),searchParams:Promise.resolve(searchParams)});return render(<NextIntlClientProvider locale="en" messages={en}>{element}</NextIntlClientProvider>);};
const details=(id:string)=>document.getElementById(id) as HTMLDetailsElement;
const row=(table:HTMLElement,label:string)=>within(table).getByRole('rowheader',{name:label}).closest('tr') as HTMLTableRowElement;
const cells=(tr:HTMLTableRowElement)=>[...tr.querySelectorAll('td')].map(td=>td.textContent);
afterEach(()=>{cleanup();vi.clearAllMocks();});

describe('a96e7457 Team Review detail sections',()=>{
 it('keeps the details closed by default, with the section name and an expand control only',async()=>{
  await show(view());
  expect(details('salary-increase').open).toBe(false);
  expect(details('bonus').open).toBe(false);
  expect(within(details('salary-increase').querySelector('summary')!).getByRole('heading').textContent).toBe(t.salary.title);
  expect(within(details('bonus').querySelector('summary')!).getByRole('heading').textContent).toBe(t.bonus.title);
  // No headline percentages on the section headings: the tiles carry used vs pool.
  expect(details('salary-increase').querySelector('summary')!.textContent).not.toMatch(/%/);
  expect(details('bonus').querySelector('summary')!.textContent).not.toMatch(/%/);
  // The merit matrix inside Salary increase detail is closed too.
  const matrix=within(details('salary-increase')).getByRole('heading',{name:t.salary.matrix}).closest('details') as HTMLDetailsElement;
  expect(matrix).not.toBe(details('salary-increase'));expect(matrix.open).toBe(false);
  // Open links still open the sections.
  cleanup();await show(view(),{open:'salary,bonus'});
  expect(details('salary-increase').open).toBe(true);expect(details('bonus').open).toBe(true);
 });

 it('shows one Salary increase table with Standard and an unfunded JG H side by side, agreeing with the tile',async()=>{
  await show(view(),{open:'salary'});
  const table=details('salary-increase').querySelector('table[data-salary-detail]') as HTMLElement;expect(table).toBeTruthy();
  expect(within(table).getByRole('columnheader',{name:r.standard}).getAttribute('colspan')).toBe('3');
  expect(within(table).getByRole('columnheader',{name:r.h}).getAttribute('colspan')).toBe('3');
  // Standard: merit within its pool, promotion over its pool; JG H has no funding: zero amounts and no share.
  expect(cells(row(table,t.salary.merit))).toEqual(['MYR 300.00 / MYR 500.00','0','60.00%','MYR 0.00 / MYR 0.00','0','—']);
  const promotion=row(table,t.salary.promotion);
  expect(cells(promotion)).toEqual(['MYR 120.00 / MYR 100.00','0','120.00%','MYR 0.00 / MYR 0.00','0','—']);
  expect(promotion.querySelector('td')!.className).toContain('text-destructive');
  expect(cells(row(table,t.salary.special))).toEqual(['MYR 20.00 / MYR 50.00','0','40.00%','MYR 0.00 / MYR 0.00','0','—']);
  expect(cells(row(table,t.salary.total))).toEqual(['MYR 440.00 / MYR 650.00','0','67.69%','MYR 0.00 / MYR 0.00','0','—']);
  // The Salary increase tile shows the same Total figures.
  const tile=screen.getByRole('heading',{name:r.desk.tiles.salary}).parentElement!;
  expect(within(tile).getByText('MYR 440.00 of MYR 650.00')).toBeTruthy();
 });

 it('removes the repeated summary cards, the separate calculation and the separate lump-sum section',async()=>{
  await show(view({roles:['gr'],fullView:true,unit:{...view().unit as object,status:'gr'}}),{open:'salary,bonus'});
  for(const gone of ['of budget used',r.bonusBudget,r.showWorking,'Lump sum · token of appreciation',r.bonusPresentation.separatePools,'Over a category'])expect(screen.queryByText(gone),gone).toBeNull();
  expect(screen.queryAllByRole('meter').length).toBe(4); // the two tiles' Standard and JG H lines only
  expect(screen.getAllByRole('heading',{name:t.bonus.pool.title})).toHaveLength(1);
  expect(screen.getAllByRole('heading',{name:t.bonus.byType})).toHaveLength(1);
  expect(screen.getAllByRole('heading',{name:r.lumpSum})).toHaveLength(1);
  // One heading level between "Bonus detail" and the figures.
  const bonus=details('bonus');
  expect(within(bonus).getAllByRole('heading',{level:3}).map(h=>h.textContent)).toEqual([t.bonus.byType,t.bonus.pool.title]);
 });

 it('shows bonus utilisation by type per plan, reductions as MYR 0.00 and the Total that the Bonus tile shows',async()=>{
  await show(view(),{open:'bonus'});
  const table=within(details('bonus')).getAllByRole('table')[0];
  expect(cells(row(table,r.standardBonusCents))).toEqual(['MYR 1,700.00','4','85.0%','MYR 0.00','0','—']);
  expect(cells(row(table,r.increasesCents))).toEqual(['MYR 100.00','1','5.0%','MYR 0.00','0','—']);
  expect(cells(row(table,r.reductionsCents))).toEqual(['MYR 0.00','0','0.0%','MYR 0.00','0','—']);
  expect(cells(row(table,r.lumpCents))).toEqual(['MYR 0.00','0','0.0%','MYR 0.00','0','—']);
  expect(cells(row(table,t.bonus.total))).toEqual(['MYR 1,800.00','','90.0%','MYR 0.00','','—']);
  expect(within(screen.getByRole('heading',{name:r.desk.tiles.bonus}).parentElement!).getByText('MYR 1,800.00 of MYR 2,000.00')).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/-\s?0\.00|−0\.00|-0\.0%/);
 });

 it.each([
  ['Group Rewards','gr',true,true],['CTRO','ctro',true,false],['Executive Chairman','ec',true,false],
  ['Company CEO','bu',false,false],['BU CEO','bg',false,false],['PBP','pbp',false,false],
 ] as const)('shows How the pool is built to the %s: %s',async(_label,role,visible,patVisible)=>{
  const full=role==='gr'||role==='ctro'||role==='ec';
  await show(view({roles:[role],fullView:full,unit:{...view().unit as object,status:role==='bu'||role==='pbp'?'draft':role}}),{open:'bonus'});
  const heading=within(details('bonus')).queryByRole('heading',{name:t.bonus.pool.title});
  expect(Boolean(heading)).toBe(visible);
  if(!visible){expect(screen.queryByText(t.bonus.pool.targetPat)).toBeNull();expect(screen.queryByText('MYR 48,000,000.00')).toBeNull();return;}
  const table=within(heading!.closest('section')!).getByRole('table');
  expect(within(table).getAllByRole('columnheader').map(h=>h.textContent)).toEqual([t.bonus.pool.column,r.standard,r.h]);
  expect(cells(row(table,t.bonus.pool.targetPat))).toEqual(patVisible?['MYR 48,000,000.00','MYR 48,000,000.00']:['—','—']);
  expect(cells(row(table,t.bonus.pool.actualPat))).toEqual(patVisible?['MYR 43,200,000.00','MYR 43,200,000.00']:['—','—']);
  expect(cells(row(table,t.bonus.pool.achievement))).toEqual(patVisible?['90.0%','90.0%']:['—','—']);
  expect(cells(row(table,t.bonus.pool.targetMonths))).toEqual(['2.00','2.00']);
  expect(cells(row(table,t.bonus.pool.multiplier))).toEqual(patVisible?['1.80','1.80']:['—','—']);
  expect(cells(row(table,t.bonus.pool.eligiblePayroll))).toEqual(['MYR 10,000.00','MYR 0.00']);
  expect(cells(row(table,t.bonus.pool.bonusPool))).toEqual(['MYR 2,000.00','MYR 0.00']);
  expect(cells(row(table,t.bonus.pool.used))).toEqual(['MYR 1,800.00','MYR 0.00']);
  expect(cells(row(table,t.bonus.pool.balance))).toEqual(['MYR 200.00','MYR 0.00']);
  expect(Boolean(screen.queryByText(t.bonus.pool.patHidden))).toBe(!patVisible);
  expect(screen.queryByText('Target PAT (RM)')).toBeNull();
 });

 it('opens the lump-sum choices from Change on the Lump sum tile for people who may change it, on the current revision',async()=>{
  await show(view());
  expect(screen.queryByText(/Lump-sum choices/)).toBeNull();
  expect(ports.lump).not.toHaveBeenCalled(); // nothing previews until the choices are opened
  const tile=screen.getByRole('heading',{name:r.lumpSum}).closest('[aria-labelledby="tile-lump"]') as HTMLElement;
  fireEvent.click(within(tile).getByRole('button',{name:r.desk.tiles.change}));
  const dialog=within(screen.getByRole('dialog',{name:r.lumpSum}));
  expect(dialog.getByRole('heading',{name:t.bonus.changeLump})).toBeTruthy();
  expect(dialog.getByText('Lump-sum choices · revision 4')).toBeTruthy();
  expect(ports.lump).toHaveBeenLastCalledWith(expect.objectContaining({revision:4,editable:true,companyName:'Fictional Company 01',suggestedLumpCents:30000,lumpUnitCents:null}));
  // No second lump-sum place below People.
  expect(within(details('bonus')).queryByText(/Lump-sum choices/)).toBeNull();
 });

 it.each([
  ['a view-only PBP',{roles:['pbp'],canEdit:false}],
  ['the Company CEO after submitting',{unit:{...view().unit as object,status:'bg'},canEdit:true}],
  ['an uploaded review',{uploaded:true}],
 ] as const)('offers no Change on the Lump sum tile to %s',async(_label,over)=>{
  await show(view(over as Record<string,unknown>));
  expect(screen.queryByRole('button',{name:r.desk.tiles.change})).toBeNull();
  expect(ports.lump).not.toHaveBeenCalled();
  // The tile still shows the outcome.
  const tile=screen.getByRole('heading',{name:r.lumpSum}).closest('[aria-labelledby="tile-lump"]') as HTMLElement;
  expect(within(tile).getByText(r.desk.tiles.perPerson)).toBeTruthy();
 });
});

describe('a96e7457 detail tables read the review desk state',()=>{
 const rows=[
  {plan:'standard',incrementEligible:true,meritCents:300,promotionCents:0,specialCents:0},
  {plan:'standard',incrementEligible:true,meritCents:200,promotionCents:900,specialCents:0},
  {plan:'standard',incrementEligible:true,meritCents:0,promotionCents:0,specialCents:400},
  {plan:'standard',incrementEligible:true,meritCents:0,promotionCents:0,specialCents:0},
  {plan:'h',incrementEligible:true,meritCents:150,promotionCents:0,specialCents:0},
 ];
 const v=view({rows,budgets:{standard,h:{...blank,payrollCents:200000,pools:[1000,0,0],used:[150,0,0],bonusPoolCents:0,reductionsCents:2500}},bonusCounts:{standard:null,h:{eligible:1,increases:0,reductions:1,lump:0}}}) as unknown as RewardView;
 const desk=(node:React.ReactNode,locale:'en'|'zh'='en')=>render(<NextIntlClientProvider locale={locale} messages={locale==='en'?en:zh}><ReviewDeskProvider unitId="unit" revision={4} summary={deskSummary(v)} totals={{people:0,basicCents:0,newBasicCents:0,bonusCents:0,lumpCents:0}} flags={[]} rows={[]} filters={{}}>{node}</ReviewDeskProvider></NextIntlClientProvider>);
 it('counts category headcounts and a distinct total headcount from the same rows',()=>{
  desk(<SalaryDetailTable/>);
  const table=screen.getByRole('table');
  expect(cells(row(table,t.salary.merit))[1]).toBe('2');expect(cells(row(table,t.salary.promotion))[1]).toBe('1');expect(cells(row(table,t.salary.special))[1]).toBe('1');
  // Three distinct Standard people have an increase (one has both merit and promotion); JG H has one.
  expect(cells(row(table,t.salary.total))).toEqual(['MYR 440.00 / MYR 650.00','3','67.69%','MYR 1.50 / MYR 10.00','1','15.00%']);
 });
 it('shows a reduction as a negative amount, hides counts it may not show, and keeps zero pools as "—"',()=>{
  desk(<BonusTypeTable/>);
  const table=screen.getByRole('table');
  expect(cells(row(table,r.reductionsCents))).toEqual(['MYR 0.00','—','0.0%','MYR -25.00','1','—']);
  expect(screen.getByText(r.bonusPresentation.restrictedCount)).toBeTruthy();
 });
 it('formats MYR in the viewer language and never as negative zero',()=>{
  expect(deskMoney(-0,'en')).toBe('MYR 0.00');expect(deskMoney(-0.4,'en')).toBe('MYR 0.00');expect(deskMoney(-1,'en')).toBe('MYR -0.01');
  expect(poolShare(-0,100,'en')).toBe('0.0%');expect(poolShare(5,0,'en')).toBe('—');
  desk(<SalaryDetailTable/>,'zh');
  expect(within(screen.getByRole('table')).getByRole('columnheader',{name:zh.rewards.standard})).toBeTruthy();
  expect(cells(row(screen.getByRole('table'),zh.rewardTeamReview.salary.total))[0]).toBe('MYR 440.00 / MYR 650.00');
 });
});
