// @vitest-environment jsdom
/** Boards 5932fc04 + 8144aa3b — the screens against the approved plan and its mockups (5932fc04-ir-er-cases.png,
 * 8144aa3b-rules.png):
 *  - Data Centre › IR / ER cases (app/admin/rewards/data-centre/er-cases-view.tsx): the year's summary with the PIP / ER
 *    decision date, Add case and Upload, the filters, the table (employee, company, Business Unit, case reference, date
 *    recorded, reward year, effect, status, added by) with Edit / Close on active cases only, the Add form's employee
 *    picker (current employees, searched) and the upload preview (to add, to update, unchanged, rejected with the
 *    reason) whose Save sends the previewed token;
 *  - Reward Desk › Rules (app/rewards/rules/page.tsx): the eligibility category lists "IR / ER cases" (ELIG-02, applied
 *    automatically), "Not eligible" (ELIG-03), "PIP cases" (ELIG-06, an undecided PIP blocks the form) and "Bonus
 *    eligibility" (ELIG-07), each reference once.
 * Every label renders in all six locales (a missing message fails the render). Fictional people only. */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';import ms from '../messages/ms.json';import zh from '../messages/zh.json';import ta from '../messages/ta.json';import th from '../messages/th.json';import viCopy from '../messages/vi.json';
import type {RewardErCaseList,RewardErCaseRow} from '../packs/rewards/er-case-model';
import type {RewardErCaseUploadPreview} from '../packs/rewards/er-cases';

const copies={en,ms,zh,ta,th,vi:viCopy};
type Locale=keyof typeof copies;
const state=vi.hoisted(()=>({locale:'en' as string,preview:null as unknown,people:[] as unknown[],calls:{save:[] as Record<string,unknown>[],close:[] as Record<string,unknown>[],apply:[] as Record<string,unknown>[],preview:[] as string[],search:[] as string[]}}));
vi.mock('next/navigation',()=>({useRouter:()=>({replace:vi.fn(),push:vi.fn(),refresh:vi.fn()})}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator:make}=await import('next-intl');
 const all={en:(await import('../messages/en.json')).default,ms:(await import('../messages/ms.json')).default,zh:(await import('../messages/zh.json')).default,
  ta:(await import('../messages/ta.json')).default,th:(await import('../messages/th.json')).default,vi:(await import('../messages/vi.json')).default} as Record<string,Record<string,unknown>>;
 return {getLocale:async()=>state.locale,getTranslations:async(arg?:string|{namespace?:string})=>make({locale:state.locale,messages:all[state.locale] as never,
  namespace:(typeof arg==='string'?arg:arg?.namespace) as never,onError:error=>{throw error;}})};
});
vi.mock('@/components/action-navigate-form',()=>({ActionNavigateForm:({action,children,...props}:{action:(d:FormData)=>unknown;children?:import('react').ReactNode}&Record<string,unknown>)=>
 <form {...props} onSubmit={e=>{e.preventDefault();void action(new FormData(e.currentTarget));}}>{children}</form>}));
vi.mock('../app/admin/rewards/data-centre/actions',()=>({
 saveErCaseAction:async(data:FormData)=>{state.calls.save.push(Object.fromEntries(data.entries()));return{navigate:'/admin/rewards/data-centre?tab=cases'};},
 closeErCaseAction:async(data:FormData)=>{state.calls.close.push(Object.fromEntries(data.entries()));return{navigate:'/admin/rewards/data-centre?tab=cases'};},
 searchErCaseEmployeesAction:async(query:string)=>{state.calls.search.push(query);return state.people;},
 previewErCaseUploadAction:async(data:FormData)=>{state.calls.preview.push(String(data.get('back')??''));return{ok:true,preview:state.preview};},
 applyErCaseUploadAction:async(data:FormData)=>{const {file:_file,...rest}=Object.fromEntries(data.entries());state.calls.apply.push(rest);return{navigate:'/admin/rewards/data-centre?tab=cases'};},
}));
vi.mock('@/lib/authz',()=>({requireModule:async()=>undefined}));
vi.mock('@/lib/scope',()=>({scopedSession:async()=>({s:{},scopeIds:[],allowedCount:1})}));
vi.mock('@/packs/rewards/limit-controls',async()=>{
 const {baselineRewardLimitValues}=await import('../packs/rewards/limit-controls-model');
 return {rewardRulesPage:async()=>({cycles:[{id:'cy',name:'Fictional Rewards 2026',year:2026}],cycle:{id:'cy',name:'Fictional Rewards 2026',year:2026},revision:null,
  values:baselineRewardLimitValues(),dates:{joinedBefore:'2026-10-01',confirmedBy:'2026-12-31',blockedFrom:'2026-10-01',blockedTo:'2027-01-31'},edit:false})};
});
import {ErCasesView} from '../app/admin/rewards/data-centre/er-cases-view';
import RewardRulesPage from '../app/rewards/rules/page';

afterEach(()=>{cleanup();state.locale='en';state.preview=null;state.people=[];for(const k of Object.keys(state.calls))(state.calls as Record<string,unknown[]>)[k]=[];});
const row=(over:Partial<RewardErCaseRow>):RewardErCaseRow=>({id:'k1',revision:2,employmentId:'e1',employeeCode:'FX-0001',name:'Fictional Aina One',companyId:'c1',company:'Fictional Company 01',
 businessUnit:'Fictional BU Alpha',caseRef:'IR-2026-001',recordedOn:'2026-06-01',rewardYear:2026,promotion:true,bonus:true,increment:true,status:'active',source:'manual',note:null,
 closedReason:null,closedAt:null,createdByName:'Fictional Group ER contact',createdAt:'2026-12-01T02:00:00.000Z',isNew:false,...over});
const list:RewardErCaseList={year:2026,years:[2026,2025],summary:{active:1,cases:3,closed:1,recent:2},caseDue:'2026-11-15',
 companies:[{id:'c1',name:'Fictional Company 01'}],businessUnits:[{id:'b1',name:'Fictional BU Alpha'}],total:3,page:1,pageSize:50,rows:[
  row({isNew:true}),
  row({id:'k2',employmentId:'e2',employeeCode:'FX-0002',name:'Fictional Bala Two',caseRef:'DATA-CHECK-2026',promotion:false,increment:false,source:'data_check',createdByName:null}),
  row({id:'k3',employmentId:'e3',employeeCode:'FX-0003',name:'Fictional Chen Three',caseRef:'ER-2026-007',status:'closed',closedReason:'Fictional hearing found no case',closedAt:'2026-11-01T00:00:00.000Z'}),
 ]};
async function cases(locale:Locale='en',panel?:string,value:RewardErCaseList=list){
 state.locale=locale;
 const tree=await ErCasesView({list:value,sp:{tab:'cases',...(panel?{panel}:{})},tag:locale==='en'?'en-GB':locale,today:'2026-12-05'});
 return render(<NextIntlClientProvider locale={locale} messages={copies[locale]} onError={error=>{throw error;}}>{tree}</NextIntlClientProvider>);
}
const preview:RewardErCaseUploadPreview={token:'tok-1',problem:null,counts:{add:1,update:1,unchanged:0,rejected:1},rows:[
 {line:2,employeeCode:'FX-0004',name:'Fictional Dewi Four',employmentId:'e4',companyId:'c1',caseRef:'IR-2026-010',recordedOn:'2026-07-01',rewardYear:2026,promotion:true,bonus:true,increment:true,status:'active',note:null,caseId:null,revision:null,outcome:'add',reason:null},
 {line:3,employeeCode:'FX-0001',name:'Fictional Aina One',employmentId:'e1',companyId:'c1',caseRef:'IR-2026-001',recordedOn:'2026-06-01',rewardYear:2026,promotion:true,bonus:false,increment:true,status:'active',note:null,caseId:'k1',revision:2,outcome:'update',reason:null},
 {line:4,employeeCode:'NOBODY',name:null,employmentId:null,companyId:null,caseRef:'IR-2026-011',recordedOn:'2026-07-01',rewardYear:2026,promotion:true,bonus:true,increment:true,status:'active',note:null,caseId:null,revision:null,outcome:'rejected',reason:'employee'},
] as never};

describe('5932fc04 Data Centre › IR / ER cases',()=>{
 it.each(Object.keys(copies) as Locale[])('renders the list, the forms and the upload in %s',async locale=>{
  await cases(locale);expect(within(screen.getByTestId('er-cases')).getAllByRole('row')).toHaveLength(4);cleanup();
  await cases(locale,'add');cleanup();await cases(locale,'edit:k1');cleanup();await cases(locale,'close:k1');cleanup();
  await cases(locale,'upload');cleanup();await cases(locale,undefined,{...list,rows:[],total:0,caseDue:null});
  expect(screen.getByText(copies[locale].rewardDataCentre.erCases.noDue)).toBeTruthy();
 });
 it('shows the summary, the decision date and each case with its effect, source and status',async()=>{
  await cases();
  expect(screen.getByRole('heading',{name:'IR / ER cases'})).toBeTruthy();
  expect(screen.getByText('2026: 1 active case · 2 added in the last 7 days')).toBeTruthy();
  expect(screen.getByText('Record cases before the PIP / IR / ER decision date: 15 Nov 2026')).toBeTruthy();
  const rows=within(screen.getByTestId('er-cases')).getAllByRole('row').slice(1);
  expect(within(rows[0]).getByText('No promotion, No bonus, No increment')).toBeTruthy();
  // "New": added or changed in the last 7 days (no per-user visit marker exists).
  expect(within(rows[0]).getByText('New')).toBeTruthy();expect(within(rows[1]).queryByText('New')).toBeNull();
  expect(within(rows[1]).getByText('No bonus')).toBeTruthy();expect(within(rows[1]).getByText('From the earlier ER mark')).toBeTruthy();
  expect(within(rows[1]).getByText('System')).toBeTruthy();
  expect(within(rows[2]).getByText('Fictional hearing found no case')).toBeTruthy();
  // Edit and Close on active cases only, each opening its panel on this tab.
  expect(within(rows[0]).getByRole('link',{name:'Edit'}).getAttribute('href')).toContain('panel=edit%3Ak1');
  expect(within(rows[0]).getByRole('link',{name:'Close'}).getAttribute('href')).toContain('panel=close%3Ak1');
  expect(within(rows[2]).queryByRole('link')).toBeNull();
  expect(screen.getByRole('link',{name:'Add case'}).getAttribute('href')).toContain('panel=add');
  expect(screen.queryByText('No IR / ER cases for 2026.')).toBeNull();
 });
 it('shows the viewer\'s latest upload job: its progress while the worker saves it, then its outcome',async()=>{
  const job={id:'j1',kind:'reward_er_case_upload',phase:'cases',sourceName:'cases.csv',errors:[],error:null,cancelRequested:false,counters:{},
   createdAt:'2026-12-05T01:00:00.000Z',updatedAt:'2026-12-05T01:00:00.000Z',finishedAt:null};
  await cases('en',undefined,{...list,upload:{...job,state:'running',stepsDone:1,stepsTotal:3,result:null}});
  expect(screen.getByTestId('er-case-upload-job').textContent).toBe('Saving your upload cases.csv: 1 of 3 parts saved. Reload to see the latest.');
  cleanup();
  await cases('en',undefined,{...list,upload:{...job,state:'completed',stepsDone:3,stepsTotal:3,result:{added:120,updated:4,rejected:2,failed:0}}});
  expect(screen.getByTestId('er-case-upload-job').textContent).toBe('Your last upload (cases.csv) was saved: 120 added, 4 updated, 2 rejected.');
 });
 it('adds a case for an employee found by the picker, with all three effects ticked by default',async()=>{
  state.people=[{employmentId:'e9',employeeCode:'FX-0009',name:'Fictional Eko Nine',company:'Fictional Company 01'}];
  await cases('en','add');
  fireEvent.change(screen.getByPlaceholderText(en.rewardDataCentre.erCases.form.employeeSearch),{target:{value:'Eko'}});
  fireEvent.click(screen.getByRole('button',{name:en.rewardDataCentre.erCases.form.find}));
  fireEvent.click(await screen.findByRole('radio',{name:/Fictional Eko Nine · FX-0009/}));
  expect(state.calls.search).toEqual(['Eko']);
  for(const name of ['No promotion','No year-end bonus','No salary increment'])expect((screen.getByRole('checkbox',{name}) as HTMLInputElement).checked).toBe(true);
  fireEvent.change(screen.getByLabelText(en.rewardDataCentre.erCases.form.caseRef),{target:{value:'IR-2026-099'}});
  fireEvent.click(screen.getByRole('checkbox',{name:'No promotion'}));
  fireEvent.submit(screen.getByRole('button',{name:en.rewardDataCentre.erCases.form.add}).closest('form')!);
  await waitFor(()=>expect(state.calls.save).toHaveLength(1));
  expect(state.calls.save[0]).toMatchObject({id:'',revision:'0',employmentId:'e9',caseRef:'IR-2026-099',recordedOn:'2026-12-05',rewardYear:'2026',bonus:'on',increment:'on'});
  expect(state.calls.save[0].promotion).toBeUndefined();
 });
 it('edits and closes a case with a reason, bound to its revision',async()=>{
  await cases('en','edit:k1');
  expect(screen.getByLabelText(en.rewardDataCentre.erCases.form.reason)).toBeTruthy();
  fireEvent.submit(screen.getByRole('button',{name:en.rewardDataCentre.erCases.form.save}).closest('form')!);
  await waitFor(()=>expect(state.calls.save).toHaveLength(1));
  expect(state.calls.save[0]).toMatchObject({id:'k1',revision:'2',caseRef:'IR-2026-001'});cleanup();
  await cases('en','close:k1');
  fireEvent.change(screen.getByLabelText(en.rewardDataCentre.erCases.close.reason),{target:{value:'Fictional hearing closed the case'}});
  fireEvent.submit(screen.getByRole('button',{name:en.rewardDataCentre.erCases.close.save}).closest('form')!);
  await waitFor(()=>expect(state.calls.close).toHaveLength(1));
  expect(state.calls.close[0]).toMatchObject({id:'k1',revision:'2',reason:'Fictional hearing closed the case'});
 });
 it('previews an upload with each row\'s outcome and reason, then saves the accepted rows with the preview token',async()=>{
  state.preview=preview;await cases('en','upload');
  const save=screen.getByRole('button',{name:/Save/}) as HTMLButtonElement;expect(save.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(en.rewardDataCentre.erCases.upload.file),{target:{files:[new File(['x'],'cases.csv',{type:'text/csv'})]}});
  fireEvent.click(screen.getByRole('button',{name:en.rewardDataCentre.erCases.upload.preview}));
  expect(await screen.findByText('1 to add · 1 to update · 0 unchanged · 1 rejected')).toBeTruthy();
  expect(state.calls.preview).toHaveLength(1);
  expect(screen.getByText(en.rewardDataCentre.erCases.upload.outcomes.add)).toBeTruthy();
  expect(screen.getByText(en.rewardDataCentre.erCases.upload.reasons.employee)).toBeTruthy();
  fireEvent.change(screen.getByLabelText(en.rewardDataCentre.erCases.upload.reason),{target:{value:'Fictional upload from the ER register'}});
  expect((screen.getByRole('button',{name:/Save/}) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.submit(screen.getByRole('button',{name:/Save/}).closest('form')!);
  await waitFor(()=>expect(state.calls.apply).toHaveLength(1));
  expect(state.calls.apply[0]).toMatchObject({token:'tok-1',reason:'Fictional upload from the ER register'});
 });
});

describe('8144aa3b Rules › Eligibility',()=>{
 it.each(Object.keys(copies) as Locale[])('lists the IR / ER, Not eligible, PIP and Bonus eligibility rules in %s',async locale=>{
  state.locale=locale;
  render(<NextIntlClientProvider locale={locale} messages={copies[locale]} onError={error=>{throw error;}}>{await RewardRulesPage({searchParams:Promise.resolve({})})}</NextIntlClientProvider>);
  const copy=copies[locale].rewardDeskRules.rows;
  // Each eligibility rule names its own reference once.
  const refs=screen.getAllByRole('row').filter(r=>r.id.startsWith('eligibility-')).map(r=>r.querySelector('td:last-child')?.textContent??'');
  expect(refs.length).toBeGreaterThanOrEqual(4);expect(new Set(refs).size).toBe(refs.length);
  for(const [key,ref] of [['cases','ELIG-02'],['notEligible','ELIG-03'],['pipCases','ELIG-06'],['bonusEligibility','ELIG-07']] as const){
   const line=document.getElementById(`eligibility-${key}`)!;
   expect(line,key).toBeTruthy();
   expect(within(line).getByRole('rowheader').textContent).toBe(copy[key].title);
   expect(line.querySelector('td:last-child')!.textContent).toBe(ref);
   expect(line.querySelector('td span')!.textContent).toBeTruthy();
  }
  if(locale==='en'){
   expect(screen.getByText('Applied automatically')).toBeTruthy();
   expect(screen.getByText('An undecided PIP blocks the company form from opening')).toBeTruthy();
   expect(screen.getByText(/or an active IR \/ ER case\. IMPRO and PIP get no increment\./)).toBeTruthy();
   expect(document.body.textContent).not.toMatch(/IR\/ER/);
  }
 });
});
