/** 274894d1 — THE PAGE "REPLACEMENT PUBLIC HOLIDAYS": its list and its rule, as HR sees and uses them.
 *
 * What the server decides has its own tests with a database (replacement-holiday-rule, -effect and -list). Here the server's answers are
 * given, and what is asserted is what is on screen and what is posted: no rule is saved before its effect is shown, a double click posts
 * once, a refusal stays beside what was typed, and the address is the view. jsdom applies no CSS; movement is in the browser test. */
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
import {ReplacementRulePanel} from '../app/admin/holidays/replacements/rule-panel';
import {ActionFeedbackProvider} from '../components/action-feedback';
import {ORGANISATION_NAME_DEFAULTS,fillOrganisationCatalog} from '../lib/organisation-names';
import type {ReplacementHistory,ReplacementListFilters} from '../lib/replacement-holiday-list';
import {COMPANIES,HISTORY,PAGE_TODAY,ROWS,caseRow,effectOf,ruleView,stateOf,version} from './helpers/replacement-holiday-page-data';

const messages=fillOrganisationCatalog(en,ORGANISATION_NAME_DEFAULTS.en);
const drawn=(ui:React.ReactNode)=><NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={messages}><ActionFeedbackProvider>{ui}</ActionFeedbackProvider></NextIntlClientProvider>;
const deferred=<T,>()=>{let resolve!:(value:T)=>void,reject!:(error:unknown)=>void;const promise=new Promise<T>((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const posted=(action:ReturnType<typeof vi.fn>)=>action.mock.calls.map(([form])=>Object.fromEntries((form as FormData).entries()));
const adjust=vi.fn(),save=vi.fn();
beforeEach(()=>{vi.resetAllMocks();vi.useRealTimers();address.query='';window.history.replaceState(null,'','/admin/holidays/replacements');});

const list=(rows=ROWS,filters:ReplacementListFilters={},history:ReplacementHistory|null=null)=>drawn(<ReplacementCases rows={rows} filters={filters} companies={COMPANIES} years={['2027','2026','2025']} size="" history={history} adjust={adjust}><p>pager</p></ReplacementCases>);
const cells=(name:string)=>within(screen.getByRole('row',{name:new RegExp(name)})).getAllByRole('cell').map(cell=>cell.textContent);

describe('the list',()=>{
 it('says for each public holiday on a rest day which day was given, by whom it is decided, and why',()=>{
  render(list());
  expect(screen.getAllByRole('columnheader').map(th=>th.textContent)).toEqual(['Employee','Public holiday and rest day','Replacement public holiday','Result','Reason','Assigned or checked','Actions']);
  expect(cells('Ahmad')).toEqual(['Ahmad ZulkifliA0001','08-Nov-2026Deepavali','09-Nov-2026','Assigned','Rest day on a public holiday','20-Oct-2026 14:32','AdjustHistory']);
  expect(cells('Nurul').slice(2,5)).toEqual(['10-Nov-2026','Assigned','09-Nov-2026 is a rest day']);
  expect(cells('Siti').slice(2,5)).toEqual(['Proposed 09-Nov-2026','HR decides','Attendance is recorded on 09-Nov-2026']);
  expect(cells('Lee').slice(1,5)).toEqual(['10-Mar-2027Hari Raya Aidilfitri','None yet','Waiting','The holiday date is not confirmed yet']);
 });
 it('marks leave on the new day, approved and pending, a day that stays after the rule is off, and HR’s own decision',()=>{
  const leave={requestId:'c0000000-0000-4000-8000-000000000001',from:'2026-11-09',to:'2026-11-09'};
  render(list([caseRow({leave:[{...leave,status:'approved'}]}),caseRow({id:'b2',name:'Pending Person',code:'A0009',leave:[{...leave,status:'pending',to:'2026-11-11'}]}),
   caseRow({id:'b3',name:'Stays Person',ruleOff:true}),caseRow({id:'b4',name:'Waived Person',replacementDate:null,result:'none',reason:'manual_adjustment',manual:true,manualReason:'Agreed with the employee.'}),
   caseRow({id:'b5',name:'Moved Person',movedTo:'2026-11-15',result:'hr',reason:'source_date_changed'})]));
  expect(cells('Ahmad')[4]).toBe('Rest day on a public holidayApproved leave covers this day (09-Nov-2026). The system does not change leave. HR decides. Open the leave request');
  expect(cells('Pending')[4]).toContain('A leave request that waits for approval covers this day (09-Nov-2026 to 11-Nov-2026) and still counts it.');
  expect(within(screen.getByRole('row',{name:/Pending/})).getByRole('link',{name:'Open the leave request'})).toHaveAttribute('href','/leave/application-status?q=A0009&request=c0000000-0000-4000-8000-000000000001');
  expect(cells('Stays').slice(2,5)).toEqual(['09-Nov-2026','Assigned','The rule is off for this date. The day stays.']);
  expect(cells('Waived').slice(2,5)).toEqual(['None','Not required','Decided by HRAgreed with the employee.']);
  expect(cells('Moved')[4]).toBe('The public holiday moved to another dateThe public holiday is now on 15-Nov-2026.');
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
   '22-Oct-2026 10:05, Fictional OfficerMoved from 10-Nov-2026 to 12-Nov-2026 AssignedPublic holiday: 08-Nov-2026, DeepavaliReason: Decided by HRThe shop is closed on 12 November.',
   '21-Oct-2026 10:05, The systemMoved from 09-Nov-2026 to 10-Nov-2026 AssignedPublic holiday: 08-Nov-2026, DeepavaliReason: 09-Nov-2026 is a rest day',
   '20-Oct-2026 14:32, The systemGiven on 09-Nov-2026 AssignedPublic holiday: 08-Nov-2026, DeepavaliReason: Rest day on a public holiday']);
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
 it('records that none is required, gives a decided day back to the rule, and says so when the connection is lost',async()=>{
  render(list([caseRow({manual:true,reason:'manual_adjustment',manualReason:'Earlier decision.'}),ROWS[1]]));
  expect(open('Nurul').queryByRole('button',{name:'Follow the rule again'})).toBeNull();fireEvent.click(within(box()).getByRole('button',{name:'Cancel'}));
  adjust.mockRejectedValueOnce(new Error('offline'));const dialog=open('Ahmad');
  fireEvent.click(dialog.getByRole('button',{name:'No replacement public holiday required'}));
  expect(await dialog.findByRole('alert')).toHaveTextContent('The result could not be confirmed.');expect(box().open).toBe(true);
  adjust.mockResolvedValueOnce({ok:true});fireEvent.click(dialog.getByRole('button',{name:'Follow the rule again'}));
  await waitFor(()=>expect(box().open).toBe(false));expect(posted(adjust).map(form=>[form.intent,form.date])).toEqual([['waive',''],['release','']]);
  expect(said.success).toHaveBeenCalledExactlyOnceWith('The rule decides again. The next check works out the day.');
 });
});

describe('the rule',()=>{
 const panel=(view=ruleView())=>drawn(<ReplacementRulePanel view={view} companies={COMPANIES} save={save}/>);
 const all=()=>within(document.querySelector<HTMLElement>('[data-replacement-rule=all]')!),one=()=>within(document.querySelector<HTMLElement>('[data-replacement-rule=one]')!);
 const pick=(inside:ReturnType<typeof within>,value:string)=>fireEvent.change(inside.getByLabelText(/^(Start date|Switch off from)/),{target:{value}});
 const choice={companyId:null,action:'on' as const,effectiveFrom:'2026-01-01'};
 it('starts off, and saves only after the effect of the same choice was shown',async()=>{
  save.mockResolvedValue({ok:true});const view=render(panel());
  expect(document.querySelector('[data-current-rule]')).toHaveTextContent('No rule is switched on.');
  const toggle=all().getByRole('switch',{name:'Move a public holiday that falls on a rest day to the next working day'});expect(toggle).not.toBeChecked();expect(all().queryByRole('button',{name:/Switch on/})).toBeNull();
  fireEvent.click(toggle);
  const on=()=>all().getByRole('button',{name:'Switch on for all companies'}),show=()=>all().getByRole('button',{name:'Show the effect'}),status=()=>document.querySelector('[data-rule-status]')!.getAttribute('data-rule-status');
  // The start date is HR's to choose: nothing is filled in.
  expect(all().getByLabelText(/^Start date/)).toHaveValue('');expect(on()).toBeDisabled();expect(show()).toBeDisabled();expect(status()).toBe('choose');
  pick(all(),'2024-12-31');expect(show()).toBeDisabled();
  pick(all(),'2026-01-01');expect(status()).toBe('idle');expect(on()).toBeDisabled();
  const pressed=show();fireEvent.click(pressed);fireEvent.click(pressed);
  await waitFor(()=>expect(status()).toBe('running'));
  expect(posted(save)).toEqual([{intent:'effect',companyId:'',action:'on',effectiveFrom:'2026-01-01',restMode:'scheduled_rest',jobId:''}]);
  view.rerender(panel(ruleView({effect:effectOf(choice,{state:'running',active:true,percent:40,result:null,current:false})})));expect(on()).toBeDisabled();
  view.rerender(panel(ruleView({effect:effectOf(choice)})));expect(status()).toBe('ready');
  const cards=all().getAllByRole('radio').map(radio=>radio.closest('label')!);
  expect(cards[0]).toHaveTextContent('In 2027: 100 employees, 500 paid days');
  expect(cards[1]).toHaveTextContent('In 2027: 100 employees, 300 paid days');
  expect(all().getAllByRole('row').map(row=>row.textContent)).toEqual(['YearEmployeesPaid daysNewMovedTaken backHR decidesLeave on the new day','2025–––––––','2026902102050052','20271005005000000']);
  fireEvent.click(within(cards[1]).getByRole('radio'));fireEvent.click(on());
  await waitFor(()=>expect(said.success).toHaveBeenCalledExactlyOnceWith('The rule is saved. Existing records are being checked.'));
  expect(posted(save).at(-1)).toEqual({intent:'save',companyId:'',action:'on',effectiveFrom:'2026-01-01',restMode:'last_weekly_rest',jobId:'j0000000-0000-4000-8000-000000000001'});
 });
 it('an effect of another date, an old one and a failed one do not open the button',()=>{
  const view=render(panel(ruleView({effect:effectOf(choice)})));
  const on=()=>all().getByRole('button',{name:'Switch on for all companies'}),status=()=>document.querySelector('[data-rule-status]')!.getAttribute('data-rule-status');
  // HR comes back to the page: the choice whose effect is still good is filled in.
  expect(all().getByLabelText(/^Start date/)).toHaveValue('2026-01-01');expect(on()).toBeEnabled();
  pick(all(),'2026-02-01');expect(on()).toBeDisabled();expect(status()).toBe('idle');pick(all(),'2026-01-01');
  view.rerender(panel(ruleView({effect:effectOf(choice,{current:false})})));expect(on()).toBeDisabled();expect(status()).toBe('old');
  view.rerender(panel(ruleView({effect:effectOf(choice,{state:'failed',result:null,current:false,error:'x'})})));expect(on()).toBeDisabled();expect(status()).toBe('failed');
 });
 it('switching off names the assigned days that stay before it can be pressed',async()=>{
  const counting=deferred<object>();save.mockReturnValueOnce(counting.promise);
  render(panel(ruleView({organisation:stateOf(version()),lastSaved:{'':'2026-01-01'}})));
  expect(document.querySelector('[data-current-rule]')).toHaveTextContent('On from 01-Jan-2026. Every rest day counts.');
  fireEvent.click(all().getByRole('switch',{name:/^Move a public holiday/}));const off=all().getByRole('button',{name:'Switch off for all companies'});
  expect(all().getByLabelText(/^Switch off from/)).toHaveAttribute('min','2026-01-02');expect(off).toBeDisabled();
  pick(all(),'2027-01-01');expect(posted(save)).toEqual([{intent:'stay',companyId:'',action:'off',effectiveFrom:'2027-01-01',restMode:'',jobId:''}]);expect(off).toBeDisabled();
  await act(async()=>counting.resolve({ok:true,days:42}));
  expect(all().getByRole('status')).toHaveTextContent('42 replacement public holidays are assigned for public holidays from 01-Jan-2027. They stay.');expect(off).toBeEnabled();
  save.mockResolvedValueOnce({ok:true});fireEvent.click(off);
  await waitFor(()=>expect(said.success).toHaveBeenCalledExactlyOnceWith('The rule is switched off from 01-Jan-2027. Assigned replacement public holidays stay.'));
  expect(posted(save).at(-1)).toMatchObject({intent:'save',action:'off',effectiveFrom:'2027-01-01'});
 });
 it('one company may have its own rule, follow the common one again, or be off; the page names the companies with their own',async()=>{
  save.mockResolvedValue({ok:true});
  const [retail,foods]=COMPANIES,own={companyId:foods.value,name:foods.label,state:stateOf(version({id:'v2',companyId:foods.value,confirmed:false,effectiveFrom:'2026-03-01'}))};
  render(panel(ruleView({organisation:stateOf(version()),own:[own],lastSaved:{'':'2026-01-01',[foods.value]:'2026-03-01'}})));
  const named=document.querySelector<HTMLElement>('[data-own-rules]')!;expect(named).toHaveTextContent('The rule for all companies does not reach these companies.');expect(named).toHaveTextContent(`${foods.label}Off from 01-Mar-2026.`);
  fireEvent.click(within(named).getByRole('button',{name:`Change the rule of ${foods.label}`}));
  expect(one().getAllByRole('radio').filter(radio=>(radio as HTMLInputElement).name.endsWith('applies')).map(radio=>radio.closest('label')!.textContent)).toEqual(['Its own rule: move the public holiday to the next working day','Follow the rule for all companies','Off: no replacement public holidays']);
  fireEvent.click(one().getByRole('radio',{name:'Follow the rule for all companies'}));pick(one(),'2026-06-01');fireEvent.click(one().getByRole('button',{name:'Show the effect'}));
  await waitFor(()=>expect(posted(save)).toEqual([{intent:'effect',companyId:foods.value,action:'follow',effectiveFrom:'2026-06-01',restMode:'',jobId:''}]));
  // A company that never had a rule of its own already follows the common one: that is no choice there.
  fireEvent.click(one().getByRole('button',{name:'Close'}));fireEvent.click(all().getByRole('button',{name:'Set a different rule for one company'}));
  fireEvent.change(one().getByRole('combobox',{name:'Company'}),{target:{value:retail.value}});
  expect(one().queryByRole('radio',{name:'Follow the rule for all companies'})).toBeNull();expect(document.querySelector('[data-replacement-rule=one] [data-current-rule]')).toHaveTextContent('This company has no rule of its own.');
 });
 it('an administrator of some companies reads the common rule and cannot change it',()=>{
  render(panel(ruleView({mayEditAll:false,organisation:stateOf(version({restMode:'last_weekly_rest'}))})));
  expect(all().queryByRole('switch')).toBeNull();expect(document.querySelector('[data-replacement-rule=all]')).toHaveTextContent('On from 01-Jan-2026. Only the last rest day of the week counts.Only an administrator of all companies can change this rule.');
  expect(all().getByRole('button',{name:'Set a different rule for one company'})).toBeEnabled();
 });
 it('a refusal and a lost connection are said, and the choices stay',async()=>{
  render(panel(ruleView({effect:effectOf(choice)})));const on=all().getByRole('button',{name:'Switch on for all companies'});
  save.mockResolvedValueOnce({ok:false,message:'Show the effect, then save.'});fireEvent.click(on);await waitFor(()=>expect(said.error).toHaveBeenLastCalledWith('Show the effect, then save.'));
  save.mockRejectedValueOnce(new Error('offline'));fireEvent.click(on);await waitFor(()=>expect(said.error).toHaveBeenLastCalledWith('The result could not be confirmed. Check the current status before repeating the action.'));
  expect(all().getByLabelText(/^Start date/)).toHaveValue('2026-01-01');expect(said.success).not.toHaveBeenCalled();expect(PAGE_TODAY).toBe('2026-12-31');
 });
});
