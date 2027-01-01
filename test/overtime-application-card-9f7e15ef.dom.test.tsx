/** Board 9f7e15ef, stage 2 — one card for an overtime application with several dates, as an approver uses it: tick all of its
 * dates or some, approve or reject the ticked ones, and leave the rest waiting. The card is drawn only from the rows the list
 * gave this reader; that it never tells of a date the reader may not see is proved on the database in
 * test/overtime-application-approvals-9f7e15ef.test.ts. All names are invented. */
import React from 'react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';

const fx=vi.hoisted(()=>({decide:vi.fn()}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator}=await import('next-intl'),messages=(await import('../messages/en.json')).default;
 return{getTranslations:async(namespace?:string)=>createTranslator({locale:'en',messages:messages as never,namespace:namespace as never}),getLocale:async()=>'en'};
});
vi.mock('next/navigation',()=>({useRouter:()=>({push:()=>undefined,refresh:()=>undefined}),usePathname:()=>'/approvals',useSearchParams:()=>new URLSearchParams()}));
vi.mock('../app/approvals/actions',()=>({bulkDecideAction:fx.decide,selectPendingClaimsAction:vi.fn()}));
vi.mock('../components/shell-approval-facts',()=>({useShellApprovalFacts:()=>undefined}));
vi.mock('../components/ui/toast-trigger',()=>({useActionFeedbackToast:()=>()=>false}));

import {OvertimeApplicationCard,overtimeApplicationGroups} from '../app/approvals/overtime-application-card';
import {BulkRowCheckbox,BulkSelectionProvider} from '../app/approvals/bulk-selection';

type Row=Parameters<typeof OvertimeApplicationCard>[0]['rows'][number];
const row=(id:string,attendanceDate:string,over:Record<string,unknown>={})=>({id,attendanceDate,overtimeApplicationId:'application-1',personId:'person-1',employmentId:'employment-1',
 employee:'Fictional Applicant',employeeCode:'FX-001',reason:'Fictional month end',status:'pending',requestedOtMinutes:120,plannedStartTime:'17:30:00',plannedEndTime:'19:30:00',systemOtMinutes:null,
 hasAttachment:false,canDecide:true,workflow:null,createdAt:new Date('2027-01-05T03:00:00Z'),...over}) as unknown as Row;
const DATES=[row('a','2027-01-11'),row('b','2027-01-12',{plannedStartTime:'22:00:00',plannedEndTime:'01:00:00',requestedOtMinutes:180}),row('c','2027-01-13',{hasAttachment:true})];

async function draw(rows:Row[]=DATES,options:{decidable?:(row:Row)=>boolean;own?:boolean;days?:Parameters<typeof OvertimeApplicationCard>[0]['dayTypes']}={}){
 const decidable=options.decidable??(()=>true),card=await OvertimeApplicationCard({rows,dayTypes:options.days??new Map([['employment-1|2027-01-12',{dayType:'rest_day'}]]),decidable,own:options.own??false});
 const selectable=options.own?[]:rows.filter(decidable);
 return render(<NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Kuala_Lumpur">
  <BulkSelectionProvider rows={[...selectable.map(r=>({id:r.id,type:'attendance' as const,category:'overtime' as const})),{id:'other',type:'attendance' as const,category:'overtime' as const}]}>
   {card}<p data-testid="other"><BulkRowCheckbox id="other" type="attendance"/></p>
  </BulkSelectionProvider></NextIntlClientProvider>);
}
const card=()=>document.querySelector<HTMLElement>('[data-overtime-application]')!;
const line=(date:string)=>card().querySelector<HTMLElement>(`[data-application-date="${date}"]`)!;
const box=(date:string)=>line(date).querySelector<HTMLInputElement>('input[type="checkbox"]')!;
const all=()=>within(card()).getByRole('checkbox',{name:en.approvals.otApplicationSelectAll}) as HTMLInputElement;
const approve=()=>within(card()).getByRole('button',{name:/^Approve selected \(/});
const reject=()=>within(card()).getByRole('button',{name:en.approvals.bulkRejectSelected});
const confirm=()=>act(async()=>{fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:en.approvals.bulkConfirm}));});
const posted=()=>{const data=fx.decide.mock.calls[0][0] as FormData;return{decision:data.get('decision'),reason:data.get('rejectReason'),ids:(JSON.parse(String(data.get('items'))) as {id:string}[]).map(item=>item.id)};};
beforeEach(()=>fx.decide.mockReset().mockResolvedValue(undefined));
afterEach(cleanup);

describe('the card',()=>{
 it('says whose application it is, its dates, its hours and its file once, and each date with its day and planned time',async()=>{
  await draw();
  expect(card().dataset.overtimeApplication).toBe('3');
  expect(card().textContent).toContain('Fictional Applicant');
  expect(card().textContent).toContain('11-Jan-2027 – 13-Jan-2027 · 7h');
  expect(card().textContent).toContain('submitted 05-Jan-2027');
  expect(within(card()).getAllByRole('link').map(link=>link.getAttribute('href'))).toEqual(['/attendance/requests/attachment/c?inline=1']);
  expect(line('2027-01-11').textContent).toContain('17:30 – 19:30');
  expect(line('2027-01-12').textContent).toContain('22:00 – 01:00 (');
  expect(line('2027-01-12').textContent).toContain(en.approvals.otDayRestDay);
  expect(line('2027-01-11').textContent).not.toContain(en.approvals.otDayRestDay);
 });
 // 274894d1: the approver reads the day type that is paid. 11 Jan 2027: the rest day whose public holiday moved; 12 Jan: its replacement.
 it('names the day type that counts on a moved public holiday and on its replacement',async()=>{
  await draw(DATES,{days:new Map([
   ['employment-1|2027-01-11',{dayType:'rest_day',dayUse:{used:'rest_day',also:{kind:'public_holiday',movedTo:'2027-01-12'}}}],
   ['employment-1|2027-01-12',{dayType:'holiday',dayUse:{used:'replacement_holiday',also:{kind:'workday'}}}],
   ['employment-1|2027-01-13',{dayType:'holiday',dayUse:{used:'public_holiday',also:{kind:'rest_day'}}}]])});
  const named=(date:string)=>['Rest day','Replacement public holiday','Public holiday'].filter(text=>line(date).textContent!.includes(text));
  expect(['2027-01-11','2027-01-12','2027-01-13'].map(named)).toEqual([['Rest day'],['Replacement public holiday'],['Public holiday']]);
 });
 it('approves some dates: only the ticked ones are sent, and nothing of another request',async()=>{
  await draw();
  expect(approve()).toHaveProperty('disabled',true);expect(reject()).toHaveProperty('disabled',true);
  fireEvent.click(within(screen.getByTestId('other')).getByRole('checkbox'));
  expect(approve()).toHaveProperty('disabled',true);
  fireEvent.click(box('2027-01-11'));fireEvent.click(box('2027-01-13'));
  expect(approve().textContent).toBe('Approve selected (2)');
  expect(all().indeterminate).toBe(true);
  fireEvent.click(approve());await confirm();
  expect(posted()).toEqual({decision:'approved',reason:'',ids:['a','c']});
  // The sent dates are no longer ticked; the other request keeps its tick.
  expect([box('2027-01-11').checked,within(screen.getByTestId('other')).getByRole<HTMLInputElement>('checkbox').checked]).toEqual([false,true]);
 });
 it('rejects all of them with one reason, and not without one',async()=>{
  await draw();
  fireEvent.click(all());
  expect([box('2027-01-11').checked,box('2027-01-12').checked,box('2027-01-13').checked]).toEqual([true,true,true]);
  fireEvent.click(reject());
  const dialog=screen.getByRole('dialog');
  expect(within(dialog).getByRole('button',{name:en.approvals.bulkConfirm})).toHaveProperty('disabled',true);
  fireEvent.change(within(dialog).getByRole('textbox'),{target:{value:'Fictional reason'}});
  await confirm();
  expect(posted()).toEqual({decision:'rejected',reason:'Fictional reason',ids:['a','b','c']});
 });
 it('a date that waits for somebody else is shown without a box and is not taken by Select all',async()=>{
  await draw(DATES,{decidable:r=>r.id!=='b'});
  expect(line('2027-01-12').querySelector('input')).toBeNull();
  fireEvent.click(all());
  expect(approve().textContent).toBe('Approve selected (2)');
 });
 it('the applicant sees the card and nothing to decide',async()=>{
  await draw(DATES,{decidable:()=>false,own:true});
  expect(within(card()).queryAllByRole('checkbox')).toEqual([]);
  expect(within(card()).queryAllByRole('button')).toEqual([]);
  expect(card().textContent).toContain(en.approvals.yourRequest);
 });
});

describe('which rows make a card',()=>{
 it('groups by application, in date order; one visible date and every other request stay ordinary rows',()=>{
  const {applications,others}=overtimeApplicationGroups([row('z','2027-01-13'),row('single','2027-01-09',{overtimeApplicationId:'application-2'}),row('y','2027-01-11'),row('clock','2027-01-10',{overtimeApplicationId:null})]);
  expect(applications.map(dates=>dates.map(d=>d.id))).toEqual([['y','z']]);
  expect(others.map(r=>r.id)).toEqual(['single','clock']);
 });
});
