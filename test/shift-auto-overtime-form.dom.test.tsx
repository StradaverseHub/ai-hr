/** Board cd72cebb Stage 2 — section 5 of the shift page and the Source label of Self Overtime, rendered with the English wording.
 * Start and End are asked for and required only while the box is ticked; equal times are said at once; an end earlier than the
 * start reads as the next day; ticking on a shift of an Approved Overtime group warns; a refusal keeps what was typed; an
 * administrator who may not save reads the setting. The calendar is pinned to Monday 01-Feb-2027. Names are invented. */
import {act,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {createTranslator,NextIntlClientProvider} from 'next-intl';
import type {ReactElement} from 'react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import en from '../messages/en.json';

const state=vi.hoisted(()=>({push:vi.fn(),replace:vi.fn(),posted:[] as Record<string,string>[]}));
vi.mock('next/navigation',()=>({useRouter:()=>({push:state.push,replace:state.replace,refresh:vi.fn()}),usePathname:()=>'/admin/attendance/shift-1',useSearchParams:()=>new URLSearchParams()}));
vi.mock('next-intl/server',()=>({getTranslations:async(namespace:string)=>createTranslator({locale:'en',messages:en,namespace:namespace as never}),getLocale:async()=>'en'}));
vi.mock('../app/admin/attendance/auto-overtime-actions',()=>({saveShiftAutoOvertimeAction:async(form:FormData)=>{
 state.posted.push(Object.fromEntries([...form.entries()].map(([key,value])=>[key,String(value)])));
 return {navigate:'/admin/attendance/shift-1?error=refused#auto-overtime'};
}}));
import {AutoOvertimeSettings} from '../app/admin/attendance/auto-overtime-settings';
import {OvertimeSource} from '../app/attendance/request-ui';
import type {ShiftAutoOvertimeView} from '../core/attendance-auto-overtime';

beforeEach(()=>{vi.useFakeTimers({toFake:['Date'],now:new Date('2027-02-01T09:00:00+08:00')});state.posted.length=0;});
afterEach(()=>{vi.useRealTimers();});
const view=(over:Partial<ShiftAutoOvertimeView>={}):ShiftAutoOvertimeView=>({latest:null,inForce:null,maySave:true,approvedOvertimeGroups:[],fullPlanCompanies:[],stopped:false,running:false,lastRun:null,...over});
const wrap=(node:ReactElement)=>render(<NextIntlClientProvider locale="en" messages={en}>{node}</NextIntlClientProvider>);
const show=async(over:Partial<ShiftAutoOvertimeView>={})=>wrap(await AutoOvertimeSettings({shiftId:'shift-1',view:view(over)}));
const box=()=>screen.getByRole('checkbox',{name:'Auto Pre-Planned Overtime'});
const start=()=>screen.queryByLabelText(/^Pre-Planned Overtime Start Time/) as HTMLInputElement|null;
const end=()=>screen.queryByLabelText(/^Pre-Planned Overtime End Time/) as HTMLInputElement|null;

it('asks for the two times only while the box is ticked, and requires them',async()=>{
 await show();
 expect(box()).not.toBeChecked();
 expect([start(),end()]).toEqual([null,null]);
 fireEvent.click(box());
 expect(start()).toBeRequired();
 expect(end()).toBeRequired();
 fireEvent.change(start()!,{target:{value:'16:00'}});
 fireEvent.change(end()!,{target:{value:'19:00'}});
 expect(document.querySelector('[data-planned-duration]')).toHaveTextContent('16:00 to 19:00');
 fireEvent.change(start()!,{target:{value:'22:00'}});
 fireEvent.change(end()!,{target:{value:'02:00'}});
 expect(document.querySelector('[data-planned-duration]')).toHaveTextContent('the next day');
 fireEvent.change(end()!,{target:{value:'22:00'}});
 expect(screen.getByRole('alert')).toHaveTextContent('The start and end time cannot be the same.');
});

it('posts exactly what is on screen and keeps it when the save is refused',async()=>{
 await show();
 fireEvent.click(box());
 fireEvent.change(start()!,{target:{value:'16:00'}});
 fireEvent.change(end()!,{target:{value:'19:00'}});
 await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Save Auto Pre-Planned Overtime'}));});
 await waitFor(()=>expect(state.posted).toHaveLength(1));
 expect(state.posted[0]).toMatchObject({shiftId:'shift-1',enabled:'1',startTime:'16:00',endTime:'19:00',effectiveFrom:'2027-02-01'});
 expect(box()).toBeChecked();
 expect([start()!.value,end()!.value]).toEqual(['16:00','19:00']);
});

it('warns on ticking when a Schedule Group of the shift pays the full approved plan',async()=>{
 await show({approvedOvertimeGroups:['Fictional Warehouse']});
 expect(document.querySelector('[data-approved-overtime-warning]')).toBeNull();
 fireEvent.click(box());
 expect(document.querySelector('[data-approved-overtime-warning]')).toHaveTextContent('Fictional Warehouse');
});

it('warns the same way when the older attendance policy of an employer pays the full approved plan',async()=>{
 await show({fullPlanCompanies:['Fictional Holdings']});
 expect(document.querySelector('[data-full-plan-companies]')).toBeNull();
 fireEvent.click(box());
 expect(document.querySelector('[data-full-plan-companies]')).toHaveTextContent('Fictional Holdings');
});

it('shows what applies now and from when, and only the text to an administrator who may not change it',async()=>{
 const now={revision:1,effectiveFrom:'2027-01-04',enabled:true,startTime:'16:00',endTime:'19:00'},later={...now,revision:2,effectiveFrom:'2027-02-10',startTime:'17:00',endTime:'20:00'};
 await show({latest:later,inForce:now,maySave:false,stopped:true});
 expect(document.querySelector('[data-auto-overtime-state]')).toHaveTextContent('Now: on, 16:00 to 19:00. From 10-Feb-2027: on, 17:00 to 20:00.');
 expect(document.querySelector('[data-auto-overtime-read-only]')).not.toBeNull();
 expect(document.querySelector('[data-auto-overtime-stopped]')).not.toBeNull();
 expect(screen.queryByRole('checkbox')).toBeNull();
 expect(screen.queryByRole('button')).toBeNull();
});

it('lists what the last run could not do',async()=>{
 const refusals=[{code:'FIC-001',date:'2027-02-04',message:'No approval workflow applies.'}];
 await show({latest:{revision:1,effectiveFrom:'2027-02-01',enabled:true,startTime:'16:00',endTime:'19:00'},lastRun:{finishedAt:'2027-02-01T01:01:00.000Z',shiftOnly:true,
  result:{from:'2027-02-01',to:'2027-02-15',trigger:'setting',employees:2,created:10,withdrawn:0,kept:0,skipped:0,refused:1,failed:0,refusals,outdated:0,outdatedPlans:[],news:true}}});
 const last=document.querySelector('[data-auto-overtime-last-run]') as HTMLElement;
 expect(last).toHaveTextContent('this shift: 10 plans made');
 expect(within(last).getByText('FIC-001, 04-Feb-2027: No approval workflow applies.')).toBeVisible();
 expect(document.querySelector('[data-auto-overtime-outdated]')).toBeNull();
});

it('lists the plans HR has to withdraw, each linking to its application, with how to do it',async()=>{
 const plans=[{id:'plan-1',code:'FIC-001',date:'2027-02-04',cause:'settingChanged',approved:true},{id:'plan-2',code:'FIC-002',date:'2027-02-05',cause:'companyChanged',approved:false}] as const;
 await show({latest:{revision:1,effectiveFrom:'2027-02-01',enabled:true,startTime:'16:00',endTime:'19:00'},running:true,lastRun:{finishedAt:'2027-02-01T01:01:00.000Z',shiftOnly:false,
  result:{from:'2027-02-01',to:'2027-02-15',trigger:'nightly',employees:2,created:0,withdrawn:0,kept:0,skipped:0,refused:0,failed:0,refusals:[],outdated:2,outdatedPlans:[...plans],news:true}}});
 expect(document.querySelector('[data-auto-overtime-last-run]')).toHaveTextContent('all shifts with this setting');
 const list=within(document.querySelector('[data-auto-overtime-outdated]') as HTMLElement);
 expect(list.getByRole('link',{name:'FIC-001, 04-Feb-2027: approved; the Overtime Setting changed'})).toHaveAttribute('href','/attendance/application-history/plan-1');
 expect(list.getAllByRole('link')).toHaveLength(2);
 expect(list.getByText(/^Withdraw them one at a time for now: .*choose Withdraw application and give a reason/)).toBeVisible();
 expect(list.getByText(/^A date still ahead: a new plan is then filed for approval automatically/)).toBeVisible();
 expect(list.getByText(/^A date that has passed: its overtime is not paid until a new overtime request for that date is submitted and approved/)).toBeVisible();
 expect(list.queryByText(/^Showing the first/),'all of them are named').toBeNull();
});

it('gives the total when there are more plans to withdraw than it names',async()=>{
 const plans=Array.from({length:20},(_,index)=>({id:`plan-${index}`,code:`FIC-${index}`,date:'2027-01-20',cause:'settingChanged' as const,approved:true}));
 await show({latest:{revision:1,effectiveFrom:'2027-01-04',enabled:true,startTime:'16:00',endTime:'19:00'},lastRun:{finishedAt:'2027-02-01T01:01:00.000Z',shiftOnly:false,
  result:{from:'2027-02-01',to:'2027-02-15',trigger:'nightly',employees:40,created:0,withdrawn:0,kept:0,skipped:0,refused:0,failed:0,refusals:[],outdated:137,outdatedPlans:plans,news:true}}});
 const list=within(document.querySelector('[data-auto-overtime-outdated]') as HTMLElement);
 expect(list.getByText(/^137 plans were filed under an earlier Overtime Setting/)).toBeVisible();
 expect(list.getAllByRole('link')).toHaveLength(20);
 expect(list.getByText('Showing the first 20 of 137.')).toBeVisible();
});

it('says that a run did not finish',async()=>{
 await show({latest:{revision:1,effectiveFrom:'2027-02-01',enabled:true,startTime:'16:00',endTime:'19:00'},lastRun:{finishedAt:'2027-02-01T01:01:00.000Z',shiftOnly:false,result:null}});
 expect(document.querySelector('[data-auto-overtime-last-run]')).toHaveTextContent('did not finish');
});

it('labels a Self Overtime plan by where it came from',()=>{
 const t=createTranslator({locale:'en',messages:en,namespace:'me'}) as never;
 const {rerender}=wrap(<OvertimeSource autoPreplanned t={t} />);
 expect(screen.getByText('Auto pre-planned')).toBeVisible();
 rerender(<OvertimeSource t={t} />);
 expect(screen.getByText('Filed by you')).toBeVisible();
 rerender(<OvertimeSource submittedByName="Fictional Officer" t={t} />);
 expect(screen.getByText('Filed by Fictional Officer')).toBeVisible();
});
