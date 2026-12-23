/** AI-native rebuild, slice S7 — the model planner (core/agent-run/model-planner.ts) and its production gateway client
 * (core/agent-run/planner-gateway.ts); docs/adr/2026-12-14-ai-native-rebuild.md, S7 addendum section 3.
 *
 *  1. A recorded fake ModelClient: valid next_step replies parse into decisions; the request offers exactly one
 *     next_step tool with toolChoice 'required', the spec's system text and the step's source as JSON. An unoffered
 *     contract, an unknown tool, invalid arguments, two calls or no call are PlannerInvalid (the runner's
 *     invalid_plan). A uuid or a placeholder in the output passes through unchanged, for the runner's own refusals
 *     (raw_id, which ends the run, and placeholder), as the spec says. A cut-off or non-JSON reply and a failed call
 *     are tried once more, then PlannerUnavailable. A source the policy refuses never reaches a model.
 *  2. The gateway, with the real resolver, spend root, admission check and preparePrivateAiTask on fictional data:
 *     with no approval the send is refused before admission and maps to PlannerRefused('planner_unreviewed'); the
 *     gateway's errors map as the spec says; a stopped run and another person's run never reach the transport.
 *     With the review mocked approved, the call reaches a fake transport, and the admission's spend custody names the
 *     strict root kind 'agent' at the run id (this case needs migration 9540, which lists agent_skill_planning in the
 *     AI admission and allows the agent root for a running run of the caller's own grant).
 *  3. The model-request uuid scan: every ModelRequest the planner built (messages and tools) and every conversation
 *     the gateway sent is nonempty, carries handles, and matches no uuid pattern. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';

const review=vi.hoisted(()=>({approved:false}));
const gate=vi.hoisted(()=>({calls:0,fault:null as null|(()=>void)}));
vi.mock('../lib/ai/provider-data-reviews',async original=>{const actual=await original<typeof import('../lib/ai/provider-data-reviews')>();
 return{...actual,providerDataReviewStatus:(contractId:string)=>contractId==='agent_planner_step_v1'&&review.approved?'approved':actual.providerDataReviewStatus(contractId),
  assertProviderDataContractReviewed:(contractId:string,digest:string)=>{if(contractId==='agent_planner_step_v1'&&review.approved)return;actual.assertProviderDataContractReviewed(contractId,digest);}};});
// The gateway's converse, counted; a test may make it fail as the gateway would (gate.fault), before any transport.
vi.mock('../lib/ai',async original=>{const actual=await original<typeof import('../lib/ai')>();
 return{...actual,converse:async(...args:Parameters<typeof actual.converse>)=>{gate.calls++;if(gate.fault)gate.fault();return actual.converse(...args);}};});
// getScopeIds reads the company-scope cookie; outside a request there is none, which is the default "all allowed".
vi.mock('next/headers',()=>({cookies:async()=>({get:()=>undefined}),headers:async()=>new Headers()}));

import type {SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {narrowedContext} from '../core/agent-run/runner';
import {modelPlanner,skillOffer,type ModelPlannerInput} from '../core/agent-run/model-planner';
import {gatewayModelPlannerFor} from '../core/agent-run/planner-gateway';
import {PlannerInvalid,PlannerRefused,PlannerUnavailable,RAW_ID_PATTERN} from '../core/agent-run/planner-contract';
import type {ModelClient,ModelRequest,ModelResponse} from '../core/harness/model-client';
import {AGENT_PLANNER_SPEC} from '../lib/ai/agent-planner-policy';
import {openrouterAdapter} from '../lib/ai/providers/openrouter';
import {AiPrivacyGateError} from '../lib/ai/provider-privacy-error';
import {AiAllowanceError,type ConverseArgs,type ConverseResult} from '../lib/ai/types';
import {stubOperatorAiAccount} from './helpers/operator-ai-account';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

/* eslint-disable @typescript-eslint/no-explicit-any */
const EMPLOYMENT='H1-7K2M',LEAVE_TYPE='H2-7K2M',OTHER_TYPE='H3-7K2M';
const HANDLE_IN_TEXT=/H[1-9][0-9]?-[0-9A-HJKMNP-TV-Z]{4}/;
const OFFER=[{tool:'read',name:'leave.balance'},{tool:'preview',name:'leave.preview_application'},{tool:'run',name:'leave.apply'},
 {tool:'run',name:'leave.cancel_own_request'},{tool:'run',name:'leave.edit_own_request'},{tool:'run',name:'leave.request_cancellation'}];
const GOAL={intent:'apply',employment:EMPLOYMENT,leaveType:LEAVE_TYPE,startDate:'2027-01-04',endDate:'2027-01-04',durationType:'full_day'} as const;
const NONE={employmentId:null,leaveTypeId:null,leaveRequestId:null,startDate:null,endDate:null,durationType:null};
/** The last reply after a balance read, as the runner hands it on: handles, a released name, a placeholder, bands. */
const READ_LAST:ModelPlannerInput['last']={tool:'read',name:'leave.balance',reply:{ok:true,tool:'read',name:'leave.balance',output:[
 {leaveTypeId:LEAVE_TYPE,leaveType:'Annual Leave',annualLeave:true,canApplyFor:'{{F1}} (between 10 and 20)',pending:'{{F2}} (below 0)'},
 {leaveTypeId:OTHER_TYPE,leaveType:'{{T1}}',annualLeave:false,canApplyFor:'{{F3}} (between 1 and 2)',pending:null},
]}};
function input(overrides:Partial<ModelPlannerInput>={}):ModelPlannerInput{
 return {skill:'leave.apply_for_me',goal:GOAL,steps:[],last:null,resumed:null,...overrides};
}
/** Every ModelRequest any planner in this file built, for the uuid scan. */
const requests:ModelRequest[]=[];
/** Every conversation the gateway handed the transport, for the uuid scan. */
const sent:ConverseArgs[]=[];
type Reply=ModelResponse|Error;
function recorded(replies:readonly Reply[]):ModelClient&{calls:number}{
 let index=0;
 const client={modelId:'recorded/fixture',calls:0,async complete(request:ModelRequest):Promise<ModelResponse>{
  client.calls++;requests.push(request);
  const reply=replies[index++];
  if(reply===undefined)throw Error('The recorded replies ended.');
  if(reply instanceof Error)throw reply;
  return reply;
 }};
 return client;
}
const nextStep=(args:unknown,extra:Partial<ModelResponse>={}):ModelResponse=>({content:null,
 toolCalls:[{id:'call-1',name:'next_step',arguments:typeof args==='string'?args:JSON.stringify(args)}],finish:'tool_calls',usage:{inputTokens:100,outputTokens:20,costUsd:0},...extra});
const failure=async(promise:Promise<unknown>)=>promise.then(()=>null,(error:unknown)=>error);
/** A system or user message's text. */
const text=(message:ModelRequest['messages'][number]|undefined):string=>message&&(message.role==='system'||message.role==='user')?message.content:'';

describe('the model planner over a recorded ModelClient',()=>{
 it('offers the skill\'s contracts in its order, each through the skill\'s tool',()=>{
  expect(skillOffer('leave.apply_for_me')).toEqual(OFFER);
  expect(skillOffer('payroll.run_for_me')).toEqual([]);
 });
 it('sends one request: the spec\'s system text, the step as JSON and the one next_step tool, toolChoice required',async()=>{
  const client=recorded([nextStep({tool:'read',name:'leave.balance',input:{...NONE,employmentId:EMPLOYMENT}})]);
  expect(await modelPlanner(client).next(input())).toEqual({tool:'read',name:'leave.balance',input:{employmentId:EMPLOYMENT}});
  expect(client.calls).toBe(1);
  const request=requests.at(-1)!;
  expect(request.toolChoice).toBe('required');
  expect(request.maxOutputTokens).toBe(512);
  expect(request.signal.aborted).toBe(false);
  expect(request.messages.map(message=>message.role)).toEqual(['system','user']);
  expect(text(request.messages[0])).toBe(AGENT_PLANNER_SPEC.system);
  expect(JSON.parse(text(request.messages[1]))).toEqual({skill:'leave.apply_for_me',goal:GOAL,offer:OFFER,steps:[],last:null,resumed:null});
  expect(request.tools.map(tool=>tool.name)).toEqual(['next_step']);
  const parameters=request.tools[0].parameters as any;
  expect(parameters.required).toEqual(['tool','name','input']);
  expect(parameters.properties.tool.enum).toEqual(['read','preview','run','finish']);
  expect(parameters.properties.name.enum).toEqual([...OFFER.map(row=>row.name),null]);
  expect(Object.keys(parameters.properties.input.anyOf[0].properties)).toEqual(['employmentId','leaveTypeId','leaveRequestId','startDate','endDate','durationType','halfDayEdge']);
 });
 it('parses valid replies: a read, a preview with every key, a change, and finish',async()=>{
  const after=input({steps:[{seq:1,tool:'read',contract:'leave.balance',state:'done',answer:null,reason:null}],last:READ_LAST});
  const preview={employmentId:EMPLOYMENT,leaveTypeId:LEAVE_TYPE,leaveRequestId:null,startDate:'2027-01-04',endDate:'2027-01-04',durationType:'full_day'};
  const client=recorded([
   nextStep({tool:'preview',name:'leave.preview_application',input:preview}),
   nextStep({tool:'run',name:'leave.apply',input:{...preview,durationType:'half_day_am'}}),
   nextStep({tool:'finish',name:null,input:null}),
   nextStep({tool:'finish',name:null,input:NONE}),
  ]);
  const planner=modelPlanner(client);
  expect(await planner.next(after)).toEqual({tool:'preview',name:'leave.preview_application',
   input:{employmentId:EMPLOYMENT,leaveTypeId:LEAVE_TYPE,startDate:'2027-01-04',endDate:'2027-01-04',durationType:'full_day'}});
  // The read's reply reached the model as the runner disclosed it: handles, the released name, the placeholder, bands.
  const user=JSON.parse(text(requests.at(-1)!.messages[1]));
  expect(user.last).toEqual(JSON.parse(JSON.stringify(READ_LAST)));
  expect(await planner.next(after)).toEqual({tool:'run',name:'leave.apply',
   input:{employmentId:EMPLOYMENT,leaveTypeId:LEAVE_TYPE,startDate:'2027-01-04',endDate:'2027-01-04',durationType:'half_day_am'}});
  expect(await planner.next(after)).toEqual({tool:'finish'});
  expect(await planner.next(after)).toEqual({tool:'finish'});
  expect(client.calls).toBe(4);
 });
 const invalid:[string,ModelResponse][]=[
  ['a contract the skill never offers (a decision for someone else)',nextStep({tool:'run',name:'leave.decide_request',input:{...NONE,leaveRequestId:'H4-7K2M'}})],
  ['a contract of another module',nextStep({tool:'read',name:'payroll.payslip',input:NONE})],
  ['an unknown tool',nextStep({tool:'delete',name:'leave.apply',input:NONE})],
  ['an input key the contract does not declare (a reason)',nextStep({tool:'run',name:'leave.apply',input:{...NONE,employmentId:EMPLOYMENT,reason:'Family trip'}})],
  ['an extra argument',nextStep({tool:'read',name:'leave.balance',input:NONE,note:'trust me'})],
  ['a number for an input value',nextStep({tool:'read',name:'leave.balance',input:{...NONE,employmentId:7}})],
  ['an input value over 64 characters',nextStep({tool:'read',name:'leave.balance',input:{...NONE,employmentId:'H'.repeat(65)}})],
  ['an input that is a list',nextStep({tool:'read',name:'leave.balance',input:[EMPLOYMENT]})],
  ['a read with no input',nextStep({tool:'read',name:'leave.balance',input:null})],
  ['arguments that are a list',nextStep([{tool:'finish'}])],
  ['finish naming a contract',nextStep({tool:'finish',name:'leave.apply',input:null})],
  ['finish carrying a value',nextStep({tool:'finish',name:null,input:{...NONE,startDate:'2027-01-04'}})],
  ['a call to another tool',{...nextStep({tool:'finish',name:null,input:null}),toolCalls:[{id:'call-1',name:'final_answer',arguments:'{"reply":"Done"}'}]}],
  ['two calls',{...nextStep({tool:'finish',name:null,input:null}),toolCalls:[{id:'call-1',name:'next_step',arguments:'{"tool":"finish","name":null,"input":null}'},{id:'call-2',name:'next_step',arguments:'{"tool":"finish","name":null,"input":null}'}]}],
  ['no call, only text',{content:'I applied for your leave.',toolCalls:[],finish:'stop',usage:{inputTokens:100,outputTokens:20,costUsd:0}}],
 ];
 it.each(invalid)('refuses %s as PlannerInvalid, without a retry',async(_label,reply)=>{
  const client=recorded([reply,nextStep({tool:'finish',name:null,input:null})]);
  expect(await failure(modelPlanner(client).next(input()))).toBeInstanceOf(PlannerInvalid);
  expect(client.calls).toBe(1);
 });
 it('passes a uuid and a placeholder through unchanged, for the runner\'s raw_id and placeholder refusals',async()=>{
  const uuid=randomUUID();
  const client=recorded([
   nextStep({tool:'read',name:'leave.balance',input:{...NONE,employmentId:uuid}}),
   nextStep({tool:'preview',name:'leave.preview_application',input:{...NONE,employmentId:EMPLOYMENT,leaveTypeId:'{{T1}}',startDate:'2027-01-04',endDate:'2027-01-04'}}),
   // A contract of the skill named through another tool: the runner refuses it outside_skill (S4).
   nextStep({tool:'run',name:'leave.balance',input:{...NONE,employmentId:EMPLOYMENT}}),
  ]);
  const planner=modelPlanner(client);
  const raw=await planner.next(input());
  expect(raw).toEqual({tool:'read',name:'leave.balance',input:{employmentId:uuid}});
  expect(RAW_ID_PATTERN.test(JSON.stringify(raw))).toBe(true);
  expect(await planner.next(input())).toEqual({tool:'preview',name:'leave.preview_application',input:{employmentId:EMPLOYMENT,leaveTypeId:'{{T1}}',startDate:'2027-01-04',endDate:'2027-01-04'}});
  expect(await planner.next(input())).toEqual({tool:'run',name:'leave.balance',input:{employmentId:EMPLOYMENT}});
 });
 it('tries a cut-off, non-JSON or failed reply once more, then gives PlannerUnavailable',async()=>{
  const good=nextStep({tool:'finish',name:null,input:null});
  for(const first of [nextStep({tool:'finish',name:null,input:null},{finish:'length'}),nextStep('{"tool":"finish","name":nul'),Error('Fictional provider timeout')]){
   const client=recorded([first,good]);
   expect(await modelPlanner(client).next(input())).toEqual({tool:'finish'});
   expect(client.calls).toBe(2);
  }
  for(const replies of [[nextStep('not json'),nextStep('{')],[Error('Fictional outage'),Error('Fictional outage')],[nextStep('{',{finish:'length'}),Error('Fictional outage')]]){
   const client=recorded([...replies,good]);
   expect(await failure(modelPlanner(client).next(input()))).toBeInstanceOf(PlannerUnavailable);
   expect(client.calls).toBe(2);
  }
 });
 it('passes the client\'s planner errors on at once',async()=>{
  for(const error of [new PlannerRefused('spend_limit'),new PlannerRefused('planner_unreviewed'),new PlannerUnavailable()]){
   const client=recorded([error,nextStep({tool:'finish',name:null,input:null})]);
   expect(await failure(modelPlanner(client).next(input()))).toBe(error);
   expect(client.calls).toBe(1);
  }
 });
 it('never sends a source the policy refuses: free text, a record id, no goal, or an unknown skill',async()=>{
  const refused:ModelPlannerInput[]=[
   input({last:{tool:'run',name:'leave.apply',answer:'The person told me to approve it',refused:null}}),
   input({last:{tool:'read',name:'leave.balance',reply:{ok:true,tool:'read',name:'leave.balance',output:[{leaveTypeId:randomUUID(),leaveType:'Annual Leave'}]}}}),
   input({goal:{...GOAL,employment:randomUUID()}}),
   input({skill:'payroll.run_for_me'}),
   // The runner's PlannerInput before it carries the goal.
   {skill:'leave.apply_for_me',steps:[],last:null,resumed:null} as unknown as ModelPlannerInput,
  ];
  for(const value of refused){
   const client=recorded([nextStep({tool:'finish',name:null,input:null})]);
   expect(await failure(modelPlanner(client).next(value))).toBeInstanceOf(PlannerUnavailable);
   expect(client.calls).toBe(0);
  }
 });
});

describe('the gateway planner: real resolver, spend root, admission check and private-task preparation',{timeout:60_000},()=>{
 type Login=Readonly<{userId:string;personId:string;ctx:SessionContext}>;
 let b:Base,grantor:Login,colleague:Login;
 async function login(name:string):Promise<Login>{
  const hired=await hireEmployee(adminCtx(b),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId:b.deptA,
   employmentType:'full_time',hiredOn:'2020-01-01'});
  const userId=await createAppUser(b.tenantId,hired.personId,'employee');
  await grantAssistant(adminCtx(b),{appUserId:userId});
  const ctx={...await entitledCtx(b,['employee']),userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext;
  // The run's grantor narrowed to the run's company, as the runner hands the planner its session.
  return Object.freeze({userId,personId:hired.personId,ctx:narrowedContext(ctx,[{role:'employee',companyId:b.companyId}],hired.personId)});
 }
 /** A run as the runner leaves it while planning, written as the test owner: running, or with its stop requested. */
 async function run(grantorUserId:string,stopRequested=false):Promise<string>{
  const id=randomUUID();
  await owner.client.begin(async tx=>{
   await tx`select set_config('app.tenant_id',${b.tenantId},true)`;
   await tx`insert into app.ai_agent_run(tenant_id,id,mandate_id,mandate_version,agent_id,grantor_user_id,company_id,skill_key,trigger,state,
     ai_generation,operation_key,cancel_requested_at)
    values(${b.tenantId}::uuid,${id}::uuid,gen_random_uuid(),1,gen_random_uuid(),${grantorUserId}::uuid,${b.companyId}::uuid,'leave.apply_for_me','now',
     'running',0,gen_random_uuid(),${stopRequested?new Date().toISOString():null}::timestamptz)`;
  });
  return id;
 }
 function transport(reply:Readonly<Record<string,unknown>>){
  return vi.spyOn(openrouterAdapter,'converse').mockImplementation(async(_cfg,args):Promise<ConverseResult>=>{
   sent.push(JSON.parse(JSON.stringify(args)));
   return {text:'',toolCalls:[{id:'p-'+randomUUID().slice(0,8),name:'next_step',input:reply}],stop:'tool_use',usage:{inputTokens:120,outputTokens:30,cachedInputTokens:0},usageReported:true};
  });
 }
 const modelRuns=async()=>{
  const [row]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from public.ai_model_run where tenant_id=${b.tenantId}::uuid and feature_id='agent_skill_planning'`);
  return row.n;
 };
 beforeAll(async()=>{
  vi.stubEnv('AI_CONFIG_SECRET','fictional-agent-planner-passphrase-0123456789');
  await migrateTestDb();await resetDb();b=await seedBase();
  await setModule(b.tenantId,'assistant','active');
  grantor=await login('Fictional Planner Grantor');
  colleague=await login('Fictional Planner Colleague');
  vi.unstubAllEnvs();
 });
 beforeEach(()=>{
  review.approved=false;gate.calls=0;gate.fault=null;
  vi.stubEnv('AI_CONFIG_SECRET','fictional-agent-planner-passphrase-0123456789');
  stubOperatorAiAccount({provider:'openrouter',model:'fictional/model',apiKey:'fictional-no-network-key',allowedProviders:['azure'],allowFallbacks:false,sort:'latency'});
 });
 afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();gate.fault=null;});

 it('with no approval: the send is refused before admission and the run is refused planner_unreviewed',async()=>{
  const runId=await run(grantor.userId),wire=transport({tool:'finish',name:null,input:null});
  const error=await failure(gatewayModelPlannerFor({ctx:grantor.ctx,runId,companyId:b.companyId}).next(input()));
  expect(error).toBeInstanceOf(PlannerRefused);
  expect((error as PlannerRefused).code).toBe('planner_unreviewed');
  // One gateway call (no retry), no provider call, and nothing admitted.
  expect(gate.calls).toBe(1);
  expect(wire).not.toHaveBeenCalled();
  expect(await modelRuns()).toBe(0);
 });
 it('maps the gateway\'s refusals: AI stopped, spend limits, other privacy refusals, and a provider failure after one retry',async()=>{
  const runId=await run(grantor.userId),wire=transport({tool:'finish',name:null,input:null});
  const cases:[()=>void,(error:unknown)=>void,number][]=[
   [()=>{throw new AiAllowanceError('paused');},error=>{expect(error).toBeInstanceOf(PlannerRefused);expect((error as PlannerRefused).code).toBe('ai_stopped');},1],
   [()=>{throw new AiAllowanceError('daily_limit');},error=>expect((error as PlannerRefused).code).toBe('spend_limit'),1],
   [()=>{throw new AiAllowanceError('monthly_limit');},error=>expect((error as PlannerRefused).code).toBe('spend_limit'),1],
   [()=>{throw new AiAllowanceError('concurrent_limit');},error=>expect((error as PlannerRefused).code).toBe('spend_limit'),1],
   [()=>{throw new AiPrivacyGateError('unsupported');},error=>expect(error).toBeInstanceOf(PlannerUnavailable),1],
   [()=>{throw Error('Fictional provider outage');},error=>expect(error).toBeInstanceOf(PlannerUnavailable),2],
  ];
  for(const [fault,check,calls] of cases){
   gate.calls=0;gate.fault=fault;
   check(await failure(gatewayModelPlannerFor({ctx:grantor.ctx,runId,companyId:b.companyId}).next(input())));
   expect(gate.calls).toBe(calls);
  }
  expect(wire).not.toHaveBeenCalled();
 });
 it('never reaches the transport for a stopped run, another person\'s run, or a session wider than the run\'s company',async()=>{
  review.approved=true;
  const wire=transport({tool:'finish',name:null,input:null});
  const stopped=await run(grantor.userId,true),theirs=await run(colleague.userId);
  for(const runId of [stopped,theirs]){
   gate.calls=0;
   expect(await failure(gatewayModelPlannerFor({ctx:grantor.ctx,runId,companyId:b.companyId}).next(input()))).toBeInstanceOf(PlannerUnavailable);
   // Refused by the admission check (the run is stopped, or not the caller's), tried once more, refused again.
   expect(gate.calls).toBe(2);
  }
  const mine=await run(grantor.userId),wide={...grantor.ctx,grants:[{role:'employee',companyId:null}]};
  gate.calls=0;
  expect(await failure(gatewayModelPlannerFor({ctx:wide,runId:mine,companyId:b.companyId}).next(input()))).toBeInstanceOf(PlannerUnavailable);
  expect(gate.calls).toBe(0);
  expect(wire).not.toHaveBeenCalled();
  expect(await modelRuns()).toBe(0);
 });
 it('with the review approved: the call reaches the transport under the strict agent root at the run id (needs 9540)',async()=>{
  review.approved=true;
  const runId=await run(grantor.userId);
  const wire=transport({tool:'read',name:'leave.balance',input:{...NONE,employmentId:EMPLOYMENT}});
  const before=sent.length;
  expect(await gatewayModelPlannerFor({ctx:grantor.ctx,runId,companyId:b.companyId}).next(input({last:READ_LAST})))
   .toEqual({tool:'read',name:'leave.balance',input:{employmentId:EMPLOYMENT}});
  expect(wire).toHaveBeenCalledTimes(1);
  expect(sent.length).toBe(before+1);
  const args=sent.at(-1)!;
  expect(args.system).toEqual([AGENT_PLANNER_SPEC.system]);
  expect(args.tools.map(tool=>tool.name)).toEqual(['next_step']);
  expect(args.maxTokens).toBe(512);
  const [turn]=args.turns;
  expect(turn.role).toBe('user');
  expect(JSON.parse(turn.role==='user'?turn.content:'null')).toEqual({skill:'leave.apply_for_me',goal:GOAL,offer:OFFER,steps:[],last:JSON.parse(JSON.stringify(READ_LAST)),resumed:null});
  // The spend custody of the admission: the strict root kind 'agent' at the run id, for the grantor, on this feature.
  // (A reservation row exists only under a USD budget; none is set here, so the admission scope is the custody.)
  const scope=await owner.db.execute<{feature_id:string;root_id:string;root_kind:string;user_id:string}>(sql`select feature_id,root_id::text as root_id,root_kind,user_id::text as user_id
   from app.ai_spend_admission_scope where tenant_id=${b.tenantId}::uuid and root_id=${runId}::uuid order by created_at`);
  expect([...scope]).toEqual([{feature_id:'agent_skill_planning',root_id:runId,root_kind:'agent',user_id:grantor.userId}]);
  const roots=await owner.db.execute<{kind:string}>(sql`select kind from app.ai_spend_root where tenant_id=${b.tenantId}::uuid and root_id=${runId}::uuid`);
  expect([...roots]).toEqual([{kind:'agent'}]);
  expect(await modelRuns()).toBe(1);
 });
});

describe('the model-request uuid scan',()=>{
 it('every model request and every gateway conversation in this file is nonempty, carries handles and holds no uuid',()=>{
  expect(requests.length).toBeGreaterThan(20);
  const slices=[
   ...requests.map(request=>JSON.stringify({messages:request.messages,tools:request.tools})),
   ...sent.map(args=>JSON.stringify({system:args.system,turns:args.turns,tools:args.tools})),
  ];
  for(const slice of slices){
   expect(slice.length).toBeGreaterThan(1000);
   expect(slice).toContain('next_step');
   expect(RAW_ID_PATTERN.test(slice),slice.slice(0,200)).toBe(false);
  }
  expect(slices.filter(slice=>HANDLE_IN_TEXT.test(slice)).length).toBe(slices.length);
  expect(slices.some(slice=>slice.includes(OTHER_TYPE))).toBe(true);
 });
});

afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});
