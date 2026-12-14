/** AI-native S5 (spec v34) — a streamed turn through the real turn runner, with a scripted model that streams its
 * answer's arguments in small fragments and fictional tools (no database, no provider):
 *  - the reply field of the final answer reaches the surface as it passes the release rule, and the text shown is the
 *    reply the person gets, exactly; progress lines are spec keys only, and a refused call shows none;
 *  - S6a: a name the person typed travels as its placeholder and reaches the surface restored, never as `{{`;
 *  - S6b: on a strict turn every name a tool returns travels as a placeholder and reaches the surface restored, the
 *    notice is a flag (`privacyNotice`) and never text in what streams; a failed privacy read flags `unavailable`;
 *  - a reply check that fails after text was shown withdraws it (`retract`), and the retry streams under the same rule;
 *  - an identifier never streams, in any chunking;
 *  - the surface ends the turn (the person left, or a stop): the call in flight finishes and nothing further runs;
 *  - a client that cannot stream gives the same events, the reply released whole at the end of its call;
 *  - the trace's timing is numbers and names only, and fits the outcome record's bounds.
 * Fictional data only. */
import {describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import {HARNESS_SPEC} from '../core/harness/spec';
import {HARNESS_TEST_ONLY,runTurn,type TurnOptions,type TurnStreamEvent} from '../core/harness/runner';
import type {TurnHalt} from '../core/harness/trace';
import {InMemoryTaskMemoryStore} from '../core/harness/memory';
import type {ModelClient,ModelRequest,ModelStreamEvent} from '../core/harness/model-client';
import type {ToolProvider,ToolRun} from '../core/harness/tools';
import type {TurnDisclosure} from '../core/harness/disclosure';
import {storedTrace} from '../core/harness/trace-persistence';
import {OutcomeTrace} from '../core/outcome-record/record';
import {FICTIONAL,fakeTools} from './harness-ratchet/fake-tools';
import {scriptedModel,type ScriptStep} from './harness-ratchet/scripted-model';
import {strictDisclosure} from './helpers/turn-disclosure';

const employee:SessionContext={tenantId:'00000000-0000-4000-8000-0000000000aa',userId:'00000000-0000-4000-8000-0000000000bb',personId:'00000000-0000-4000-8000-0000000000cc',
 roles:['employee'],grants:[{role:'employee',companyId:null}]};
const SCOPE={companyId:'00000000-0000-4000-8000-0000000000dd',locale:'en'};
type Outputs=Partial<Record<string,(input:Record<string,unknown>)=>ToolRun>>;
type Logged=TurnStreamEvent|{kind:'call_returned'};

/** The scripted model, streaming each tool call's arguments `size` characters at a time, the name on its first
 * fragment, before the call returns; `call_returned` marks the return in the log. */
function streamingModel(script:readonly ScriptStep[],log:Logged[],size=1):ModelClient&{requests:ModelRequest[]}{
 const model=scriptedModel(script);
 return{modelId:model.modelId,requests:model.requests,complete:request=>model.complete(request),
  async stream(request,onEvent:(event:ModelStreamEvent)=>void){
   const response=await model.complete(request);
   onEvent({kind:'response'});
   if(response.content)onEvent({kind:'content'});
   response.toolCalls.forEach((call,index)=>{
    for(let at=0;at<call.arguments.length;at+=size)onEvent({kind:'tool_arguments',index,name:at===0?call.name:null,fragment:call.arguments.slice(at,at+size)});
   });
   log.push({kind:'call_returned'});
   return response;
  }};
}
async function turn(question:string,script:readonly ScriptStep[],extra:{outputs?:Outputs;disclosure?:TurnDisclosure;provider?:ToolProvider;size?:number;
 halted?:(log:readonly Logged[])=>TurnHalt|null;streams?:boolean;options?:Partial<TurnOptions>}={}){
 const log:Logged[]=[],fake=fakeTools({outputs:extra.outputs,...(extra.disclosure?{disclosure:extra.disclosure}:{})});
 const streaming=streamingModel(script,log,extra.size??1);
 const model:ModelClient&{requests:ModelRequest[]}=extra.streams===false?{modelId:streaming.modelId,requests:streaming.requests,complete:streaming.complete}:streaming;
 const result=await runTurn({enabled:HARNESS_TEST_ONLY,ctx:employee,conversationId:'conversation-s5',question,scope:SCOPE,model,memory:new InMemoryTaskMemoryStore(),
  tools:extra.provider??fake.provider,clock:()=>new Date('2026-11-02T04:00:00Z'),
  stream:{origin:Date.now(),emit:event=>{log.push(event);},halted:()=>extra.halted?.(log)??null},...extra.options});
 const texts=log.filter((event):event is Extract<TurnStreamEvent,{kind:'text'}>=>event.kind==='text').map(event=>event.text);
 return{result,model,log,shown:texts.join(''),texts,dispatched:fake.dispatched};
}
const kinds=(log:readonly Logged[])=>log.map(event=>event.kind==='progress'?'progress:'+event.key:event.kind);
/** The text shown in the last attempt: everything after the last retract. */
const lastShown=(log:readonly Logged[])=>{const at=log.map(event=>event.kind).lastIndexOf('retract');
 return log.slice(at+1).flatMap(event=>event.kind==='text'?[event.text]:[]).join('');};
const placeholderIn=(request:ModelRequest)=>/\{\{T\d+\}\}/.exec(JSON.stringify(request.messages.filter(message=>message.role==='user')))?.[0];
function lastToolResult(request:ModelRequest):Record<string,unknown>{
 const tool=[...request.messages].reverse().find(message=>message.role==='tool');if(!tool)throw Error('No tool result sent.');
 return JSON.parse((tool.content as string).split('\n').slice(1,-1).join('\n'));
}
const away=(people:readonly Readonly<{name:string;leaveType:string;employmentId:string}>[]):ToolRun=>({ok:true,namesInScope:new Set(people.map(person=>person.employmentId)),
 content:{ok:true,from:'2026-11-02',to:'2026-11-08',people:people.map(person=>({personName:person.name,employeeCode:'FX-0007',employmentIds:[person.employmentId],
  absences:[{leaveType:person.leaveType,status:'approved',startDate:'2026-11-05',endDate:'2026-11-05',days:1}]}))}});
const balances=(available:number):ToolRun=>({ok:true,content:{ok:true,employments:[{employmentId:FICTIONAL.ownEmployment,company:FICTIONAL.company,
 balances:[{leaveTypeId:FICTIONAL.leaveType,leaveType:'Annual Leave',accrued:available,taken:0,pending:0,available,sharedPoolName:null,balance:available,notShown:[]}]}]}});

describe('a streamed turn',()=>{
 it('shows the final answer\'s words as they pass the rule, while the call is still arriving, and ends with exactly the reply',async()=>{
  const reply='Your leave balances are listed on your Leave page. Open it to apply for more time off. Your manager decides each request.';
  const {result,log,shown,texts}=await turn('How much leave do I have?',[{calls:[{name:'my_leave_balances'}]},{final:{reply,mode:'answer'}}]);
  expect(result.reply).toBe(reply);expect(shown).toBe(reply);
  // Several pieces, the first written before the final call returned: the person reads words while the model writes.
  expect(texts.length).toBeGreaterThan(1);
  const firstText=log.findIndex(event=>event.kind==='text'),returned=log.map(event=>event.kind).lastIndexOf('call_returned');
  expect(firstText).toBeGreaterThan(-1);expect(firstText).toBeLessThan(returned);
  // Progress lines are spec keys: the read ran, then the answer was written. Nothing else of the turn left.
  expect(kinds(log).filter(kind=>kind.startsWith('progress:'))).toEqual(['progress:'+HARNESS_SPEC.stream.progress.tools.read,'progress:'+HARNESS_SPEC.stream.progress.final]);
  expect(kinds(log)).not.toContain('retract');
  expect(JSON.stringify(log)).not.toMatch(/my_leave_balances|13\.25|\{\{/);
 });
 it('shows no progress line for a call the turn refused, and releases nothing a tool or the model\'s content wrote',async()=>{
  const {log,shown,result}=await turn('How much leave do I have?',[{calls:[{name:'not_a_tool'}],content:'Fictional content the person never sees.'},
   {final:{reply:'Your balances are on the Leave page.',mode:'answer'}}]);
  expect(result.trace.calls.map(call=>call.status)).toEqual(['not_offered']);
  expect(kinds(log).filter(kind=>kind.startsWith('progress:'))).toEqual(['progress:'+HARNESS_SPEC.stream.progress.final]);
  expect(shown).toBe('Your balances are on the Leave page.');expect(shown).not.toContain('Fictional content');
 });
 it('S6a: streams a name the person typed restored for them, never its placeholder, one character at a time',async()=>{
  const {result,model,shown,texts}=await turn('Is Tan Mei Ling on leave next week?',[request=>{
   const placeholder=placeholderIn(request);if(!placeholder)throw Error('The typed name was sent.');
   return{final:{reply:`I cannot see whether ${placeholder} is on leave. Ask ${placeholder} or your manager directly.`,mode:'answer'}};}]);
  expect(JSON.stringify(model.requests.map(request=>request.messages))).not.toContain('Tan Mei Ling');
  expect(result.reply).toBe('I cannot see whether Tan Mei Ling is on leave. Ask Tan Mei Ling or your manager directly.');
  expect(shown).toBe(result.reply);
  for(const text of texts)expect(text).not.toMatch(/\{\{|\}\}|T\d/);
  expect(result.trace.screening.names.question).toBe(1);
 });
 it('S6b: on a strict turn streams the names a tool returned restored, and flags the notice outside the streamed text',async()=>{
  const people=[{name:'Fictional Colleague Mei',leaveType:'Annual Leave',employmentId:FICTIONAL.otherEmployment},{name:'Fictional Colleague Raj',leaveType:'Annual Leave',employmentId:FICTIONAL.ownEmployment}];
  const {result,model,shown,texts,log}=await turn('Who is away this week?',[{calls:[{name:'who_is_away',args:{from:'2026-11-02',to:'2026-11-08'}}]},request=>{
   const rows=lastToolResult(request).people as {personName:string;absences:{leaveType:string}[]}[];
   return{final:{reply:`${rows.map(row=>row.personName).join(' and ')} are on ${rows[0].absences[0].leaveType} this week. Plan cover with your manager.`,mode:'answer'}};}],
   {outputs:{who_is_away:()=>away(people)},disclosure:strictDisclosure('Annual Leave')});
  expect(JSON.stringify(model.requests.map(request=>request.messages))).not.toMatch(/Fictional Colleague|Annual Leave/);
  expect(result.reply).toBe('Fictional Colleague Mei and Fictional Colleague Raj are on Annual Leave this week. Plan cover with your manager.');
  expect(shown).toBe(result.reply);
  for(const text of texts)expect(text).not.toMatch(/\{\{|\}\}/);
  expect(result.privacyNotice).toBe('strict');expect(result.trace.privacy.notice).toBe('strict');
  // The notice is a flag the surface renders from its messages; nothing of it streams.
  expect(JSON.stringify(log)).not.toMatch(/strict|privacy|no names/i);
 });
 it('S6b: a failed privacy read streams under the closed policy and flags the unavailable notice',async()=>{
  const base=fakeTools({outputs:{my_leave_balances:()=>balances(13.25)}}).provider;
  const provider:ToolProvider=async(ctx,scope,actions)=>({...await base(ctx,scope,actions),disclosure:undefined as unknown as TurnDisclosure});
  const {result,model,shown}=await turn('How much leave do I have?',[{calls:[{name:'my_leave_balances'}]},request=>{
   const rows=(lastToolResult(request).employments as {balances:{leaveType:string}[]}[])[0].balances;
   return{final:{reply:`Your ${rows[0].leaveType} balance is shown on your Leave page.`,mode:'answer'}};}],{provider});
  expect(JSON.stringify(model.requests.map(request=>request.messages))).not.toContain('Annual Leave');
  expect(result.reply).toBe('Your Annual Leave balance is shown on your Leave page.');expect(shown).toBe(result.reply);
  expect(result.privacyNotice).toBe('unavailable');
 });
});

describe('withdrawing shown text',()=>{
 it('retracts what was shown when the whole reply fails a check, and the retry streams under the same rule',async()=>{
  const {result,log,shown}=await turn('Can you apply leave for me?',[
   {final:{reply:'Your leave balances are listed on your Leave page. I have submitted your leave request for you.',mode:'answer'}},
   {final:{reply:'Your leave balances are listed on your Leave page. Open Leave and choose Apply to send a request.',mode:'answer'}}]);
  const sequence=kinds(log).filter(kind=>kind!=='call_returned');
  const retract=sequence.indexOf('retract');
  expect(retract).toBeGreaterThan(sequence.indexOf('text'));
  expect(log.find(event=>event.kind==='retract')).toEqual({kind:'retract',attempt:1});
  // The overclaiming sentence itself was never shown.
  expect(shown).not.toContain('submitted');
  expect(lastShown(log)).toBe(result.reply);expect(result.reply).toBe('Your leave balances are listed on your Leave page. Open Leave and choose Apply to send a request.');
  expect(result.trace.retries).toEqual([{step:1,reason:'overclaim'}]);
  expect(result.trace.budgets.timing.retractions).toEqual([{attempt:1,reason:'overclaim'}]);
 });
 it('never streams an identifier, in any chunking, and the retry shows only its own reply',async()=>{
  for(const size of [1,2,3,5,8,13,1000]){
   const {result,log}=await turn('What is my IC number?',[
    {final:{reply:'Your details are on your profile. Your IC number is 900101-14-5678 as recorded.',mode:'answer'}},
    {final:{reply:'Your details are on your profile page.',mode:'answer'}}],{size});
   expect(JSON.stringify(log),String(size)).not.toMatch(/900101|5678/);
   expect(result.reply).toBe('Your details are on your profile page.');expect(lastShown(log)).toBe(result.reply);
  }
 });
 it('streams nothing of an answer the turn replaces with its fixed fallback, and the card carries the fallback',async()=>{
  const overclaim={final:{reply:'Your leave is on the Leave page. I have approved it for you.',mode:'answer'}};
  const {result,log}=await turn('Approve my leave',[overclaim,overclaim]);
  expect(result.reply).toBe(HARNESS_SPEC.replyChecks.fallbackReply);expect(result.trace.outcome.fallback).toBe(true);
  expect(lastShown(log)).toBe('');
  expect(result.trace.budgets.timing.retractions.map(row=>row.reason)).toEqual(['overclaim','overclaim']);
 });
});

describe('the surface ending the turn',()=>{
 it('lets the call in flight finish and runs no further model step or tool once the person has left',async()=>{
  const {result,model,dispatched}=await turn('How much leave do I have?',[{calls:[{name:'my_leave_balances'}]},{final:{reply:'Not reached.',mode:'answer'}}],
   {halted:log=>log.some(event=>event.kind==='call_returned')?'disconnected':null});
  expect(model.requests).toHaveLength(1);expect(dispatched).toEqual([]);
  expect(result.trace.budgets.steps).toBe(1);expect(result.trace.outcome.fallback).toBe(true);
  expect(result.trace.budgets.timing).toMatchObject({streamed:true,disconnected:true,stopped:false});
 });
 it('leaves task memory as it was when the person leaves, even during the last call, as the chat is not stored either',async()=>{
  const question='How much leave do I have?',reply='Your leave balances are listed on your Leave page.';
  const script=():ScriptStep[]=>[{calls:[{name:'my_leave_balances'}]},{final:{reply,mode:'answer'}}];
  const stored=(memory:InMemoryTaskMemoryStore)=>memory.load(employee.tenantId,employee.userId!,'conversation-s5');
  // Gone once the last call has returned: no check runs after it but the one before task memory is saved.
  const left=new InMemoryTaskMemoryStore();
  const gone=await turn(question,script(),{outputs:{my_leave_balances:()=>balances(12)},options:{memory:left},
   halted:log=>log.filter(event=>event.kind==='call_returned').length>=2?'disconnected':null});
  expect(gone.result.reply).toBe(reply);expect(gone.result.trace.budgets.timing.disconnected).toBe(true);
  expect(await stored(left)).toMatchObject({goal:null,pendingQuestion:null,completedReads:[],openProposals:[],turns:0});
  expect(gone.result.memory.turns).toBe(0);
  // The same turn with the person still there advances it.
  const stayed=new InMemoryTaskMemoryStore();
  const kept=await turn(question,script(),{outputs:{my_leave_balances:()=>balances(12)},options:{memory:stayed}});
  expect(kept.result.trace.budgets.timing.disconnected).toBe(false);
  expect(await stored(stayed)).toMatchObject({turns:1,completedReads:[{tool:'my_leave_balances',turn:1}]});
 });
 it('records a stop the same way, as stopped',async()=>{
  const {result,model}=await turn('How much leave do I have?',[{calls:[{name:'my_leave_balances'}]},{final:{reply:'Not reached.',mode:'answer'}}],
   {halted:log=>log.some(event=>event.kind==='call_returned')?'stopped':null});
  expect(model.requests).toHaveLength(1);
  expect(result.trace.budgets.timing).toMatchObject({disconnected:false,stopped:true});
 });
});

describe('a client that cannot stream',()=>{
 it('gives the surface the same events, the reply released whole at the end of its call',async()=>{
  const reply='Your leave balances are listed on your Leave page. Open it to apply.';
  const {result,log,texts}=await turn('How much leave do I have?',[{calls:[{name:'my_leave_balances'}]},{final:{reply,mode:'answer'}}],{streams:false});
  expect(texts).toEqual([reply]);expect(result.reply).toBe(reply);
  expect(kinds(log)).toEqual(['progress:'+HARNESS_SPEC.stream.progress.tools.read,'progress:'+HARNESS_SPEC.stream.progress.final,'text']);
 });
 it('leaves a turn with no surface exactly as before: no events, the same reply, timing still traced',async()=>{
  const model=scriptedModel([{calls:[{name:'my_leave_balances'}]},{final:{reply:'Your balances are on the Leave page.',mode:'answer'}}]);
  const result=await runTurn({enabled:HARNESS_TEST_ONLY,ctx:employee,conversationId:'conversation-s5',question:'How much leave do I have?',scope:SCOPE,model,
   memory:new InMemoryTaskMemoryStore(),tools:fakeTools().provider,clock:()=>new Date('2026-11-02T04:00:00Z')});
  expect(result.reply).toBe('Your balances are on the Leave page.');
  expect(result.trace.budgets.timing).toMatchObject({streamed:false,firstTextMs:null,replyCompleteMs:null,retractions:[],disconnected:false,stopped:false});
  expect(result.trace.budgets.timing.modelCalls).toHaveLength(2);
 });
});

describe('the trace\'s timing',()=>{
 it('holds numbers and names only, in order, and fits the outcome record',async()=>{
  const {result}=await turn('How much leave do I have?',[{calls:[{name:'my_leave_balances'}]},{final:{reply:'Your leave balances are listed on your Leave page. Open it to apply.',mode:'answer'}}]);
  const timing=result.trace.budgets.timing;
  expect(timing.modelCalls.map(call=>call.step)).toEqual([1,2]);
  for(const call of timing.modelCalls){
   expect(call.responseMs).not.toBeNull();expect(call.firstTokenMs).not.toBeNull();
   expect(call.startMs).toBeLessThanOrEqual(call.responseMs!);expect(call.responseMs!).toBeLessThanOrEqual(call.firstTokenMs!);
   expect(call.firstTokenMs!).toBeLessThanOrEqual(call.lastTokenMs!);expect(call.lastTokenMs!).toBeLessThanOrEqual(call.endMs);
  }
  expect(timing.tools).toEqual([{step:1,tool:'my_leave_balances',ms:expect.any(Number)}]);
  expect(timing.firstTextMs).not.toBeNull();expect(timing.firstTextMs!).toBeLessThanOrEqual(timing.replyCompleteMs!);
  // The wiring fills these in from the route.
  expect(timing.firstEventMs).toBeNull();expect(timing.doneMs).toBeNull();
  const stored=storedTrace(result.trace);
  expect(OutcomeTrace.safeParse(stored).success).toBe(true);
  expect(JSON.stringify(stored.budgets)).not.toMatch(/Leave page|Annual/);
 });
});
