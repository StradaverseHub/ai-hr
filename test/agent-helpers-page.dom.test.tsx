/**
 * AI-native S7: the AI helpers page's screen (components/agent-helpers/helpers-screen.tsx), rendered in jsdom with the
 * English catalogue and its server actions replaced by recorders.
 *
 * It proves what the person sees and what each press sends:
 *  - the person's helper in plain words, the "every change becomes a card you confirm on Today" statement, and the
 *    grant form held to the administrator's limits, which sends the companies, the day and the limits chosen;
 *  - when AI helpers are off for the group, AI is stopped (or could not be checked), or the person may not use AI
 *    Centre, the page says so and offers neither the form nor Run now; the helper can still be stopped;
 *  - Run now draws its form from the server with a fresh operation key each time it opens, and sends that key with the
 *    goal; each refusal reads in words;
 *  - stopping a helper asks first; the runs list offers Cancel only for an open run, pages by link, and never shows a
 *    stored code.
 * The database side of every action is proven in test/agent-run-today-db.test.ts and test/agent-run-start-db.test.ts.
 * All names are invented.
 */
import {createElement,type ReactNode} from 'react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {fireEvent,render,screen,within,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';

const calls=vi.hoisted(()=>({
 grant:vi.fn(),stop:vi.fn(),form:vi.fn(),start:vi.fn(),cancel:vi.fn(),replace:vi.fn(),
}));
vi.mock('next/navigation',()=>({useRouter:()=>({replace:calls.replace,refresh:vi.fn(),push:vi.fn(),back:vi.fn(),forward:vi.fn(),prefetch:vi.fn()})}));
vi.mock('next/link',()=>({default:({children,href,...props}:{children:ReactNode;href:string})=>createElement('a',{href,...props},children)}));
vi.mock('../app/assistant/helpers/actions',()=>({grantAgentHelperAction:calls.grant,stopAgentHelperAction:calls.stop,
 agentHelperRunFormAction:calls.form,startAgentHelperRunAction:calls.start}));
vi.mock('../app/today-agent-run-actions',()=>({cancelAgentRunAction:calls.cancel}));

import {AgentHelpersScreen} from '../components/agent-helpers/helpers-screen';
import type {AgentHelpersPageData,HelperView} from '../components/agent-helpers/reads';

const A={companyId:'0b4f1c2e-1111-4a5b-8c9d-000000000001',name:'Fictional Helpers Sdn Bhd'};
const B={companyId:'0b4f1c2e-2222-4a5b-8c9d-000000000002',name:'Fictional Helpers Two Sdn Bhd'};
const HELPER:HelperView={mandateId:'7c1d2e3f-0000-4a5b-8c9d-0000000000aa',companies:[A,B],
 limits:{changesPerDay:6,changesPerRun:3,runsPerDay:4,stepsPerRun:5},validUntil:'2027-01-10T15:59:59.999Z',notify:'daily_summary',spending:[]};
const ANNUAL='5d6e7f80-0000-4a5b-8c9d-0000000000b1',PENDING='5d6e7f80-0000-4a5b-8c9d-0000000000c1';
const KEYS=['9a8b7c6d-0000-4a5b-8c9d-000000000001','9a8b7c6d-0000-4a5b-8c9d-000000000002','9a8b7c6d-0000-4a5b-8c9d-000000000003'];

function page(over:Partial<AgentHelpersPageData>={}):AgentHelpersPageData{
 return {mayUse:true,enabled:true,aiStopped:false,caps:{maxValidityDays:60,maxRunsPerDay:12,maxStepsPerRun:8,maxChangesPerDay:20},
  helpers:[],runs:[],next:null,paged:false,grant:{companies:[A],agentReady:true},today:'2026-12-15',maxDay:'2027-02-13',defaultDay:'2027-01-14',...over};
}
function show(data:AgentHelpersPageData){
 return render(<NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={en as never} onError={error=>{throw error;}}>
  <AgentHelpersScreen data={data}/>
 </NextIntlClientProvider>);
}
const confirmNote='Every change your helper prepares becomes a card on Today. Nothing is sent until you confirm it there.';

beforeEach(()=>{
 let key=0;
 calls.form.mockImplementation(async()=>({kind:'form',operationKey:KEYS[key++],leaveTypes:[{leaveTypeId:ANNUAL,name:'Annual Leave',canApplyFor:12}],
  pendingRequests:[{leaveRequestId:PENDING,leaveTypeName:'Annual Leave',startDate:'2027-03-01',endDate:'2027-03-02',durationType:'full_day',days:2}]}));
});
afterEach(()=>{vi.clearAllMocks();});

describe('the AI helpers page',()=>{
 it('says that every change becomes a card on Today, and turns the Leave helper on within the administrator\'s limits',async()=>{
  calls.grant.mockResolvedValueOnce({kind:'refused',reason:'notAllowed'}).mockResolvedValueOnce({kind:'granted'});
  show(page());
  expect(screen.getByText('You have no AI helper yet.')).toBeInTheDocument();
  expect(screen.getAllByText(confirmNote)).toHaveLength(2);
  const form=screen.getByRole('heading',{name:'Turn on the Leave helper'}).closest('section')!;
  // The only company offered is chosen; the limits start at the administrator's and stop there.
  expect(within(form).getByRole('checkbox',{name:A.name})).toBeChecked();
  const until=within(form).getByLabelText('Allowed until');
  expect(until).toHaveValue('2027-01-14');
  expect(until).toHaveAttribute('min','2026-12-15');
  expect(until).toHaveAttribute('max','2027-02-13');
  expect(within(form).getByText('At most 60 days, up to 13 February 2027.')).toBeInTheDocument();
  const runs=within(form).getByLabelText('Runs a day, at most');
  expect(runs).toHaveValue(12);
  expect([runs.getAttribute('min'),runs.getAttribute('max')]).toEqual(['1','12']);
  expect(within(form).getByLabelText('Changes a day, at most')).toHaveAttribute('max','20');
  expect(within(form).getByLabelText('Steps in one run, at most')).toHaveAttribute('max','8');
  expect(within(form).getByRole('radio',{name:'After each change'})).toBeChecked();

  const user=userEvent.setup();
  await user.clear(runs);
  await user.type(runs,'3');
  await user.click(within(form).getByRole('radio',{name:'Once a day'}));
  await user.click(within(form).getByRole('button',{name:'Turn on'}));
  expect(calls.grant).toHaveBeenCalledWith({companyIds:[A.companyId],validUntil:'2027-01-14',runsPerDay:3,changesPerDay:20,stepsPerRun:8,
   notify:'daily_summary'});
  expect(await within(form).findByRole('alert')).toHaveTextContent('You cannot turn on this helper for these companies now.');
  expect(calls.replace).not.toHaveBeenCalled();
  await user.click(within(form).getByRole('button',{name:'Turn on'}));
  expect(await within(form).findByRole('status')).toHaveTextContent('Your Leave helper is on.');
  expect(calls.grant).toHaveBeenCalledTimes(2);
  expect(calls.replace).toHaveBeenCalledTimes(1);
 });

 it('says plainly when helpers cannot be turned on or run, and offers neither the form nor Run now',()=>{
  const cases:[Partial<AgentHelpersPageData>,string][]=[
   [{enabled:false},'AI helpers are not turned on for your group. Your HR administrator can turn them on in AI Centre.'],
   [{aiStopped:true},'AI is stopped for your group, so AI helpers cannot be turned on or run now.'],
   [{aiStopped:null},'We could not check whether AI is running for your group, so AI helpers cannot be turned on or run now. Please try again later.'],
   [{mayUse:false},'AI helpers are not available to you, because you cannot use AI Centre. Ask your HR administrator if you need it.'],
  ];
  for(const [over,words] of cases){
   const {unmount}=show(page({...over,grant:null,helpers:[HELPER]}));
   expect(screen.getByText(words)).toHaveAttribute('role','status');
   expect(screen.queryByRole('button',{name:'Run now'})).toBeNull();
   expect(screen.queryByRole('button',{name:'Change or renew'})).toBeNull();
   expect(screen.queryByRole('heading',{name:'Turn on the Leave helper'})).toBeNull();
   expect(screen.queryByRole('heading',{name:'Change or renew the Leave helper'})).toBeNull();
   // A helper already on can still be stopped.
   expect(screen.getByRole('button',{name:'Stop this helper'})).toBeInTheDocument();
   unmount();
  }
  // With nothing to say, there is no notice.
  show(page());
  expect(document.querySelector('[data-agent-helpers-notice]')).toBeNull();
 });

 it('shows the helper in plain words, and says when the Leave helper is not set up',async()=>{
  show(page({helpers:[HELPER],grant:{companies:[A],agentReady:false}}));
  const row=document.querySelector(`[data-agent-helper="${HELPER.mandateId}"]`) as HTMLElement;
  expect(within(row).getByText(`${A.name}, ${B.name}`)).toBeInTheDocument();
  expect(within(row).getByText('At most 4 runs a day, 6 changes a day and 5 steps in one run')).toBeInTheDocument();
  expect(within(row).getByText('Once a day')).toBeInTheDocument();
  expect(within(row).getByText('This helper follows fixed steps and uses no AI spending yet.')).toBeInTheDocument();
  expect(within(row).getByText(/^Until /)).toBeInTheDocument();
  // The renew form opens on request; the agent is not ready, so it says so instead of offering the form.
  const notSetUp='The Leave helper is not set up for your group yet. Your HR administrator can set it up in AI Centre.';
  expect(screen.queryByText(notSetUp)).toBeNull();
  await userEvent.setup().click(screen.getByRole('button',{name:'Change or renew'}));
  expect(screen.getByText(notSetUp)).toHaveAttribute('role','status');
  expect(screen.queryByRole('button',{name:'Save'})).toBeNull();
 });

 it('runs the helper now with a fresh operation key each time its form opens',async()=>{
  calls.start.mockResolvedValueOnce({kind:'refused',reason:'limit'}).mockResolvedValueOnce({kind:'started',existing:false});
  show(page({helpers:[HELPER]}));
  const user=userEvent.setup();
  await user.click(screen.getByRole('button',{name:'Run now'}));
  const box=document.querySelector('[data-agent-helper-run-now]') as HTMLElement;
  // Drawn for the helper's first company; the person may choose the other.
  expect(calls.form).toHaveBeenCalledWith({helperId:HELPER.mandateId,companyId:A.companyId});
  const type=await within(box).findByLabelText('Leave type');
  expect(within(type as HTMLElement).getByRole('option',{name:'Annual Leave (12 days available)'})).toBeInTheDocument();
  expect(within(box).getByLabelText('Company')).toHaveValue(A.companyId);
  const start=within(box).getByRole('button',{name:'Start'});
  expect(start).toBeDisabled();
  fireEvent.change(within(box).getByLabelText('From'),{target:{value:'2027-03-04'}});
  await user.selectOptions(within(box).getByLabelText('Duration'),'half_day_pm');
  await user.click(start);
  expect(calls.start).toHaveBeenLastCalledWith({helperId:HELPER.mandateId,companyId:A.companyId,operationKey:KEYS[0],intent:'apply',
   leaveTypeId:ANNUAL,startDate:'2027-03-04',endDate:'2027-03-04',durationType:'half_day_pm'});
  expect(await within(box).findByRole('alert')).toHaveTextContent('Your helper has reached a limit for today. Try again tomorrow.');

  // Closed and opened again: a new drawing, a new key.
  await user.click(within(box).getByRole('button',{name:'Close'}));
  expect(document.querySelector('[data-agent-helper-run-now]')).toBeNull();
  await user.click(screen.getByRole('button',{name:'Run now'}));
  const again=document.querySelector('[data-agent-helper-run-now]') as HTMLElement;
  await within(again).findByLabelText('Leave type');
  expect(calls.form).toHaveBeenCalledTimes(2);
  await user.click(within(again).getByRole('radio',{name:'Cancel a pending request'}));
  expect(within(again).getByRole('option',{name:'Annual Leave, 1 March 2027 to 2 March 2027'})).toBeInTheDocument();
  await user.click(within(again).getByRole('button',{name:'Start'}));
  expect(calls.start).toHaveBeenLastCalledWith({helperId:HELPER.mandateId,companyId:A.companyId,operationKey:KEYS[1],intent:'cancel',
   leaveRequestId:PENDING});
  expect(await within(again).findByRole('status')).toHaveTextContent('Your helper has started. When it is ready, its card appears on Today for you to confirm.');
  expect(calls.replace).toHaveBeenCalledTimes(1);
 });

 it('says why Run now cannot be drawn',async()=>{
  calls.form.mockReset().mockResolvedValue({kind:'refused',reason:'notAllowed'});
  show(page({helpers:[HELPER]}));
  await userEvent.setup().click(screen.getByRole('button',{name:'Run now'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Your helper cannot do this for you now.');
  expect(screen.queryByRole('button',{name:'Start'})).toBeNull();
 });

 it('asks before stopping a helper, then stops it',async()=>{
  calls.stop.mockResolvedValueOnce({kind:'refused',reason:'gone'}).mockResolvedValueOnce({kind:'stopped'});
  show(page({helpers:[HELPER]}));
  const user=userEvent.setup();
  await user.click(screen.getByRole('button',{name:'Stop this helper'}));
  expect(calls.stop).not.toHaveBeenCalled();
  const ask=screen.getByRole('group',{name:'Stop this helper'});
  expect(within(ask).getByText('It stops at once. Anything waiting for your answer is withdrawn.')).toBeInTheDocument();
  await user.click(within(ask).getByRole('button',{name:'Keep it'}));
  expect(screen.queryByRole('group',{name:'Stop this helper'})).toBeNull();
  await user.click(screen.getByRole('button',{name:'Stop this helper'}));
  await user.click(screen.getByRole('button',{name:'Yes, stop it'}));
  expect(calls.stop).toHaveBeenLastCalledWith(HELPER.mandateId);
  expect(await screen.findByText('This helper has already ended.')).toBeInTheDocument();
  await user.click(screen.getByRole('button',{name:'Stop this helper'}));
  await user.click(screen.getByRole('button',{name:'Yes, stop it'}));
  expect(await screen.findByText('Your helper is stopped.')).toBeInTheDocument();
  expect(calls.replace).toHaveBeenCalledTimes(1);
 });

 it('lists runs in words, with Cancel only for an open run, and pages by link',async()=>{
  const run=(runId:string,state:string,reason:string|null,cancelRequested=false)=>({runId,state,reason,companyName:A.name,
   createdAt:'2026-12-14T02:00:00.000Z',finishedAt:null,cancelRequested});
  calls.cancel.mockResolvedValueOnce({kind:'refused',reason:'access'}).mockResolvedValueOnce({kind:'cancelled',ended:true});
  show(page({paged:true,next:'before=2026-12-14T02%3A00%3A00.000Z&beforeId=x',runs:[
   run('r-open','awaiting_human',null),run('r-stopping','running',null,true),run('r-done','completed',null),
   run('r-limit','refused','change_limit'),run('r-new-code','refused','a_code_never_seen'),run('r-cancelled','cancelled','cancelled'),
  ]}));
  const line=(runId:string)=>document.querySelector(`[data-agent-run="${runId}"]`) as HTMLElement;
  expect(within(line('r-open')).getByText('Waiting for your answer.')).toBeInTheDocument();
  expect(within(line('r-done')).getByText('Done: your change was sent.')).toBeInTheDocument();
  expect(within(line('r-limit')).getByText('Stopped: a limit was reached.')).toBeInTheDocument();
  expect(within(line('r-new-code')).getByText('Stopped: the reason cannot be shown.')).toBeInTheDocument();
  expect(within(line('r-cancelled')).getByText('Cancelled by you.')).toBeInTheDocument();
  expect(document.body.textContent).not.toContain('change_limit');
  expect(document.body.textContent).not.toContain('a_code_never_seen');
  expect(within(line('r-stopping')).getByText('Stopping...')).toBeInTheDocument();
  for(const runId of ['r-stopping','r-done','r-limit','r-cancelled'])expect(within(line(runId)).queryByRole('button')).toBeNull();

  const user=userEvent.setup();
  await user.click(within(line('r-open')).getByRole('button',{name:/^Cancel/}));
  expect(calls.cancel).toHaveBeenLastCalledWith('r-open');
  expect(await within(line('r-open')).findByRole('alert')).toHaveTextContent('This run could not be cancelled.');
  await user.click(within(line('r-open')).getByRole('button',{name:/^Cancel/}));
  await waitFor(()=>expect(calls.replace).toHaveBeenCalledTimes(1));
  expect(screen.getByRole('link',{name:'Older runs'})).toHaveAttribute('href','/assistant/helpers?before=2026-12-14T02%3A00%3A00.000Z&beforeId=x');
  expect(screen.getByRole('link',{name:'Newest runs'})).toHaveAttribute('href','/assistant/helpers');
 });
});
