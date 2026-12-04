// @vitest-environment jsdom
/** Boards 36a2e10b + a40dcebd — Matrices › Branch factors › "Branch performance rating · 2026"
 * (app/admin/rewards/matrices/branch-rating-table.tsx) against the approved plan and mockup: one row per YER Branch
 * (code · name, System Labels tag, company, rating, headcount, the factor per segment "ME → 1.00 / 1.00 / 1.00", UA
 * shown as nil, supplied by "Siti (PBP) · 28 Nov 2026", note), the three checks (branches without a rating, YER Branches
 * used in Data Centre but missing here, branches with no employees), Copy branches from 2025, Upload with its preview
 * (to add / to update / rejected with the reason) and Add branch; edits are saved with a reason. A PBP sees it read
 * only. Every label in all six locales. Fictional companies and branches only. */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';import ms from '../messages/ms.json';import zh from '../messages/zh.json';import ta from '../messages/ta.json';import th from '../messages/th.json';import viCopy from '../messages/vi.json';
import type {RewardBranchRatingsView} from '../packs/rewards/branch-ratings';

const calls=vi.hoisted(()=>({saved:[] as unknown[],copied:[] as unknown[],previewed:[] as unknown[],uploaded:[] as unknown[],replace:[] as string[]}));
vi.mock('next/navigation',()=>({useRouter:()=>({replace:(href:string)=>calls.replace.push(href),push:vi.fn(),refresh:vi.fn()})}));
vi.mock('../app/admin/rewards/matrices/branch-rating-actions',()=>({
 saveBranchRatingRowsAction:async(year:number,rows:unknown,reason:string)=>{calls.saved.push({year,rows,reason});return{ok:true,value:{changed:1,queued:true}};},
 copyBranchRatingsAction:async(year:number,reason:string)=>{calls.copied.push({year,reason});return{ok:true,value:{added:3}};},
 previewBranchRatingUploadAction:async(year:number,csv:string)=>{calls.previewed.push({year,csv});return{ok:true,value:{headers:true,unchanged:1,
  add:[{line:2,id:null,revision:null,code:'PNG',name:'Fictional Penang',companyId:'c1',rating:'ME',note:null,systemLabelId:null,suppliedByPersonId:null}],update:[],
  rejected:[{line:3,code:'XX',reason:'company'}]}};},
 saveBranchRatingUploadAction:async(year:number,csv:string,reason:string)=>{calls.uploaded.push({year,csv,reason});return{ok:true,value:{changed:1,queued:false}};},
}));
import {BranchRatingTable} from '../app/admin/rewards/matrices/branch-rating-table';

const copies={en,ms,zh,ta,th,vi:viCopy};
afterEach(()=>{cleanup();calls.saved=[];calls.copied=[];calls.previewed=[];calls.uploaded=[];calls.replace=[];});
const factors={Sales:[0,8000,10000,12000,14000],'Non-sales':[0,9000,10000,11000,12000],'Non-exec':[0,9000,10000,11000,12000]};
const common={companyId:'c1',company:'Fictional Hardware Sdn Bhd',systemLabelId:null,systemLabel:null,suppliedByPersonId:null,suppliedByName:null,suppliedOn:null,note:null,archived:false,revision:1};
const view=(canManage:boolean):RewardBranchRatingsView=>({year:2026,canManage,
 rows:[{...common,id:'r1',code:'KLG',name:'Fictional Klang',systemLabelId:'l1',systemLabel:'KLG',rating:'ME',headcount:142,suppliedByPersonId:'p1',suppliedByName:'Fictional Siti',suppliedOn:'2026-11-28'},
  {...common,id:'r2',code:'SAL',name:'Fictional Shah Alam',rating:'AE',headcount:118,note:'Above target in Q4'},
  {...common,id:'r3',code:'IPH',name:'Fictional Ipoh',rating:null,headcount:96},
  {...common,id:'r4',code:'BTW',name:'Fictional Butterworth',rating:'UA',headcount:0,note:'Closed mid-year'},
  {...common,id:'r5',code:'OLD',name:'Fictional Old',rating:'BE',headcount:0,archived:true}],
 checks:{unrated:1,unratedWithStaff:1,missing:1,empty:1},labels:[{id:'l1',value:'KLG',label:'Fictional Klang'}],
 companies:[{id:'c1',name:'Fictional Hardware Sdn Bhd',branchFactor:true}],pbps:[{personId:'p1',name:'Fictional Siti'}],previous:{year:2025,branches:4,reviewBranches:0}});
function table(locale:keyof typeof copies='en',canManage=true){
 return render(<NextIntlClientProvider locale={locale} messages={copies[locale]} onError={error=>{throw error;}}>
  <BranchRatingTable year={2026} view={view(canManage)} factors={factors}/></NextIntlClientProvider>);
}
const row=(code:string)=>document.querySelector(`[data-branch-row="${code}"]`) as HTMLElement;

describe('36a2e10b Branch performance rating table',()=>{
 it.each(Object.keys(copies) as (keyof typeof copies)[])('renders every label in %s',locale=>{
  table(locale);
  expect(document.querySelectorAll('[data-branch-checks] span')).toHaveLength(3);
  fireEvent.click(screen.getAllByRole('button')[1]);expect(document.querySelector('[data-branch-upload]')).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button')[0]);expect(document.querySelector('[data-branch-copy]')).toBeTruthy();
  expect(screen.getByText(copies[locale].rewardBranchRatings.footer)).toBeTruthy();
 });

 it('shows each branch, its factor per segment, UA as nil, who supplied it and the three checks',()=>{
  table();
  expect(screen.getByRole('heading',{name:'Branch performance rating · 2026'})).toBeTruthy();
  expect(within(row('KLG')).getByText('ME → 1.00 / 1.00 / 1.00')).toBeTruthy();
  expect(within(row('KLG')).getByText('System Labels')).toBeTruthy();
  expect(within(row('SAL')).getByText('AE → 1.20 / 1.10 / 1.10')).toBeTruthy();
  expect(within(row('BTW')).getByText('UA → nil')).toBeTruthy();
  expect(within(row('IPH')).getAllByText('—').length).toBeGreaterThan(0);
  expect(within(row('KLG')).getByText('142')).toBeTruthy();
  expect(screen.getByText('Branches without a rating: 1')).toBeTruthy();
  expect(screen.getByText('YER Branches used in Data Centre but missing here: 1')).toBeTruthy();
  expect(screen.getByText('Branches with no employees assigned: 1')).toBeTruthy();
  expect(screen.getByText('1 archived branch')).toBeTruthy();
  expect(screen.getByRole('button',{name:'Copy branches from 2025'})).toBeTruthy();
 });

 it('is read only for a PBP: no buttons, no selects, ratings and supplied-by shown as text',()=>{
  table('en',false);
  expect(screen.queryByRole('button',{name:'Add branch'})).toBeNull();
  expect(screen.queryAllByRole('combobox')).toHaveLength(0);
  expect(within(row('KLG')).getByText('Fictional Siti (PBP) · 28 Nov 2026')).toBeTruthy();
  expect(within(row('IPH')).getByText('Not rated')).toBeTruthy();
 });

 it('saves the changed rows with a reason and keeps the page frame',async()=>{
  table();
  fireEvent.change(screen.getByRole('combobox',{name:'Rating for IPH'}),{target:{value:'BE'}});
  const save=screen.getByRole('button',{name:'Save changes'}) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  expect(screen.getByText('1 unsaved change')).toBeTruthy();
  fireEvent.change(within(document.querySelector('[data-branch-save]') as HTMLElement).getByRole('textbox'),{target:{value:'Fictional 9+3 results agreed'}});
  expect(save.disabled).toBe(false);fireEvent.click(save);
  await waitFor(()=>expect(calls.saved).toHaveLength(1));
  expect(calls.saved[0]).toMatchObject({year:2026,reason:'Fictional 9+3 results agreed',rows:[{id:'r3',revision:1,code:'IPH',rating:'BE',archive:false}]});
  await waitFor(()=>expect(screen.getByText('1 branch saved. Open reviews that use them are being recalculated and their approvers told.')).toBeTruthy());
  expect(calls.replace).toHaveLength(1);
 });

 it('adds a branch, copies last year\'s list and previews an upload before saving it',async()=>{
  table();
  fireEvent.click(screen.getByRole('button',{name:'Add branch'}));
  expect(row('new')).toBeTruthy();
  fireEvent.click(within(row('new')).getByRole('button',{name:'Remove'}));expect(row('new')).toBeNull();

  fireEvent.click(screen.getByRole('button',{name:'Copy branches from 2025'}));
  const copy=document.querySelector('[data-branch-copy]') as HTMLElement;
  expect(within(copy).getByText(/Adds 4 branches from 2025/)).toBeTruthy();
  fireEvent.change(within(copy).getByRole('textbox'),{target:{value:'Fictional copy of last year'}});
  fireEvent.click(within(copy).getByRole('button',{name:'Copy'}));
  await waitFor(()=>expect(calls.copied).toEqual([{year:2026,reason:'Fictional copy of last year'}]));

  fireEvent.click(screen.getByRole('button',{name:'Upload'}));
  const input=screen.getByLabelText('Excel or CSV file') as HTMLInputElement;
  const file=new File(['YER Branch code,YER Branch name,Company,Rating,Note\nPNG,Fictional Penang,Fictional Hardware Sdn Bhd,ME,\n'],'branches.csv',{type:'text/csv'});
  fireEvent.change(input,{target:{files:[file]}});
  await waitFor(()=>expect(screen.getByText('Upload preview · branches.csv')).toBeTruthy());
  expect(screen.getByText('1 to add')).toBeTruthy();expect(screen.getByText('1 rejected')).toBeTruthy();expect(screen.getByText('Company not found')).toBeTruthy();
  const preview=document.querySelector('[data-branch-upload-preview]') as HTMLElement;
  fireEvent.change(within(preview).getByRole('textbox'),{target:{value:'Fictional branch list from the PBP'}});
  fireEvent.click(within(preview).getByRole('button',{name:'Save 1 row'}));
  await waitFor(()=>expect(calls.uploaded).toHaveLength(1));
  expect(calls.uploaded[0]).toMatchObject({year:2026,reason:'Fictional branch list from the PBP'});
 });
});
