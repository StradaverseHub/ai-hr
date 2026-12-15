// @vitest-environment jsdom
/** Rewards › Team Review board items, rendered from a fictional review projection through the real page (as
 * test/rewards-desk-step2.dom.test.tsx does). 4f76a39f: "Range missing" with no increase input, history years from the
 * review's own reward year with "This review" last (moving forward with the year), the header's reward year, Reset only
 * on a changed value, the person card's history years, and lump-sum wording that names the company. 045cfc16: grades named
 * from System Labels, "Invalid grade", the New grade dropdown (names, Upgrading, no-range grades not pickable, "From
 * calibration"), the successor picker and "Business case needed" in the row, and a confirmation before "No promotion".
 * 251eb59b: the Columns menu (Special adjustment hidden at first, remembered in this browser), the sticky Employee column,
 * filters that apply at once (no Apply), header icon links per role and the table notes behind "How to read this table".
 * fc1ce5ce: the sync line (provisional or final, Refresh as a request or a correction), the "Left the review" list, the
 * "Data changed since recommendation" / "New" / "Updated" tags and "Checked – keep recommendation" in the person card. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider,createTranslator} from 'next-intl';
import en from '../messages/en.json';
import {defaultPolicy} from '../packs/rewards/model';
const ports=vi.hoisted(()=>({read:vi.fn(),history:vi.fn(),replace:vi.fn(),save:vi.fn(),people:vi.fn(async()=>({}) as Record<string,unknown>),redirect:vi.fn((href:string)=>{throw new Error(href);})}));
vi.mock('next/link',()=>({default:({children,scroll:_s,replace:_r,prefetch:_p,...props}:any)=><a {...props}>{children}</a>}));
vi.mock('next/navigation',()=>({redirect:ports.redirect,notFound:()=>{throw new Error('not-found');},useRouter:()=>({replace:ports.replace,refresh:vi.fn(),push:vi.fn()}),usePathname:()=>'/rewards/unit',useSearchParams:()=>new URLSearchParams()}));
vi.mock('next-intl/server',()=>({getLocale:async()=>'en',getTranslations:async(namespace:string)=>createTranslator({locale:'en',messages:en,namespace:namespace as 'rewards'})}));
vi.mock('../lib/scope',()=>({scopedSession:async()=>({s:{tenantId:'t',userId:'actor'},scopeIds:['company']}),getScopeIds:async(ids:string[])=>ids}));
vi.mock('../lib/authz',()=>({requireModule:vi.fn()}));
vi.mock('../packs/rewards/service',async()=>({RewardError:class RewardError extends Error{},getRewardUnit:ports.read,getRewardPreparationStatus:async()=>({required:false,released:true,setupVisible:false,isGr:false,preparation:null}),rewardPayrollChoices:async()=>[],rewardPersonHistory:ports.history,rewardSetupChoices:async()=>({companies:[]})}));
vi.mock('../packs/rewards/access-policy',()=>({rewardVisibleCompanies:async()=>[{id:'company',wholeGroup:false}]}));
vi.mock('../packs/rewards/team-review',async()=>({...await vi.importActual<typeof import('../packs/rewards/team-review-model')>('../packs/rewards/team-review-model'),rewardTeamPeople:ports.people,rewardTeamTabs:async()=>[]}));
vi.mock('../app/rewards/actions',()=>({entryAction:vi.fn(),importOnehrAction:vi.fn(),decideAction:vi.fn(),importFactsAction:vi.fn(),offcycleAction:vi.fn(),postAction:vi.fn(),saveRewardCell:ports.save,lumpAction:vi.fn(),previewRewardLumpAction:vi.fn(()=>new Promise(()=>{}))}));
vi.mock('../app/rewards/[unitId]/team/team-actions',()=>({requestDataRefreshAction:vi.fn(async()=>({ok:true,request:{state:'pending'}})),dataRefreshStatusAction:vi.fn(async()=>({ok:true,line:null})),confirmDataChangeAction:vi.fn(async()=>({ok:true,revision:2})),applyTeamDataCorrectionAction:vi.fn(),lumpPlanAction:vi.fn(),decideTeamAction:vi.fn(),saveTeamCell:vi.fn(),searchSuccessorsAction:vi.fn(async()=>({ok:true,people:[]}))}));
vi.mock('../components/shell-approval-facts',()=>({useShellApprovalFacts:()=>null}));
vi.mock('../components/ui/toast-trigger',()=>({useActionFeedbackToast:()=>()=>undefined}));
vi.mock('../app/rewards/[unitId]/unit-multiplier',()=>({UnitMultiplier:()=> <div>Existing multiplier owner</div>}));
vi.mock('../app/rewards/[unitId]/pay-window',()=>({PayWindowTag:()=>null,PayWindowExcluded:()=>null}));
vi.mock('../app/rewards/[unitId]/source-refresh',()=>({SourceRefresh:()=>null}));
import RewardUnitPage from '../app/rewards/[unitId]/page';
import * as teamActions from '../app/rewards/[unitId]/team/team-actions';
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
  // a96e7457: the company lump-sum choices open from the Lump sum tile's Change button.
  expect(screen.queryByText(en.rewards.lumpChoice.withhold)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:en.rewards.desk.tiles.change}));
  expect(screen.getByText(en.rewards.lumpChoice.withhold)).toBeTruthy();
  expect(en.rewards.lumpChoice.withhold).toBe('Withhold for this company');
  expect(screen.getByText(en.rewards.lumpChoice.setHelp)).toBeTruthy();
  expect(screen.getByRole('button',{name:'Save lump sum for Fictional Company Sdn Bhd'})).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/this BU/);
 });
});

const reason='Fictional business case of more than thirty characters.';
const options=[{grade:'15',label:'Fictional Senior Executive',upgrading:false,hasRange:true},{grade:'16',label:'Fictional Assistant Manager',upgrading:false,hasRange:false},{grade:'17',label:'Fictional Manager',upgrading:true,hasRange:true}];
const gradeRows=()=>[
 row('a','Fictional Alpha',{gradeLabel:'Fictional Executive',gradeInvalid:false,promotionOptions:options,allowedPromotionGrades:['15','17']}),
 row('x','Fictional Invalid',{source:{name:'Fictional Invalid',employeeCode:'E-x',grade:'AM',basicCents:731300,leftOn:null},gradeLabel:null,gradeInvalid:true,promotionOptions:[],allowedPromotionGrades:[],meritBp:0,specialBp:0,meritCents:0,specialCents:0,bonusCents:0,newBasicCents:731300,totalIncreaseBp:0}),
 row('c','Fictional Calibrated',{gradeLabel:'Fictional Executive',gradeInvalid:false,promotionOptions:options,allowedPromotionGrades:['15','17'],source:{name:'Fictional Calibrated',employeeCode:'E-c',grade:'14',basicCents:500000,leftOn:null,onehr:{promotion:true}},recommendation:{...recommendation,promotionGrade:'17',promotionSource:'calibration'},promotionBp:1000,promotionCents:50000}),
 row('o','Fictional Outside',{gradeLabel:'Fictional Executive',gradeInvalid:false,promotionOptions:options,allowedPromotionGrades:['15','17'],successorRequired:true,recommendation:{...recommendation,promotionGrade:'15'},promotionBp:1000,promotionCents:50000}),
 row('r','Fictional Reasoned',{gradeLabel:'Fictional Executive',gradeInvalid:false,promotionOptions:options,allowedPromotionGrades:['15','17'],recommendation:{...recommendation,promotionGrade:'15',reason},promotionBp:1000,promotionCents:50000}),
];
const gradeView={rows:gradeRows(),flags:[{code:'GRADE-01',severity:'block',message:'The job grade is not an active System Labels job grade for this company.',entryId:'x'},{code:'PRO-05',severity:'exception',message:'Promotion nominated outside talent calibration.',entryId:'o'}]};
const cell=en.rewards.desk.cell;
// The save's answer is not under test here (the review owner's projection); only what is sent.
const saved={ok:false,stale:false,error:''};

describe('045cfc16 grades from System Labels and the New grade dropdown',()=>{
 it('names the current grade from System Labels, in the table and the grade filter, and marks an invalid grade',async()=>{
  await show({},2026,gradeView);
  expect(personRow('Fictional Alpha').getByText('JG 14 · Fictional Executive')).toBeTruthy();
  const invalid=personRow('Fictional Invalid');
  const mark=invalid.getByText(t.people.invalidGrade);
  expect(mark.closest('[data-grade-invalid]')?.className).toMatch(/text-destructive/);
  // Nothing can be entered for the person until the grade is fixed.
  expect(invalid.queryByRole('textbox')).toBeNull();
  expect(invalid.queryByRole('combobox')).toBeNull();
  const filter=screen.getByRole('combobox',{name:new RegExp(t.filters.grade)});
  const labels=[...filter.querySelectorAll('option')].map(o=>o.textContent);
  expect(labels).toContain('JG 14 · Fictional Executive');
  expect(labels).toContain(`JG AM · ${t.people.invalidGrade}`);
  // The flags read in plain words.
  expect(en.rewards.flagText.invalidGrade).toMatch(/System Labels/);
 });
 it('offers "No promotion" first, then the allowed grades with names and Upgrading; a grade without a range cannot be picked',async()=>{
  await show({},2026,gradeView);
  const select=personRow('Fictional Alpha').getByRole('combobox',{name:`${en.rewards.promotion} · Fictional Alpha`}) as HTMLSelectElement;
  const opts=[...select.options];
  expect(opts.map(o=>o.textContent)).toEqual([cell.noPromotion,'To JG 15 · Fictional Senior Executive',`To JG 16 · Fictional Assistant Manager · ${cell.noRange}`,`To JG 17 · Fictional Manager · ${cell.upgrading}`]);
  expect(opts.map(o=>o.disabled)).toEqual([false,false,true,false]);
  expect(select.value).toBe('');
  ports.save.mockResolvedValueOnce(saved);
  await act(async()=>{fireEvent.change(select,{target:{value:'17'}});});
  expect(ports.save).toHaveBeenCalledWith('unit',4,'a','promotionGrade','17',{});
 });
 it('marks a calibration pre-selection, shows the successor picker in the row and links to the business case outside calibration',async()=>{
  await show({},2026,gradeView);
  const calibrated=personRow('Fictional Calibrated');
  expect(calibrated.getByText(cell.fromCalibration)).toBeTruthy();
  expect(calibrated.getByText(cell.upgrading)).toBeTruthy();
  expect(calibrated.queryByText(t.people.caseNeeded)).toBeNull();
  const outside=personRow('Fictional Outside');
  expect(outside.queryByText(cell.fromCalibration)).toBeNull();
  expect(outside.getByRole('button',{name:new RegExp(t.card.pickRequired)})).toBeTruthy();
  expect(outside.getByRole('link',{name:t.people.caseNeeded}).getAttribute('href')).toBe('/rewards/unit?person=o#reward-business-case');
  expect(personRow('Fictional Reasoned').queryByText(t.people.caseNeeded)).toBeNull();
 });
 it('asks before going back to "No promotion", and saves only after the confirmation',async()=>{
  await show({},2026,gradeView);
  const select=personRow('Fictional Outside').getByRole('combobox',{name:`${en.rewards.promotion} · Fictional Outside`});
  await act(async()=>{fireEvent.change(select,{target:{value:''}});});
  const dialog=within(await screen.findByRole('alertdialog'));
  expect(dialog.getByText(cell.clearHelp.replace('{name}','Fictional Outside'))).toBeTruthy();
  expect(ports.save).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button',{name:cell.clearCancel}));
  expect(ports.save).not.toHaveBeenCalled();
  await act(async()=>{fireEvent.change(select,{target:{value:''}});});
  ports.save.mockResolvedValueOnce(saved);
  await act(async()=>{fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button',{name:cell.clearConfirm}));});
  expect(ports.save).toHaveBeenCalledWith('unit',4,'o','promotionGrade','',{});
 });
 it('shows the grade name and allowed grades in the person card',async()=>{
  await show({person:'a'},2026,gradeView);
  const card=within(screen.getByRole('dialog'));
  expect(card.getByText('JG 14 · Fictional Executive')).toBeTruthy();
  expect(card.getByText(t.card.allowed.replace('{grades}','JG 15 · Fictional Senior Executive, JG 16 · Fictional Assistant Manager, JG 17 · Fictional Manager'))).toBeTruthy();
 });
});

describe('251eb59b Team Review layout',()=>{
 beforeEach(()=>{window.localStorage.clear();});
 const headers=()=>[...document.querySelectorAll('[data-team-people] thead th')].map(th=>th.textContent??'');
 it('hides Special adjustment at first and lets the viewer show or hide optional columns, remembered in this browser',async()=>{
  await show();
  expect(headers().some(h=>h.includes(t.people.special))).toBe(false);
  fireEvent.click(screen.getByRole('button',{name:t.people.columns}));
  const menu=within(screen.getByRole('group',{name:t.people.columns}));
  fireEvent.click(menu.getByLabelText(t.people.column.special));
  expect(headers().some(h=>h.includes(t.people.special))).toBe(true);
  fireEvent.click(menu.getByLabelText(t.people.column.history));
  expect(headers().some(h=>h.includes(t.people.talentPerf))).toBe(false);
  expect(JSON.parse(window.localStorage.getItem('aihr.rewards.team.columns.v1')!)).toEqual(['history']);
  // The Total row still lines up with the shown columns.
  const total=document.querySelector('[data-team-people] tfoot tr')!;
  const span=[...total.children].reduce((n,cell)=>n+Number(cell.getAttribute('colspan')??1),0);
  expect(span).toBe(document.querySelectorAll('[data-team-people] thead th').length);
  cleanup();
  await show();
  expect(headers().some(h=>h.includes(t.people.talentPerf))).toBe(false);
  expect(headers().some(h=>h.includes(t.people.special))).toBe(true);
 });
 it('keeps the Employee column in place and puts the table notes behind "How to read this table"',async()=>{
  await show();
  const name=table().getByRole('link',{name:'Fictional Alpha'}).closest('th')!;
  expect(name.className).toMatch(/sticky/);expect(name.className).toMatch(/left-0/);
  const notes=screen.getByText(t.people.howToRead).closest('details')!;
  expect(notes.open).toBe(false);
  expect(within(notes).getByText(t.people.notes.money)).toBeTruthy();
 });
 it('applies a filter as soon as it is picked, keeping the other choices, with no Apply button',async()=>{
  await show({sort:'name',dir:'asc',page:'1'});
  expect(screen.queryByRole('button',{name:'Apply'})).toBeNull();
  fireEvent.change(screen.getByRole('combobox',{name:new RegExp(t.filters.talent)}),{target:{value:'STAR'}});
  await act(async()=>{});
  expect(ports.replace).toHaveBeenCalledWith('/rewards/unit?sort=name&dir=asc&talent=STAR',{scroll:false});
 });
 it('shows the Activity, Rules and set-up links as header icons only to the people who could open them',async()=>{
  await show();
  const header=within(document.querySelector('[data-team-review] header') as HTMLElement);
  expect(header.queryByRole('link',{name:t.activityLink})).toBeNull();
  expect(header.queryByRole('link',{name:en.rewards.rules})).toBeNull();
  expect(header.getByRole('button',{name:/Flags · 1/})).toBeTruthy();
  cleanup();
  await show({},2026,{roles:['gr'],fullView:true,unit:{...view().unit,status:'gr'}});
  const gr=within(document.querySelector('[data-team-review] header') as HTMLElement);
  expect(gr.getByRole('link',{name:t.activityLink}).getAttribute('href')).toBe('/rewards/activity?company=company');
  expect(gr.getByRole('link',{name:en.rewards.rules}).getAttribute('href')).toBe('/rewards/rules?unit=unit');
  expect(gr.queryByRole('link',{name:en.rewards.desk.openSetup})).toBeNull();
  // Nothing left at the bottom of the page.
  expect(screen.queryAllByRole('link',{name:t.activityLink})).toHaveLength(1);
 });
});

describe('045cfc16 rev 2: why the grade columns look empty, and plain grade names',()=>{
 const people=t.people;
 it('shows "JG 15", not "JG 15 · 15", when System Labels only repeats the code, in the table and the New grade list',async()=>{
  const numbered=[{grade:'15',label:'15',upgrading:false,hasRange:true,steps:1,crossPlan:false}];
  await show({},2026,{rows:[row('a','Fictional Alpha',{gradeLabel:'14',gradeInvalid:false,promotionOptions:numbered,allowedPromotionGrades:['15']})],flags:[]});
  const alpha=personRow('Fictional Alpha');
  expect(alpha.getByText('JG 14')).toBeTruthy();
  expect(alpha.queryByText('JG 14 · 14')).toBeNull();
  const select=alpha.getByRole('combobox',{name:`${en.rewards.promotion} · Fictional Alpha`}) as HTMLSelectElement;
  expect([...select.options].map(o=>o.textContent)).toEqual([cell.noPromotion,'To JG 15']);
 });
 it('notes above the table when the review has no salary ranges, naming Data Centre › Salary structure',async()=>{
  await show();
  expect(screen.queryByText(people.noRanges)).toBeNull();
  cleanup();
  const base=view();
  await show({},2026,{unit:{...base.unit,policy:{...base.unit.policy,ranges:{}}}});
  const note=screen.getByText(people.noRanges);
  expect(note.textContent).toMatch(/Data Centre › Salary structure/);
  expect(note.closest('[data-no-ranges]')).toBeTruthy();
 });
 it('says why a grade is invalid and gives Group Rewards, only, the link to Refresh source records',async()=>{
  const invalid=()=>[row('x','Fictional Invalid',{source:{name:'Fictional Invalid',employeeCode:'E-x',grade:'AM',basicCents:731300,leftOn:null},gradeLabel:null,gradeInvalid:true,gradeInvalidReason:'archived',promotionOptions:[],allowedPromotionGrades:[],meritBp:0,specialBp:0,meritCents:0,specialCents:0,bonusCents:0,newBasicCents:731300,totalIncreaseBp:0})];
  const flags=[{code:'GRADE-01',severity:'block',message:'The job grade is not an active System Labels job grade for this company.',entryId:'x'}];
  await show({},2026,{rows:invalid(),flags});
  const bu=personRow('Fictional Invalid');
  expect(bu.getByText(people.invalidGradeArchived.replace('{grade}','AM'))).toBeTruthy();
  expect(bu.queryByRole('link',{name:people.invalidGradeRefresh})).toBeNull();
  cleanup();
  await show({},2026,{rows:invalid(),flags,roles:['gr'],fullView:true});
  const gr=personRow('Fictional Invalid');
  expect(gr.getByRole('link',{name:people.invalidGradeRefresh}).getAttribute('href')).toBe('/admin/rewards/review-setup/unit?step=data');
 });
});

describe('251eb59b rev 2: Lump sum in its own People column',()=>{
 const headers=()=>[...document.querySelectorAll('[data-team-people] thead th')].map(th=>th.textContent??'');
 const lumpRows=()=>[row('l','Fictional Lump',{bonusEligible:false,lumpEligible:true,bonusCents:0,lumpCents:30000,suggestedLumpCents:30000}),row('b','Fictional Bonus')];
 beforeEach(()=>window.localStorage.removeItem('aihr.rewards.team.columns.v1'));
 it('shows a Lump sum column with an input for people who qualify, and the Bonus column shows the bonus only',async()=>{
  await show({},2026,{rows:lumpRows(),flags:[]});
  expect(headers()).toContain(t.people.lump);
  const lump=personRow('Fictional Lump'),bonus=personRow('Fictional Bonus');
  expect(lump.getByRole('textbox',{name:`${t.people.lump} · Fictional Lump`})).toBeTruthy();
  // The bonus cell no longer carries the lump sum.
  const cells=(name:string)=>[...table().getByRole('link',{name}).closest('tr')!.querySelectorAll('td')];
  const bonusAt=headers().indexOf(t.people.bonus)-1,lumpAt=headers().indexOf(t.people.lump)-1;
  expect(cells('Fictional Lump')[bonusAt].textContent).toBe('—');
  expect(cells('Fictional Bonus')[lumpAt].textContent).toBe('—');
  expect(bonus.queryByRole('textbox',{name:`${t.people.lump} · Fictional Bonus`})).toBeNull();
  // The Total row still lines up, and the column can be hidden from Columns.
  const span=()=>[...document.querySelector('[data-team-people] tfoot tr')!.children].reduce((n,cell)=>n+Number(cell.getAttribute('colspan')??1),0);
  expect(span()).toBe(headers().length);
  fireEvent.click(screen.getByRole('button',{name:t.people.columns}));
  fireEvent.click(within(screen.getByRole('group',{name:t.people.columns})).getByLabelText(t.people.column.lump));
  expect(headers()).not.toContain(t.people.lump);
  expect(span()).toBe(headers().length);
 });
 it('shows the amount without an input to a viewer who may not change it',async()=>{
  await show({},2026,{rows:lumpRows(),flags:[],roles:['pbp'],canEdit:false});
  expect(headers()).toContain(t.people.lump);
  expect(personRow('Fictional Lump').queryByRole('textbox')).toBeNull();
  expect(personRow('Fictional Lump').getByText('MYR 300.00')).toBeTruthy();
 });
 it('has no Lump sum column, or Columns choice, when no plan pays a lump sum',async()=>{
  // The engine leaves nobody eligible and no amount when both plans are switched off.
  await show({},2026,{rows:[row('l','Fictional Lump',{bonusEligible:false,lumpEligible:false,bonusCents:0,lumpCents:0}),row('b','Fictional Bonus')],flags:[],
   unit:{id:'unit',companyId:'company',businessUnitId:'bu',revision:4,kind:'annual',status:'draft',snapshotDate:'2026-12-10',policy:{...defaultPolicy(2026),ranges:{'14':[400000,526000,650000]},lumpPlans:{standard:false,h:false}}}});
  expect(headers()).not.toContain(t.people.lump);
  fireEvent.click(screen.getByRole('button',{name:t.people.columns}));
  expect(within(screen.getByRole('group',{name:t.people.columns})).queryByLabelText(t.people.column.lump)).toBeNull();
 });
});

describe('fc1ce5ce Employee Core sync on Team Review',()=>{
 const sync=(over:Record<string,unknown>={})=>({year:2026,yearState:'provisional',finalAt:null,dataDate:'2026-12-01',checkedAt:'2026-12-05T18:30:00Z',checkedMode:'nightly',
  checkedAsOf:'2026-12-06',checkedOutcome:'unchanged',request:null,inScope:true,canCorrect:false,...over});
 const syncLine=()=>document.querySelector('[data-team-sync]') as HTMLElement|null;
 const s=en.rewardTeamReview.sync,d=en.rewardTeamReview.dataUpdate;
 it('shows when the review was last synced, provisional before the final data, and asks the worker for a refresh',async()=>{
  await show({},2026,{sync:sync()});
  const line=syncLine()!;
  expect(line.dataset.status).toBe('provisional');
  expect(line.textContent).toContain('Provisional (as at 6 Dec 2026)');
  expect(line.textContent).toContain('Last synced: 6 Dec 2026, 02:30');
  const refresh=within(line).getByRole('button',{name:s.refresh});
  await act(async()=>{fireEvent.click(refresh);});
  expect(teamActions.requestDataRefreshAction).toHaveBeenCalledWith('unit');
  expect((within(syncLine()!).getByRole('button',{name:s.updating}) as HTMLButtonElement).disabled).toBe(true);
  expect(syncLine()!.textContent).toContain(s.busyHelp);
 });
 it('says the final snapshot after 31 December, offers the correction past the BU CEO, and nothing without a view',async()=>{
  await show({},2026,{sync:sync({yearState:'final',checkedAsOf:'2026-12-31',inScope:false,canCorrect:true})});
  expect(syncLine()!.textContent).toContain('Final snapshot – 31 Dec 2026');
  expect(within(syncLine()!).queryByRole('button',{name:s.refresh})).toBeNull();
  expect(within(syncLine()!).getByRole('link',{name:s.refresh}).getAttribute('href')).toContain('refresh=correct');
  cleanup();
  await show({},2026,{sync:sync({inScope:false,canCorrect:false})});
  expect(within(syncLine()!).queryByText(s.refresh)).toBeNull();
  cleanup();
  await show();
  expect(syncLine()).toBeNull();
 });
 it('lists people who left the review below the table, with the reason and the date, and keeps them out of the table',async()=>{
  const base=view();
  await show({},2026,{rows:[...base.rows,
   row('l','Fictional Leaver',{source:{name:'Fictional Leaver',employeeCode:'E-l',grade:'14',basicCents:500000,leftOn:'2026-11-01',leftReason:'deleted'}}),
   row('t','Fictional Terminated',{source:{name:'Fictional Terminated',employeeCode:'E-t',grade:'14',basicCents:500000,leftOn:'2026-10-15',leftReason:'terminated'}})]});
  expect(table().queryByRole('link',{name:'Fictional Leaver'})).toBeNull();
  const left=within(document.querySelector('[data-left-review]') as HTMLElement);
  expect(left.getByText('Left the review (2)')).toBeTruthy();
  expect(left.getByText('Record deleted in Employee Core (1 Nov 2026)')).toBeTruthy();
  expect(left.getByText('Left the company on 15 Oct 2026')).toBeTruthy();
  cleanup();
  await show();
  expect(document.querySelector('[data-left-review]')).toBeNull();
 });
 it('tags "Data changed since recommendation" first, else "New", else "Updated from Employee Core"',async()=>{
  const facts={reviewed:true,talent:'STAR',performance:'ME',seniorPlan:false};
  const update=(categories:string[],over:Record<string,unknown>={})=>({...facts,dataUpdate:{runId:'run',asOf:'2026-12-06',categories,...over}});
  await show({},2026,{rows:[row('u','Fictional Unchecked',{facts:update(['grade'],{recommended:true})}),row('n','Fictional Joiner',{facts:update(['joined'])}),
   row('g','Fictional Updated',{facts:update(['grade'])}),row('k','Fictional Checked',{facts:update(['grade'],{recommended:true,checkedAt:'2026-12-06T03:00:00Z',checkedHow:'kept'})})]});
  expect(personRow('Fictional Unchecked').getByText(d.uncheckedTag)).toBeTruthy();
  expect(personRow('Fictional Unchecked').queryByText(d.personTag)).toBeNull();
  expect(personRow('Fictional Joiner').getByText(d.newTag)).toBeTruthy();
  expect(personRow('Fictional Updated').getByText(d.personTag)).toBeTruthy();
  expect(personRow('Fictional Checked').getByText(d.personTag)).toBeTruthy();
  expect(personRow('Fictional Checked').queryByText(d.uncheckedTag)).toBeNull();
 });
 it('lets the reviewer keep the recommendation from the person card; a view-only viewer only reads it',async()=>{
  const facts={reviewed:true,talent:'STAR',performance:'ME',seniorPlan:false,dataUpdate:{runId:'run',asOf:'2026-12-06',categories:['salary'],recommended:true}};
  await show({person:'u'},2026,{rows:[row('u','Fictional Unchecked',{facts})]});
  const card=within(screen.getByRole('dialog'));
  expect(card.getByText(d.uncheckedHelp)).toBeTruthy();
  await act(async()=>{fireEvent.click(card.getByRole('button',{name:d.keep}));});
  expect(teamActions.confirmDataChangeAction).toHaveBeenCalledWith('unit',4,'u');
  cleanup();
  await show({person:'u'},2026,{rows:[row('u','Fictional Unchecked',{facts})],canEdit:false});
  const readOnly=within(screen.getByRole('dialog'));
  expect(readOnly.getByText(d.uncheckedHelp)).toBeTruthy();
  expect(readOnly.queryByRole('button',{name:d.keep})).toBeNull();
 });
});

