/** AI-native rebuild, slice S7 — the worker's agent tick without a database (core/agent-run/resume-tick.ts; S7 brief item
 * 6): its 10-second throttle per process, what it sends, what it ignores, and its wiring into the worker loop (the
 * default lane only, after the other singleton ticks). The database behaviour is test/agent-run-resume-tick-db.test.ts. */
import {readFileSync} from 'node:fs';
import type postgres from 'postgres';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {AGENT_TICK_INTERVAL_MS,agentResumeWorkerTick,closeEndedAgentRuns,grantorSession,resetAgentTickThrottle,runAgentTick} from '../core/agent-run';

/** An owner connection that records each statement's text and answers it from `answer`. */
function fakeOwner(answer:(text:string)=>unknown[]=()=>[]){
 const sent:string[]=[];
 const tag=async(strings:TemplateStringsArray,..._values:unknown[])=>{
  const text=strings.join('$').replace(/\s+/g,' ').trim();
  sent.push(text);
  return answer(text);
 };
 return {owner:tag as unknown as postgres.Sql,sent};
}

afterEach(()=>{resetAgentTickThrottle();vi.restoreAllMocks();});

describe('the agent tick\'s throttle',()=>{
 it('runs at most once in 10 seconds per process: two statements when nothing is due, none when throttled',async()=>{
  expect(AGENT_TICK_INTERVAL_MS).toBe(10_000);
  const {owner,sent}=fakeOwner();
  const t0=1_000_000;
  expect(await runAgentTick(owner,{now:()=>t0})).toEqual({ran:true,closed:[],resume:{admitted:[],skipped:[],failed:[],ended:[]}});
  expect(sent).toHaveLength(2);
  expect(sent[0]).toMatch(/^select app\.ai_agent_run_close_ended\(\$::integer\) as v$/);
  expect(sent[1]).toMatch(/from app\.ai_agent_run_resume_due\(\$\)$/);
  for(const later of [1,5_000,9_999])expect(await runAgentTick(owner,{now:()=>t0+later}),String(later)).toEqual({ran:false,closed:[],resume:null});
  expect(sent).toHaveLength(2);
  expect((await runAgentTick(owner,{now:()=>t0+10_000})).ran).toBe(true);
  expect(sent).toHaveLength(4);
  // A clock that went back never leaves the tick stopped.
  expect((await runAgentTick(owner,{now:()=>t0})).ran).toBe(true);
  expect(sent).toHaveLength(6);
 });
 it('counts a failed tick, so a fault is not retried in a tight loop',async()=>{
  const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
  const {owner,sent}=fakeOwner(()=>{throw Object.assign(new Error('Fictional connection lost'),{code:'57P01'});});
  await expect(runAgentTick(owner,{now:()=>2_000_000})).rejects.toThrow(/Fictional connection lost/);
  expect(await runAgentTick(owner,{now:()=>2_000_001})).toEqual({ran:false,closed:[],resume:null});
  // The close's fault is logged and the resume scan still runs (and fails the same way).
  expect(sent).toHaveLength(2);
  expect(warn).toHaveBeenCalledWith('[agent-run] ended runs not closed',{code:'57P01'});
 });
 it('resumes the woken runs when closing ended runs fails: the close is logged by its code and never stops the resume',async()=>{
  const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
  const {owner,sent}=fakeOwner(text=>{
   if(text.startsWith('select app.ai_agent_run_close_ended('))throw Object.assign(new Error('Fictional close fault'),{code:'40P01'});
   return [];
  });
  expect(await runAgentTick(owner,{now:()=>3_000_000})).toEqual({ran:true,closed:[],resume:{admitted:[],skipped:[],failed:[],ended:[]}});
  expect(sent).toHaveLength(2);
  expect(sent[0]).toMatch(/^select app\.ai_agent_run_close_ended\(\$::integer\) as v$/);
  expect(sent[1]).toMatch(/from app\.ai_agent_run_resume_due\(\$\)$/);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledWith('[agent-run] ended runs not closed',{code:'40P01'});
  // The fault's message (which may carry data) is never logged.
  expect(JSON.stringify(warn.mock.calls)).not.toContain('Fictional close fault');
  // A thrown non-database value is logged as unknown.
  resetAgentTickThrottle();
  const odd=fakeOwner(text=>{if(text.startsWith('select app.ai_agent_run_close_ended('))throw 'Fictional odd fault';return [];});
  expect((await runAgentTick(odd.owner,{now:()=>3_100_000})).ran).toBe(true);
  expect(odd.sent).toHaveLength(2);
  expect(warn).toHaveBeenLastCalledWith('[agent-run] ended runs not closed',{code:'unknown'});
 });
 it('tells the worker loop it worked only when it ended or admitted a run',async()=>{
  const {owner,sent}=fakeOwner();
  expect(await agentResumeWorkerTick(owner)).toBe(false);
  expect(sent).toHaveLength(2);
  expect(await agentResumeWorkerTick(owner)).toBe(false);
  expect(sent).toHaveLength(2);
 });
});

describe('closing ended runs',()=>{
 it('tolerates an answer that is not a list, and ignores an entry without a tenant',async()=>{
  for(const v of [null,'[]',{runId:'x'},[{runId:'4b8f3c1e-8d2a-4c55-9a77-0b5f2e1d9c01'}],[{tenantId:'not-a-tenant',runId:'x'}]]){
   const {owner,sent}=fakeOwner(()=>[{v}]);
   expect(await closeEndedAgentRuns(owner),JSON.stringify(v)).toEqual([]);
   expect(sent).toHaveLength(1);
  }
 });
 it('asks for at least one and at most 500 runs',async()=>{
  const limits:unknown[]=[];
  const owner=(async(_strings:TemplateStringsArray,...values:unknown[])=>{limits.push(values[0]);return [];}) as unknown as postgres.Sql;
  for(const limit of [0,-3,1,100,10_000,Number.NaN])await closeEndedAgentRuns(owner,limit);
  expect(limits).toEqual([1,1,1,100,500,1]);
 });
});

describe('the grantor\'s session',()=>{
 it('is null, with no statement, for a malformed tenant or login',async()=>{
  for(const due of [{tenantId:'nope',grantorUserId:'4b8f3c1e-8d2a-4c55-9a77-0b5f2e1d9c01'},{tenantId:'4b8f3c1e-8d2a-4c55-9a77-0b5f2e1d9c01',grantorUserId:''}])
   expect(await grantorSession({...due,runId:'4b8f3c1e-8d2a-4c55-9a77-0b5f2e1d9c02',companyId:'4b8f3c1e-8d2a-4c55-9a77-0b5f2e1d9c03'})).toBeNull();
 });
});

describe('the worker loop\'s wiring',()=>{
 it('runs the agent tick where the default lane is served, after the other singleton ticks, and pauses after it worked',()=>{
  const loop=readFileSync('core/worker-lane-loop.ts','utf8');
  const singletons=loop.lastIndexOf(' if(singletons){');
  const agent=loop.indexOf('if(p.agentResume){enter(\'bulk\');out.agentResume=await p.agentResume(p.owner);}');
  expect(singletons).toBeGreaterThan(0);
  expect(agent).toBeGreaterThan(loop.indexOf('out.payrollSummaries=await p.ticks.payrollSummaries(p.owner)'));
  expect(agent).toBeGreaterThan(singletons);
  expect(loop.indexOf('return out;')).toBeGreaterThan(agent);
  const worker=readFileSync('scripts/lib/worker-lane-process.ts','utf8');
  expect(worker).toContain("import {agentResumeWorkerTick} from '../../core/agent-run/resume-tick';");
  expect(worker).toContain('runWorkerLaneIteration({owner,probationOwner,lanes,handlers,ticks,agentResume:agentResumeWorkerTick,');
  expect(worker).toMatch(/worked\.payrollSummaries\|\|worked\.agentResume\?bulkPauseMs:1000/);
  expect(worker).not.toMatch(/await (runAgentTick|agentResumeWorkerTick)\(/);
 });
});
