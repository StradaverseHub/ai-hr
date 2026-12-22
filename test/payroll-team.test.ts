/** AI-native rebuild P1-4 — the Payroll team's definition and its stage states (core/teams). Fictional overviews; no
 * database. The definition names only registered contracts, the Auditor only reads, and pay decisions are a person's. A
 * stage is done only on a recorded fact: nothing recorded is "not started". */
import {describe,expect,it} from 'vitest';
import type {PayrollCycleOverview} from '../core/loops/payroll-cycle-views';
import {COMPLIANCE_TEAM,EMPLOYEE_SERVICE_TEAM,JOINERS_LEAVERS_TEAM,PAYROLL_TEAM,TEAMS,TEAM_KEYS,type PayrollStageKey} from '../core/teams/definitions';
import {NEVER_AN_AGENT_SKILL} from '../core/agent-run';
import {currentStage,payrollStages,type StageState} from '../core/teams/payroll-stages';
import {toolByName} from '../core/tool-contract';
import en from '../messages/ai-centre/en.json';
import '../packs/register-all';
import '../packs/register-tools';

type Over=Record<string,unknown>;
const check=(key:string,over:Over={})=>({key,status:'done',open:0,waiting:0,warnings:0,info:0,...over});
const run=(over:Over={})=>({runType:'regular',status:'processed',evaluated:true,exceptions:0,flagged:0,bank:'match',...over});
const company=(pre:Over={},salary:Over={})=>({companyId:'c',companyName:'Fictional Sdn Bhd',preSalary:{state:'open',checks:[],...pre},salary:{state:'before_cut_off',runs:[],...salary}});
const audit=(over:Over={})=>({loop:{on:true},companies:[{}],totals:{companiesDone:1,openFindings:0,captures:3,...over}});
const view=(companies:readonly unknown[],auditView:unknown=null)=>({period:'2026-11',companies,audit:auditView}) as unknown as PayrollCycleOverview;
const states=(of:PayrollCycleOverview)=>Object.fromEntries(Object.entries(payrollStages(of)).map(([key,value])=>[key,value.open?[value.state,value.open]:value.state])) as Record<PayrollStageKey,StageState|[StageState,number]>;
const PRE=['timesheets','claims','setup'];

describe('the definition',()=>{
 const stages=PAYROLL_TEAM.loops.flatMap(loop=>loop.stages.map(stage=>({...stage,agent:loop.agent})));
 it('names registered contracts only, and each stage once',()=>{
  expect(new Set(stages.map(stage=>stage.key)).size).toBe(14);
  const tools=stages.flatMap(stage=>stage.tools);
  expect(tools.length).toBeGreaterThan(5);
  for(const name of tools)expect(toolByName(name),name).toBeDefined();
 });
 it('gives the Auditor reads only, and leaves approving, files and closing to a person with no tool',()=>{
  for(const stage of stages.filter(item=>item.agent==='auditor'))for(const name of stage.tools)expect(toolByName(name)?.effect,name).toBe('read');
  expect(stages.filter(stage=>stage.by==='person').map(stage=>[stage.key,stage.tools])).toEqual([['approval',[]],['files',[]],['close',[]]]);
  expect(stages.filter(stage=>stage.by==='engine').map(stage=>stage.key)).toEqual(['calculate']);
 });
 it('has a name on screen for every stage, agent and loop',()=>{
  // Every team's, P2-3 onwards: the words are shared, so no two teams may use one key for different things.
  const words=en.aiCentre.teams,all=TEAMS.flatMap(team=>team.loops.flatMap(loop=>loop.stages.map(stage=>stage.key)));
  expect(new Set(all).size).toBe(all.length);
  expect(Object.keys(words.stage).sort()).toEqual([...all].sort());
  expect(Object.keys(words.agent).sort()).toEqual(TEAMS.flatMap(team=>team.agents.map(agent=>agent.key)).sort());
  expect(Object.keys(words.loop).sort()).toEqual(TEAMS.flatMap(team=>team.loops.map(loop=>loop.key)).sort());
 });
});

describe('the Employee service team (P2-3)',()=>{
 const stages=EMPLOYEE_SERVICE_TEAM.loops.flatMap(loop=>loop.stages.map(stage=>({...stage,agent:loop.agent})));
 it('names registered contracts only, never a decision, and leaves deciding and referring to a person with no tool',()=>{
  const tools=stages.flatMap(stage=>stage.tools);
  expect(tools.length).toBeGreaterThan(5);
  for(const name of tools){
   const contract=toolByName(name);
   expect(contract,name).toBeDefined();
   expect(contract?.facts?.decision??false,name).toBe(false);
   expect(NEVER_AN_AGENT_SKILL,name).not.toContain(name);
  }
  expect(stages.filter(stage=>stage.by==='person').map(stage=>[stage.key,stage.tools])).toEqual([['referToHr',[]],['decideRequest',[]]]);
 });
 it('gives the Helpdesk reads only, and has no stored settings yet',()=>{
  for(const stage of stages.filter(item=>item.agent==='helpdesk'))for(const name of stage.tools)expect(toolByName(name)?.effect,name).toBe('read');
  expect(EMPLOYEE_SERVICE_TEAM.agents.find(agent=>agent.key==='helpdesk')?.readOnly).toBe(true);
  expect(TEAM_KEYS).toEqual(['payroll']);
 });
});

describe('the Compliance team (P2-4)',()=>{
 const stages=COMPLIANCE_TEAM.loops.flatMap(loop=>loop.stages.map(stage=>({...stage,agent:loop.agent})));
 it('only reads, with registered contracts, and leaves following up and the outcome to a person with no tool',()=>{
  const tools=stages.flatMap(stage=>stage.tools);
  expect(tools).toEqual(['employees.compliance_deadlines','employees.documents']);
  for(const name of tools){
   const contract=toolByName(name);
   expect(contract,name).toBeDefined();
   expect(contract?.effect,name).toBe('read');
   expect(NEVER_AN_AGENT_SKILL,name).not.toContain(name);
  }
  expect(COMPLIANCE_TEAM.agents).toEqual([{key:'watcher',readOnly:true}]);
  expect(stages.filter(stage=>stage.by==='person').map(stage=>[stage.key,stage.tools])).toEqual([['followUp',[]],['recordOutcome',[]]]);
  expect(TEAM_KEYS).toEqual(['payroll']);
 });
});

describe('the Joiners and leavers team (P3-3)',()=>{
 const stages=JOINERS_LEAVERS_TEAM.loops.flatMap(loop=>loop.stages.map(stage=>({...stage,agent:loop.agent})));
 it('only reads, with registered contracts, never a decision, and leaves every decision to a person with no tool',()=>{
  const tools=stages.flatMap(stage=>stage.tools);
  expect([...new Set(tools)].sort()).toEqual(['employees.documents','lifecycle.my_work','lifecycle.open_cases']);
  for(const name of tools){
   const contract=toolByName(name);
   expect(contract,name).toBeDefined();
   expect(contract?.effect,name).toBe('read');
   expect(contract?.facts?.decision??false,name).toBe(false);
   expect(NEVER_AN_AGENT_SKILL,name).not.toContain(name);
  }
  expect(JOINERS_LEAVERS_TEAM.agents).toEqual([{key:'coordinator',readOnly:true}]);
  expect(JOINERS_LEAVERS_TEAM.loops.map(loop=>[loop.key,loop.agent])).toEqual([['onboarding','coordinator'],['offboarding','coordinator']]);
  expect(stages.filter(stage=>stage.by==='person').map(stage=>[stage.key,stage.tools])).toEqual([['doJoinerTasks',[]],['approveJoinerCase',[]],
   ['confirmLastDay',[]],['removeAccess',[]],['settleFinalPay',[]],['approveLeaverCase',[]]]);
  for(const stage of stages.filter(item=>item.by==='agent'))expect(stage.tools.length,stage.key).toBeGreaterThan(0);
  expect(TEAM_KEYS).toEqual(['payroll']);
  expect(TEAMS.map(team=>team.id)).toEqual(['payroll','employee_service','compliance','joiners_leavers']);
 });
});

describe('the Joiners and leavers team, second part (P3-6)',()=>{
 it('starts each loop with HR\'s register of open cases, a registered read, and keeps the first part\'s stages in order',()=>{
  const keys=(loop:string)=>JOINERS_LEAVERS_TEAM.loops.find(item=>item.key===loop)?.stages.map(stage=>[stage.key,stage.by,stage.tools]);
  expect(keys('onboarding')).toEqual([['reviewOpenJoiners','agent',['lifecycle.open_cases']],['gatherJoinerWork','agent',['lifecycle.my_work']],
   ['checkJoinerDocuments','agent',['employees.documents']],['doJoinerTasks','person',[]],['approveJoinerCase','person',[]]]);
  expect(keys('offboarding')).toEqual([['reviewOpenLeavers','agent',['lifecycle.open_cases']],['gatherLeaverWork','agent',['lifecycle.my_work']],
   ['confirmLastDay','person',[]],['trackReturns','agent',['lifecycle.my_work']],['removeAccess','person',[]],['settleFinalPay','person',[]],
   ['approveLeaverCase','person',[]]]);
  const contract=toolByName('lifecycle.open_cases');
  expect(contract?.effect).toBe('read');
  expect(contract?.facts?.decision??false).toBe(false);
  expect(JOINERS_LEAVERS_TEAM.agents).toEqual([{key:'coordinator',readOnly:true}]);
  expect(TEAM_KEYS).toEqual(['payroll']);
 });
});

describe('where the stages stand',()=>{
 it('says nothing is done when nothing is recorded, or no company is in view',()=>{
  for(const of of [view([]),view([company()])])expect(new Set(Object.values(states(of)))).toEqual(new Set(['not_yet']));
 });
 it('counts what is open and what waits, and stops at the first stage that is not done',()=>{
  const of=view([company({checks:[check('timesheets',{open:3}),check('claims',{waiting:9}),check('setup',{open:1})]})]),stages=payrollStages(of);
  expect(states(of)).toMatchObject({collect:'done',routine:['needs_person',3],chase:['working',9],readiness:['needs_person',1],handOver:'not_yet',calculate:'not_yet',approval:'not_yet'});
  expect(currentStage(stages,PAYROLL_TEAM.loops[0].stages.map(stage=>stage.key))).toBe('routine');
 });
 it('does not call inputs collected while one company has no record',()=>{
  expect(states(view([company({checks:PRE.map(key=>check(key))}),company()]))).toMatchObject({collect:'working',routine:'working',readiness:'working',handOver:'not_yet'});
 });
 it('waits for a person to start, then to approve, and counts what must be explained',()=>{
  expect(states(view([company({},{state:'ready_to_start'})]))).toMatchObject({calculate:['needs_person',1],explain:'not_yet'});
  expect(states(view([company({},{state:'in_progress',runs:[run({flagged:5,exceptions:2,bank:'total_mismatch'})]})])))
   .toMatchObject({calculate:'done',explain:['needs_person',5],hold:['needs_person',2],approval:['needs_person',1],files:['needs_person',1],close:['needs_person',1]});
  // Another company has not been calculated: nothing about the month is finished.
  expect(states(view([company({},{state:'done',runs:[run({status:'closed'})]}),company()]))).toMatchObject({calculate:['needs_person',1],explain:'working',approval:'working',close:'working'});
  // A run whose checks were never evaluated is not explained.
  expect(states(view([company({},{state:'in_progress',runs:[run({evaluated:false})]})]))).toMatchObject({explain:'working',hold:'working'});
 });
 it('starts the audit only after every run is closed, and is done only with nothing open',()=>{
  const closed=company({state:'done',checks:PRE.map(key=>check(key))},{state:'done',runs:[run({status:'closed'})]});
  expect(states(view([closed],audit()))).toMatchObject({handOver:'done',close:'done',compare:'done',match:'done',report:'done'});
  expect(states(view([closed],audit({openFindings:2,companiesDone:0})))).toMatchObject({report:['needs_person',2]});
  expect(states(view([closed]))).toMatchObject({compare:'not_yet',report:'not_yet'});
  expect(states(view([company({},{state:'in_progress',runs:[run()]})],audit()))).toMatchObject({compare:'not_yet',match:'not_yet',report:'not_yet'});
 });
 it('shows a loop that is off as off',()=>{
  const stages=payrollStages(view([company({state:'off'},{state:'off'})]));
  expect([stages.collect.state,stages.calculate.state]).toEqual(['off','off']);
  expect(currentStage(stages,PAYROLL_TEAM.loops[0].stages.map(stage=>stage.key))).toBeNull();
 });
});
