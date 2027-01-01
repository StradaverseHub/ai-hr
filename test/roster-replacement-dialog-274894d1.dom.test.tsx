/** 274894d1 — THE QUESTION BEFORE A ROSTER CHANGE MOVES A PUBLIC HOLIDAY, on the grid, the Edit screen and the Generate form.
 *
 * What the server answers is decided in core/roster-replacement-holidays.ts (its own tests use a database). Here the answers are given,
 * and what is asserted is what HR sees and what is posted: nothing is painted before Confirm, Cancel and Escape and a lost answer leave
 * the grid as it was, a double click posts once, and there is one dialog, never two in a row. Fixed dates: 08 Nov 2026 is a Sunday. */
import {beforeEach,describe,expect,it,vi} from 'vitest';
import {act,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
const state=vi.hoisted(()=>({cell:vi.fn(),bulk:vi.fn(),row:vi.fn(),generate:vi.fn(),copy:vi.fn(),push:vi.fn(),replace:vi.fn(),toast:Object.assign(vi.fn(),{error:vi.fn(),success:vi.fn()}),job:vi.fn()}));
vi.mock('../app/roster/actions',()=>({assignCellAction:state.cell,bulkAssignAction:state.bulk,rowAssignAction:state.row,generateRosterAction:state.generate,copyRosterAction:state.copy}));
vi.mock('next/navigation',()=>({useRouter:()=>({replace:state.replace,push:state.push,refresh:vi.fn()}),useSearchParams:()=>new URLSearchParams('')}));
vi.mock('sonner',()=>({toast:state.toast}));
vi.mock('../lib/roster-bulk-job-poll',()=>({waitForRosterBulkJob:state.job}));
import en from '../messages/en.json';
import {ActionFeedbackProvider} from '../components/action-feedback';
import {RosterGrid} from '../components/roster-grid';
import {RosterCommandSubmit,RosterRowSubmit} from '../components/roster-replacement-submit';
import {RosterReplacementOutcome} from '../components/roster-replacement-outcome';
import {cellKey,monthDates} from '../lib/roster-month';
import type {RosterReplacementQuestion,RosterReplacementRow} from '../lib/roster-replacement';

const TODAY='2026-11-01',DATES=monthDates('2026-11');
const row=(over:Partial<RosterReplacementRow>={}):RosterReplacementRow=>({employmentId:'e1',name:'Ahmad Zulkifli',code:'A0001',holidayId:'h1',holidayName:'Deepavali',holidayDate:'2026-11-08',kind:'assign',from:null,to:'2026-11-09',proposed:'2026-11-09',reason:'public_holiday_on_rest',skipped:[],...over});
const ask=(rows:RosterReplacementRow[],over:Partial<RosterReplacementQuestion>={})=>({ok:false as const,question:{rows,notes:[],digest:'digest-1',employees:1,...over}});
const wrap=(ui:React.ReactNode)=>render(<NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={en}><ActionFeedbackProvider>{ui}</ActionFeedbackProvider></NextIntlClientProvider>);
const CONTEXT={[cellKey('e1','2026-11-08')]:{publicHoliday:true as const}};
function grid(context:React.ComponentProps<typeof RosterGrid>['dayContext']=CONTEXT){
 return wrap(<RosterGrid dates={DATES.map(iso=>({iso,dow:'Mon',day:iso.slice(8)}))} employees={[{employmentId:'e1',name:'Ahmad Zulkifli',code:'A0001',occupation:'HEAD'},{employmentId:'e2',name:'Nurul Ain',code:'A0002',occupation:'EXECUTIVE'}]}
  shifts={[{id:'sh1',code:'MB28',name:'Morning',startTime:'08:00:00',endTime:'17:00:00'}]} initial={{}} usual={{}} isAdmin today={TODAY} editQuery="month=2026-11" dayContext={context}/>);
}
/** Its cell of one date: the tick box, the name, the occupation and the Edit link come first. */
const cellOf=(id:string,iso:string)=>document.querySelector(`tr[data-roster-employment-id="${id}"]`)!.children[4+DATES.indexOf(iso)] as HTMLElement;
const button=(iso:string,id='e1')=>within(cellOf(id,iso)).getByRole('button',{hidden:true});
/** What a date shows: the large label, and the small one below it (null where the date has one day type only). */
const labels=(iso:string,id='e1')=>[button(iso,id).textContent,cellOf(id,iso).querySelector('[data-day-also]')?.textContent??null];
const dialog=()=>document.querySelector<HTMLDialogElement>('dialog[data-replacement-question]')!;
const inDialog=()=>within(dialog());
const chooseRest=()=>{fireEvent.click(document.querySelector('[aria-haspopup="dialog"]')!);fireEvent.click(screen.getByRole('button',{name:'RD Rest day'}));};
const deferred=<T,>()=>{let resolve!:(value:T)=>void,reject!:(error:unknown)=>void;const promise=new Promise<T>((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
beforeEach(()=>{vi.resetAllMocks();});

describe('one cell of the roster',()=>{
 it('names the holiday, the rest day and the new date, paints nothing before Confirm, and then shows both days',async()=>{
  const saved=deferred<object>();state.cell.mockResolvedValueOnce(ask([row()])).mockReturnValueOnce(saved.promise);
  grid();chooseRest();expect(dialog().open).toBe(false);
  fireEvent.click(button('2026-11-08'));
  await waitFor(()=>expect(dialog().open).toBe(true));
  expect(state.cell.mock.calls).toEqual([[{employmentId:'e1',shiftDate:'2026-11-08',brush:'rest'}]]);
  expect(inDialog().getByRole('heading')).toHaveTextContent('Move the public holiday?');
  expect(dialog()).toHaveTextContent('08-Nov-2026 is a public holiday (Deepavali). Because this date is assigned as a rest day, the public holiday will be moved to 09-Nov-2026 as a replacement public holiday. Do you want to proceed?');
  expect(labels('2026-11-08')).toEqual(['PH','']);expect(button('2026-11-08')).not.toHaveAttribute('aria-busy');
  // A double click: the second press comes before the first is answered.
  const confirm=inDialog().getByRole('button',{name:'Confirm'});fireEvent.click(confirm);fireEvent.click(confirm);
  expect(state.cell).toHaveBeenCalledTimes(2);expect(state.cell).toHaveBeenLastCalledWith({employmentId:'e1',shiftDate:'2026-11-08',brush:'rest',confirmed:'digest-1'});
  expect(labels('2026-11-08')).toEqual(['PH','']);
  // While it saves, neither Cancel nor Escape ends it.
  fireEvent.click(inDialog().getByRole('button',{name:'Cancel'}));fireEvent(dialog(),new Event('cancel',{cancelable:true}));expect(dialog().open).toBe(true);
  await act(async()=>saved.resolve({ok:true,rows:[row()]}));
  // The rest day counts on the public holiday, and the other date is the replacement; before anything is read again.
  expect(dialog().open).toBe(false);expect([labels('2026-11-08'),labels('2026-11-09')]).toEqual([['RD','Public holiday'],['RPH','']]);
  expect(button('2026-11-08')).toHaveAccessibleName('RD: Rest day. Public holiday, moved to 09-Nov-2026 (for reference only)');expect(button('2026-11-09')).toHaveAccessibleName('RPH: Replacement public holiday');
  expect(state.toast.error).not.toHaveBeenCalled();
 });
 it('lists the days that were passed over, with the chosen day last',async()=>{
  state.cell.mockResolvedValueOnce(ask([row({to:'2026-11-11',proposed:'2026-11-11',skipped:[{date:'2026-11-09',kind:'holiday'},{date:'2026-11-10',kind:'rest'}]})]));
  grid();chooseRest();fireEvent.click(button('2026-11-08'));await waitFor(()=>expect(dialog().open).toBe(true));
  expect(dialog()).toHaveTextContent('08-Nov-2026 is a public holiday and will be a rest day. The replacement public holiday will be 11-Nov-2026.');
  expect(inDialog().getAllByRole('row').map(tr=>tr.textContent)).toEqual(['09-Nov-2026Public holiday, skipped','10-Nov-2026Rest day, skipped','11-Nov-2026Working day, replacement public holiday']);
 });
 it.each([['Cancel',()=>fireEvent.click(inDialog().getByRole('button',{name:'Cancel'}))],['Escape',()=>fireEvent(dialog(),new Event('cancel',{cancelable:true}))]] as const)('%s changes nothing, and the cell can be pressed again',async(_name,leave)=>{
  state.cell.mockResolvedValue(ask([row()]));grid();chooseRest();
  fireEvent.click(button('2026-11-08'));await waitFor(()=>expect(dialog().open).toBe(true));act(()=>{leave();});
  expect(dialog().open).toBe(false);expect(labels('2026-11-08')).toEqual(['PH','']);expect(state.cell).toHaveBeenCalledTimes(1);
  fireEvent.click(button('2026-11-08'));await waitFor(()=>expect(dialog().open).toBe(true));expect(state.cell).toHaveBeenCalledTimes(2);
 });
 it('paints a day away from every public holiday at once, and puts it back when the server asks after all',async()=>{
  const answer=deferred<object>();state.cell.mockReturnValueOnce(answer.promise);
  grid();chooseRest();fireEvent.click(button('2026-11-25'));expect(button('2026-11-25')).toHaveTextContent('RD');
  // The same press again while it is on its way writes nothing more.
  fireEvent.click(button('2026-11-25'));expect(state.cell).toHaveBeenCalledTimes(1);
  await act(async()=>answer.resolve(ask([row({holidayDate:'2026-12-01',kind:'move',from:'2026-12-02',to:'2026-12-03'})])));
  expect(dialog().open).toBe(true);expect(button('2026-11-25')).toHaveTextContent('—');
  expect(inDialog().getByRole('heading')).toHaveTextContent('Move the replacement public holiday?');
  expect(dialog()).toHaveTextContent('The replacement public holiday for 01-Dec-2026 (Deepavali) moves from 02-Dec-2026 to 03-Dec-2026. Do you want to proceed?');
 });
 it('waits for the answer near a replacement public holiday too, not only on the public holiday',async()=>{
  const answer=deferred<object>();state.cell.mockReturnValueOnce(answer.promise);
  grid({...CONTEXT,[cellKey('e1','2026-11-16')]:{replacementHoliday:true}});chooseRest();fireEvent.click(button('2026-11-16'));
  expect(labels('2026-11-16')).toEqual(['RPH','']);expect(button('2026-11-16')).toHaveAttribute('aria-busy','true');
  await act(async()=>answer.resolve({ok:true}));expect(labels('2026-11-16')).toEqual(['RPH','Rest day']);expect(button('2026-11-16')).not.toHaveAttribute('aria-busy');expect(dialog().open).toBe(false);
 });
 it('says that a replacement public holiday is taken back when the rest day goes, and the note leaves the day',async()=>{
  const back=row({kind:'takeBack',from:'2026-11-09',to:null,proposed:null,reason:'original_working_day'});
  state.cell.mockResolvedValueOnce(ask([back])).mockResolvedValueOnce({ok:true,rows:[back]});
  grid({...CONTEXT,[cellKey('e1','2026-11-09')]:{replacementHoliday:true}});fireEvent.click(button('2026-11-08'));await waitFor(()=>expect(dialog().open).toBe(true));
  expect(dialog()).toHaveTextContent('08-Nov-2026 (Deepavali) will no longer be a rest day. The replacement public holiday on 09-Nov-2026 is taken back. Do you want to proceed?');
  await act(async()=>{fireEvent.click(inDialog().getByRole('button',{name:'Confirm'}));});
  // A working day now: the public holiday counts on its own date, with the shift for reference.
  expect([labels('2026-11-08'),labels('2026-11-09')]).toEqual([['PH','MB28'],['—',null]]);
 });
 it('asks about a past date and a public holiday in one dialog, never in two',async()=>{
  const past=row({holidayDate:'2026-10-31',to:'2026-11-02'});
  state.cell.mockResolvedValueOnce(ask([past])).mockResolvedValueOnce({ok:true,rows:[past]});
  grid();chooseRest();fireEvent.click(button('2026-11-01'));await waitFor(()=>expect(dialog().open).toBe(true));
  expect(state.cell.mock.calls[0][0]).toEqual({employmentId:'e1',shiftDate:'2026-11-01',brush:'rest',ask:true});
  expect(dialog()).toHaveTextContent('1 date is today or earlier and may already have been attended.');expect(dialog()).toHaveTextContent('02-Nov-2026');
  await act(async()=>{fireEvent.click(inDialog().getByRole('button',{name:'Confirm'}));});
  expect(state.cell.mock.calls[1][0]).toEqual({employmentId:'e1',shiftDate:'2026-11-01',brush:'rest',confirmed:'digest-1'});expect(dialog().open).toBe(false);expect(button('2026-11-01')).toHaveTextContent('RD');
 });
 it('a past date without a public holiday asks the question it always asked',async()=>{
  state.cell.mockResolvedValueOnce(ask([]));grid();fireEvent.click(button('2026-11-01','e2'));await waitFor(()=>expect(dialog().open).toBe(true));
  expect(inDialog().getByRole('heading')).toHaveTextContent('Change the roster?');expect(dialog()).toHaveTextContent('1 date is today or earlier and may already have been attended. Change anyway?');
 });
 it('shows the new answer when it changed in the meantime, and saves only that one',async()=>{
  state.cell.mockResolvedValueOnce(ask([row()])).mockResolvedValueOnce(ask([row({to:'2026-11-10'})],{digest:'digest-2',changed:true})).mockResolvedValueOnce({ok:true,rows:[row({to:'2026-11-10'})]});
  grid();chooseRest();fireEvent.click(button('2026-11-08'));await waitFor(()=>expect(dialog().open).toBe(true));
  await act(async()=>{fireEvent.click(inDialog().getByRole('button',{name:'Confirm'}));});
  expect(dialog().open).toBe(true);expect(inDialog().getByRole('alert')).toHaveTextContent('Something changed since this question was shown. Check the dates again.');expect(dialog()).toHaveTextContent('10-Nov-2026');expect(labels('2026-11-08')).toEqual(['PH','']);
  await act(async()=>{fireEvent.click(inDialog().getByRole('button',{name:'Confirm'}));});
  expect(state.cell.mock.calls[2][0]).toMatchObject({confirmed:'digest-2'});expect(dialog().open).toBe(false);expect([labels('2026-11-08'),labels('2026-11-10')]).toEqual([['RD','Public holiday'],['RPH','']]);
 });
 it('a lost answer leaves the grid as it was and claims nothing; an ended session says nothing more',async()=>{
  state.cell.mockResolvedValueOnce(ask([row()])).mockRejectedValueOnce(new TypeError('Failed to fetch'));
  grid();chooseRest();fireEvent.click(button('2026-11-08'));await waitFor(()=>expect(dialog().open).toBe(true));
  await act(async()=>{fireEvent.click(inDialog().getByRole('button',{name:'Confirm'}));});
  expect(dialog().open).toBe(false);expect(labels('2026-11-08')).toEqual(['PH','']);expect(state.toast.error).toHaveBeenCalledExactlyOnceWith(en.common.actionFeedback.uncertain);
  // Before any question, on a cell that was painted ahead.
  state.cell.mockRejectedValueOnce(new TypeError('Failed to fetch'));fireEvent.click(button('2026-11-25'));expect(button('2026-11-25')).toHaveTextContent('RD');
  await waitFor(()=>expect(button('2026-11-25')).toHaveTextContent('—'));expect(state.toast.error).toHaveBeenCalledTimes(2);
  // Next has opened the sign-in page already.
  state.cell.mockRejectedValueOnce(Object.assign(new Error('NEXT_REDIRECT'),{digest:'NEXT_REDIRECT;replace;/login;307;',handled:true}));
  await act(async()=>{fireEvent.click(button('2026-11-26'));});expect(button('2026-11-26')).toHaveTextContent('—');expect(state.toast.error).toHaveBeenCalledTimes(2);
 });
 it('saves the rest day when nobody can say the new day, and names why with the way to the list',async()=>{
  state.cell.mockResolvedValueOnce({ok:true,notes:[row({kind:'review',to:null,reason:'recorded_attendance'})]});
  // Without a new day the public holiday still counts on the rest day, so that nobody loses it.
  grid();chooseRest();fireEvent.click(button('2026-11-08'));await waitFor(()=>expect(labels('2026-11-08')).toEqual(['PH','Rest day']));
  expect(dialog().open).toBe(false);const [text,options]=state.toast.mock.calls[0];
  expect(text).toBe('No replacement public holiday is assigned for 08-Nov-2026 (Deepavali). Reason: Attendance is recorded on 09-Nov-2026.');
  options.action.onClick();expect(state.push).toHaveBeenCalledExactlyOnceWith('/admin/holidays/replacements?q=A0001&year=2026');
 });
 it('shows the reason of a refusal and puts the cell back',async()=>{
  state.cell.mockResolvedValue({ok:false,error:'Payroll for these dates is finalised.'});grid();chooseRest();
  await act(async()=>{fireEvent.click(button('2026-11-08'));fireEvent.click(button('2026-11-25'));});
  expect(labels('2026-11-08')).toEqual(['PH','']);expect(button('2026-11-25')).toHaveTextContent('—');expect(state.toast.error.mock.calls).toEqual([['Payroll for these dates is finalised.'],['Payroll for these dates is finalised.']]);
 });
});

describe('many employees',()=>{
 const people=(n:number)=>Array.from({length:n},(_,i)=>row({employmentId:`p${i}`,name:`Fictional person ${String(i+1).padStart(3,'0')}`,code:`P${i+1}`}));
 it('shows one list for the whole brush, with what HR decides, and paints after Confirm',async()=>{
  const rows=[row(),row({employmentId:'e2',name:'Nurul Ain',code:'A0002',to:'2026-11-10',skipped:[{date:'2026-11-09',kind:'rest'}]})],notes=[row({employmentId:'e3',name:'Wan Nurhaliza',code:'A0008',kind:'review',to:null,reason:'recorded_attendance'})];
  state.bulk.mockResolvedValueOnce(ask(rows,{notes,employees:5})).mockResolvedValueOnce({ok:true,jobId:'job-1'});state.job.mockResolvedValue({id:'job-1',state:'completed',error:null,replacements:{saved:2,review:1,differing:[],differingTotal:0,later:0}});
  grid();chooseRest();fireEvent.click(screen.getByRole('checkbox',{name:'Ahmad Zulkifli'}));fireEvent.click(screen.getByRole('checkbox',{name:'Nurul Ain'}));
  fireEvent.click(screen.getByRole('button',{name:en.roster.applyToMonth}));await waitFor(()=>expect(dialog().open).toBe(true));
  expect(state.bulk.mock.calls[0][0]).toMatchObject({employmentIds:['e1','e2'],brush:'rest',ask:true});
  expect(inDialog().getByRole('heading')).toHaveTextContent('2 replacement public holidays, 1 for HR to decide');
  expect(dialog()).toHaveTextContent('You are setting rest days for 5 employees. These public holidays will be moved:');expect(dialog()).toHaveTextContent('1 date is today or earlier');
  expect(inDialog().getAllByRole('columnheader').map(th=>th.textContent)).toEqual(['Employee','Public holiday and rest day','Replacement public holiday','Note']);
  expect(inDialog().getAllByRole('row').slice(1).map(tr=>[...tr.children].map(td=>td.textContent))).toEqual([
   ['Ahmad Zulkifli A0001','08-Nov-2026Deepavali','09-Nov-2026',''],
   ['Nurul Ain A0002','08-Nov-2026Deepavali','10-Nov-2026','09-Nov-2026 is a rest day'],
   ['Wan Nurhaliza A0008','08-Nov-2026Deepavali','None yet','Attendance is recorded on 09-Nov-2026. HR decides in the list.'],
  ]);
  expect(labels('2026-11-08')).toEqual(['PH','']);
  await act(async()=>{fireEvent.click(inDialog().getByRole('button',{name:'Confirm'}));});
  expect(state.bulk.mock.calls[1][0]).toMatchObject({employmentIds:['e1','e2'],confirmed:'digest-1'});expect(state.bulk.mock.calls[1][0]).not.toHaveProperty('ask');
  await waitFor(()=>expect(state.replace).toHaveBeenCalledExactlyOnceWith('/roster?month=2026-11&replacementJob=job-1',{scroll:false}));
  // The rest days are on screen; where the public holidays went comes with the page that is read again.
  expect([labels('2026-11-08'),labels('2026-11-09')]).toEqual([['PH','Rest day'],['RD',null]]);
 });
 it('shows a long list in pages and asks once for all of it',async()=>{
  state.bulk.mockResolvedValueOnce(ask(people(120),{employees:120}));grid();chooseRest();fireEvent.click(screen.getByRole('checkbox',{name:'Ahmad Zulkifli'}));
  fireEvent.click(screen.getByRole('button',{name:en.roster.applyToMonth}));await waitFor(()=>expect(dialog().open).toBe(true));
  expect(inDialog().getAllByRole('row')).toHaveLength(51);expect(inDialog().getByRole('button',{name:en.pagination.previous})).toBeDisabled();
  fireEvent.click(inDialog().getByRole('button',{name:en.pagination.next}));fireEvent.click(inDialog().getByRole('button',{name:en.pagination.next}));
  expect(inDialog().getAllByRole('row')).toHaveLength(21);expect(dialog()).toHaveTextContent('Fictional person 120');expect(inDialog().getAllByRole('button',{name:'Confirm'})).toHaveLength(1);
 });
 it('says what a finished job saved, and names the employees who got another day than the list',()=>{
  wrap(<RosterReplacementOutcome result={{saved:3,review:1,differing:[{name:'Nurul Ain',code:'A0002',holidayDate:'2026-11-08',confirmed:'2026-11-09',saved:'2026-11-10'}],differingTotal:1,later:0}}/>);
  const box=document.querySelector<HTMLElement>('[data-replacement-outcome]')!;expect(box).toHaveTextContent('Replacement public holidays: 3 saved, 1 for HR to decide.');
  expect(within(box).getByRole('listitem')).toHaveTextContent('Nurul Ain (A0002): for 08-Nov-2026, 10-Nov-2026 instead of 09-Nov-2026');expect(within(box).getByRole('link')).toHaveAttribute('href','/admin/holidays/replacements');
 });
});

describe('the forms of the roster',()=>{
 const form=()=>document.querySelector('form')!;
 it('Generate asks on the page, keeps what was filled in, and posts the same fields with the answer',async()=>{
  const posts:Record<string,string>[]=[];state.generate.mockImplementation(async(data:FormData)=>{posts.push(Object.fromEntries([...data].map(([key,value])=>[key,String(value)])));return posts.length===1?{question:ask([row()]).question}:{navigate:'/roster?rosterJob=job-1'};});
  const submitted=vi.fn(event=>event.preventDefault());wrap(<form onSubmit={submitted}><input name="from" defaultValue="2026-11-01"/><RosterCommandSubmit command="generate">Generate</RosterCommandSubmit></form>);
  fireEvent.change(form().querySelector('input')!,{target:{value:'2026-11-05'}});await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Generate'}));});
  expect(dialog().open).toBe(true);expect(form().querySelector('input')).toHaveValue('2026-11-05');expect(state.push).not.toHaveBeenCalled();
  await act(async()=>{fireEvent.click(inDialog().getByRole('button',{name:'Confirm'}));});
  expect(posts).toEqual([{from:'2026-11-05',__aihrNavigation:'client'},{from:'2026-11-05',__aihrNavigation:'client',replacementAnswer:'digest-1'}]);
  expect(state.push).toHaveBeenCalledExactlyOnceWith('/roster?rosterJob=job-1');expect(submitted).not.toHaveBeenCalled();
 });
 it('Copy shows a refusal, stays on the page, and never follows an address outside the application',async()=>{
  state.copy.mockResolvedValueOnce({error:'Pick a source period first.'}).mockResolvedValueOnce({navigate:'https://elsewhere.invalid/'});
  wrap(<form><RosterCommandSubmit command="copy">Copy</RosterCommandSubmit></form>);
  for(let i=0;i<2;i++)await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Copy'}));});
  expect(state.toast.error.mock.calls).toEqual([['Pick a source period first.']]);expect(state.push).not.toHaveBeenCalled();
 });
 it('the Edit screen saves every ticked date with one answer and goes back to the roster',async()=>{
  state.row.mockResolvedValueOnce(ask([row()])).mockResolvedValueOnce({ok:true,rows:[row()]});
  wrap(<form><input type="hidden" name="employmentId" defaultValue="e1"/><input type="hidden" name="listQuery" defaultValue="view=month&month=2026-11"/><input type="hidden" name="brush" defaultValue="rest"/>{['2026-11-01','2026-11-08'].map(date=><input key={date} type="checkbox" name="shiftDates" value={date} defaultChecked/>)}<RosterRowSubmit today={TODAY}>Apply</RosterRowSubmit></form>);
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Apply'}));});
  expect(state.row).toHaveBeenLastCalledWith({employmentId:'e1',shiftDates:['2026-11-01','2026-11-08'],brush:'rest'});expect(dialog()).toHaveTextContent('1 date is today or earlier');expect(state.push).not.toHaveBeenCalled();
  await act(async()=>{fireEvent.click(inDialog().getByRole('button',{name:'Confirm'}));});
  expect(state.row).toHaveBeenLastCalledWith({employmentId:'e1',shiftDates:['2026-11-01','2026-11-08'],brush:'rest',confirmed:'digest-1'});expect(state.push).toHaveBeenCalledExactlyOnceWith('/roster?view=month&month=2026-11&rowSaved=2');
 });
 it('the Edit screen asks for a date before it posts anything',async()=>{
  wrap(<form><RosterRowSubmit today={TODAY}>Apply</RosterRowSubmit></form>);await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Apply'}));});
  expect(state.toast.error).toHaveBeenCalledExactlyOnceWith(en.roster.rowEditNoDates);expect(state.row).not.toHaveBeenCalled();
 });
});
