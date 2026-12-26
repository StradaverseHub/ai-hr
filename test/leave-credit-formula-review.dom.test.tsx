import React from 'react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {NextIntlClientProvider,createTranslator} from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import {LeaveCreditRequestTable} from '../components/leave/leave-credit-request-table';
import {LeaveCreditClaimReviewNotice} from '../components/leave/leave-credit-claim-review';
import {hoursValues} from '../lib/replacement-credit-settings';
import {leaveCreditClaimReviewBlocks,type LeaveCreditClaimReview,type LeaveCreditClaimReviewAction} from '../lib/leave-credit-claim-review';
import {HR_EMPLOYMENT_ID,REST_DATE,TIERS,at,dayFacts,enterDate,enterTimes,mountGrantRows,submitButton} from './helpers/replacement-credit-grant';
const facts={kind:'rest_day' as const,shiftStart:null,shiftEnd:null,actualClockIn:'09:00',actualClockOut:'19:01',measuredExtendedMinutes:0,approvedOtPlan:null,
 // 29246f3d Point 2: the window the employee's form claims. HR's form has none and types its own (mountGrantRows).
 claim:{state:'ready' as const,claimStart:'09:00',claimEnd:'19:01',startFrom:'clockIn' as const}};
const over:LeaveCreditClaimReview={basis:'formula',workedDayKind:'rest_day',status:'refused',reason:'exceedsBound',claimedMinutes:601,boundMinutes:60,eligibleMinutes:null,creditDays:null,calculationId:'recorded-calculation',sourceRevision:3};
const ready:LeaveCreditClaimReview={...over,status:'ready',reason:null,claimedMinutes:60,eligibleMinutes:60,creditDays:0.5};
/** HR's own layout of the same table, with a rest day clocked 09:00 to 19:01 and those times typed. */
async function mountHr(review?:LeaveCreditClaimReviewAction,end='19:01'){
 const view=mountGrantRows({facts:dayFacts('rest_day','09:00:00','19:01:00'),review});
 await enterDate(REST_DATE);await enterTimes('09:00',end);
 return view;
}
function mount(action?:LeaveCreditClaimReviewAction){
 const view=render(<NextIntlClientProvider locale="en" messages={en}><LeaveCreditRequestTable replacementType={{id:'replacement',name:'Replacement'}} submitAction={async()=>{}} today="2026-10-16" dayFactsAction={async()=>facts} claimReviewAction={action} tiers={{extendedHalfDayMinutes:240,extendedFullDayMinutes:480,extendedBreakMinutes:0,extendedGraceMinutes:0}} ordinaryDayAllowed={true}/></NextIntlClientProvider>);
 return view;
}
async function fill(container:HTMLElement){
 fireEvent.change(container.querySelector('input[type="date"]')!,{target:{value:'2026-10-16'}});
 await waitFor(()=>expect(screen.getByTestId('leave-credit-row')).toHaveTextContent(en.replacementRequest.dayKind.restDay));
 fireEvent.change(container.querySelector('textarea')!,{target:{value:'Fictional reviewed work'}});
}
afterEach(cleanup);
describe('formula bound never silently becomes a legacy promise',()=>{
 it('refuses601 versus60 in the actual shared table',async()=>{
  const action=vi.fn<LeaveCreditClaimReviewAction>().mockResolvedValue(over),{container}=mount(action);await fill(container);
  await waitFor(()=>expect(screen.getByText(en.replacementRequest.formulaReview.errors.exceedsBound)).toBeVisible());
  expect(screen.getByTestId('leave-credit-total')).toHaveTextContent(en.replacementRequest.formulaReview.creditUnavailable);
  expect(screen.getByTestId('leave-credit-row-credit')).not.toHaveTextContent('1.0');expect(screen.getByTestId('leave-credit-submit')).toBeDisabled();
  // The employee's browser has no times to send: the server reads them from attendance for the date.
  expect(action).toHaveBeenCalledWith('2026-10-16','','',undefined);
 });
 it('refuses601 versus60 on HR’s page too, for the times typed',async()=>{
  const {claimReview}=await mountHr(async()=>over);
  await waitFor(()=>expect(claimReview).toHaveBeenCalledWith(REST_DATE,'09:00','19:01',HR_EMPLOYMENT_ID));
  await waitFor(()=>expect(screen.getByText(en.replacementRequest.formulaReview.errors.exceedsBound)).toBeVisible());
  // No figure is promised: the row has none and the total counts none.
  expect(at('leave-credit-row-credit')).not.toHaveTextContent('1.0');expect(at('leave-credit-total')).toHaveTextContent('0.00');expect(submitButton()).toBeDisabled();
 });
 it('keeps the dated refusal and calculation reference outside the horizontal input table',async()=>{
  const calculationId='a-long-recorded-calculation-identity-without-spaces-to-wrap-on-a-narrow-screen';
  const {container}=mount(async()=>({...over,calculationId}));await fill(container);
  await waitFor(()=>expect(screen.getByText(en.replacementRequest.formulaReview.errors.exceedsBound)).toBeVisible());
  const reviews=screen.getByTestId('leave-credit-claim-reviews'),alert=screen.getByRole('alert');
  expect(reviews.closest('table')).toBeNull();expect(reviews.closest('.overflow-x-auto')).toBeNull();
  expect(reviews).toContainElement(alert);expect(reviews).toHaveTextContent('2026-10-16');expect(reviews).toHaveTextContent(calculationId);
  expect(alert).toHaveClass('min-w-0','max-w-full','whitespace-normal','[overflow-wrap:anywhere]');
  expect(screen.getByTestId('leave-credit-table')).not.toContainElement(alert);
  expect(screen.getByTestId('leave-credit-submit')).toBeDisabled();
 });
 it('preserves the uncapped legacy window only after explicit owner proof',async()=>{
  const {container}=mount(async()=>({basis:'legacy'}));await fill(container);
  await waitFor(()=>expect(screen.getByTestId('leave-credit-submit')).not.toBeDisabled());
  expect(screen.getByTestId('leave-credit-row-credit')).toHaveTextContent('1');expect(screen.queryByText(en.replacementRequest.formulaReview.errors.exceedsBound)).toBeNull();
 });
 it.each([undefined,async()=>{throw Error('private driver detail');}])('does not fallback when review is absent or fails',async action=>{
  const {container}=mount(action);await fill(container);
  await waitFor(()=>expect(screen.getByText(en.replacementRequest.formulaReview.errors.unavailable)).toBeVisible());
  expect(screen.getByTestId('leave-credit-submit')).toBeDisabled();expect(screen.getByTestId('leave-credit-total')).toHaveTextContent(en.replacementRequest.formulaReview.creditUnavailable);expect(screen.queryByText('private driver detail')).toBeNull();
 });
 it('HR’s page refuses to add when no review can be asked for, and never shows a driver message',async()=>{
  // 3f49a779 · a review that FAILS no longer blocks HR (test/add-replacement-credit-page-3f49a779.dom.test.tsx); one that ANSWERS
  // "unavailable" still does.
  await mountHr(async()=>({basis:'unavailable',reason:'unavailable'}));
  await waitFor(()=>expect(screen.getByText(en.replacementRequest.formulaReview.errors.unavailable)).toBeVisible());
  expect(submitButton()).toBeDisabled();expect(at('leave-credit-row-credit')).toHaveTextContent('—');
 });
 it('discards a late response for a different claim window',async()=>{
  let resolveOld!:(review:LeaveCreditClaimReview)=>void;
  const old=new Promise<LeaveCreditClaimReview>(resolve=>{resolveOld=resolve;});
  const action=vi.fn<LeaveCreditClaimReviewAction>().mockImplementation(async(_date,_start,end)=>end==='19:01'?old:end==='10:00'?ready:{...ready,eligibleMinutes:null,creditDays:null,status:'refused',reason:null});
  // HR's form: the one whose window can change under a date.
  const {claimReview}=await mountHr(action);await waitFor(()=>expect(claimReview).toHaveBeenCalledWith(REST_DATE,'09:00','19:01',HR_EMPLOYMENT_ID));
  await enterTimes('09:00','10:00');
  // A newer context replaces queued work but must not start a second active proof.
  expect(claimReview).not.toHaveBeenCalledWith(REST_DATE,'09:00','10:00',HR_EMPLOYMENT_ID);
  expect(submitButton()).toBeDisabled();resolveOld(over);
  await waitFor(()=>expect(screen.getByTestId('leave-credit-row-credit')).toHaveTextContent('0.5'));
  expect(claimReview).toHaveBeenCalledWith(REST_DATE,'09:00','10:00',HR_EMPLOYMENT_ID);
  await waitFor(()=>expect(screen.queryByText(en.replacementRequest.formulaReview.errors.exceedsBound)).toBeNull());expect(screen.getByTestId('leave-credit-submit')).not.toBeDisabled();
 });
 it('refuses a formula review whose recorded day classification differs from the visible day facts',async()=>{
  const {container}=mount(async()=>({...ready,workedDayKind:'workday'}));await fill(container);
  await waitFor(()=>expect(screen.getByText(en.replacementRequest.formulaReview.errors.stale)).toBeVisible());
  expect(screen.getByTestId('leave-credit-submit')).toBeDisabled();
  expect(screen.getByTestId('leave-credit-total')).toHaveTextContent(en.replacementRequest.formulaReview.creditUnavailable);
 });
 it.each(Object.entries({en,ms,zh,ta,th,vi:viMessages}))('renders the duration/refusal without money or salary in %s',(locale,messages)=>{
  render(<NextIntlClientProvider locale={locale} messages={messages}><LeaveCreditClaimReviewNotice review={over}/></NextIntlClientProvider>);
  // 601 and 60 minutes, in hours (29246f3d).
  const say=createTranslator({locale,messages:messages as typeof en,namespace:'replacementRequest'}),copy=messages.replacementRequest.formulaReview;
  expect(say('hours',hoursValues(601))).toContain('10.02');
  expect(screen.getByRole('alert')).toHaveTextContent(copy.claimed.replace('{duration}',say('hours',hoursValues(601))));expect(screen.getByRole('alert')).toHaveTextContent(copy.bound.replace('{duration}',say('hours',hoursValues(60))));expect(screen.getByRole('alert')).not.toHaveTextContent('601');expect(screen.getByRole('alert')).toHaveTextContent(messages.replacementRequest.formulaReview.errors.exceedsBound);
  expect(screen.getByRole('alert').textContent).not.toMatch(/MYR|basicSalary|amountMinorUnits/);
 });
 it.each(Object.entries({en,ms,zh,ta,th,vi:viMessages}))('shows each dated class and its own credit in %s',(locale,messages)=>{
  const review:LeaveCreditClaimReview={...ready,datedClassScope:true,creditDays:1,eligibleMinutes:120,datedParts:[
   {sequence:0,date:'2026-10-16',dayClass:'rest',rule:'claimWindow',sourceMinutes:60,qualifyingMinutes:60,countedMinutes:60,days:0.5},
   {sequence:1,date:'2026-10-17',dayClass:'replacementHoliday',rule:'claimWindow',sourceMinutes:60,qualifyingMinutes:60,countedMinutes:60,days:0.5}]};
  render(<NextIntlClientProvider locale={locale} messages={messages}><LeaveCreditClaimReviewNotice review={review}/></NextIntlClientProvider>);
  const list=screen.getByTestId('leave-credit-dated-parts');expect(list.querySelectorAll('li')).toHaveLength(2);
  expect(list).toHaveTextContent('2026-10-16');expect(list).toHaveTextContent('2026-10-17');
  expect(list).toHaveTextContent(messages.replacementRequest.formulaReview.datedClasses.rest);
  expect(list).toHaveTextContent(messages.replacementRequest.formulaReview.datedClasses.replacementHoliday);
  expect(list.textContent).not.toMatch(/MYR|basicSalary|amountMinorUnits/);
 });
 it('keeps all six locale helpers honest about formula limits and configured tiers',()=>{
  for(const messages of Object.values({en,ms,zh,ta,th,vi:viMessages})){
   expect(messages.replacementRequest.table.help.trim()).not.toBe('');
   expect(messages.replacementRequest.table.attendanceReferenceOnly.trim()).not.toBe('');
   expect(messages.admin.leaveCredit.add.help.trim()).not.toBe('');
   // 29246f3d (revision 2) — the rule under the total also states what is taken off first.
   for(const figure of ['{half}','{full}','{breakTime}','{graceTime}'])expect(messages.replacementRequest.table.companyRule).toContain(figure);
  }
  expect(en.replacementRequest.table.help).toContain('recorded formula limits apply');
  expect(en.replacementRequest.table.attendanceReferenceOnly).toContain('duration limits still apply');
  expect(en.replacementRequest.table.help).not.toMatch(/does not limit|Four eligible hours|eight a full day/);
  expect(en.admin.leaveCredit.add.help).not.toMatch(/Four eligible hours|eight a full day/);
 });
 it('treats pending and every finite unavailable reason as unresolved for approver controls',()=>{
  expect(leaveCreditClaimReviewBlocks(undefined)).toBe(true);
  for(const reason of ['unavailable','stale','fractional','cashConflict'] as const)expect(leaveCreditClaimReviewBlocks({basis:'unavailable',reason})).toBe(true);
  expect(leaveCreditClaimReviewBlocks({...ready,creditDays:null})).toBe(true);
  expect(leaveCreditClaimReviewBlocks({...ready,eligibleMinutes:null})).toBe(true);
  expect(leaveCreditClaimReviewBlocks(over)).toBe(true);expect(leaveCreditClaimReviewBlocks(ready)).toBe(false);expect(leaveCreditClaimReviewBlocks({basis:'legacy'})).toBe(false);
 });
});
