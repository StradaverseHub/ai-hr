/**
 * AI-native S7: "Your AI helpers" on Today (components/today/agent-runs.tsx), rendered in jsdom with the English catalogue
 * and Today's run actions replaced by recorders.
 *
 * It proves what the person reads and what each press sends:
 *  - every run state, and a stopped run's reason, in plain words, never a stored code; Cancel only for an open run;
 *    "Open My Leave" after a sent or unconfirmed change;
 *  - the card is read only when the person opens it, shows the change in words, and is confirmed with the digest of the
 *    card shown and only what the person typed (the remark when the leave type requires one), or declined;
 *  - each of the ten refusals, and each state the card can be found in, reads in words.
 * The database side is proven in test/agent-run-today-db.test.ts. All names are invented.
 */
import {createElement,type ReactNode} from 'react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {render,screen,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';

const calls=vi.hoisted(()=>({open:vi.fn(),confirm:vi.fn(),discard:vi.fn(),cancel:vi.fn(),replace:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({replace:calls.replace,refresh:vi.fn(),push:vi.fn(),back:vi.fn(),forward:vi.fn(),prefetch:vi.fn()})}));
vi.mock('next/link',()=>({default:({children,href,...props}:{children:ReactNode;href:string})=>createElement('a',{href,...props},children)}));
vi.mock('../app/today-agent-run-actions',()=>({openAgentRunCardAction:calls.open,confirmAgentRunCardAction:calls.confirm,
 discardAgentRunCardAction:calls.discard,cancelAgentRunAction:calls.cancel}));

import {TodayAgentRuns,type TodayRunItem} from '../components/today/agent-runs';

const REVIEW='3e4f5a6b-0000-4a5b-8c9d-0000000000d1',DIGEST='ab'.repeat(32);
const apply=(startDate:string,endDate=startDate)=>({intent:'apply',startDate,endDate,leaveTypeName:'Annual Leave'});
const item=(runId:string,state:string,reason:string|null=null,over:Partial<TodayRunItem>={}):TodayRunItem=>({runId,state,reason,goal:null,
 waiting:false,...over});
const waiting=(runId='r-wait')=>item(runId,'awaiting_human',null,{goal:apply('2027-03-04'),waiting:true});
const card=(over:Record<string,unknown>={})=>({kind:'card',reviewId:REVIEW,shownDigest:DIGEST,change:'apply',expiresAt:'2026-12-16T04:00:00.000Z',
 reasonField:true,remarkField:false,view:{leaveType:'Annual Leave',startDate:'2027-03-04',endDate:'2027-03-04',days:1,durationType:'full_day',
  balanceAfter:11},...over});

function show(runs:readonly TodayRunItem[]){
 return render(<NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={en as never} onError={error=>{throw error;}}>
  <TodayAgentRuns runs={runs}/>
 </NextIntlClientProvider>);
}
const line=(runId:string)=>document.querySelector(`[data-agent-run="${runId}"]`) as HTMLElement;
async function opened(runId='r-wait'){
 const user=userEvent.setup();
 await user.click(within(line(runId)).getByRole('button',{name:/^Open the card/}));
 return user;
}

afterEach(()=>{vi.clearAllMocks();});

describe('Your AI helpers on Today',()=>{
 it('draws nothing without a run',()=>{
  const {container}=show([]);
  expect(container.querySelector('[data-today-agent-runs]')).toBeNull();
 });

 it('says each run\'s state in words, never a code, with Cancel only for an open run',()=>{
  show([
   item('r-day','proposed',null,{goal:apply('2027-03-04')}),
   item('r-range','running',null,{goal:apply('2027-03-04','2027-03-05')}),
   item('r-cancel','proposed',null,{goal:{intent:'cancel',startDate:null,endDate:null,leaveTypeName:null}}),
   waiting(),
   item('r-done','completed'),item('r-declined','completed','declined'),item('r-expired','completed','expired'),
   item('r-ai','refused','ai_stopped'),item('r-code','refused','a_code_never_seen'),item('r-failed','failed','interrupted'),
   item('r-cancelled','cancelled','cancelled'),item('r-ended','cancelled','mandate_ended'),item('r-uncertain','uncertain','lease_lost'),
  ]);
  expect(screen.getByRole('heading',{name:'Your AI helpers'})).toBeInTheDocument();
  expect(screen.getByText('Your AI helpers prepare changes for you. Nothing is sent until you confirm it here.')).toBeInTheDocument();
  expect(screen.getByRole('link',{name:'Manage AI helpers'})).toHaveAttribute('href','/assistant/helpers');
  const words:[string,string][]=[
   ['r-day','Working on your leave application for 4 March 2027.'],
   ['r-range','Working on your leave application for 4 March 2027 to 5 March 2027.'],
   ['r-cancel','Working on cancelling your pending leave request.'],
   ['r-wait','Waiting for your answer.'],
   ['r-done','Done: your change was sent.'],
   ['r-declined','You chose not to do it. Nothing was changed.'],
   ['r-expired','The card expired before you answered. Nothing was changed.'],
   ['r-ai','Stopped: AI is stopped for your group.'],
   ['r-code','Stopped: the reason cannot be shown.'],
   ['r-failed','Something went wrong. Nothing was sent after your last confirmation.'],
   ['r-cancelled','Cancelled by you.'],
   ['r-ended','Stopped: your helper ended or your access changed.'],
   ['r-uncertain','We could not confirm the last step. Please check My Leave.'],
  ];
  for(const [runId,text] of words)expect(within(line(runId)).getByText(text),runId).toBeInTheDocument();
  for(const code of ['ai_stopped','a_code_never_seen','interrupted','mandate_ended','lease_lost','awaiting_human'])
   expect(document.body.textContent,code).not.toContain(code);
  const cancels=new Set(screen.getAllByRole('button',{name:/^Cancel/}).map(button=>button.closest('[data-agent-run]')?.getAttribute('data-agent-run')));
  expect([...cancels].sort()).toEqual(['r-cancel','r-day','r-range','r-wait']);
  // Only the waiting run offers its card; a sent or unconfirmed change links to My Leave.
  expect(screen.getAllByRole('button',{name:/^Open the card/}).map(button=>button.closest('[data-agent-run]')?.getAttribute('data-agent-run')))
   .toEqual(['r-wait']);
  expect(screen.getAllByRole('link',{name:'Open My Leave'}).map(link=>link.closest('[data-agent-run]')?.getAttribute('data-agent-run')))
   .toEqual(['r-done','r-uncertain']);
 });

 it('opens the card only when asked, and confirms it with the digest shown and the reason typed',async()=>{
  calls.open.mockResolvedValueOnce(card());
  calls.confirm.mockResolvedValueOnce({kind:'done'});
  show([waiting()]);
  expect(calls.open).not.toHaveBeenCalled();
  const user=await opened();
  expect(calls.open).toHaveBeenCalledWith('r-wait');
  await screen.findByText('Your leave application is sent for approval');
  const shown=document.querySelector('[data-agent-run-card-view]') as HTMLElement;
  expect(Array.from(shown.querySelectorAll('dt,dd')).map(node=>node.textContent)).toEqual(['What will happen','Your leave application is sent for approval',
   'Leave type','Annual Leave','When','4 March 2027','Duration','Full day','Days','1 day','Balance after','11 days']);
  expect(screen.getByText(/^This card expires /)).toBeInTheDocument();
  expect(screen.queryByLabelText('Remark for your approver')).toBeNull();
  await user.type(screen.getByLabelText('Reason (optional)'),'Fictional family visit');
  await user.click(screen.getByRole('button',{name:/^Confirm/}));
  expect(calls.confirm).toHaveBeenCalledWith({runId:'r-wait',reviewId:REVIEW,shownDigest:DIGEST,reason:'Fictional family visit'});
  expect(await screen.findByText('Done. Your change was sent.')).toHaveAttribute('role','status');
  expect(screen.queryByRole('button',{name:/^Confirm/})).toBeNull();
  expect(calls.replace).toHaveBeenCalledTimes(1);
  // Hidden and shown again: the card is not read twice.
  await user.click(screen.getByRole('button',{name:/^Hide the card/}));
  await user.click(screen.getByRole('button',{name:/^Open the card/}));
  expect(calls.open).toHaveBeenCalledTimes(1);
 });

 it('asks for the remark the leave type requires, and sends nothing the card does not take',async()=>{
  calls.open.mockResolvedValueOnce(card({reasonField:false,remarkField:true,view:{leaveType:'Annual Leave',startDate:'2027-03-04',endDate:'2027-03-06',
   days:3,durationType:null,balanceAfter:null}}));
  calls.confirm.mockResolvedValueOnce({kind:'done'});
  show([waiting()]);
  const user=await opened();
  const remark=await screen.findByLabelText('Remark for your approver');
  expect(screen.queryByLabelText('Reason (optional)')).toBeNull();
  expect(screen.getByText('4 March 2027 to 6 March 2027')).toBeInTheDocument();
  expect(screen.queryByText('Balance after')).toBeNull();
  const confirm=screen.getByRole('button',{name:/^Confirm/});
  expect(confirm).toBeDisabled();
  await user.type(remark,'Fictional remark');
  await user.click(confirm);
  expect(calls.confirm).toHaveBeenCalledWith({runId:'r-wait',reviewId:REVIEW,shownDigest:DIGEST,employeeRemark:'Fictional remark'});
 });

 it('declines the card with "Don\'t do it"',async()=>{
  calls.open.mockResolvedValueOnce(card({change:'cancel',view:{leaveType:'Annual Leave',startDate:'2027-03-04',endDate:'2027-03-04',days:1,
   durationType:'half_day_am',balanceAfter:null}}));
  calls.discard.mockResolvedValueOnce({kind:'discarded'});
  show([waiting()]);
  const user=await opened();
  expect(await screen.findByText('Your pending leave request is withdrawn')).toBeInTheDocument();
  expect(screen.getByText('Half day, morning')).toBeInTheDocument();
  await user.click(screen.getByRole('button',{name:/^Don't do it/}));
  expect(calls.discard).toHaveBeenCalledWith({runId:'r-wait',reviewId:REVIEW});
  expect(calls.confirm).not.toHaveBeenCalled();
  expect(await screen.findByText('Done. Nothing was changed.')).toHaveAttribute('role','status');
  expect(calls.replace).toHaveBeenCalledTimes(1);
 });

 it('says each of the ten refusals in words, and redraws nothing',async()=>{
  const words:Record<string,string>={
   expired:'This card has expired. Nothing was changed.',
   retired:'This card has already been answered or withdrawn.',
   changed:'Something changed since this card was prepared. Nothing was sent. Cancel the run and start again.',
   access:'You cannot answer this card now.',
   aiStopped:'AI is stopped for your group, so nothing was sent.',
   ownerRefused:'Leave would not accept this change, so nothing was sent.',
   busy:'Another change is being saved. Please try again in a moment.',
   tryLater:'This cannot be done right now. Please try again later.',
   invalid:'Check what you typed, then try again.',
   unavailable:'This could not be done. Please try again.',
  };
  expect(Object.keys(words)).toHaveLength(10);
  for(const [reason,text] of Object.entries(words)){
   calls.open.mockResolvedValueOnce(card());
   calls.confirm.mockResolvedValueOnce({kind:'refused',reason});
   const {unmount}=show([waiting()]);
   const user=await opened();
   await user.click(await screen.findByRole('button',{name:/^Confirm/}));
   expect(await screen.findByRole('alert'),reason).toHaveTextContent(text);
   // Still answerable: the buttons stay.
   expect(screen.getByRole('button',{name:/^Confirm/})).toBeInTheDocument();
   unmount();
  }
  expect(calls.replace).not.toHaveBeenCalled();
 });

 it('says when the card cannot be answered as drawn, or cannot be opened',async()=>{
  const cases:[unknown,string,string][]=[
   [{kind:'ownerRefused',reviewId:REVIEW,expiresAt:'2026-12-16T04:00:00.000Z'},'status',
    'Leave would not accept this change now, so it cannot be confirmed. You can choose not to do it, or cancel the run.'],
   [{kind:'changed',reviewId:REVIEW,expiresAt:'2026-12-16T04:00:00.000Z'},'status',
    'This card is out of date. Choose not to do it, or cancel the run, then start again.'],
   [{kind:'noCard'},'status','This run is not waiting for you any more.'],
   [{kind:'refused',reason:'access'},'alert','You cannot answer this card now.'],
   [{kind:'refused',reason:'unavailable'},'alert','This could not be done. Please try again.'],
   [new Error('network'),'alert','The card could not be opened. Please try again.'],
  ];
  for(const [answer,role,text] of cases){
   if(answer instanceof Error)calls.open.mockRejectedValueOnce(answer);else calls.open.mockResolvedValueOnce(answer);
   const {unmount}=show([waiting()]);
   await opened();
   const said=await screen.findByText(text);
   expect(said).toHaveAttribute('role',role);
   // A card drawn on other facts can only be declined.
   expect(screen.queryByRole('button',{name:/^Confirm/})).toBeNull();
   unmount();
  }
 });

 it('cancels an open run, and says when it could not',async()=>{
  calls.cancel.mockResolvedValueOnce({kind:'refused',reason:'access'}).mockResolvedValueOnce({kind:'cancelled',ended:true});
  show([waiting()]);
  const user=userEvent.setup();
  await user.click(screen.getByRole('button',{name:/^Cancel/}));
  expect(calls.cancel).toHaveBeenCalledWith('r-wait');
  expect(await screen.findByRole('alert')).toHaveTextContent('This run could not be cancelled.');
  expect(calls.replace).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button',{name:/^Cancel/}));
  expect(calls.cancel).toHaveBeenCalledTimes(2);
  await vi.waitFor(()=>expect(calls.replace).toHaveBeenCalledTimes(1));
 });
});
