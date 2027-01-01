/** 274894d1 — THE PAGE "REPLACEMENT PUBLIC HOLIDAYS": what it says is always done, and its list, as HR sees and uses them.
 *
 * What the server decides has its own tests with a database (replacement-holiday-rule and -list). Here the server's answers are given, and
 * what is asserted is what is on screen and what is posted: nothing can be switched on or off, each row says which day type its dates use,
 * a double click posts once, a refusal stays beside what was typed, and the address is the view. Movement is in the browser test. */
import {beforeEach,describe,expect,it,vi} from 'vitest';
import {act,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
const router=vi.hoisted(()=>({push:vi.fn(),replace:vi.fn(),refresh:vi.fn()}));
const said=vi.hoisted(()=>Object.assign(vi.fn(),{error:vi.fn(),success:vi.fn()}));
const address=vi.hoisted(()=>({query:''}));
vi.mock('next/navigation',()=>({useRouter:()=>router,usePathname:()=>'/admin/holidays/replacements',useSearchParams:()=>new URLSearchParams(address.query)}));
vi.mock('sonner',()=>({toast:said}));
import en from '../messages/en.json';
import {ReplacementCases} from '../app/admin/holidays/replacements/case-list';
import {AlwaysOnStatement} from '../app/admin/holidays/replacements/statement';
import {ActionFeedbackProvider} from '../components/action-feedback';
import {ORGANISATION_NAME_DEFAULTS,fillOrganisationCatalog} from '../lib/organisation-names';
import type {ReplacementHistory,ReplacementListFilters} from '../lib/replacement-holiday-list';
import {COMPANIES,HISTORY,ROWS,caseRow} from './helpers/replacement-holiday-page-data';

const messages=fillOrganisationCatalog(en,ORGANISATION_NAME_DEFAULTS.en);
const drawn=(ui:React.ReactNode)=><NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={messages}><ActionFeedbackProvider>{ui}</ActionFeedbackProvider></NextIntlClientProvider>;
const deferred=<T,>()=>{let resolve!:(value:T)=>void,reject!:(error:unknown)=>void;const promise=new Promise<T>((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const posted=(action:ReturnType<typeof vi.fn>)=>action.mock.calls.map(([form])=>Object.fromEntries((form as FormData).entries()));
const adjust=vi.fn();
beforeEach(()=>{vi.resetAllMocks();vi.useRealTimers();address.query='';window.history.replaceState(null,'','/admin/holidays/replacements');});

const list=(rows=ROWS,filters:ReplacementListFilters={},history:ReplacementHistory|null=null,statement:React.ReactNode=null)=>drawn(<ReplacementCases rows={rows} filters={filters} companies={COMPANIES} years={['2027','2026','2025']} size="" history={history} adjust={adjust} statement={statement}><p>pager</p></ReplacementCases>);
const cells=(name:string)=>within(screen.getByRole('row',{name:new RegExp(name)})).getAllByRole('cell').map(cell=>cell.textContent);

describe('what is always done',()=>{
 const statement=(active:boolean,checked:number)=><AlwaysOnStatement since="2026-11-01" progress={{active,checked,employees:120}}/>;
 it('one sentence above the filters, how far the check is, and nothing to switch or tick',()=>{
  const view=render(list(ROWS,{},null,statement(true,40)));
  const said=()=>[...document.querySelectorAll('[data-replacement-statement] > p:first-child, [data-replacement-check] > :not([aria-hidden])')].map(line=>line.textContent);
  expect(said()).toEqual(['A public holiday that falls on a rest day moves to the next working day. This is always on, for every company, for public holidays from 01-Nov-2026.','Checking existing records: 40 of 120 employees']);
  view.rerender(list(ROWS,{},null,statement(false,120)));expect(said()[1]).toBe('Existing records are checked: 120 of 120 employees');
  for(const control of ['switch','checkbox','radio'])expect(screen.queryAllByRole(control)).toEqual([]);
  expect(screen.getAllByRole('button').map(button=>button.textContent).filter(text=>!['Adjust','History'].includes(text??''))).toEqual([]);
 });
});

describe('the list',()=>{
 it('says for each public holiday on a rest day which day was given, how both dates count, by whom it is decided, and why',()=>{
  render(list());
  expect(screen.getAllByRole('columnheader').map(th=>th.textContent)).toEqual(['Employee','Public holiday and rest day','Replacement public holiday','Day type used','Result','Reason','Assigned or checked','Actions']);
  expect(cells('Ahmad')).toEqual(['Ahmad ZulkifliA0001','08-Nov-2026Deepavali','09-Nov-2026','08-Nov: Rest day09-Nov: Replacement public holiday','Assigned','Rest day on a public holiday','20-Oct-2026 14:32','AdjustHistory']);
  expect(cells('Nurul').slice(2,6)).toEqual(['10-Nov-2026','08-Nov: Rest day10-Nov: Replacement public holiday','Assigned','09-Nov-2026 is a rest day']);
  expect(cells('Siti').slice(2,6)).toEqual(['Proposed 09-Nov-2026','08-Nov: Public holidayuntil HR decides','HR decides','Attendance is recorded on 09-Nov-2026']);
  expect(cells('Lee').slice(1,6)).toEqual(['10-Mar-2027Hari Raya Aidilfitri','None yet','10-Mar: Public holidayuntil the date is confirmed','Waiting','The holiday date is not confirmed yet']);
 });
 it('marks leave on the new day, approved and pending, a holiday that moved, and HR’s own decision',()=>{
  const leave={requestId:'c0000000-0000-4000-8000-000000000001',from:'2026-11-09',to:'2026-11-09'};
  render(list([caseRow({leave:[{...leave,status:'approved'}]}),caseRow({id:'b2',name:'Pending Person',code:'A0009',leave:[{...leave,status:'pending',to:'2026-11-11'}]}),
   caseRow({id:'b4',name:'Waived Person',replacementDate:null,days:[{date:'2026-11-08',used:'public_holiday'}],result:'none',reason:'manual_adjustment',manual:true,manualReason:'Agreed with the employee.'}),
   caseRow({id:'b5',name:'Moved Person',movedTo:'2026-11-15',result:'hr',reason:'source_date_changed'})]));
  expect(cells('Ahmad')[5]).toBe('Rest day on a public holidayApproved leave covers this day (09-Nov-2026). The system does not change leave. HR decides. Open the leave request');
  expect(cells('Pending')[5]).toContain('A leave request that waits for approval covers this day (09-Nov-2026 to 11-Nov-2026) and still counts it.');
  expect(within(screen.getByRole('row',{name:/Pending/})).getByRole('link',{name:'Open the leave request'})).toHaveAttribute('href','/leave/application-status?q=A0009&request=c0000000-0000-4000-8000-000000000001');
  expect(cells('Waived').slice(2,6)).toEqual(['None','08-Nov: Public holiday','Not required','Decided by HRAgreed with the employee.']);
  expect(cells('Moved')[5]).toBe('The public holiday moved to another dateThe public holiday is now on 15-Nov-2026.');
 });
 it('applies a filter at once and a search after a pause or Enter, and starts at the first page',async()=>{
  const view=render(list(ROWS,{company:COMPANIES[0].value}));
  fireEvent.change(screen.getByLabelText('Result'),{target:{value:'hr'}});
  await waitFor(()=>expect(router.push).toHaveBeenLastCalledWith(`/admin/holidays/replacements?company=${COMPANIES[0].value}&result=hr`,{scroll:false}));
  view.rerender(list(ROWS,{company:COMPANIES[0].value,result:'hr'}));
  fireEvent.change(screen.getByLabelText('Year'),{target:{value:'2026'}});
  await waitFor(()=>expect(router.push).toHaveBeenLastCalledWith(`/admin/holidays/replacements?company=${COMPANIES[0].value}&result=hr&year=2026`,{scroll:false}));
  const search=screen.getByLabelText('Search');expect(search).toHaveAttribute('placeholder','Name or Employee ID');
  router.push.mockClear();
  fireEvent.change(search,{target:{value:'nur'}});fireEvent.change(search,{target:{value:'nurul '}});expect(router.push).not.toHaveBeenCalled();
  await waitFor(()=>expect(router.push).toHaveBeenCalledExactlyOnceWith(`/admin/holidays/replacements?q=nurul&company=${COMPANIES[0].value}&result=hr`,{scroll:false}),{timeout:2000});
  fireEvent.change(search,{target:{value:'A0001'}});fireEvent.submit(screen.getByRole('search'));
  await waitFor(()=>expect(router.push).toHaveBeenCalledTimes(2));expect(router.push).toHaveBeenLastCalledWith(`/admin/holidays/replacements?q=A0001&company=${COMPANIES[0].value}&result=hr`,{scroll:false});
  // A link or Back changes the filters under the box: it shows them.
  view.rerender(list(ROWS,{q:'lee'}));expect(search).toHaveValue('lee');
  view.rerender(list([],{q:'nobody'}));expect(screen.getByText('Nothing matches the search and filters.')).toBeInTheDocument();
  view.rerender(list([]));expect(screen.getByText('No public holiday falls on a rest day yet.')).toBeInTheDocument();
 });
 it('opens the history of a row in the address, and closes it without reading the list again',async()=>{
  const view=render(list());
  fireEvent.click(screen.getByRole('button',{name:'History of Nurul Ain binti Hassan, 08-Nov-2026'}));
  expect(router.push).toHaveBeenCalledExactlyOnceWith(`/admin/holidays/replacements?history=${HISTORY.id}`,{scroll:false});
  address.query=`history=${HISTORY.id}`;view.rerender(list(ROWS,{},HISTORY));
  const drawer=screen.getByRole('dialog',{name:'History'});expect(drawer).toHaveTextContent('Nurul Ain binti Hassan (A0002): 08-Nov-2026, Deepavali');
  expect(within(drawer).getAllByRole('listitem').map(li=>li.textContent)).toEqual([
   '22-Oct-2026 10:05, Fictional OfficerMoved from 10-Nov-2026 to 12-Nov-2026 AssignedPublic holiday: 08-Nov-2026, DeepavaliReason: Decided by HRDay type used: 08-Nov-2026 Rest day, 12-Nov-2026 Replacement public holidayThe shop is closed on 12 November.',
   '21-Oct-2026 10:05, The systemMoved from 09-Nov-2026 to 10-Nov-2026 AssignedPublic holiday: 08-Nov-2026, DeepavaliReason: 09-Nov-2026 is a rest dayDay type used: 08-Nov-2026 Rest day, 10-Nov-2026 Replacement public holiday',
   '20-Oct-2026 14:32, The systemGiven on 09-Nov-2026 AssignedPublic holiday: 08-Nov-2026, DeepavaliReason: Rest day on a public holidayDay type used: 08-Nov-2026 Rest day, 09-Nov-2026 Replacement public holiday']);
  router.push.mockClear();fireEvent.click(within(drawer).getByRole('button',{name:'Close'}));
  await waitFor(()=>expect(screen.queryByRole('dialog',{name:'History'})).toBeNull());expect(router.push).not.toHaveBeenCalled();
 });
 it('a history the server does not hand over is not shown as somebody else’s',()=>{
  address.query='history=a0000000-0000-4000-8000-0000000000ff';render(list(ROWS,{},null));
  expect(screen.getByRole('dialog',{name:'History'})).toHaveTextContent('This history is not available to you.');
 });
});

describe('HR’s own decision',()=>{
 const box=()=>document.querySelector<HTMLDialogElement>('dialog[data-adjust-replacement]')!;
 const open=(name:string)=>{fireEvent.click(screen.getByRole('button',{name:new RegExp(`^Adjust ${name}`)}));return within(box());};
 it('starts from the proposed day, posts once for a double click, and draws the page again',async()=>{
  const answer=deferred<object>();adjust.mockReturnValueOnce(answer.promise);render(list());
  const dialog=open('Siti');expect(box().open).toBe(true);expect(box()).toHaveTextContent('Public holiday and rest day: 08-Nov-2026, Deepavali');
  // Why HR is asked stands where the answer will come.
  expect(box()).toHaveTextContent('Attendance is recorded on 09-Nov-2026');
  const date=box().querySelector('input[type=date]')!;expect(date).toHaveValue('2026-11-09');expect(date).toHaveAttribute('min','2026-11-09');
  fireEvent.change(date,{target:{value:'2026-11-16'}});fireEvent.change(dialog.getByLabelText('Reason'),{target:{value:'Agreed with the shop.'}});
  const button=dialog.getByRole('button',{name:'Save'});fireEvent.click(button);fireEvent.click(button);
  expect(posted(adjust)).toEqual([{intent:'adjust',allocationId:ROWS[2].id,date:'2026-11-16',reason:'Agreed with the shop.'}]);
  fireEvent.click(dialog.getByRole('button',{name:'Cancel'}));expect(box().open).toBe(true);
  await act(async()=>answer.resolve({ok:true}));
  expect(box().open).toBe(false);expect(said.success).toHaveBeenCalledExactlyOnceWith('Your decision is saved.');expect(router.replace).toHaveBeenCalledTimes(1);
 });
 it('keeps what was typed when it is refused, and links to the attendance day HR corrects first',async()=>{
  adjust.mockResolvedValueOnce({ok:false,message:'Attendance is already recorded on 09-Nov-2026.',link:{href:'/attendance/individual/2026-11-09?emp=e3',label:'Open attendance on 09-Nov-2026'}});render(list());
  const dialog=open('Siti');fireEvent.change(dialog.getByLabelText('Reason'),{target:{value:'It is his day.'}});fireEvent.click(dialog.getByRole('button',{name:'Save'}));
  const refusal=await dialog.findByRole('alert');expect(refusal).toHaveTextContent('Attendance is already recorded on 09-Nov-2026. Open attendance on 09-Nov-2026');
  expect(within(refusal).getByRole('link')).toHaveAttribute('href','/attendance/individual/2026-11-09?emp=e3');
  expect(dialog.getByLabelText('Reason')).toHaveValue('It is his day.');expect(router.replace).not.toHaveBeenCalled();
 });
 it('records that none is required, gives a decided day back to the system, and says so when the connection is lost',async()=>{
  render(list([caseRow({manual:true,reason:'manual_adjustment',manualReason:'Earlier decision.'}),ROWS[1]]));
  expect(open('Nurul').queryByRole('button',{name:'Let the system decide again'})).toBeNull();fireEvent.click(within(box()).getByRole('button',{name:'Cancel'}));
  adjust.mockRejectedValueOnce(new Error('offline'));const dialog=open('Ahmad');
  fireEvent.click(dialog.getByRole('button',{name:'No replacement public holiday required'}));
  expect(await dialog.findByRole('alert')).toHaveTextContent('The result could not be confirmed.');expect(box().open).toBe(true);
  adjust.mockResolvedValueOnce({ok:true});fireEvent.click(dialog.getByRole('button',{name:'Let the system decide again'}));
  await waitFor(()=>expect(box().open).toBe(false));expect(posted(adjust).map(form=>[form.intent,form.date])).toEqual([['waive',''],['release','']]);
  expect(said.success).toHaveBeenCalledExactlyOnceWith('The system decides again. The next check works out the day.');
 });
});
