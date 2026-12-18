// @vitest-environment jsdom
/** Board a40dcebd — Data Centre › Data sets › YER Branch (app/admin/rewards/data-centre/yer-branch-card.tsx and
 * yer-upload.tsx) against the approved plan and mockup: the summary "YER Branch for 2026: 3 of 4 bonus-eligible
 * employees assigned · 1 missing", the filters (company, YER Branch, segment, Missing only, search) kept in the address,
 * one keyset page with Employee, Company, HR branch, YER Branch, Bonus segment, Source (Upload, Edited, Copied from 2025)
 * and Updated; the missing values marked; Copy from 2025, the template and Upload; the row edit (reason once the company
 * form has opened); the upload preview with the plan's rejection reasons. Every label in all six locales. Fictional only. */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider,createTranslator} from 'next-intl';
import en from '../messages/en.json';import ms from '../messages/ms.json';import zh from '../messages/zh.json';import ta from '../messages/ta.json';import th from '../messages/th.json';import viCopy from '../messages/vi.json';
import type {RewardYerView} from '../packs/rewards/branch-ratings';

// Every locale's catalogue has English's shape (test/i18n-catalogs checks it). Typing each as English keeps the translator
// typed and avoids a union of six catalogue types, which grows past the compiler's instantiation depth (TS2589).
type Catalogue=typeof en;
const copies:Record<'en'|'ms'|'zh'|'ta'|'th'|'vi',Catalogue>={en,ms:ms as Catalogue,zh:zh as Catalogue,ta:ta as Catalogue,th:th as Catalogue,vi:viCopy as Catalogue};
const state=vi.hoisted(()=>({locale:'en' as string,previewed:[] as unknown[],saved:[] as unknown[]}));
vi.mock('next-intl/server',async()=>{const {createTranslator:make}=await import('next-intl');
 const load=async(locale:string)=>(await import(`../messages/${locale}.json`)).default;
 return{getTranslations:async(namespace?:string)=>make({locale:state.locale,messages:await load(state.locale),namespace:namespace as never})};});
vi.mock('next/navigation',()=>({useRouter:()=>({replace:vi.fn(),push:vi.fn(),refresh:vi.fn()})}));
vi.mock('@/components/action-navigate-form',()=>({ActionNavigateForm:({action,children,...props}:{action:(d:FormData)=>unknown;children?:import('react').ReactNode}&Record<string,unknown>)=>
 <form {...props} onSubmit={e=>{e.preventDefault();void action(new FormData(e.currentTarget));}}>{children}</form>}));
vi.mock('../app/admin/rewards/data-centre/yer-actions',()=>({
 saveYerRowAction:async(data:FormData)=>{state.saved.push(Object.fromEntries(data.entries()));return{navigate:'/admin/rewards/data-centre?tab=up#dc-yer'};},
 copyYerAction:async()=>({navigate:'/admin/rewards/data-centre?tab=up#dc-yer'}),
 previewYerUploadAction:async(year:number,csv:string)=>{state.previewed.push({year,csv});return{ok:true,value:{headers:true,unchanged:0,
  add:[{line:2,employeeCode:'P20114',employmentId:'e1',branchId:'b1',segment:'Sales'}],update:[],
  rejected:[{line:14,employeeCode:'P29999',reason:'notFound'},{line:87,employeeCode:'E10231',reason:'notBranchCompany'},{line:203,employeeCode:'P20410',reason:'branch',value:'BTW'}]}};},
 saveYerUploadAction:async()=>({ok:true,value:{added:1,updated:0,queued:false}}),
}));
import {YerBranchCard} from '../app/admin/rewards/data-centre/yer-branch-card';

afterEach(()=>{cleanup();state.previewed=[];state.saved=[];state.locale='en';});
const person=(n:number,extra:Partial<RewardYerView['rows'][number]>)=>({employmentId:`e${n}`,employeeCode:`P2010${n}`,name:`Fictional Person ${n}`,companyId:'c1',company:'Fictional Hardware Sdn Bhd',
 hrBranch:'Klang',branchId:'b1',branchCode:'KLG',branchName:'Klang',branchArchived:false,segment:'Sales',source:'upload' as const,revision:1,updatedAt:'2026-12-02T03:00:00.000Z',
 updatedByName:'Fictional Group Rewards',unitId:'u1',key:['Fictional Hardware Sdn Bhd',`Fictional Person ${n}`,`P2010${n}`,`e${n}`] as [string,string,string,string],...extra});
const view:RewardYerView={year:2026,canManage:true,total:4,missing:1,more:true,
 rows:[person(1,{}),person(2,{branchId:'b2',branchCode:'SAL',branchName:'Shah Alam',segment:'Non-sales',source:'edited'}),person(3,{branchId:'b3',branchCode:'IPH',branchName:'Ipoh',segment:'Non-exec',source:'copied'}),
  person(4,{hrBranch:'Penang',branchId:null,branchCode:null,branchName:null,branchArchived:null,segment:null,source:null,revision:null,updatedAt:null,updatedByName:null})],
 branches:[{id:'b1',code:'KLG',name:'Klang',companyId:'c1',rating:'ME'},{id:'b2',code:'SAL',name:'Shah Alam',companyId:'c1',rating:'AE'},{id:'b3',code:'IPH',name:'Ipoh',companyId:'c1',rating:null}],
 companies:[{id:'c1',name:'Fictional Hardware Sdn Bhd'}],previous:{year:2025,values:3}};
async function card(locale:keyof typeof copies='en',sp:Record<string,string>={tab:'up'},shown:RewardYerView=view,tab:'up'|'check'='up'){
 state.locale=locale;
 const element=await YerBranchCard({view:shown,sp,year:2026,tag:'en-GB',tab});
 return render(<NextIntlClientProvider locale={locale} messages={copies[locale]} onError={error=>{throw error;}}>{element}</NextIntlClientProvider>);
}
const yerRow=(code:string)=>document.querySelector(`[data-yer-row="${code}"]`) as HTMLElement;

describe('a40dcebd Data Centre YER Branch',()=>{
 it.each(Object.keys(copies) as (keyof typeof copies)[])('renders every label in %s',async locale=>{
  await card(locale,{tab:'up',panel:'yer-upload'});
  expect(document.querySelectorAll('[data-yer-row]')).toHaveLength(4);
  const t=createTranslator({locale,messages:copies[locale],namespace:'rewardBranchRatings'});
  expect(screen.getByRole('heading',{name:t('yer.title')})).toBeTruthy();
  expect(document.querySelector('[data-yer-upload]')).toBeTruthy();cleanup();
  await card(locale,{tab:'up',panel:'yer-copy',yedit:'e4'});
  expect(document.querySelector('[data-yer-copy]')).toBeTruthy();expect(document.querySelector('[data-yer-edit]')).toBeTruthy();cleanup();
  await card(locale,{tab:'check'},{...view,canManage:false},'check');
  expect(screen.getByText(t('yer.readOnly'))).toBeTruthy();
 });

 it('is read only for a PBP on the Data check tab: no edit, copy, template or upload, and its links stay on that tab',async()=>{
  await card('en',{tab:'check',panel:'yer-upload',yedit:'e2'},{...view,canManage:false},'check');
  expect(document.querySelectorAll('[data-yer-row]')).toHaveLength(4);
  expect(document.querySelector('[data-yer-read-only]')!.textContent).toBe('Read only: the people of the reviews where you are the PBP. Group Rewards keeps these values.');
  expect(document.querySelector('[data-yer-edit]')).toBeNull();expect(document.querySelector('[data-yer-upload]')).toBeNull();
  expect(screen.queryByRole('link',{name:'Edit'})).toBeNull();expect(screen.queryByRole('link',{name:'Copy from 2025'})).toBeNull();
  expect(screen.queryByRole('link',{name:'Download template'})).toBeNull();
  expect((document.querySelector('[data-yer-filters] input[name="tab"]') as HTMLInputElement).value).toBe('check');
  const next=screen.getByRole('link',{name:/Next page/}) as HTMLAnchorElement;
  expect(new URL(next.getAttribute('href')!,'http://in-app.invalid').searchParams.get('tab')).toBe('check');
 });

 it('shows the summary, the people with their source and the missing values, and the filters',async()=>{
  await card();
  expect(document.querySelector('[data-yer-summary]')!.textContent).toBe('YER Branch for 2026: 3 of 4 bonus-eligible employees assigned · 1 missing · missing values block the company form from being submitted');
  expect(within(yerRow('P20101')).getByText('KLG · Klang')).toBeTruthy();
  expect(within(yerRow('P20101')).getByText('Upload')).toBeTruthy();
  expect(within(yerRow('P20101')).getByText('Fictional Group Rewards · 2 Dec 2026')).toBeTruthy();
  expect(within(yerRow('P20102')).getByText('Edited')).toBeTruthy();
  expect(within(yerRow('P20103')).getByText('Copied from 2025')).toBeTruthy();
  expect(within(yerRow('P20104')).getAllByText('Missing')).toHaveLength(2);
  expect(within(yerRow('P20104')).getByText('Penang')).toBeTruthy();
  const filters=document.querySelector('[data-yer-filters]') as HTMLFormElement;
  expect(within(filters).getByRole('combobox',{name:'Company'})).toBeTruthy();
  expect(within(filters).getAllByRole('option').map(o=>o.textContent)).toEqual(expect.arrayContaining(['All YER Branches','KLG · Klang','All segments','Non-exec']));
  expect(within(filters).getByRole('checkbox')).toBeTruthy();
  expect(within(filters).getByRole('textbox',{name:'Search name or ID'})).toBeTruthy();
  // The next page continues after the last row's key; the edit link opens that row.
  const next=screen.getByRole('link',{name:/Next page/}) as HTMLAnchorElement;
  expect(JSON.parse(new URL(next.getAttribute('href')!,'http://in-app.invalid').searchParams.get('ya')!)).toEqual(view.rows[3].key);
  expect(within(yerRow('P20104')).getByRole('link',{name:'Edit'}).getAttribute('href')).toContain('yedit=e4');
  expect(screen.getByRole('link',{name:'Copy from 2025'})).toBeTruthy();
  expect(screen.getByRole('link',{name:'Download template'}).getAttribute('href')).toBe('/admin/rewards/data-centre/yer-template?year=2026&format=xlsx');
 });

 it('edits one row with its revision and an optional reason',async()=>{
  await card('en',{tab:'up',yedit:'e2'});
  const form=document.querySelector('[data-yer-edit]') as HTMLFormElement;
  fireEvent.change(within(form).getByRole('combobox',{name:'Bonus segment'}),{target:{value:'Sales'}});
  fireEvent.change(within(form).getByRole('textbox'),{target:{value:'Fictional move agreed with the PBP'}});
  fireEvent.submit(form);
  await waitFor(()=>expect(state.saved).toHaveLength(1));
  expect(state.saved[0]).toMatchObject({year:'2026',employmentId:'e2',branchId:'b2',segment:'Sales',revision:'1',reason:'Fictional move agreed with the PBP'});
 });

 it('previews an upload with the plan\'s rejection reasons before saving',async()=>{
  await card('en',{tab:'up',panel:'yer-upload'});
  const file=new File(['Employee ID,Name,Company,HR branch,YER Branch,Bonus segment\nP20114,Fictional,,,KLG,Sales\n'],'yer-branch-2026.csv',{type:'text/csv'});
  fireEvent.change(screen.getByLabelText('Excel or CSV file'),{target:{files:[file]}});
  await waitFor(()=>expect(screen.getByText('Upload preview · yer-branch-2026.csv')).toBeTruthy());
  expect(screen.getByText('1 to add')).toBeTruthy();expect(screen.getByText('3 rejected')).toBeTruthy();
  expect(screen.getByText('Employee ID not found')).toBeTruthy();
  expect(screen.getByText('Employee not in a branch-factor company')).toBeTruthy();
  expect(screen.getByText('YER Branch "BTW" is not in the Branch performance rating table for 2026')).toBeTruthy();
  expect((screen.getByRole('button',{name:'Save 1 row'}) as HTMLButtonElement).disabled).toBe(false);
 });
 // 6035dd7a: a person without a Data Centre value shows the live branch named by their employee record as their YER
 // Branch; only a person with neither (or without a segment) is marked missing.
 it.each(Object.keys(copies) as (keyof typeof copies)[])('shows the employee record\'s branch as the default YER Branch in %s',async locale=>{
  const shown:RewardYerView={...view,total:2,missing:1,more:false,rows:[
   person(5,{hrBranch:'klg',branchId:null,branchCode:null,branchName:null,branchArchived:null,defaultBranchId:'b1',defaultBranchCode:'KLG',defaultBranchName:'Klang',segment:'Sales',source:'edited',unitId:null}),
   person(6,{hrBranch:'klg',branchId:null,branchCode:null,branchName:null,branchArchived:null,defaultBranchId:'b1',defaultBranchCode:'KLG',defaultBranchName:'Klang',segment:null,source:null,revision:null,updatedAt:null,updatedByName:null,unitId:null})]};
  await card(locale,{tab:'up'},shown);
  const fromRecord=copies[locale].rewardBranchRatings.yer.fromRecord;
  expect(within(yerRow('P20105')).getByText('KLG · Klang')).toBeTruthy();
  expect(within(yerRow('P20105')).getByText(fromRecord)).toBeTruthy();
  expect(yerRow('P20105').className).not.toContain('bg-red-50');
  // The record's branch alone does not supply the segment: still missing.
  expect(within(yerRow('P20106')).getByText(fromRecord)).toBeTruthy();
  expect(yerRow('P20106').className).toContain('bg-red-50');
 });
});

