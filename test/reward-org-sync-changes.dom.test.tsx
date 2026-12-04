// @vitest-environment jsdom
/** Board 3ce28eef — Organisation & route › Organisation changes (app/admin/rewards/organisation/changes.tsx) against the
 * approved plan: the notice ("3 changes since 28 Nov: 1 new company, 1 moved, 1 not listed") with a Review link per
 * change and Mark reviewed for Group Rewards only; the row flags (New, Moved from [BU] on [date], Renamed from, Moves to
 * [BU] on [date], no review yet, a blocked move); and "Organisation changed after release – apply to this review?" with
 * Apply / Keep and a reason, posted to the decision action. Every label in all six locales. Fictional companies only. */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';import ms from '../messages/ms.json';import zh from '../messages/zh.json';import ta from '../messages/ta.json';import th from '../messages/th.json';import viCopy from '../messages/vi.json';
import type {RewardOrgChange,RewardOrgChanges} from '../packs/rewards/organisation-model';

const calls=vi.hoisted(()=>({reviewed:[] as Record<string,string>[],decided:[] as Record<string,string>[]}));
vi.mock('next/navigation',()=>({useRouter:()=>({replace:vi.fn(),push:vi.fn(),refresh:vi.fn()})}));
vi.mock('@/components/action-navigate-form',()=>({ActionNavigateForm:({action,children,...props}:{action:(d:FormData)=>unknown;children?:import('react').ReactNode}&Record<string,unknown>)=>
 <form {...props} onSubmit={e=>{e.preventDefault();void action(new FormData(e.currentTarget));}}>{children}</form>}));
vi.mock('../app/admin/rewards/organisation/actions',()=>({
 markOrgChangesReviewedAction:async(data:FormData)=>{calls.reviewed.push(Object.fromEntries(data.entries()) as Record<string,string>);return{navigate:'/admin/rewards/organisation'};},
 decideOrgChangeAction:async(data:FormData)=>{calls.decided.push(Object.fromEntries(data.entries()) as Record<string,string>);return{navigate:'/admin/rewards/organisation'};},
}));
import {OrgChangesNotice,OrgRowFlags} from '../app/admin/rewards/organisation/changes';

const copies={en,ms,zh,ta,th,vi:viCopy};
afterEach(()=>{cleanup();calls.reviewed=[];calls.decided=[];});
const base={reviewed:false,pending:false,unitFollow:null,detectedAt:'2026-11-28T02:00:00.000Z',effectiveOn:'2026-11-28',source:'group_structure'} as const;
const items:RewardOrgChange[]=[
 {...base,id:'x1',companyId:'c1',company:'Fictional Company 05',kind:'new',before:null,after:{company:'Fictional Company 05',businessUnitId:'b1',businessUnit:'Fictional BU Alpha'}},
 {...base,id:'x2',companyId:'c2',company:'Fictional Company 02',kind:'moved',before:{businessUnitId:'b1',businessUnit:'Fictional BU Alpha'},after:{businessUnitId:'b2',businessUnit:'Fictional BU Beta'},unitFollow:'after_release',pending:true},
 {...base,id:'x3',companyId:'c3',company:'Fictional Company 03',kind:'not_listed',before:{businessUnit:'Fictional BU Beta'},after:{reason:'archived'},source:'company'},
];
const changes:RewardOrgChanges={since:'2026-11-28T02:00:00.000Z',total:3,counts:{new:1,moved:1,not_listed:1},pending:1,items};
function notice(locale:keyof typeof copies='en',canEdit=true,value:RewardOrgChanges=changes){
 return render(<NextIntlClientProvider locale={locale} messages={copies[locale]} onError={error=>{throw error;}}>
  <OrgChangesNotice year={2026} cycleId="cycle-1" changes={value} canEdit={canEdit} locale={locale}/></NextIntlClientProvider>);
}
function flags(locale:keyof typeof copies='en',canEdit=true,list:RewardOrgChange[]=[items[1]],extra:{next?:{businessUnit:string|null;effectiveOn:string}|null;hasReview?:boolean}={}){
 return render(<NextIntlClientProvider locale={locale} messages={copies[locale]} onError={error=>{throw error;}}>
  <OrgRowFlags cycleId="cycle-1" companyId="c2" flags={list} next={extra.next??null} hasReview={extra.hasReview??true} canEdit={canEdit} locale={locale}/></NextIntlClientProvider>);
}

describe('3ce28eef Organisation changes',()=>{
 it.each(Object.keys(copies) as (keyof typeof copies)[])('renders every label in %s',locale=>{
  notice(locale);expect(within(screen.getByTestId('org-changes')).getAllByRole('listitem')).toHaveLength(3);cleanup();
  flags(locale,true,items,{next:{businessUnit:'Fictional BU Gamma',effectiveOn:'2026-12-31'},hasReview:false});
  expect(screen.getByTestId('org-decision')).toBeTruthy();
 });
 it('summarises the changes since the oldest unreviewed one, each with a Review link to its row',()=>{
  notice();
  expect(screen.getByText(/3 changes since 28 Nov 2026: 1 new company, 1 moved, 1 not listed/)).toBeTruthy();
  expect(screen.getByText('1 review past Draft waits for a decision')).toBeTruthy();
  const links=screen.getAllByRole('link',{name:en.rewardOrganisation.sync.review});
  expect(links.map(a=>a.getAttribute('href'))).toEqual(['#org-c1','#org-c2','#org-not-listed']);
  expect(screen.getByText('Fictional Company 02: moved from Fictional BU Alpha to Fictional BU Beta on 28 Nov 2026')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:en.rewardOrganisation.sync.markAll}));
  expect(calls.reviewed).toEqual([{cycleId:'cycle-1',year:'2026'}]);
 });
 it('marks one change reviewed, and shows no commands to a read-only viewer',()=>{
  notice();fireEvent.click(screen.getAllByRole('button',{name:en.rewardOrganisation.sync.markOne})[0]);
  expect(calls.reviewed).toEqual([{cycleId:'cycle-1',year:'2026',changeId:'x1'}]);cleanup();
  notice('en',false);expect(screen.queryByRole('button')).toBeNull();
 });
 it('shows nothing when there is nothing to review',()=>{
  notice('en',true,{since:null,total:0,counts:{},pending:0,items:[]});expect(screen.queryByTestId('org-changes')).toBeNull();
 });
 it('flags a row: new, moved with the old Business Unit and date, renamed, a dated move to come, no review yet, a blocked move',()=>{
  const renamed:RewardOrgChange={...base,id:'x4',companyId:'c2',company:'Fictional Company 02',kind:'renamed',before:{company:'Fictional Company Two'},after:{company:'Fictional Company 02'}};
  const blocked:RewardOrgChange={...items[1],id:'x5',unitFollow:'blocked',pending:false};
  flags('en',true,[items[0],blocked,renamed],{next:{businessUnit:'Fictional BU Gamma',effectiveOn:'2026-12-31'},hasReview:false});
  const t=en.rewardOrganisation.sync.flags;
  expect(screen.getByText(t.new)).toBeTruthy();
  expect(screen.getByText('Moved from Fictional BU Alpha on 28 Nov 2026 – check BU CEO and route')).toBeTruthy();
  expect(screen.getByText('Review not moved: Fictional BU Beta is not assigned to this company in System Labels')).toBeTruthy();
  expect(screen.getByText('Renamed from Fictional Company Two')).toBeTruthy();
  expect(screen.getByText('Moves to Fictional BU Gamma on 31 Dec 2026')).toBeTruthy();
  expect(screen.getByText(t.noReview)).toBeTruthy();
  expect(screen.queryByTestId('org-decision')).toBeNull();
 });
 it('asks Group Rewards to Apply or Keep a move for a review past Draft, with a reason',()=>{
  flags();
  const box=screen.getByTestId('org-decision'),t=en.rewardOrganisation.sync.decide;
  expect(within(box).getByText(t.question)).toBeTruthy();
  expect(within(box).getByText(/from Fictional BU Alpha to Fictional BU Beta/)).toBeTruthy();
  fireEvent.click(within(box).getByRole('radio',{name:t.apply}));
  fireEvent.change(within(box).getByRole('textbox',{name:t.reason}),{target:{value:'Fictional restructure confirmed by the board'}});
  fireEvent.click(within(box).getByRole('button',{name:t.submit}));
  expect(calls.decided).toEqual([{cycleId:'cycle-1',companyId:'c2',changeId:'x2',decision:'apply',reason:'Fictional restructure confirmed by the board'}]);
  cleanup();flags('en',false);
  expect(screen.getByText(en.rewardOrganisation.sync.decide.question)).toBeTruthy();expect(screen.queryByRole('radio')).toBeNull();
 });
});
