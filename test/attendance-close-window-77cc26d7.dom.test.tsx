/** Board 77cc26d7, step 2 — the windows of Close Attendance and Unlock Attendance, with written-out answers of the server: each state they can be
 * in, what HR reads in it, and what is sent. The same calls on a real database are test/attendance-close-window-77cc26d7-db.test.ts. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';

const state=vi.hoisted(()=>({search:'',redrawn:0}));
vi.mock('next/navigation',()=>({useRouter:()=>({replace:()=>{state.redrawn++;}}),useSearchParams:()=>new URLSearchParams(state.search)}));
const actions=vi.hoisted(()=>({startAttendanceCheckAction:vi.fn(),closeAttendanceAction:vi.fn(),stopAttendanceCloseAction:vi.fn(),unlockAttendanceAction:vi.fn()}));
vi.mock('../app/attendance/payroll-results/close-actions',()=>actions);

import en from '../messages/en.json';
import {CloseAttendanceButton,CloseTick,CloseTickPage,CloseTicksBar,useClosingVersion,type AttendanceClosingScope} from '../app/attendance/payroll-results/close-ticks';
import {AttendanceClosing} from '../app/attendance/payroll-results/closing';
import {AttendanceCloseDetails} from '../components/attendance-close-details';
import {AttendanceUnlock} from '../components/attendance-unlock';
import {ModalDialog} from '../components/ui/modal-dialog';
import type {BulkJobProgress} from '../lib/bulk-job';

const CHECK='11111111-1111-4111-8111-111111111111',CLOSE='22222222-2222-4222-8222-222222222222',RANGE={from:'2026-04-26',to:'2026-05-25'};
const PEOPLE=[{id:'e1',name:'Fictional Aina',code:'FIC-001'},{id:'e2',name:'Fictional Badrul'},{id:'e3',name:'Fictional Citra'}];
const job=(over:Partial<BulkJobProgress>={})=>({id:CHECK,kind:'attendance_close_check',state:'completed',phase:null,stepsDone:0,stepsTotal:0,counters:{},result:null,error:null,errors:[],cancelRequested:false,...over}) as unknown as BulkJobProgress;
const FOUND={employees:5,days:150,ready:2,missingClock:1,open:2,waiting:1,closed:0};
const checked=(counters:Record<string,number>=FOUND)=>({job:job({counters}),range:RANGE,worker:'ready'});
const closing=(over:Partial<BulkJobProgress>,more:Record<string,unknown>={})=>({job:job({id:CLOSE,kind:'attendance_close',state:'running',counters:{employees:3},...over}),range:RANGE,worker:'ready',behind:false,checkId:CHECK,names:[],...more});
const NOTHING={checkId:CHECK,employees:3,already:0,days:90,allowances:0,allowancesLeft:0,open:0,changed:[],failed:0};
/** What the server answers, by the part of the address after the page; the last answer of a list stays. */
let answers:Record<string,(unknown|number)[]>={},asked:string[]=[];
const scope=(over:Partial<AttendanceClosingScope>={}):AttendanceClosingScope=>({search:{month:'2026-05'},total:{count:5,capped:false},period:RANGE,mayClose:true,mayUnlock:true,notIncluded:[],...over});
const Version=()=><output data-version="">{useClosingVersion()}</output>;
const page=(given:AttendanceClosingScope)=><NextIntlClientProvider locale="en" messages={en as never} timeZone="Asia/Kuala_Lumpur" onError={error=>{throw error;}}>
 <AttendanceClosing scope={given}><CloseAttendanceButton/><CloseTicksBar/><CloseTickPage rows={PEOPLE}/>{PEOPLE.map(one=><CloseTick key={one.id} {...one}/>)}<Version/></AttendanceClosing></NextIntlClientProvider>;
const settle=(ms=0)=>act(async()=>{await vi.advanceTimersByTimeAsync(ms);});
const frame=()=>document.querySelector<HTMLDialogElement>('dialog[data-close-attendance]')!,view=()=>frame().querySelector('[data-close-window]')?.getAttribute('data-close-window')??null;
const press=async(name:string|RegExp,at:HTMLElement=frame())=>{fireEvent.click(within(at).getByRole('button',{name}));await settle();};
const open=async(given=scope())=>{const drawn=render(page(given));fireEvent.click(screen.getByRole('button',{name:'Close Attendance'}));await settle();return drawn;};
const text=()=>frame().textContent??'',line=(name:string)=>frame().querySelector(`[data-close-line="${name}"] td`)!.textContent,button=(name:string|RegExp)=>within(frame()).queryByRole('button',{name});

beforeEach(()=>{
 vi.useFakeTimers();state.search='';state.redrawn=0;answers={};asked=[];
 actions.startAttendanceCheckAction.mockReset().mockResolvedValue({ok:true,jobId:CHECK});actions.closeAttendanceAction.mockReset().mockResolvedValue({ok:true,jobId:CLOSE});
 actions.stopAttendanceCloseAction.mockReset().mockResolvedValue({ok:true});actions.unlockAttendanceAction.mockReset();
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
  const path=url.replace('/attendance/payroll-results/','');asked.push(path);const list=answers[path];if(!list)throw Error(`no answer for ${path}`);
  const body=list.length>1?list.shift():list[0];return typeof body==='number'?Response.json({error:'x'},{status:body}):Response.json(body);
 }));
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.useRealTimers();});

describe('77cc26d7 · the check',()=>{
 it('starts when the window opens, keeps its lines while it counts, and then says who can be closed',async()=>{
  answers[`checks/${CHECK}`]=[{...checked({}),job:job({state:'queued'}),range:null},{...checked({employees:5}),job:job({state:'running',stepsDone:2,stepsTotal:5,counters:{employees:5}})},checked()];
  await open();
  expect(actions.startAttendanceCheckAction).toHaveBeenCalledWith({search:{month:'2026-05'},...RANGE,employmentIds:null,operationKey:expect.stringMatching(/^[0-9a-f-]{36}$/)});
  expect(text()).toContain('Close attendance for 26-Apr-2026 to 25-May-2026?');expect(text()).toContain('For everyone in this list: 5.');expect(within(frame()).getByRole('status').textContent).toBe('Waiting to start.');
  const lines=['ready','waiting','clock','other','closed'];expect(lines.map(line)).toEqual(['-','-','-','-','-']);
  await settle(2000);expect(within(frame()).getByRole('status').textContent).toBe('2 of 5 employees checked.');expect(lines.map(line)).toEqual(['-','-','-','-','-']);expect(view()).toBe('checking');
  await settle(2000);expect(view()).toBe('checked');expect(lines.map(line)).toEqual(['2','1','1','1','0']);
  expect(text()).toContain('5 employees checked, with 150 dates to close.');expect(text()).toContain('After closing, nobody can change these dates or decide requests for them.');expect(text()).toContain('The 3 employees with open items stay open.');
  expect(button('Close 2 employees')).not.toHaveAttribute('aria-disabled');
  // It has ended, so nothing is asked any more.
  const before=asked.length;await settle(20_000);expect(asked.length).toBe(before);
 });

 it('without the background service the check waits, and says so below the table until it is back',async()=>{
  const waits={...checked({}),job:job({state:'queued'}),worker:'unavailable'};answers[`checks/${CHECK}`]=[waits,waits,checked()];await open();
  expect(within(frame()).getByRole('status').textContent).toBe('Waiting to start.');expect(within(frame()).getByRole('alert').textContent).toBe('The background service is not running. This starts when it is back.');expect(view()).toBe('checking');
  await settle(10_000);expect(view()).toBe('checked');expect(within(frame()).queryByRole('alert')).toBeNull();
 });

 it('a period that cannot be closed is said in words, and no check is started',async()=>{
  const said=async(period:AttendanceClosingScope['period'])=>{const drawn=await open(scope({period}));expect(view()).toBe('problem');const body=text();expect(within(frame()).getAllByRole('button').map(one=>one.textContent)).toEqual(['Back to the list']);drawn.unmount();return body;};
  expect(await said({problem:'companies_differ'})).toMatch(/have different cut-off periods\. Choose one .*, or choose both attendance dates, then select Apply\./);
  expect(await said({problem:'not_over',from:'2026-05-26'})).toContain('The first date of this period is 26-May-2026.');expect(await said({problem:'too_long',from:'2026-04-01',to:'2026-05-31',days:61})).toContain('This period has 61 dates, from 01-Apr-2026 to 31-May-2026. At most 31 can be closed at a time.');
  expect(actions.startAttendanceCheckAction).not.toHaveBeenCalled();
 });

 it('ticked employees are the ones that are checked; the ticks stay on the next page and go with another filter',async()=>{
  answers[`checks/${CHECK}`]=[checked()];const drawn=render(page(scope({notIncluded:['Fictional Second Company']})));
  // One of two sentences is seen and read out; the other keeps the place.
  const ticks=()=>{const [hint,count]=document.querySelectorAll('[data-close-ticks] p');return hint.hasAttribute('aria-hidden')?count:hint;};expect(ticks()).toHaveTextContent('Tick employees to close or unlock attendance only for them.');expect(document.querySelector('[data-close-ticks] [role="status"]')).toBeEmptyDOMElement();
  fireEvent.click(screen.getByRole('checkbox',{name:'Choose every employee on this page'}));expect(ticks()).toHaveTextContent('3 employees chosen');
  fireEvent.click(screen.getByRole('checkbox',{name:'Choose Fictional Badrul'}));expect(ticks()).toHaveTextContent('2 employees chosen');expect((screen.getByRole('checkbox',{name:'Choose every employee on this page'}) as HTMLInputElement).indeterminate).toBe(true);
  drawn.rerender(page(scope({notIncluded:['Fictional Second Company']})));expect(ticks()).toHaveTextContent('2 employees chosen');
  fireEvent.click(screen.getByRole('button',{name:'Close Attendance'}));await settle();
  expect(actions.startAttendanceCheckAction).toHaveBeenCalledWith(expect.objectContaining({employmentIds:['e1','e3']}));expect(text()).toContain('For 2 chosen employees.');expect(text()).toContain('Not included, because you may not close attendance there: Fictional Second Company.');
  drawn.rerender(page(scope({search:{month:'2026-05',q:'x'}})));expect(ticks()).toHaveTextContent('Tick employees to close');
 });

 it('leaving the window stops the check; Stop says that nothing was closed; a check of theirs that still runs is waited for',async()=>{
  answers[`checks/${CHECK}`]=[{...checked({}),job:job({state:'running'})}];
  await open();await press('Cancel');expect(view()).toBeNull();expect(actions.stopAttendanceCloseAction).toHaveBeenCalledWith(CHECK);cleanup();
  answers[`checks/${CHECK}`]=[{...checked({}),job:job({state:'running'})},{...checked({}),job:job({state:'cancelled'})}];
  await open();await press('Stop');await settle(2000);expect(view()).toBe('stopped');expect(text()).toContain('The check was stopped. Nothing was closed.');expect(button('Check again')).not.toBeNull();cleanup();
  answers[`checks/${CHECK}`]=[checked()];actions.startAttendanceCheckAction.mockResolvedValueOnce({ok:false,code:'running',dates:[]});
  await open();expect(view()).toBe('checking');await settle(2000);expect(view()).toBe('checked');
  const keys=actions.startAttendanceCheckAction.mock.calls.slice(-2).map(([given])=>given.operationKey);expect(keys[0]).toBe(keys[1]);
 });

 it('a refusal, a lost answer and a job that is gone each have their sentence, and the check can be started again',async()=>{
  const failures:[Record<string,unknown>,RegExp][]=[[{code:'permission'},/You may not do this for one of these/],[{code:'too_many'},/more employees than can be closed at once/],[{code:'installing'},/still being installed\. Nothing was started\./],[{code:'unknown',error:'Fictional sentence.'},/because of an error.*Fictional sentence\./]];
  for(const [over,sentence] of failures){actions.startAttendanceCheckAction.mockResolvedValueOnce({ok:false,dates:[],...over});await open();expect(view()).toBe('refused');expect(text()).toMatch(sentence);cleanup();}
  actions.startAttendanceCheckAction.mockRejectedValueOnce(Error('offline'));await open();expect(text()).toContain('No answer came from the server.');
  answers[`checks/${CHECK}`]=[checked()];await press('Check again');expect(view()).toBe('checked');const keys=actions.startAttendanceCheckAction.mock.calls.slice(-2).map(([given])=>given.operationKey);expect(keys[0]).toBe(keys[1]);cleanup();
  // No answer for a moment is asked again; a job that is not there any more is not.
  answers[`checks/${CHECK}`]=[500,404];await open();expect(within(frame()).getByRole('status').textContent).toBe('No answer from the server. Trying again.');await settle(5000);expect(view()).toBe('refused');expect(text()).toContain('This check can no longer be used.');
 });
});

describe('77cc26d7 · who stays open, and the remarks',()=>{
 const row=(id:string,name:string,openItems:unknown[])=>({employmentId:id,companyId:'c1',name,employeeCode:`F-${id}`,openItems});
 it('a missing clock-out accepted with a remark makes its employee one of those who are closed',async()=>{
  answers[`checks/${CHECK}`]=[checked()];
  answers[`checks/${CHECK}?group=clock`]=[{rows:[row('e2','Fictional Badrul',[{kind:'missing_clock',date:'2026-05-07',side:'out'},{kind:'missing_clock',date:'2026-05-08',side:'in'}])],next:null}];
  await open();await press('Show dates');
  const link=within(frame()).getByRole('link',{name:'07-May-2026'});expect(link).toHaveAttribute('href','/attendance/individual/2026-05-07?emp=e2');expect(link).toHaveAttribute('target','_blank');expect(text()).toContain('No clock out');expect(text()).toContain('No clock in');
  fireEvent.change(within(frame()).getByLabelText('Remark for Fictional Badrul, 07-May-2026'),{target:{value:' Fictional gate '}});expect(button('Close 2 employees')).not.toBeNull();
  // Every date of an employee needs a remark.
  fireEvent.change(within(frame()).getByLabelText('One remark for all dates shown'),{target:{value:'Fictional forgot'}});await press('Use for all shown');expect(button('Close 3 employees')).not.toBeNull();
  fireEvent.change(within(frame()).getByLabelText('Remark for Fictional Badrul, 07-May-2026'),{target:{value:' Fictional gate '}});
  await press(/Back to the result/);expect(text()).toContain('Missing clock in or clock out accepted with a remark for 1 employee.');expect(text()).toContain('The 2 employees with open items stay open.');
  answers[`closes/${CLOSE}`]=[closing({})];await press('Close 3 employees');
  expect(actions.closeAttendanceAction).toHaveBeenCalledWith({checkId:CHECK,accept:[{employmentId:'e2',date:'2026-05-07',remark:'Fictional gate'},{employmentId:'e2',date:'2026-05-08',remark:'Fictional forgot'}],operationKey:expect.any(String)});
 });
 it('leaving with a remark that is not sent yet asks once, and the focus is on staying; without one the window closes at once',async()=>{
  const question=()=>document.querySelector<HTMLDialogElement>('dialog[data-discard-remarks]')!,escape=()=>act(async()=>{fireEvent(frame(),new Event('cancel',{cancelable:true}));}),write=(value:string)=>fireEvent.change(within(frame()).getByLabelText('Remark for Fictional Badrul, 07-May-2026'),{target:{value}});
  const clocks={rows:[row('e2','Fictional Badrul',[{kind:'missing_clock',date:'2026-05-07',side:'out'}])],next:null},start=async()=>{answers[`checks/${CHECK}`]=[checked()];answers[`checks/${CHECK}?group=clock`]=[clocks];await open();await press('Show dates');};
  await start();write('  ');await escape();expect(question().open).toBe(false);expect(view()).toBeNull();cleanup();
  await start();write('Fictional gate');await escape();expect(question().open).toBe(true);expect(question()).toHaveTextContent('Discard your remarks?Nothing is closed yet. If you leave now, the remarks you wrote are lost.');expect(document.activeElement).toHaveTextContent('Keep editing');
  await press('Keep editing',question());expect(question().open).toBe(false);expect(within(frame()).getByLabelText('Remark for Fictional Badrul, 07-May-2026')).toHaveValue('Fictional gate');
  // Chrome closes a window on its own when Escape is pressed often enough: it is shown again, under the question.
  frame().removeAttribute('open');await act(async()=>{fireEvent(frame(),new Event('close'));});expect(frame().open).toBe(true);expect(question().open).toBe(true);await press('Keep editing',question());
  // Reloading the page, or closing it, asks as well.
  const reload=()=>{const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);return event.defaultPrevented;};expect(reload()).toBe(true);
  await press('Cancel');expect(question().open).toBe(true);await press('Discard',question());expect(question().open).toBe(false);expect(view()).toBeNull();expect(frame().open).toBe(false);expect(reload()).toBe(false);expect(actions.closeAttendanceAction).not.toHaveBeenCalled();cleanup();
  // Once attendance is being closed the remarks are with the server, and leaving loses nothing.
  await start();write('Fictional gate');answers[`closes/${CLOSE}`]=[closing({})];await press('Close 3 employees');expect(view()).toBe('closing');await escape();expect(question().open).toBe(false);expect(view()).toBeNull();
 });
 it('left the normal way, the window closes once: nothing is asked again, and the focus comes back to the button once',async()=>{
  // jsdom only marks a window as open. These three are what a browser does: it takes the focus, gives it back, and tells that the window closed;
  // here it tells it at once, which is the earliest it can be.
  const shown:string[]=[],before=new Map<HTMLElement,Element|null>(),name=(one:HTMLElement)=>Object.keys(one.dataset).join(),own=HTMLDialogElement.prototype,was=(['showModal','close'] as const).map(key=>[key,Object.getOwnPropertyDescriptor(own,key)] as const);
  Object.defineProperty(own,'showModal',{configurable:true,value(this:HTMLDialogElement){shown.push(name(this));before.set(this,document.activeElement);this.setAttribute('open','');this.querySelector<HTMLElement>('button,input')?.focus();}});
  Object.defineProperty(own,'close',{configurable:true,value(this:HTMLDialogElement){if(!this.open)return;shown.push(`${name(this)} closed`);this.removeAttribute('open');(before.get(this) as HTMLElement|null)?.focus();this.dispatchEvent(new Event('close'));}});
  try{
   const clocks={rows:[row('e2','Fictional Badrul',[{kind:'missing_clock',date:'2026-05-07',side:'out'}])],next:null};let back=0;
   const start=async()=>{shown.length=0;back=0;answers[`checks/${CHECK}`]=[checked()];answers[`checks/${CHECK}?group=clock`]=[clocks];const drawn=render(page(scope())),button=screen.getByRole('button',{name:'Close Attendance'});button.focus();button.addEventListener('focus',()=>{back++;});fireEvent.click(button);await settle();await press('Show dates');return {button,drawn};};
   const ended=async(button:HTMLElement,steps:string[])=>{await settle(5000);expect(shown).toEqual(steps);expect(document.querySelector('dialog[open]')).toBeNull();expect(document.activeElement).toBe(button);expect(back).toBe(1);};
   const plain=await start();await press('Cancel');await ended(plain.button,['closeAttendance','closeAttendance closed']);plain.drawn.unmount();
   const written=await start();fireEvent.change(within(frame()).getByLabelText('Remark for Fictional Badrul, 07-May-2026'),{target:{value:'Fictional gate'}});await press('Cancel');
   await press('Discard',document.querySelector<HTMLElement>('dialog[data-discard-remarks]')!);await ended(written.button,['closeAttendance','discardRemarks','discardRemarks closed','closeAttendance closed']);
  }finally{for(const [key,descriptor] of was){if(descriptor)Object.defineProperty(own,key,descriptor);else delete (own as unknown as Record<string,unknown>)[key];}}
 });
 it('the shared window asks its page only when the page has not closed it: by Escape, and where the browser closes it by itself',async()=>{
  const asked=vi.fn(),drawn=(open:boolean)=><><button type="button">Opener</button><ModalDialog open={open} opener={null} onCancel={asked} labelledBy="title"><p id="title">Fictional window</p></ModalDialog></>,given=render(drawn(true)),shared=()=>document.querySelector('dialog')!;
  const closes=()=>act(async()=>{shared().removeAttribute('open');fireEvent(shared(),new Event('close'));});
  expect(shared().open).toBe(true);await closes();expect(asked).toHaveBeenCalledTimes(1);expect(shared().open).toBe(true);
  given.rerender(drawn(false));expect(shared().open).toBe(false);await closes();expect(asked).toHaveBeenCalledTimes(1);expect(shared().open).toBe(false);
 });
 it('the others are named with what they wait for, 50 at a time, and a list that did not come can be asked again',async()=>{
  answers[`checks/${CHECK}`]=[checked()];
  answers[`checks/${CHECK}?group=waiting`]=[500,{rows:[row('e3','Fictional Citra',[{kind:'request_waiting',date:'2026-05-06',overtime:true},{kind:'request_waiting',date:'2026-05-11',overtime:true},{kind:'offline_waiting',date:'2026-05-12'}])],next:{employmentId:'e3',companyId:'c1'}}];
  answers[`checks/${CHECK}?group=waiting&after=e3.c1`]=[{rows:[row('e4','Fictional Devi',[{kind:'missing_clock',date:'2026-05-08',side:'in'},{kind:'request_waiting',date:'2026-05-06',overtime:false},{kind:'no_figure',date:'2026-05-13',reason:'leaveUnknown'}])],next:null}];
  await open();await press('Show requests');expect(text()).toContain('The employees could not be loaded.');await press('Try again');
  const person=(id:string)=>frame().querySelector(`[data-close-person="${id}"]`)!.textContent;
  expect(person('e3')).toBe('Fictional CitraF-e3Overtime request waiting: 06-May-2026, 11-May-2026Offline clocking waiting to be checked: 12-May-2026');await press('Show more');
  // What else keeps somebody open is no request: it stands below, under the name of its own line.
  expect(person('e4')).toBe('Fictional DeviF-e4Attendance request waiting: 06-May-2026Missing clock in or clock outNo clock in: 08-May-2026Something else to correct firstApproved leave does not say how much of the day it covers: 13-May-2026');expect(button('Show more')).toBeNull();
 });
});

describe('77cc26d7 · the closing',()=>{
 const closeNow=async(...replies:unknown[])=>{answers[`checks/${CHECK}`]=[checked()];answers[`closes/${CLOSE}`]=replies;const drawn=await open();await press('Close 2 employees');return drawn;};
 const said=()=>within(frame()).getByRole('status').textContent;
 it('says how far it is, that the window can be left, and at the end what was done; the list is read again and the ticks are gone',async()=>{
  answers[`checks/${CHECK}`]=[checked()];
  answers[`closes/${CLOSE}`]=[closing({state:'queued'},{behind:true}),closing({phase:'marking'} as never),closing({phase:'waiting'} as never),closing({phase:'storing',counters:{employees:3,closed:1}} as never),
   closing({state:'completed',result:{...NOTHING,employees:1,already:2,days:30,open:2,allowancesLeft:1,failed:1,changed:[{employmentId:'e1',reason:'attendance',dates:['2026-05-04']},{employmentId:'e3',reason:'setting',dates:['2026-05-05','2026-05-06']}]}},{names:[{employmentId:'e1',name:'Fictional Aina',employeeCode:'F-1'},{employmentId:'e3',name:'Fictional Citra',employeeCode:null}]})];
  render(page(scope()));fireEvent.click(screen.getByRole('checkbox',{name:'Choose Fictional Aina'}));fireEvent.click(screen.getByRole('button',{name:'Close Attendance'}));await settle();await press('Close 2 employees');
  expect(view()).toBe('closing');expect(said()).toBe('Attendance is already being closed by somebody else. This starts after it.');expect(text()).toContain('You can leave this window. You get a notification when it is finished.');
  await settle(2000);expect(said()).toBe('Locking the dates.');await settle(2000);expect(said()).toContain('After 15 minutes this stops by itself and the dates are open again.');await settle(2000);expect(said()).toBe('Storing the results: 1 of 3 employees.');expect(state.redrawn).toBe(0);
  await settle(2000);expect(view()).toBe('ended');expect(said()).toBe('1 employee closed, with 30 dates.');
  expect(text()).toContain('2 employees were closed already.');expect(text()).toContain('2 employees stay open, because something has to be done first.');expect(frame().querySelector('[data-close-left="attendance"]')!.textContent).toBe('1 employee stays open, because the attendance changed after the check.Fictional Aina (F-1) 04-May-2026');
  expect(frame().querySelector('[data-close-left="setting"]')!.textContent).toBe('1 employee stays open, because a setting changed, or payroll was closed in between.Fictional Citra 05-May-2026, 06-May-2026');
  expect(text()).toContain('1 allowance is not stored yet, because another date of its period is open.');expect(text()).toContain('Some employees could not be stored because of an error.');
  expect(state.redrawn).toBe(1);expect(document.querySelector('[data-version]')!.textContent).toBe('1');expect(document.querySelector('[data-close-ticks]')!.getAttribute('data-close-ticks')).toBe('0');expect(button('Check again')).not.toBeNull();
 });
 it('leaving the window does not stop the closing',async()=>{await closeNow(closing({}));await press('Back to the list');expect(view()).toBeNull();expect(actions.stopAttendanceCloseAction).not.toHaveBeenCalled();});
 it('after 15 minutes of waiting and after Stop, it says who is closed and offers the rest from the same check',async()=>{
  await closeNow(closing({state:'failed',counters:{employees:3,closed:0},errors:[{ref:'wait_ended',message:'x'}]} as never));
  expect(text()).toContain('Other attendance was still being saved after 15 minutes, so closing stopped.');expect(text()).toContain('Nobody was closed, and all dates are open again.');
  answers[`closes/${CLOSE}`]=[closing({}),closing({state:'cancelled',counters:{employees:3,closed:1}})];await press('Close the rest');expect(actions.closeAttendanceAction).toHaveBeenCalledTimes(2);expect(actions.closeAttendanceAction.mock.calls[1][0].checkId).toBe(CHECK);
 });
 it('Stop, and a refused closing',async()=>{
  await closeNow(closing({}),closing({cancelRequested:true}),closing({state:'cancelled',counters:{employees:3,closed:1}}));await press('Stop');expect(actions.stopAttendanceCloseAction).toHaveBeenCalledWith(CLOSE);await settle(2000);expect(said()).toBe('Stopping.');
  await settle(2000);expect(text()).toContain('Closing was stopped.');expect(text()).toContain('The 1 employee closed until then stays closed.');expect(button('Close the rest')).not.toBeNull();
  actions.closeAttendanceAction.mockResolvedValueOnce({ok:false,code:'check_expired',dates:[]});await press('Close the rest');expect(view()).toBe('refused');expect(text()).toContain('This check can no longer be used.');expect(button('Close the rest')).toBeNull();expect(button('Check again')).not.toBeNull();
 });
 it('opened from the bell after a stop, the remarks are not known any more, so none is sent with the rest',async()=>{
  state.search=`close=${CLOSE}`;answers[`closes/${CLOSE}`]=[closing({state:'cancelled',counters:{employees:3,closed:1}})];render(page(scope()));await settle();
  await press('Close the rest');expect(actions.closeAttendanceAction).toHaveBeenCalledWith({checkId:CHECK,accept:[],operationKey:expect.any(String)});
 });
 it('the address of the bell opens the window of that job, and leaving takes it out of the address',async()=>{
  window.history.replaceState(null,'',`/attendance/payroll-results?month=2026-05&close=${CLOSE}`);state.search=`month=2026-05&close=${CLOSE}`;answers[`closes/${CLOSE}`]=[closing({state:'completed',result:NOTHING})];
  render(page(scope()));await settle();expect(view()).toBe('ended');expect(text()).toContain('Close Attendance: 26-Apr-2026 to 25-May-2026');expect(text()).toContain('3 employees closed, with 90 dates.');expect(actions.startAttendanceCheckAction).not.toHaveBeenCalled();
  await press('Back to the list');expect(window.location.search).toBe('?month=2026-05');cleanup();
  state.search=`check=${CHECK}`;answers[`checks/${CHECK}`]=[checked()];render(page(scope()));await settle();expect(view()).toBe('checked');expect(button('Close 2 employees')).not.toBeNull();cleanup();
  state.search='check=something-else';render(page(scope()));await settle();expect(view()).toBeNull();
 });
});

describe('77cc26d7 · Unlock Attendance and the history of a date',()=>{
 const drawn=(element:React.ReactNode)=>render(<NextIntlClientProvider locale="en" messages={en as never} timeZone="Asia/Kuala_Lumpur" onError={error=>{throw error;}}>{element}</NextIntlClientProvider>),form=()=>document.querySelector<HTMLElement>('[data-unlock-form]')!;
 it('asks for a reason, names the dates of a closed payroll, and says what it did',async()=>{
  const changed=vi.fn(),leave=vi.fn();drawn(<AttendanceUnlock people={[PEOPLE[0]]} closed={['2026-05-04','2026-05-05','2026-05-06']} leave={leave} changed={changed}/>);
  expect(form()).toHaveTextContent('EmployeeFictional Aina, FIC-001');
  await press('Unlock 3 dates',form());expect(form()).toHaveTextContent('Write a reason or remark of at most 500 characters.');expect(actions.unlockAttendanceAction).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Reason (required)'),{target:{value:' Fictional correction '}});actions.unlockAttendanceAction.mockResolvedValueOnce({ok:false,code:'payroll_closed',dates:['2026-05-04','2026-05-05']});
  await press('Unlock 3 dates',form());expect(form()).toHaveTextContent('Payroll is closed for 04-May-2026, 05-May-2026. Unlock that payroll first.');expect(changed).not.toHaveBeenCalled();
  actions.unlockAttendanceAction.mockResolvedValueOnce({ok:true,employees:1,days:3,allowances:1,nothingToUnlock:0});await press('Unlock 3 dates',form());
  expect(actions.unlockAttendanceAction).toHaveBeenLastCalledWith({employmentIds:['e1'],from:'2026-05-04',to:'2026-05-06',reason:'Fictional correction'});
  expect(form()).toHaveTextContent('3 dates unlocked for 1 employee.');expect(form()).toHaveTextContent('1 stored allowance was withdrawn. It is stored again when its period is closed.');expect(changed).toHaveBeenCalledTimes(1);await press('Back to the list',form());expect(leave).toHaveBeenCalledTimes(1);
 });
 it('from the list: the ticked employees and the dates of the period',async()=>{
  render(page(scope({mayClose:false})));expect(screen.queryByRole('button',{name:'Close Attendance'})).toBeNull();expect(document.querySelector('[data-close-ticks]')).toHaveTextContent('Tick employees to unlock their attendance.');
  for(const one of PEOPLE)fireEvent.click(screen.getByRole('checkbox',{name:`Choose ${one.name}`}));const bar=document.querySelector<HTMLElement>('[data-close-ticks]')!;await press('Unlock Attendance',bar);
  expect(form()).toHaveTextContent('Fictional Aina (FIC-001), Fictional Badrul, Fictional Citra');fireEvent.change(screen.getByLabelText('Reason (required)'),{target:{value:'Fictional'}});
  actions.unlockAttendanceAction.mockResolvedValueOnce({ok:true,employees:2,days:60,allowances:0,nothingToUnlock:1});await press('Unlock Attendance',form());
  expect(actions.unlockAttendanceAction).toHaveBeenCalledWith({employmentIds:['e1','e2','e3'],...RANGE,reason:'Fictional'});expect(form()).toHaveTextContent('1 chosen employee had no closed date that you could unlock.');expect(form()).toHaveTextContent('Fictional Aina (FIC-001), Fictional Badrul, Fictional Citra');expect(state.redrawn).toBe(1);
 });
 it('the history of a date reads as the plan writes it, and is read again after unlocking',async()=>{
  const entries=[{kind:'closed',at:'2026-05-26T02:00:00Z',by:'Fictional HR',revision:1,missingClock:'out',remark:'Fictional gate',changes:null},{kind:'unlocked',at:'2026-05-27T02:00:00Z',by:null,revision:1,reason:'Fictional correction'},
   {kind:'leave_changed',at:'2026-05-27T03:00:00Z',by:'Fictional HR',revision:1,action:'approval',leave:{name:'Annual Leave',i18n:null},replacedBy:null},
   {kind:'closed',at:'2026-05-28T02:00:00Z',by:'Fictional HR',revision:2,missingClock:null,remark:null,changes:[{kind:'overtime',from:'2.00',to:'3.00'}]}];
  const path='history?employee=e1&date=2026-05-04';answers[path]=[{entries},404,{entries:[]}];
  drawn(<AttendanceCloseDetails employmentId="e1" name="Fictional Aina" date="2026-05-04" closed mayUnlock/>);const box=()=>document.querySelector<HTMLElement>('[data-close-history]')!;
  expect(box()).toHaveTextContent('Loading the history.');await settle();
  const read=box().textContent!;for(const words of ['Closed by Fictional HR','Missing clock out accepted: Fictional gate','Unlocked by an administrator','Reason: Fictional correction','Annual Leave was approved.','Changed: overtime from 2.00 to 3.00 hours'])expect(read).toContain(words);
  fireEvent.change(screen.getByLabelText('Reason (required)'),{target:{value:'Fictional'}});actions.unlockAttendanceAction.mockResolvedValueOnce({ok:true,employees:1,days:1,allowances:0,nothingToUnlock:0});
  fireEvent.click(screen.getByRole('button',{name:'Unlock 04-May-2026'}));await settle();expect(form()).toHaveTextContent('1 date unlocked for 1 employee.');
  expect(box()).toHaveTextContent('The history could not be loaded.');fireEvent.click(within(box()).getByRole('button',{name:'Try again'}));await settle();expect(box()).toHaveTextContent('closed this date, so its history is not shown here.');
 });
});
