/** AI-native S6b part B (spec v33; ADR-0169 addendum of 14 December 2026) — each type's sensitive mark and the
 * per-company strict setting in the harness's disclosure step, through the real turn runner with a scripted model and
 * fictional tools (no database, no provider):
 *  - a leave type marked sensitive never reaches the model, in any field the semantic model screens as a type name: it
 *    leaves as one placeholder per name for the whole turn, so the model can still count and group, and the person
 *    reads the name again;
 *  - a type whose mark is cleared is sent as before;
 *  - a strict turn sends no name field at all (an administrator's in-scope names included), tells the model so, and
 *    shows the person a plain notice of what left; a turn that sent nothing shows none;
 *  - a missing or malformed policy is the closed one (strict, no type name);
 *  - no word list is consulted on this path.
 * The database read is test/harness-turn-disclosure-db.test.ts; the notice on screen is
 * test/ai-centre-strict-notice.dom.test.tsx. Fictional data only. */
import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import * as disclosureModule from '../core/harness/disclosure';
import {DisclosureLedger,discloseToolOutput,releasedTypeNamesFrom,TURN_DISCLOSURE_CLOSED,turnDisclosureOf,typeNameKey,type TurnDisclosure} from '../core/harness/disclosure';
import {HARNESS_SPEC} from '../core/harness/spec';
import {HARNESS_TEST_ONLY,routeReply,runTurn,type TurnOptions} from '../core/harness/runner';
import {InMemoryTaskMemoryStore} from '../core/harness/memory';
import type {ModelRequest} from '../core/harness/model-client';
import type {ToolProvider,ToolRun} from '../core/harness/tools';
import {storedTrace} from '../core/harness/trace-persistence';
import {OutcomeTrace} from '../core/outcome-record/record';
import {FICTIONAL,fakeTools} from './harness-ratchet/fake-tools';
import {scriptedModel,type ScriptStep} from './harness-ratchet/scripted-model';
import {openDisclosure,strictDisclosure} from './helpers/turn-disclosure';

const employee:SessionContext={tenantId:'00000000-0000-4000-8000-0000000000aa',userId:'00000000-0000-4000-8000-0000000000bb',personId:'00000000-0000-4000-8000-0000000000cc',
 roles:['employee'],grants:[{role:'employee',companyId:null}]};
const SCOPE={companyId:'00000000-0000-4000-8000-0000000000dd',locale:'en'};
const NOTICE=HARNESS_SPEC.disclosurePolicy.strictNotice;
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
  expect(result.trace.privacy).toEqual({strict:false,failed:false,typeNames:expect.any(Number)});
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
 it('sends no name at all, even one the caller administers, and says so to the model and the person',async()=>{
  const outputs={who_is_away:()=>away([{name:'Fictional Colleague Mei',leaveType:'Annual Leave'}],inScope)};
  const open=await turn('Who is away this week?',script,{outputs,disclosure:openDisclosure('Annual Leave')});
  // Not strict: the administrator's in-scope name is sent (review M15), and no notice is added.
  expect(sent(open.model)).toContain('Fictional Colleague Mei');expect(open.result.reply).toBe('One colleague is away this week.');
  expect(system(open.model)).not.toContain(HARNESS_SPEC.disclosurePolicy.strictNote);
  const strict=await turn('Who is away this week?',script,{outputs,disclosure:strictDisclosure('Annual Leave')});
  expect(sent(strict.model)).not.toContain('Fictional Colleague Mei');expect(sent(strict.model)).toContain('Annual Leave');
  const person=(lastToolResult(strict.model.requests[1]).people as {personName:string}[])[0].personName;expect(person).toMatch(PLACEHOLDER);
  expect(system(strict.model)).toContain(HARNESS_SPEC.disclosurePolicy.strictNote);
  // The person reads the reply, then the notice; the model-side transcript keeps the reply alone.
  expect(strict.result.reply).toBe('One colleague is away this week.\n\n'+NOTICE);
  expect(strict.result.personTurn[1].content).toBe(strict.result.reply);
  expect(strict.result.modelTurn[1].content).toBe('One colleague is away this week.');expect(JSON.stringify(strict.result.modelTurn)).not.toContain(NOTICE);
  expect(strict.result.trace.privacy).toEqual({strict:true,failed:false,typeNames:1});
 });
 it('withholds every name field of every record, the caller\'s own included, and restores them for the person',async()=>{
  const people=[{name:'Fictional Colleague Mei',leaveType:'Annual Leave',employmentId:FICTIONAL.otherEmployment},{name:'Fictional Colleague Raj',leaveType:'Annual Leave',employmentId:FICTIONAL.ownEmployment}];
  const {result,model}=await turn('Who is away this week?',[{calls:[{name:'who_is_away',args:{from:'2026-11-02',to:'2026-11-08'}}]},request=>{
   const names=(lastToolResult(request).people as {personName:string}[]).map(person=>person.personName);
   return{final:{reply:`${names.join(' and ')} are away.`,mode:'answer'}};}],
   {outputs:{who_is_away:()=>away(people,new Set([FICTIONAL.otherEmployment,FICTIONAL.ownEmployment]))},disclosure:strictDisclosure('Annual Leave')});
  expect(sent(model)).not.toMatch(/Fictional Colleague/);
  expect(result.reply).toBe('Fictional Colleague Mei and Fictional Colleague Raj are away.\n\n'+NOTICE);
 });
 it('adds no notice to a turn that sent nothing',async()=>{
  const {result,model}=await turn('I was diagnosed with depression last month.',[{final:{reply:'Not used.'}}],{disclosure:strictDisclosure()});
  expect(model.requests).toEqual([]);expect(result.reply).toBe(routeReply());expect(result.reply).not.toContain(NOTICE);
 });
 it('has a notice that names what was sent and what was not, and a note that shows the placeholder\'s shape',()=>{
  expect(NOTICE).toMatch(/no names were sent/i);expect(NOTICE).toMatch(/placeholder/i);expect(NOTICE).not.toMatch(/\{\{|\/[a-z]/);
  expect(HARNESS_SPEC.disclosurePolicy.strictNote).toContain(HARNESS_SPEC.disclosure.textPlaceholder.replace('#','1'));
 });
});

describe('fail closed',()=>{
 const script:ScriptStep[]=[{calls:[{name:'my_leave_balances'}]},{final:{reply:'Your balances are shown above.',mode:'answer'}}];
 it('treats a provider without a policy, or with a malformed one, as strict with no type name released',async()=>{
  const base=fakeTools({outputs:{my_leave_balances:()=>balances(['Annual Leave',13.25])}}).provider;
  const malformed:readonly unknown[]=[undefined,null,{releasedTypeNames:['annual leave'],strict:false,failed:false},{releasedTypeNames:new Set(['annual leave']),strict:'no',failed:false}];
  for(const disclosure of malformed){
   const provider:ToolProvider=async(ctx,scope,actions)=>({...await base(ctx,scope,actions),disclosure:disclosure as TurnDisclosure});
   const {result,model}=await turn('How much leave do I have?',script,{provider});
   expect(sent(model),JSON.stringify(disclosure)).not.toContain('Annual Leave');
   expect(result.trace.privacy,JSON.stringify(disclosure)).toEqual({strict:true,failed:true,typeNames:0});
   expect(result.reply).toBe('Your balances are shown above.\n\n'+NOTICE);
  }
 });
 it('gives a disclosure with no policy the closed one',()=>{
  expect(turnDisclosureOf(undefined)).toBe(TURN_DISCLOSURE_CLOSED);expect(turnDisclosureOf({releasedTypeNames:new Set(),strict:false})).toBe(TURN_DISCLOSURE_CLOSED);
  expect(TURN_DISCLOSURE_CLOSED).toMatchObject({strict:true,failed:true});expect(TURN_DISCLOSURE_CLOSED.releasedTypeNames.size).toBe(0);
  const text=JSON.stringify(discloseToolOutput('my_leave_balances','leave_balance',balances(['Annual Leave',13.25]).content,new DisclosureLedger('me')).value);
  expect(text).not.toContain('Annual Leave');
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
  expect(stored.screening.privacy).toEqual({strict:true,failed:false,typeNames:2});
  expect(JSON.stringify(stored)).not.toMatch(/wellbeing|annual/i);
  expect(OutcomeTrace.safeParse(stored).success).toBe(true);
 });
});
