// @vitest-environment jsdom
/** Boards 3d3b46d4 + 7662ab33 — Cycle readiness › Companies table (app/admin/rewards/cycle-readiness/companies.tsx) against
 * the approved mockup: instant filters with no Filter button, Business Unit code with its name below, nine ticks and
 * crosses (a cross links to where it is fixed and says what is missing), status, opened on / by, Open all Ready without a
 * reason, and a reason dialog listing what fails when a chosen company is not ready. Fictional companies only. */
import {afterEach,beforeAll,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within,waitFor} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';import ms from '../messages/ms.json';import zh from '../messages/zh.json';import ta from '../messages/ta.json';import th from '../messages/th.json';import viCopy from '../messages/vi.json';
import type {RewardCompanyRow} from '../packs/rewards/readiness-model';

const calls=vi.hoisted(()=>({open:[] as {cycleId:string;unitIds:string[];reason?:string}[],redraw:[] as string[]}));
vi.mock('next/link',()=>({default:({children,...props}:{children?:import('react').ReactNode}&Record<string,unknown>)=><a {...props}>{children}</a>}));
// After opening, the tab redraws in place (redrawPageKeepingFrame: router.replace of the current address, no scroll).
vi.mock('next/navigation',()=>({useRouter:()=>({replace:(href:string)=>{calls.redraw.push(href);},push:vi.fn()})}));
vi.mock('../app/admin/rewards/cycle-readiness/actions',()=>({openCompaniesAction:async(input:{cycleId:string;unitIds:string[];reason?:string})=>{calls.open.push(input);return{ok:true,opened:input.unitIds.length,refused:[]};}}));
import {CompaniesTable} from '../app/admin/rewards/cycle-readiness/companies';

const copies={en,ms,zh,ta,th,vi:viCopy};
beforeAll(()=>{
 HTMLDialogElement.prototype.showModal=function(this:HTMLDialogElement){this.setAttribute('open','');};
 HTMLDialogElement.prototype.close=function(this:HTMLDialogElement){this.removeAttribute('open');this.dispatchEvent(new Event('close'));};
});
afterEach(()=>{cleanup();calls.open=[];calls.redraw=[];});
const base:RewardCompanyRow={unitId:'u1',companyId:'c1',company:'Fictional Company 01',businessUnitCode:'CHCE',businessUnitName:'Fictional Construction Engineering',planType:'standard',
 snapshotDate:'2026-09-30',opened:false,openedAt:null,openedByName:null,openReason:null,failing:[],missingRoles:[],dataBlockers:0,canOpen:true};
const rows:RewardCompanyRow[]=[
 base,
 {...base,unitId:'u2',companyId:'c2',company:'Fictional Company 02',failing:['pat','companyCeo','approvalRoles','dataBlockers'],missingRoles:['ec','payroll'],dataBlockers:2},
 {...base,unitId:'u3',companyId:'c3',company:'Fictional Company 03',businessUnitCode:'CHGB',businessUnitName:'Fictional Group Berhad',failing:['bonusMatrix']},
 {...base,unitId:'u4',companyId:'c4',company:'Fictional Company 04',businessUnitCode:'CHGB',businessUnitName:'Fictional Group Berhad',opened:true,openedAt:'2026-10-02T02:00:00.000Z',openedByName:'Fictional Rewards Lead',canOpen:false},
 {...base,unitId:'u5',companyId:'c5',company:'Fictional Company 05',opened:true,canOpen:false},
];
function show(locale:keyof typeof copies='en',props:Partial<Parameters<typeof CompaniesTable>[0]>={}){
 return render(<NextIntlClientProvider locale={locale} messages={copies[locale]} onError={error=>{throw error;}}>
  <CompaniesTable cycleId="cycle-1" year={2026} cycleOpen rows={rows} locale={locale} checklist {...props}/></NextIntlClientProvider>);
}
const t=en.rewardReadiness.companies;
const body=()=>document.querySelector('tbody')!;
const shownCompanies=()=>within(body()).getAllByRole('row').map(r=>within(r).getAllByRole('cell')[1].textContent);

describe('3d3b46d4 Cycle readiness › Companies',()=>{
 it.each(Object.keys(copies) as (keyof typeof copies)[])('renders every label in %s',locale=>{
  show(locale);expect(within(body()).getAllByRole('row')).toHaveLength(5);
 });
 it('shows Business Unit code with its name, the nine checks, status and who opened it',()=>{
  show();
  const first=within(body()).getAllByRole('row')[0];
  expect(within(first).getByText('CHCE')).toBeTruthy();expect(within(first).getByText('Fictional Construction Engineering')).toBeTruthy();
  expect(within(first).getAllByRole('listitem')).toHaveLength(9);expect(within(first).queryAllByRole('link').filter(a=>a.getAttribute('title'))).toHaveLength(0);
  expect(within(first).getByText(t.status.ready)).toBeTruthy();
  const second=within(body()).getAllByRole('row')[1];
  const pat=within(second).getByRole('link',{name:new RegExp(t.checks.pat)});
  expect(pat.getAttribute('href')).toBe('/admin/rewards/pat-inputs');expect(pat.getAttribute('title')).toBe('PAT inputs are not confirmed for 2026');
  expect(within(second).getByRole('link',{name:new RegExp(t.checks.approvalRoles)}).getAttribute('title')).toBe('Approval roles missing: Executive Chairman, Payroll');
  const blockers=within(second).getByRole('link',{name:/2 blockers/});
  expect(blockers.getAttribute('href')).toBe('/admin/rewards/data-centre?tab=check');expect(blockers.getAttribute('title')).toBe('2 data blockers in Data Centre');
  expect(within(second).getByRole('link',{name:new RegExp(t.checks.companyCeo)}).getAttribute('href')).toBe('/admin/rewards/organisation');
  expect(within(second).getByText(t.status.notReady)).toBeTruthy();
  const opened=within(body()).getAllByRole('row')[3];
  expect(within(opened).getByText(t.status.opened)).toBeTruthy();expect(within(opened).getByText('Fictional Rewards Lead')).toBeTruthy();expect(within(opened).getByText('2 Oct 2026')).toBeTruthy();
  // Opened before tracking: date and name were not recorded.
  expect(within(within(body()).getAllByRole('row')[4]).getAllByText(t.notRecorded)).toHaveLength(2);
  // No "Done before tracking began" wording anywhere (7662ab33).
  expect(document.body.textContent).not.toContain('Done before tracking began');
 });
 it('applies filters as they are chosen, with no Filter button',()=>{
  show();
  expect(screen.queryByRole('button',{name:/^Filter$/})).toBeNull();
  expect(screen.getByRole('radio',{name:`${t.status.notReady} 2`})).toBeTruthy();expect(screen.getByRole('radio',{name:`${t.status.ready} 1`})).toBeTruthy();
  fireEvent.change(screen.getByLabelText(t.filters.businessUnit),{target:{value:'CHGB'}});
  expect(shownCompanies()).toEqual(['Fictional Company 03','Fictional Company 04']);
  fireEvent.click(screen.getByRole('radio',{name:new RegExp(`^${t.status.notReady}`)}));
  expect(shownCompanies()).toEqual(['Fictional Company 03']);
  fireEvent.change(screen.getByLabelText(t.filters.businessUnit),{target:{value:''}});
  fireEvent.change(screen.getByLabelText(t.filters.search),{target:{value:'company 02'}});
  expect(shownCompanies()).toEqual(['Fictional Company 02']);
  fireEvent.change(screen.getByLabelText(t.filters.search),{target:{value:'nobody'}});
  expect(screen.getByText(t.noMatch)).toBeTruthy();
 });
 it('opens every Ready company straight away, without a reason',async()=>{
  show();
  fireEvent.click(screen.getByRole('button',{name:'Open all Ready (1)'}));
  await waitFor(()=>expect(calls.open).toEqual([{cycleId:'cycle-1',unitIds:['u1'],reason:undefined}]));
  await waitFor(()=>expect(calls.redraw).toHaveLength(1));
  expect(screen.getByRole('status').textContent).toContain('1 company was opened to its Company CEO.');
 });
 it('asks for a reason and lists what fails before opening a company that is not ready',async()=>{
  show();
  fireEvent.click(screen.getByRole('checkbox',{name:'Select Fictional Company 02'}));
  fireEvent.click(screen.getByRole('button',{name:'Open selected (1)'}));
  const dialog=document.querySelector('dialog')!;expect(dialog.hasAttribute('open')).toBe(true);
  expect(within(dialog).getByRole('heading').textContent).toBe('Open Fictional Company 02 to its Company CEO?');
  expect(within(dialog).getByText('Fictional Company 02 has 4 checks that do not pass:')).toBeTruthy();
  expect(within(dialog).getAllByRole('listitem').map(li=>li.textContent)).toEqual(['PAT inputs are not confirmed for 2026','No active Company CEO','Approval roles missing: Executive Chairman, Payroll','2 data blockers in Data Centre']);
  const submit=within(dialog).getByRole('button',{name:t.dialog.submit});expect(submit).toBeDisabled();
  fireEvent.change(within(dialog).getByLabelText(t.dialog.reason),{target:{value:'Fictional board agreed to open now'}});
  expect(submit).toBeEnabled();fireEvent.click(submit);
  await waitFor(()=>expect(calls.open).toEqual([{cycleId:'cycle-1',unitIds:['u2'],reason:'Fictional board agreed to open now'}]));
  await waitFor(()=>expect(dialog.hasAttribute('open')).toBe(false));
 });
 it('c0d8f827: lists a company without a review as "Review not created", with a link to Review Plans and only the checks that need no review',async()=>{
  const none:RewardCompanyRow={...base,unitId:null,companyId:'c6',company:'Fictional Company 06',snapshotDate:null,failing:['pat','salaryStructure'],canOpen:false};
  show('en',{rows:[...rows,none]});
  const row=within(body()).getAllByRole('row')[5];
  expect(within(row).getByText(t.status.noReview)).toBeTruthy();
  expect(within(row).getByRole('link',{name:new RegExp(t.noReviewLink)}).getAttribute('href')).toBe('/admin/rewards/review-plans');
  expect(within(row).queryByRole('link',{name:'Fictional Company 06'})).toBeNull();
  expect(within(row).getAllByRole('listitem').map(li=>li.textContent?.replace(/^[✓✗]\s*/,'').replace(/^Not passing:\s*/,'').replace(/^Passing:\s*/,'').trim()))
   .toEqual(['PAT','Salary structure','Bonus matrix','Company CEO','BU CEO','PBP']);
  expect(within(row).getByRole('link',{name:new RegExp(t.checks.pat)}).getAttribute('href')).toBe('/admin/rewards/pat-inputs');
  expect(within(row).queryByRole('checkbox')).toBeNull();
  expect(screen.getByRole('radio',{name:`${t.status.noReview} 1`})).toBeTruthy();
  fireEvent.click(screen.getByRole('radio',{name:new RegExp(`^${t.status.noReview}`)}));
  expect(shownCompanies()).toEqual(['Fictional Company 06'+t.noReviewLink+' ›']);
  // Open all Ready and Select all leave it out.
  fireEvent.click(screen.getByRole('radio',{name:new RegExp(`^${t.status.all}`)}));
  fireEvent.click(screen.getByRole('button',{name:'Open all Ready (1)'}));
  await waitFor(()=>expect(calls.open).toEqual([{cycleId:'cycle-1',unitIds:['u1'],reason:undefined}]));
 });
 it('cannot open anything before the cycle is open, and points to the Checklist',()=>{
  show('en',{cycleOpen:false});
  expect(screen.getByRole('button',{name:'Open all Ready (1)'})).toBeDisabled();
  expect(screen.getByText(t.cycleClosed)).toBeTruthy();
  expect(screen.getByRole('link',{name:new RegExp(t.toChecklist)}).getAttribute('href')).toBe('/admin/rewards/cycle-readiness?cycle=cycle-1');
  // Opened companies and those the viewer does not configure have no box to tick.
  expect(screen.queryByRole('checkbox',{name:'Select Fictional Company 04'})).toBeNull();
 });
});
