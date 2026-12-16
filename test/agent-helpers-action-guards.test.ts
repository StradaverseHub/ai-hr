/**
 * AI-native S7: every server action of the AI helpers screens checks its caller on the server before any service runs.
 *
 * The three action modules (app/assistant/helpers/actions.ts, app/today-agent-run-actions.ts and
 * app/control-tower/agents/helper-actions.ts) are loaded whole, and EVERY function they export is called with a
 * well-formed ask under sessions that must be refused: none (the session read throws, or there is no session), a
 * session with no user, a login acting as an AI agent, and, where the action needs more, a login with no person (turning
 * a helper on, Run now) or one without a group-wide administrator grant (AI Centre's controls). Each must answer with
 * its refusal, and no service of core/agent-run, core/mandates or core/assistant-grant may be called. A new export not
 * listed here fails the inventory check, so it cannot ship without a guard case.
 *
 * The services are replaced by recorders that throw, so a missing guard fails loudly. The database side of each
 * refusal, and the services' own checks, are proven in test/agent-run-today-db.test.ts, test/agent-run-start-db.test.ts
 * and test/agent-run-grant-db.test.ts.
 */
import {describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>{
 const s={session:undefined as unknown,touched:[] as string[]};
 /** Every function a module exports, except its error classes, replaced by a recorder that throws. */
 const recorded=(module:string,real:Record<string,unknown>):Record<string,unknown>=>{
  const out:Record<string,unknown>={...real};
  for(const [name,value] of Object.entries(real)){
   if(typeof value!=='function'||/^[A-Z]/.test(name))continue;
   out[name]=()=>{s.touched.push(`${module}#${name}`);throw new Error(`${module}#${name} called without a guard`);};
  }
  return out;
 };
 return Object.assign(s,{recorded});
});
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>{if(state.session instanceof Error)throw state.session;return state.session;},
 getBrowserCommandSession:async()=>{if(state.session instanceof Error)throw state.session;return state.session;}}));
vi.mock('../core/agent-run',async importOriginal=>state.recorded('core/agent-run',await importOriginal<Record<string,unknown>>()));
vi.mock('../core/mandates/mandates',async importOriginal=>state.recorded('core/mandates/mandates',await importOriginal<Record<string,unknown>>()));
vi.mock('../core/assistant-grant',async importOriginal=>state.recorded('core/assistant-grant',await importOriginal<Record<string,unknown>>()));

import * as helperActions from '../app/assistant/helpers/actions';
import * as todayActions from '../app/today-agent-run-actions';
import * as adminActions from '../app/control-tower/agents/helper-actions';

const ID='4f3e2d1c-0000-4a5b-8c9d-000000000001',OTHER='4f3e2d1c-0000-4a5b-8c9d-000000000002';
const TENANT='4f3e2d1c-0000-4a5b-8c9d-0000000000f0';
const login=(over:Record<string,unknown>={})=>({tenantId:TENANT,userId:'4f3e2d1c-0000-4a5b-8c9d-0000000000a1',personId:'4f3e2d1c-0000-4a5b-8c9d-0000000000b1',
 roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}],modules:{assistant:'active'},...over});
/** Refused for every action: the session read fails, no session, no user, an agent's login. */
const NOBODY:[string,unknown][]=[
 ['the session read throws',new Error('NEXT_REDIRECT')],
 ['no session',undefined],
 ['no user',login({userId:undefined})],
 ['an AI agent',login({agent:{principalId:OTHER,enablements:[]}})],
];
const NO_PERSON:[string,unknown]=['a login with no person',login({personId:undefined})];
const NOT_GROUP_ADMIN:[string,unknown][]=[
 ['an employee',login({roles:['employee'],grants:[{role:'employee',companyId:null}]})],
 ['a company administrator',login({grants:[{role:'hr_admin',companyId:OTHER}]})],
];

type Case=Readonly<{call:()=>Promise<unknown>;refused:unknown;sessions:readonly [string,unknown][]}>;
const DAY='2027-03-04';
const CASES:Record<string,Record<string,Case>>={
 'app/assistant/helpers/actions.ts':{
  grantAgentHelperAction:{call:()=>helperActions.grantAgentHelperAction({companyIds:[ID],validUntil:DAY,runsPerDay:1,changesPerDay:1,stepsPerRun:1,
   notify:'each_action'}),refused:{kind:'refused',reason:'notAllowed'},sessions:[...NOBODY,NO_PERSON]},
  stopAgentHelperAction:{call:()=>helperActions.stopAgentHelperAction(ID),refused:{kind:'refused',reason:'notAllowed'},sessions:NOBODY},
  agentHelperRunFormAction:{call:()=>helperActions.agentHelperRunFormAction({helperId:ID,companyId:OTHER}),refused:{kind:'refused',reason:'notAllowed'},
   sessions:[...NOBODY,NO_PERSON]},
  startAgentHelperRunAction:{call:()=>helperActions.startAgentHelperRunAction({helperId:ID,companyId:OTHER,operationKey:ID,intent:'apply',leaveTypeId:OTHER,
   startDate:DAY,endDate:DAY}),refused:{kind:'refused',reason:'notAllowed'},sessions:[...NOBODY,NO_PERSON]},
 },
 'app/today-agent-run-actions.ts':{
  openAgentRunCardAction:{call:()=>todayActions.openAgentRunCardAction(ID),refused:{kind:'refused',reason:'access'},sessions:NOBODY},
  confirmAgentRunCardAction:{call:()=>todayActions.confirmAgentRunCardAction({runId:ID,reviewId:OTHER,shownDigest:'a'.repeat(64),reason:'Fictional'}),
   refused:{kind:'refused',reason:'access'},sessions:NOBODY},
  discardAgentRunCardAction:{call:()=>todayActions.discardAgentRunCardAction({runId:ID,reviewId:OTHER}),refused:{kind:'refused',reason:'access'},
   sessions:NOBODY},
  cancelAgentRunAction:{call:()=>todayActions.cancelAgentRunAction(ID),refused:{kind:'refused',reason:'access'},sessions:NOBODY},
 },
 'app/control-tower/agents/helper-actions.ts':{
  setAgentSkillsAction:{call:()=>adminActions.setAgentSkillsAction({enabled:true,maxValidityDays:30,maxRunsPerDay:2,maxStepsPerRun:8,maxChangesPerDay:20}),
   refused:{kind:'refused',reason:'notAllowed'},sessions:[...NOBODY,...NOT_GROUP_ADMIN]},
  createLeaveAgentAction:{call:()=>adminActions.createLeaveAgentAction(),refused:{kind:'refused',reason:'notAllowed'},sessions:[...NOBODY,...NOT_GROUP_ADMIN]},
  retireLeaveAgentAction:{call:()=>adminActions.retireLeaveAgentAction(),refused:{kind:'refused',reason:'notAllowed'},sessions:[...NOBODY,...NOT_GROUP_ADMIN]},
 },
};
const MODULES:Record<string,Record<string,unknown>>={'app/assistant/helpers/actions.ts':helperActions,'app/today-agent-run-actions.ts':todayActions,
 'app/control-tower/agents/helper-actions.ts':adminActions};

describe('the AI helpers screens\' server actions',()=>{
 it('lists every exported action of the three modules, and nothing else',()=>{
  for(const [file,module] of Object.entries(MODULES)){
   const exported=Object.entries(module).filter(([,value])=>typeof value==='function').map(([name])=>name).sort();
   expect(exported.length,file).toBeGreaterThan(0);
   expect(exported,file).toEqual(Object.keys(CASES[file]).sort());
  }
  expect(Object.values(CASES).flatMap(actions=>Object.keys(actions))).toHaveLength(11);
 });

 for(const [file,actions] of Object.entries(CASES))for(const [name,c] of Object.entries(actions)){
  it(`${file}#${name} refuses ${c.sessions.map(([who])=>who).join(', ')} before any service`,async()=>{
   expect(c.sessions.length).toBeGreaterThanOrEqual(4);
   for(const [who,session] of c.sessions){
    state.session=session;
    state.touched=[];
    expect(await c.call(),who).toEqual(c.refused);
    expect(state.touched,who).toEqual([]);
   }
  });
 }
});
