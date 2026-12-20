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

const calls=vi.hoisted(()=>({saved:[] as unknown[],copied:[] as unknown[],previewed:[] as unknown[],uploaded:[] as unknown[],replace:[] as string[],
 people:[] as unknown[][],numbersOnly:false,failed:false}));
vi.mock('next/navigation',()=>({useRouter:()=>({replace:(href:string)=>calls.replace.push(href),push:vi.fn(),refresh:vi.fn()})}));
vi.mock('../app/admin/rewards/matrices/branch-rating-actions',()=>({
 saveBranchRatingRowsAction:async(year:number,rows:unknown,reason:string)=>{calls.saved.push({year,rows,reason});return{ok:true,value:{changed:1,queued:true}};},
 copyBranchRatingsAction:async(year:number,reason:string)=>{calls.copied.push({year,reason});return{ok:true,value:{added:3}};},
 previewBranchRatingUploadAction:async(year:number,csv:string)=>{calls.previewed.push({year,csv});return{ok:true,value:{headers:true,unchanged:1,
  add:[{line:2,id:null,revision:null,code:'PNG',name:'Fictional Penang',companyId:'c1',rating:'ME',note:null,systemLabelId:null,suppliedByPersonId:null}],update:[],
  rejected:[{line:3,code:'XX',reason:'company'}]}};},
 saveBranchRatingUploadAction:async(year:number,csv:string,reason:string)=>{calls.uploaded.push({year,csv,reason});return{ok:true,value:{changed:1,queued:false}};},
 // 6035dd7a: the headcount side panel's keyset page.
 branchHeadcountPeopleAction:async(year:number,kind:string,branchId:string|null,after:string[]|null)=>{calls.people.push([year,kind,branchId,after]);
  if(calls.failed)return{ok:false,error:'Fictional read failure'};
  if(calls.numbersOnly)return{ok:true,value:null};
  const person=(n:number,extra:Record<string,unknown>={})=>({employmentId:`e${n}`,name:`Fictional Person ${n}`,employeeCode:`HC-${n}`,company:'Fictional Hardware Sdn Bhd',grade:'12',
   segment:'Sales',eligible:true,reason:null,source:'datacentre',branchCode:'KLG',key:[`Fictional Person ${n}`,`HC-${n}`,`e${n}`],...extra});
  return{ok:true,value:{year,kind,branchId,refDate:'2026-12-08',provisional:true,canManage:true,branch:null,total:3,more:!after,
   rows:after?[person(3,{source:'employee_record'})]:[person(1),person(2,{eligible:false,reason:'er_case',segment:'Non-sales',source:'employee_record'})]}};},
}));
import {BranchRatingTable} from '../app/admin/rewards/matrices/branch-rating-table';

const copies={en,ms,zh,ta,th,vi:viCopy};
afterEach(()=>{cleanup();calls.saved=[];calls.copied=[];calls.previewed=[];calls.uploaded=[];calls.replace=[];calls.people=[];calls.numbersOnly=false;calls.failed=false;});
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
function table(locale:keyof typeof copies='en',canManage=true,shape:(v:RewardBranchRatingsView)=>RewardBranchRatingsView=v=>v){
 return render(<NextIntlClientProvider locale={locale} messages={copies[locale]} onError={error=>{throw error;}}>
  <BranchRatingTable year={2026} view={shape(view(canManage))} factors={factors}/></NextIntlClientProvider>);
}
// 6035dd7a: the count from employee records (Provisional before 31 December), Bonus-eligible per row and the
// reconciliation; `differs` adds a person whose Data Centre value names another company's branch.
const counted=(differs=false)=>(v:RewardBranchRatingsView):RewardBranchRatingsView=>({...v,
 rows:v.rows.map(r=>({...r,bonusEligible:r.archived?null:({KLG:130,SAL:118,IPH:null,BTW:0} as Record<string,number|null>)[r.code]??null})),
 count:{refDate:'2026-12-08',finalOn:'2026-12-31',provisional:true,total:differs?371:370,untagged:14,crossCompany:differs?1:0,tagged:356,fromRecord:300,companies:1}});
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

describe('6035dd7a headcount from employee records',()=>{
 it('shows Provisional, Bonus-eligible, the untagged alert, the archive hint and a matching check line',()=>{
  table('en',true,counted());
  expect(document.querySelector('[data-count-chip]')!.textContent).toBe('Provisional · counted as at 8 Dec 2026, final on 31 Dec 2026');
  expect(screen.getByRole('columnheader',{name:'Bonus-eligible'})).toBeTruthy();
  expect([...document.querySelectorAll('[data-bonus-eligible]')].slice(0,4).map(c=>c.textContent)).toEqual(['130','118','—','0']);
  const alert=document.querySelector('[data-branch-untagged]') as HTMLElement;
  expect(within(alert).getByText(/Employees in branch-factor companies with no YER Branch: 14/)).toBeTruthy();
  expect(within(alert).getByRole('link',{name:'Tag them in Data Centre'}).getAttribute('href')).toBe('/admin/rewards/data-centre?tab=up&ym=1#dc-yer');
  // Only a live row with nobody counted says it can be archived.
  expect(within(row('BTW')).getByText('No employees: can be archived')).toBeTruthy();
  expect(within(row('KLG')).queryByText('No employees: can be archived')).toBeNull();
  const check=document.querySelector('[data-branch-reconciliation]') as HTMLElement;
  expect(check.getAttribute('data-matches')).toBe('true');
  expect(within(check).getByText(/branch headcount 356 \+ untagged 14 = 370 active employees/)).toBeTruthy();
  expect(within(check).getByText('Matches')).toBeTruthy();
 });

 it('says Final once the year is over',()=>{
  table('en',false,v=>({...counted()(v),count:{...counted()(v).count!,refDate:'2026-12-31',provisional:false}}));
  expect(document.querySelector('[data-count-chip]')!.textContent).toBe('Final · counted as at 31 Dec 2026');
 });

 it('opens the people a headcount counts, reads more on request and closes on Escape',async()=>{
  table('en',false,counted());
  fireEvent.click(screen.getByRole('button',{name:'See the 142 people counted for KLG'}));
  const panel=await waitFor(()=>{const p=document.querySelector('[data-branch-headcount-panel]') as HTMLElement;expect(p).toBeTruthy();expect(p.querySelectorAll('[data-panel-person]')).toHaveLength(2);return p;});
  expect(calls.people).toEqual([[2026,'branch','r1',null]]);
  expect(within(panel).getByRole('dialog',{name:'KLG · Fictional Klang · 142 people'})).toBeTruthy();
  expect(within(panel).getByText('Fictional Hardware Sdn Bhd · as at 8 Dec 2026 (provisional)')).toBeTruthy();
  const second=panel.querySelector('[data-panel-person="HC-2"]') as HTMLElement;
  expect(within(second).getByText('No')).toBeTruthy();expect(within(second).getByText('IR / ER case')).toBeTruthy();
  expect(within(second).getByText('Non-sales')).toBeTruthy();expect(within(second).getByText('YER Branch from the employee record')).toBeTruthy();
  fireEvent.click(within(panel).getByRole('button',{name:'Show more'}));
  await waitFor(()=>expect(panel.querySelectorAll('[data-panel-person]')).toHaveLength(3));
  expect(calls.people[1]).toEqual([2026,'branch','r1',['Fictional Person 2','HC-2','e2']]);
  fireEvent.keyDown(window,{key:'Escape'});
  expect(document.querySelector('[data-branch-headcount-panel]')).toBeNull();
 });

 it('lists the untagged people, and those of another company\'s branch when the check line differs',async()=>{
  table('en',true,counted(true));
  const check=document.querySelector('[data-branch-reconciliation]') as HTMLElement;
  expect(check.getAttribute('data-matches')).toBe('false');
  expect(within(check).getByText('Does not match')).toBeTruthy();
  expect(within(check).getByText(/1 person has a Data Centre YER Branch of another company's branch/)).toBeTruthy();
  fireEvent.click(within(check).getByRole('button',{name:'See who'}));
  await waitFor(()=>expect(calls.people).toEqual([[2026,'cross',null,null]]));
  expect(await screen.findByRole('dialog',{name:"Another company's branch · 1 person"})).toBeTruthy();
  expect(screen.getAllByText('Data Centre YER Branch KLG belongs to another company').length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button',{name:'Close'}));
  fireEvent.click(within(document.querySelector('[data-branch-untagged]') as HTMLElement).getByRole('button',{name:'See who'}));
  await waitFor(()=>expect(calls.people[1]).toEqual([2026,'untagged',null,null]));
  expect(await screen.findByRole('dialog',{name:'No YER Branch · 14 people'})).toBeTruthy();
 });

 it('shows the numbers only to someone who may not see names, and the error when the read fails',async()=>{
  calls.numbersOnly=true;
  table('en',false,counted());
  fireEvent.click(screen.getByRole('button',{name:'See the 118 people counted for SAL'}));
  await waitFor(()=>expect(document.querySelector('[data-branch-panel-numbers]')).toBeTruthy());
  expect(document.querySelectorAll('[data-panel-person]')).toHaveLength(0);
  cleanup();calls.numbersOnly=false;calls.failed=true;
  table('en',false,counted());
  fireEvent.click(screen.getByRole('button',{name:'See the 118 people counted for SAL'}));
  expect((await screen.findByRole('alert')).textContent).toBe('Fictional read failure');
 });

 it.each(Object.keys(copies) as (keyof typeof copies)[])('renders the count, the check line and the panel in %s',async locale=>{
  table(locale,true,counted(true));
  expect(document.querySelector('[data-count-chip]')!.textContent).toBeTruthy();
  expect(screen.getByText(copies[locale].rewardBranchRatings.count.how)).toBeTruthy();
  expect(screen.getByText(copies[locale].rewardBranchRatings.check.help)).toBeTruthy();
  fireEvent.click(within(row('KLG')).getByRole('button',{name:/KLG/}));
  await waitFor(()=>expect(document.querySelectorAll('[data-panel-person]')).toHaveLength(2));
  expect(screen.getByText(copies[locale].rewardBranchRatings.panel.namesOnly)).toBeTruthy();
  expect(screen.getByText(copies[locale].rewardBranchRatings.panel.reasons.er_case)).toBeTruthy();
 });
});
