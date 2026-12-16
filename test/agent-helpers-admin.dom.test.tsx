/**
 * AI-native S7: AI Centre's AI helpers controls (components/agent-helpers/admin-panel.tsx), rendered in jsdom with the
 * English catalogue and the administration actions replaced by recorders.
 *
 * It proves what a group administrator sees and sends: key 1 (AI helpers on or off for the group) with its four limits
 * held to their bounds; setting up and retiring the Leave agent, retiring only after a second press; helper runs in
 * words. Anyone who may not change them reads them only. The database side, and that each action refuses anyone but a
 * group administrator, is proven in test/agent-run-grant-db.test.ts. All names are invented.
 */
import type {ReactNode} from 'react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {render,screen,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';

const calls=vi.hoisted(()=>({skills:vi.fn(),create:vi.fn(),retire:vi.fn(),replace:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({replace:calls.replace,refresh:vi.fn(),push:vi.fn(),back:vi.fn(),forward:vi.fn(),prefetch:vi.fn()})}));
vi.mock('../app/control-tower/agents/helper-actions',()=>({setAgentSkillsAction:calls.skills,createLeaveAgentAction:calls.create,
 retireLeaveAgentAction:calls.retire}));
vi.mock('../app/today-agent-run-actions',()=>({cancelAgentRunAction:vi.fn()}));

import {AdminRunsList,AgentSkillsCard,LeaveAgentCard} from '../components/agent-helpers/admin-panel';

const BOUNDS={maxValidityDays:{min:1,max:365},maxRunsPerDay:{min:1,max:24},maxStepsPerRun:{min:1,max:12},maxChangesPerDay:{min:1,max:50}};
const SKILLS={enabled:false,maxValidityDays:30,maxRunsPerDay:2,maxStepsPerRun:8,maxChangesPerDay:20};
function show(node:ReactNode){
 return render(<NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={en as never} onError={error=>{throw error;}}>{node}</NextIntlClientProvider>);
}

afterEach(()=>{vi.clearAllMocks();});

describe('AI helpers for the group (key 1)',()=>{
 it('turns AI helpers on with limits held to their bounds, and says when a save is refused',async()=>{
  calls.skills.mockResolvedValueOnce({kind:'refused',reason:'invalid'}).mockResolvedValueOnce({kind:'saved'});
  show(<AgentSkillsCard skills={SKILLS} bounds={BOUNDS} mayChange/>);
  expect(screen.getByText('AI helpers are off for your group.')).toHaveAttribute('role','status');
  const enabled=screen.getByRole('checkbox',{name:'Let people turn on AI helpers'});
  expect(enabled).not.toBeChecked();
  const fields:[string,number,number,number][]=[['Longest a helper may be allowed (days)',30,1,365],['Runs a day, at most',2,1,24],
   ['Steps in one run, at most',8,1,12],['Changes a day, at most',20,1,50]];
  for(const [label,value,min,max] of fields){
   const input=screen.getByLabelText(label);
   expect(input,label).toHaveValue(value);
   expect([input.getAttribute('min'),input.getAttribute('max')],label).toEqual([String(min),String(max)]);
   expect(screen.getByText(`From ${min} to ${max}`)).toBeInTheDocument();
  }
  const user=userEvent.setup();
  await user.click(enabled);
  const runs=screen.getByLabelText('Runs a day, at most');
  await user.clear(runs);
  await user.type(runs,'6');
  await user.click(screen.getByRole('button',{name:'Save'}));
  expect(calls.skills).toHaveBeenLastCalledWith({enabled:true,maxValidityDays:30,maxRunsPerDay:6,maxStepsPerRun:8,maxChangesPerDay:20});
  expect(await screen.findByRole('alert')).toHaveTextContent('Check the values, then try again.');
  expect(calls.replace).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button',{name:'Save'}));
  expect(await screen.findByText('Saved.')).toHaveAttribute('role','status');
  expect(calls.replace).toHaveBeenCalledTimes(1);
 });

 it('is read only for anyone who may not change it',()=>{
  show(<AgentSkillsCard skills={{...SKILLS,enabled:true}} bounds={BOUNDS} mayChange={false}/>);
  expect(screen.getByText('AI helpers are on for your group.')).toBeInTheDocument();
  expect(screen.getByText('Helpers may be allowed for up to 30 days, with at most 2 runs a day, 8 steps in one run and 20 changes a day.')).toBeInTheDocument();
  expect(screen.getByText('Only a group administrator can change this.')).toBeInTheDocument();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
 });
});

describe('the Leave agent',()=>{
 it('is set up with one press when there is none, or after retirement',async()=>{
  calls.create.mockResolvedValueOnce({kind:'refused',reason:'notAllowed'}).mockResolvedValueOnce({kind:'saved'});
  const {unmount}=show(<LeaveAgentCard agent={{state:'none'}} mayChange/>);
  expect(screen.getByText('The Leave helper is not set up for your group.')).toBeInTheDocument();
  const user=userEvent.setup();
  await user.click(screen.getByRole('button',{name:'Set up the Leave helper'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Only a group administrator can do this.');
  await user.click(screen.getByRole('button',{name:'Set up the Leave helper'}));
  expect(await screen.findByText('Saved.')).toBeInTheDocument();
  expect(calls.create).toHaveBeenCalledTimes(2);
  expect(calls.replace).toHaveBeenCalledTimes(1);
  unmount();
  show(<LeaveAgentCard agent={{state:'retired'}} mayChange/>);
  expect(screen.getByText('The Leave helper was retired. Set it up again to let people use it.')).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Set up the Leave helper'})).toBeInTheDocument();
  expect(calls.retire).not.toHaveBeenCalled();
 });

 it('is retired only after a second press that says what retiring does',async()=>{
  calls.retire.mockResolvedValueOnce({kind:'refused',reason:'none'}).mockResolvedValueOnce({kind:'saved'});
  show(<LeaveAgentCard agent={{state:'active'}} mayChange/>);
  expect(screen.getByText('The Leave helper is set up.')).toBeInTheDocument();
  const user=userEvent.setup();
  await user.click(screen.getByRole('button',{name:'Retire the Leave helper'}));
  expect(calls.retire).not.toHaveBeenCalled();
  const ask=screen.getByRole('group',{name:'Retire the Leave helper'});
  expect(within(ask).getByText('Retiring stops every Leave helper at once and withdraws anything waiting for an answer.')).toBeInTheDocument();
  await user.click(within(ask).getByRole('button',{name:'Keep it'}));
  expect(screen.queryByRole('group')).toBeNull();
  await user.click(screen.getByRole('button',{name:'Retire the Leave helper'}));
  await user.click(screen.getByRole('button',{name:'Yes, retire it'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('There is no Leave helper to retire.');
  await user.click(screen.getByRole('button',{name:'Yes, retire it'}));
  expect(await screen.findByText('Saved.')).toBeInTheDocument();
  expect(calls.retire).toHaveBeenCalledTimes(2);
  expect(calls.create).not.toHaveBeenCalled();
  expect(calls.replace).toHaveBeenCalledTimes(1);
 });

 it('is read only for anyone who may not change it',()=>{
  show(<LeaveAgentCard agent={{state:'active'}} mayChange={false}/>);
  expect(screen.getByText('Only a group administrator can change this.')).toBeInTheDocument();
  expect(screen.queryByRole('button')).toBeNull();
 });
});

describe('helper runs for administrators',()=>{
 it('lists runs in words with their company, never a code, and offers no action',()=>{
  const run=(runId:string,state:string,reason:string|null,companyName:string|null)=>({runId,state,reason,companyName,createdAt:'2026-12-14T02:00:00.000Z',
   finishedAt:null,cancelRequested:false});
  show(<AdminRunsList runs={[run('r-1','awaiting_human',null,'Fictional Admin Sdn Bhd'),run('r-2','refused','spend_limit',null),
   run('r-3','completed',null,'Fictional Admin Sdn Bhd')]}/>);
  const rows=Array.from(document.querySelectorAll('[data-agent-run]')) as HTMLElement[];
  expect(rows.map(row=>row.getAttribute('data-agent-run'))).toEqual(['r-1','r-2','r-3']);
  expect(within(rows[0]).getByText('Waiting for your answer.')).toBeInTheDocument();
  expect(within(rows[0]).getByText(/ · Fictional Admin Sdn Bhd$/)).toBeInTheDocument();
  expect(within(rows[1]).getByText('Stopped: a limit was reached.')).toBeInTheDocument();
  expect(within(rows[1]).getByText(/ · Another company$/)).toBeInTheDocument();
  expect(within(rows[2]).getByText('Done: your change was sent.')).toBeInTheDocument();
  expect(document.body.textContent).not.toContain('spend_limit');
  expect(screen.queryByRole('button')).toBeNull();
 });
 it('says when no helper has run',()=>{
  show(<AdminRunsList runs={[]}/>);
  expect(screen.getByText('No helper has run yet.')).toBeInTheDocument();
 });
});
