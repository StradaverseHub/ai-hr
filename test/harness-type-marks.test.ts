/** AI-native S6b part B (spec v33; ADR-0169 addendum of 14 December 2026) — each type's sensitive mark and the
 * per-company strict setting in the harness's disclosure step, through the real turn runner with a scripted model and
 * fictional tools (no database, no provider):
 *  - a leave type marked sensitive never reaches the model, in any field the semantic model screens as a type name: it
 *    leaves as one placeholder per name for the whole turn, so the model can still count and group, and the person
 *    reads the name again;
 *  - a type whose mark is cleared is sent as before;
 *  - a strict turn sends no name at all (an administrator's in-scope names and released type names included), tells
 *    the model so, and returns the privacy notice the surface shows (`privacyNotice`, never text in the reply); a turn
 *    that made no model call returns none;
 *  - a missing or malformed policy is the closed one (strict, no type name), with the 'unavailable' notice;
 *  - the context tools company_setup and setup_readiness screen their type names (CONTEXT_TYPE_NAME_PATHS);
 *  - a type name's placeholder handed back in a tool call's arguments reaches the tool's owner as the name only in an
 *    input the tool declares as a type name (S6b follow-up): explain_why's leave_entitlement and claim_limit topics and
 *    suggest_action's leaveType, claimType and claimItem. A handbook topic, a guidance query or any other detail keeps
 *    the placeholder, so no owner selects its answer by a name the model may not read, strict turn or not;
 *  - no word list is consulted on this path.
 * The database read is test/harness-turn-disclosure-db.test.ts; the notice on screen is
 * test/ai-centre-strict-notice.dom.test.tsx. Fictional data only. */
import {readFileSync} from 'node:fs';
import {afterEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import * as disclosureModule from '../core/harness/disclosure';
import {DisclosureLedger,discloseToolOutput,releasedTypeNamesFrom,TURN_DISCLOSURE_CLOSED,turnDisclosureOf,typeNameKey,type TurnDisclosure} from '../core/harness/disclosure';
import {HARNESS_SPEC} from '../core/harness/spec';
import {HARNESS_TEST_ONLY,routeReply,runTurn,type TurnOptions} from '../core/harness/runner';
import {InMemoryTaskMemoryStore} from '../core/harness/memory';
import type {ModelRequest} from '../core/harness/model-client';
import {SUGGEST_TYPE_NAME_DETAILS,topicBindings,typeNameInputsOf,type ToolBinding,type ToolProvider,type ToolRun} from '../core/harness/tools';
import {TERAS_READS,terasToolSpecs} from '../core/semantic-model/generate';
import type {TerasCapability} from '../core/explainers/capabilities';
import {CONTEXT_TYPE_NAME_PATHS} from '../core/semantic-model/entities-setup';
import {storedTrace} from '../core/harness/trace-persistence';
import {OutcomeTrace} from '../core/outcome-record/record';
import {FICTIONAL,fakeTools} from './harness-ratchet/fake-tools';
import {scriptedModel,type ScriptStep} from './harness-ratchet/scripted-model';
import {openDisclosure,strictDisclosure} from './helpers/turn-disclosure';

const employee:SessionContext={tenantId:'00000000-0000-4000-8000-0000000000aa',userId:'00000000-0000-4000-8000-0000000000bb',personId:'00000000-0000-4000-8000-0000000000cc',
 roles:['employee'],grants:[{role:'employee',companyId:null}]};
const SCOPE={companyId:'00000000-0000-4000-8000-0000000000dd',locale:'en'};
type Outputs=Partial<Record<string,(input:Record<string,unknown>)=>ToolRun>>;

async function turn(question:string,script:readonly ScriptStep[],extra:{outputs?:Outputs;disclosure?:TurnDisclosure;provider?:ToolProvider;options?:Partial<TurnOptions>}={}){
 const fake=fakeTools({outputs:extra.outputs,...(extra.disclosure?{disclosure:extra.disclosure}:{})}),model=scriptedModel(script);
 const result=await runTurn({enabled:HARNESS_TEST_ONLY,ctx:employee,conversationId:'conversation-s6b',question,scope:SCOPE,model,memory:new InMemoryTaskMemoryStore(),
  tools:extra.provider??fake.provider,clock:()=>new Date('2026-11-02T04:00:00Z'),...extra.options});
 return{result,model};
}
const sent=(model:ReturnType<typeof scriptedModel>)=>JSON.stringify(model.requests.map(request=>request.messages));
const system=(model:ReturnType<typeof scriptedModel>)=>String(model.requests[0].messages[0].content);
/** The disclosed JSON of the latest tool message the model was sent (between the fence's first and last lines). */
function lastToolResult(request:ModelRequest):Record<string,unknown>{
 const tool=[...request.messages].reverse().find(message=>message.role==='tool');if(!tool)throw Error('No tool result sent.');
 return JSON.parse((tool.content as string).split('\n').slice(1,-1).join('\n'));
}
const balanceRow=(leaveType:string,available:number)=>({leaveTypeId:FICTIONAL.leaveType,leaveType,accrued:available,taken:0,pending:0,available,sharedPoolName:null,balance:available,notShown:[]});
const balances=(...rows:readonly [string,number][]):ToolRun=>({ok:true,content:{ok:true,employments:[{employmentId:FICTIONAL.ownEmployment,company:FICTIONAL.company,
 balances:rows.map(([leaveType,available])=>balanceRow(leaveType,available))}]}});
const away=(people:readonly Readonly<{name:string;leaveType:string;employmentId?:string}>[],namesInScope?:ReadonlySet<string>):ToolRun=>({ok:true,...(namesInScope?{namesInScope}:{}),
 content:{ok:true,from:'2026-11-02',to:'2026-11-08',people:people.map(person=>({personName:person.name,employeeCode:'FX-0007',employmentIds:[person.employmentId??FICTIONAL.otherEmployment],
  absences:[{leaveType:person.leaveType,status:'approved',startDate:'2026-11-05',endDate:'2026-11-05',days:1}]}))}});
const PLACEHOLDER=/^\{\{T\d+\}\}$/;
afterEach(()=>{vi.restoreAllMocks();});

describe('a type marked sensitive',()=>{
 it('never reaches the model: its name leaves as a placeholder, and the person reads it again',async()=>{
  const {result,model}=await turn('How much leave do I have?',[{calls:[{name:'my_leave_balances'}]},request=>{
   const rows=(lastToolResult(request).employments as {balances:{leaveType:string}[]}[])[0].balances;
   return{final:{reply:`Your ${rows[0].leaveType} and ${rows[1].leaveType} balances are shown above.`,mode:'answer'}};}],
   {outputs:{my_leave_balances:()=>balances(['Fictional Wellbeing Leave',4],['Annual Leave',13.25])}});
  expect(sent(model)).not.toMatch(/wellbeing/i);
  const rows=(lastToolResult(model.requests[1]).employments as {balances:{leaveType:string}[]}[])[0].balances;
  expect(rows[0].leaveType).toMatch(PLACEHOLDER);expect(rows[1].leaveType).toBe('Annual Leave');
  expect(result.reply).toBe('Your Fictional Wellbeing Leave and Annual Leave balances are shown above.');
  expect(result.trace.disclosure[0].withheld).toContain('employments[0].balances[0].leaveType');
  expect(result.trace.privacy).toEqual({strict:false,failed:false,typeNames:expect.any(Number),notice:null});expect(result.privacyNotice).toBeNull();
  // The model-side transcript keeps the placeholder, never the restored name.
  expect(JSON.stringify(result.modelTurn)).not.toMatch(/wellbeing/i);
 });
 it('keeps one placeholder per name for the whole turn, across tools, letter case and spacing, so records can be counted and grouped',async()=>{
  const people=[{name:'Fictional Colleague Mei',leaveType:'Fictional Wellbeing Leave'},{name:'Fictional Colleague Raj',leaveType:'fictional  WELLBEING leave'},
   {name:'Fictional Colleague Lim',leaveType:'Fictional Rest Leave'}];
  const {model}=await turn('Who is away this week, and how much leave do I have?',[{calls:[{name:'who_is_away',args:{from:'2026-11-02',to:'2026-11-08'}},{name:'my_leave_balances'}]},
   {final:{reply:'Three colleagues are away.',mode:'answer'}}],
   {outputs:{who_is_away:()=>away(people),my_leave_balances:()=>balances(['Fictional Wellbeing Leave',4])}});
  const tools=model.requests[1].messages.filter(message=>message.role==='tool').map(message=>JSON.parse((message.content as string).split('\n').slice(1,-1).join('\n')));
  const absent=(tools[0].people as {absences:{leaveType:string}[]}[]).map(person=>person.absences[0].leaveType);
  const own=(tools[1].employments as {balances:{leaveType:string}[]}[])[0].balances[0].leaveType;
  for(const value of [...absent,own])expect(value).toMatch(PLACEHOLDER);
  expect(absent[1]).toBe(absent[0]);expect(own).toBe(absent[0]);expect(absent[2]).not.toBe(absent[0]);
  expect(new Set(absent).size).toBe(2);
  expect(sent(model)).not.toMatch(/wellbeing|rest leave/i);
 });
 it('is withheld in every field the semantic model screens as a type name, including a list of names',()=>{
  const ledger=new DisclosureLedger('me'),disclosure=openDisclosure('Annual Leave');
  const explained=discloseToolOutput('explain_leave_entitlement','entitlement_explanation',{ok:true,leaveType:'Fictional Unknown',leaveTypes:['Annual Leave','Fictional Wellbeing Leave'],
   employments:[]},ledger,{disclosure});
  const text=JSON.stringify(explained.value);
  expect(text).not.toMatch(/wellbeing|unknown/i);expect(text).toContain('"Annual Leave"');
  expect(explained.applied.withheld).toEqual(['leaveType','leaveTypes[1]']);
 });
});

describe('a type whose mark is cleared',()=>{
 it('is sent as before, and the same turn with the mark set withholds it',async()=>{
  const ask=(disclosure:TurnDisclosure)=>turn('How much leave do I have?',[{calls:[{name:'my_leave_balances'}]},{final:{reply:'Your balances are shown above.',mode:'answer'}}],
   {outputs:{my_leave_balances:()=>balances(['Fictional Wellbeing Leave',4])},disclosure});
  const cleared=await ask(openDisclosure('Fictional Wellbeing Leave'));
  const sentRows=(lastToolResult(cleared.model.requests[1]).employments as {balances:{leaveType:string}[]}[])[0].balances;
  expect(sentRows[0].leaveType).toBe('Fictional Wellbeing Leave');expect(cleared.result.reply).toBe('Your balances are shown above.');
  const marked=await ask(openDisclosure());
  expect(sent(marked.model)).not.toMatch(/wellbeing/i);
 });
});

describe('a strict turn',()=>{
 const inScope=new Set([FICTIONAL.otherEmployment]);
 const script:ScriptStep[]=[{calls:[{name:'who_is_away',args:{from:'2026-11-02',to:'2026-11-08'}}]},{final:{reply:'One colleague is away this week.',mode:'answer'}}];
 it('sends no name at all, an administered person\'s or a released type\'s, says so to the model and flags the notice',async()=>{
  const outputs={who_is_away:()=>away([{name:'Fictional Colleague Mei',leaveType:'Annual Leave'}],inScope)};
  const open=await turn('Who is away this week?',script,{outputs,disclosure:openDisclosure('Annual Leave')});
  // Not strict: the administrator's in-scope name and the released type name are sent (review M15), and no notice is flagged.
  expect(sent(open.model)).toContain('Fictional Colleague Mei');expect(sent(open.model)).toContain('Annual Leave');
  expect(open.result.reply).toBe('One colleague is away this week.');expect(open.result.privacyNotice).toBeNull();
  expect(system(open.model)).not.toContain(HARNESS_SPEC.disclosurePolicy.strictNote);
  const strict=await turn('Who is away this week?',script,{outputs,disclosure:strictDisclosure('Annual Leave')});
  expect(sent(strict.model)).not.toContain('Fictional Colleague Mei');expect(sent(strict.model)).not.toContain('Annual Leave');
  const row=(lastToolResult(strict.model.requests[1]).people as {personName:string;absences:{leaveType:string}[]}[])[0];
  expect(row.personName).toMatch(PLACEHOLDER);expect(row.absences[0].leaveType).toMatch(PLACEHOLDER);
  expect(system(strict.model)).toContain(HARNESS_SPEC.disclosurePolicy.strictNote);
  // The reply is the model's reply alone, on both sides; the notice is a flag the surface renders in the person's language.
  expect(strict.result.reply).toBe('One colleague is away this week.');expect(strict.result.privacyNotice).toBe('strict');
  expect(strict.result.personTurn[1].content).toBe('One colleague is away this week.');
  expect(strict.result.modelTurn[1].content).toBe('One colleague is away this week.');
  expect(strict.result.trace.privacy).toEqual({strict:true,failed:false,typeNames:1,notice:'strict'});
 });
 it('withholds every name field of every record, the caller\'s own included, and restores them for the person',async()=>{
  const people=[{name:'Fictional Colleague Mei',leaveType:'Annual Leave',employmentId:FICTIONAL.otherEmployment},{name:'Fictional Colleague Raj',leaveType:'Annual Leave',employmentId:FICTIONAL.ownEmployment}];
  const {result,model}=await turn('Who is away this week?',[{calls:[{name:'who_is_away',args:{from:'2026-11-02',to:'2026-11-08'}}]},request=>{
   const rows=lastToolResult(request).people as {personName:string;absences:{leaveType:string}[]}[];
   return{final:{reply:`${rows.map(row=>row.personName).join(' and ')} are on ${rows[0].absences[0].leaveType}.`,mode:'answer'}};}],
   {outputs:{who_is_away:()=>away(people,new Set([FICTIONAL.otherEmployment,FICTIONAL.ownEmployment]))},disclosure:strictDisclosure('Annual Leave')});
  expect(sent(model)).not.toMatch(/Fictional Colleague|Annual Leave/);
  expect(result.reply).toBe('Fictional Colleague Mei and Fictional Colleague Raj are on Annual Leave.');expect(result.privacyNotice).toBe('strict');
 });
 it('flags no notice on a turn that made no model call: a routed turn, or one whose time ran out first',async()=>{
  const routed=await turn('I was diagnosed with depression last month.',[{final:{reply:'Not used.'}}],{disclosure:strictDisclosure()});
  expect(routed.model.requests).toEqual([]);expect(routed.result.reply).toBe(routeReply());
  expect(routed.result.privacyNotice).toBeNull();expect(routed.result.trace.privacy.notice).toBeNull();
  // The wall-time budget is spent while the tools are prepared, so the loop stops before its first model call.
  const base=fakeTools({disclosure:strictDisclosure()}).provider,now=Date.now();
  const provider:ToolProvider=async(ctx,scope,actions)=>{const prepared=await base(ctx,scope,actions);
   vi.spyOn(Date,'now').mockReturnValue(now+HARNESS_SPEC.budgets.maxWallMs+60_000);return prepared;};
  const late=await turn('How much leave do I have?',[{final:{reply:'Not used.'}}],{provider});
  expect(late.model.requests).toEqual([]);expect(late.result.trace.budgets.exhausted).toBe('time');
  expect(late.result.reply).toBe(HARNESS_SPEC.replyChecks.budgetReply);
  expect(late.result.privacyNotice).toBeNull();expect(late.result.trace.privacy).toEqual({strict:true,failed:false,typeNames:0,notice:null});
 });
 it('tells the model the placeholder\'s shape, for people and for types',()=>{
  expect(HARNESS_SPEC.disclosurePolicy.strictNote).toContain(HARNESS_SPEC.disclosure.textPlaceholder.replace('#','1'));
  expect(HARNESS_SPEC.disclosurePolicy.strictNote).toMatch(/person's name/);expect(HARNESS_SPEC.disclosurePolicy.strictNote).toMatch(/leave, claim or pay item type/);
 });
});

describe('fail closed',()=>{
 const script:ScriptStep[]=[{calls:[{name:'my_leave_balances'}]},{final:{reply:'Your balances are shown above.',mode:'answer'}}];
 it('treats a provider without a policy, or with a malformed one, as strict with no type name released, and flags it as unavailable',async()=>{
  const base=fakeTools({outputs:{my_leave_balances:()=>balances(['Annual Leave',13.25])}}).provider;
  const malformed:readonly unknown[]=[undefined,null,{releasedTypeNames:['annual leave'],strict:false,failed:false},{releasedTypeNames:new Set(['annual leave']),strict:'no',failed:false}];
  for(const disclosure of malformed){
   const provider:ToolProvider=async(ctx,scope,actions)=>({...await base(ctx,scope,actions),disclosure:disclosure as TurnDisclosure});
   const {result,model}=await turn('How much leave do I have?',script,{provider});
   expect(sent(model),JSON.stringify(disclosure)).not.toContain('Annual Leave');
   expect(result.trace.privacy,JSON.stringify(disclosure)).toEqual({strict:true,failed:true,typeNames:0,notice:'unavailable'});
   // Never "strict is on" for a read that failed, and never text in the reply.
   expect(result.reply).toBe('Your balances are shown above.');expect(result.privacyNotice).toBe('unavailable');
  }
 });
 it('gives a disclosure with no policy the closed one',()=>{
  expect(turnDisclosureOf(undefined)).toBe(TURN_DISCLOSURE_CLOSED);expect(turnDisclosureOf({releasedTypeNames:new Set(),strict:false})).toBe(TURN_DISCLOSURE_CLOSED);
  expect(TURN_DISCLOSURE_CLOSED).toMatchObject({strict:true,failed:true});expect(TURN_DISCLOSURE_CLOSED.releasedTypeNames.size).toBe(0);
  const text=JSON.stringify(discloseToolOutput('my_leave_balances','leave_balance',balances(['Annual Leave',13.25]).content,new DisclosureLedger('me')).value);
  expect(text).not.toContain('Annual Leave');
 });
});

describe('the context tools\' type names',()=>{
 const setup={companies:[{name:'Fictional Ceria Sdn Bhd'}],leaveTypes:[{code:'FIC_OPEN',name:'Annual Leave',paid:true},{code:'FIC_HELD',name:'Fictional Wellbeing Leave',paid:true}],
  attendance:{scheduleGroups:[{name:'Fictional Office Hours',isDefault:true}]},pages:{companies:'/admin/organization',leaveTypes:'/admin/leave-config/types',scheduleGroups:'/admin/attendance/schedule'}};
 const readiness={payroll:null,records:null,modules:{leave:{types:[{name:'Annual Leave',status:'ready',findings:[],configuredDays:null},
  {name:'Fictional Wellbeing Leave',status:'warning',findings:['no_entitlement_table'],configuredDays:{min:1,max:3}}],blocked:0,warning:1,ready:1,publicHolidays:[],
  pages:{balanceHealth:'/admin/leave-config/balance-health',holidays:'/admin/holidays'}},attendance:null,onboarding:null}};
 it('are listed by the semantic model, for exactly these two tools',()=>{
  expect(CONTEXT_TYPE_NAME_PATHS).toEqual({company_setup:['leaveTypes[].code','leaveTypes[].name'],setup_readiness:['modules.leave.types[].name']});
 });
 it('send a released name, withhold a marked one (its code too) and keep the rest of the product vocabulary',()=>{
  const ledger=new DisclosureLedger('me'),disclosure=openDisclosure('Annual Leave','FIC_OPEN');
  const company=discloseToolOutput('company_setup',null,setup,ledger,{disclosure}),ready=discloseToolOutput('setup_readiness',null,readiness,ledger,{disclosure});
  const sentText=JSON.stringify([company.value,ready.value]);
  expect(sentText).not.toMatch(/wellbeing|FIC_HELD/i);
  for(const kept of ['Annual Leave','FIC_OPEN','Fictional Ceria Sdn Bhd','Fictional Office Hours','/admin/leave-config/types','no_entitlement_table'])expect(sentText).toContain(kept);
  // A context tool's paths are written as its identifier sweep writes them, from the root with a leading dot.
  expect(company.applied.withheld).toEqual(['.leaveTypes[1].code','.leaveTypes[1].name']);expect(ready.applied.withheld).toEqual(['.modules.leave.types[1].name']);
  // One placeholder per name across both tools.
  const held=(company.value as typeof setup).leaveTypes[1].name;expect(held).toMatch(PLACEHOLDER);
  expect((ready.value as typeof readiness).modules.leave.types[1].name).toBe(held);
 });
 it('withhold every type name on a strict turn, and the same paths of another context tool are not touched',()=>{
  const ledger=new DisclosureLedger('me');
  const strict=JSON.stringify(discloseToolOutput('company_setup',null,setup,ledger,{disclosure:strictDisclosure('Annual Leave','FIC_OPEN')}).value);
  expect(strict).not.toMatch(/Annual Leave|FIC_OPEN|wellbeing|FIC_HELD/i);
  const other=JSON.stringify(discloseToolOutput('product_destinations',null,setup,new DisclosureLedger('me'),{disclosure:openDisclosure()}).value);
  expect(other).toContain('Fictional Wellbeing Leave');
 });
});

describe('a type name\'s placeholder in a tool call',()=>{
 /** The real explain_why topic binding (core/harness/tools.ts topicBindings) over two recording runners, and a
  * my_policy_handbook binding as the native provider binds that read: its spec and its declared type-name inputs. */
 function recordingProvider(base:ToolProvider,received:Record<string,Record<string,unknown>[]>):ToolProvider{
  const record=(name:string,content:(input:Record<string,unknown>)=>Record<string,unknown>)=>async(_ctx:unknown,input:Record<string,unknown>)=>{
   (received[name]??=[]).push({...input});return{ok:true as const,...content(input)};};
  const capabilities=[
   {name:'explain_leave_entitlement',run:record('explain_leave_entitlement',input=>({leaveType:input.leave_type,asOf:'2026-11-02',employments:[]}))},
   {name:'explain_claim_limit',run:record('explain_claim_limit',input=>({claimType:input.claim_type,rows:[]}))}] as unknown as TerasCapability[];
  const handbookRead=TERAS_READS.find(read=>read.name==='my_policy_handbook')!;
  const handbook:ToolBinding={name:'my_policy_handbook',kind:'read',entity:handbookRead.entity,spec:terasToolSpecs().find(spec=>spec.name==='my_policy_handbook')!,identifierInputs:[],
   typeNameInputs:()=>typeNameInputsOf(handbookRead),
   async run(input){(received.my_policy_handbook??=[]).push({...input});
    return{ok:true,content:{ok:true,matchedTopic:false,policies:[]}};}};
  return async(ctx,scope,actions)=>{const prepared=await base(ctx,scope,actions);
   return{...prepared,bindings:[...prepared.bindings.map(binding=>binding.name==='product_guidance'?{...binding,async run(input:Record<string,unknown>){
    (received.product_guidance??=[]).push({...input});return{ok:true,content:[]};}}:binding),...topicBindings(ctx,capabilities,scope),handbook]};};
 }
 /** A turn whose first call returns a marked leave type, then the given calls with that type's placeholder. */
 async function handBack(calls:(placeholder:string)=>readonly Readonly<{name:string;args:Record<string,unknown>}>[],disclosure:TurnDisclosure=openDisclosure('Annual Leave')){
  const received:Record<string,Record<string,unknown>[]>={};
  const base=fakeTools({outputs:{my_leave_balances:()=>balances(['Fictional Wellbeing Leave',4])},disclosure}).provider;
  let placeholder='';
  const {result,model}=await turn('Why do I have this much leave?',[{calls:[{name:'my_leave_balances'}]},request=>{
   placeholder=(lastToolResult(request).employments as {balances:{leaveType:string}[]}[])[0].balances[0].leaveType;
   return{calls:calls(placeholder)};},{final:{reply:'Explained above.',mode:'answer'}}],{provider:recordingProvider(base,received),disclosure});
  expect(placeholder).toMatch(PLACEHOLDER);
  return{result,model,received,placeholder};
 }
 it('reaches an owner as the name in an input declared as a type name, so a follow-up read works, and the model still sees the placeholder',async()=>{
  const {result,model,received,placeholder}=await handBack(held=>[{name:'explain_why',args:{topic:'leave_entitlement',leave_type:held}}]);
  expect(received.explain_leave_entitlement).toEqual([{leave_type:'Fictional Wellbeing Leave'}]);
  // The explainer's answer names the type again: the model reads the same placeholder, never the name.
  expect(JSON.stringify(model.requests.at(-1)!.messages.at(-1))).toContain(placeholder);
  expect(result.trace.calls.map(call=>[call.tool,call.status])).toEqual([['my_leave_balances','ok'],['explain_why','ok']]);
  expect(sent(model)).not.toMatch(/wellbeing/i);
 });
 it('the same for a claim type, and in suggest_action\'s leaveType, but in no other detail',async()=>{
  const claim=await handBack(held=>[{name:'explain_why',args:{topic:'claim_limit',claim_type:held}}]);
  expect(claim.received.explain_claim_limit).toEqual([{claim_type:'Fictional Wellbeing Leave'}]);
  const received:Record<string,unknown>[]=[];
  const base=fakeTools({outputs:{my_leave_balances:()=>balances(['Fictional Wellbeing Leave',4]),
   suggest_action:input=>{received.push(structuredClone(input));return{ok:false,refusal:'not_available',content:{suggested:false,reason:'not_available'}};}},disclosure:openDisclosure('Annual Leave')}).provider;
  let held='';
  const {result}=await turn('Please apply my leave for next Monday.',[{calls:[{name:'my_leave_balances'}]},request=>{
   held=(lastToolResult(request).employments as {balances:{leaveType:string}[]}[])[0].balances[0].leaveType;
   return{calls:[{name:'suggest_action',args:{action:'leave.apply',details:{leaveType:held,reason:'about '+held}}}]};},{final:{reply:'Done.',mode:'answer'}}],
   {provider:base});
  expect(held).toMatch(PLACEHOLDER);
  expect(result.trace.calls.map(call=>call.tool)).toEqual(['my_leave_balances','suggest_action']);
  expect(received).toEqual([{action:'leave.apply',details:{leaveType:'Fictional Wellbeing Leave',reason:'about '+held}}]);
 });
 it('stays a placeholder in a handbook topic and a guidance query, on an open turn and on a strict one',async()=>{
  for(const disclosure of [openDisclosure('Annual Leave'),strictDisclosure('Annual Leave')]){
   const {result,received,placeholder}=await handBack(held=>[{name:'my_policy_handbook',args:{topic:held}},{name:'product_guidance',args:{query:held+' rules'}}],disclosure);
   expect(received.my_policy_handbook).toEqual([{topic:placeholder}]);
   expect(received.product_guidance).toEqual([{query:placeholder+' rules'}]);
   expect(JSON.stringify(received)).not.toMatch(/wellbeing/i);
   expect(result.trace.calls.map(call=>[call.tool,call.status])).toEqual([['my_leave_balances','ok'],['my_policy_handbook','ok'],['product_guidance','ok']]);
  }
 });
 it('resolves a type name\'s placeholder only at a declared path; a typed name goes back everywhere; a person\'s placeholder from a tool never',()=>{
  const ledger=new DisclosureLedger('me');
  const typeHeld=ledger.typeName('Fictional Wellbeing Leave','my_leave_balances','employments[0].balances[0].leaveType');
  const personHeld=ledger.text('Fictional Colleague Mei','who_is_away','people[0].personName');
  const typed=ledger.typedName('Fictional Aina','question');
  expect(ledger.typedText(`about ${typeHeld}`)).toBe(`about ${typeHeld}`);
  expect(ledger.typeNameText(`about ${typeHeld}`)).toBe('about Fictional Wellbeing Leave');
  expect(ledger.typedText(typed)).toBe('Fictional Aina');
  for(const text of [personHeld,'{{T99}}'])expect([ledger.typedText(text),ledger.typeNameText(text)]).toEqual([text,text]);
  const input={leave_type:typeHeld,topic:typeHeld,details:{leaveType:typeHeld,reason:`${typed} and ${typeHeld}`},list:[typeHeld]};
  expect(ledger.toolArguments(input,['leave_type','details.leaveType'])).toEqual({leave_type:'Fictional Wellbeing Leave',topic:typeHeld,
   details:{leaveType:'Fictional Wellbeing Leave',reason:`Fictional Aina and ${typeHeld}`},list:[typeHeld]});
  expect(ledger.toolArguments(input,[])).toEqual({...input,details:{...input.details,reason:`Fictional Aina and ${typeHeld}`}});
  expect(input.leave_type).toBe(typeHeld);
  expect(SUGGEST_TYPE_NAME_DETAILS).toEqual(['details.leaveType','details.claimType','details.claimItem']);
 });
});

describe('the marks, not a word list',()=>{
 it('sends a cleared name the old list would have caught, and withholds a marked name it would have let through',()=>{
  const ledger=new DisclosureLedger('me');
  const text=JSON.stringify(discloseToolOutput('my_claim_statuses','claim_status',{claims:[{claimType:'Fictional Medical Allowance',status:'paid'},{claimType:'Fictional Wellbeing Day',status:'paid'},
   {claimType:'Fictional Sick Leave Travel',status:'paid'}]},ledger,{disclosure:openDisclosure('Fictional Medical Allowance','Fictional Sick Leave Travel')}).value);
  expect(text).toContain('Fictional Medical Allowance');expect(text).toContain('Fictional Sick Leave Travel');expect(text).not.toContain('Wellbeing');
 });
 it('has no word list on the disclosure path: no list exported, imported or spelled in its sources',()=>{
  expect(Object.keys(disclosureModule)).not.toContain('SENSITIVE_LABEL');
  for(const file of ['core/harness/disclosure.ts','core/harness/turn-disclosure.ts','core/harness/runner.ts','core/harness/tools.ts']){
   const source=readFileSync(file,'utf8');
   expect(source.length,file).toBeGreaterThan(1000);
   expect(source,file).not.toMatch(/SENSITIVE_LABEL|ai-sensitive-names|namesAreAiSensitive|seeded(?:LeaveType|PayItem)AiSensitive/);
   // The list's own distinctive words never appear in code there.
   expect(source,file).not.toMatch(/quarantine|chemo|outpatient|counsell?ing/i);
  }
 });
});

describe('the policy\'s parts',()=>{
 it('compares names without letter case, spacing or compatibility characters, and lets a sensitive twin win',()=>{
  expect(typeNameKey('  Annual  LEAVE ')).toBe('annual leave');expect(typeNameKey('Ａnnual Leave')).toBe('annual leave');
  const released=releasedTypeNamesFrom([{name:'Annual Leave',sensitive:false},{name:'Fictional Twin',sensitive:false},{name:'fictional  twin',sensitive:true},{name:'  ',sensitive:false}]);
  expect([...released]).toEqual(['annual leave']);
 });
 it('records booleans and a count only, in the stored trace\'s screening group, which the outcome record accepts',async()=>{
  const {result}=await turn('How much leave do I have?',[{calls:[{name:'my_leave_balances'}]},{final:{reply:'Shown above.',mode:'answer'}}],
   {outputs:{my_leave_balances:()=>balances(['Fictional Wellbeing Leave',4])},disclosure:strictDisclosure('Annual Leave','Basic')});
  const stored=storedTrace(result.trace) as {screening:{privacy:unknown}};
  expect(stored.screening.privacy).toEqual({strict:true,failed:false,typeNames:2,notice:'strict'});
  expect(JSON.stringify(stored)).not.toMatch(/wellbeing|annual/i);
  expect(OutcomeTrace.safeParse(stored).success).toBe(true);
 });
});
