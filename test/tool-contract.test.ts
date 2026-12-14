/** AI-native rebuild, slice S1 — the tool contract kernel (core/tool-contract), driven with local stub owners.
 *
 *  1. A declaration is checked when it is made: a name outside its pack, an owner that is not its pack's facade export,
 *     an input schema that lets unknown keys through, a change with no checkpoint facts and an output field with no
 *     disclosure class are all refused, so none can be registered.
 *  2. Output classes fail closed at every depth: undeclared and `never` fields are removed, `full` fields stay as they
 *     are, and everything else is kept only inside a sealed holder.
 *  3. A sealed holder never gives its value away by being printed or serialised.
 *  4. Reading through a contract: the input is validated first, the owner is called with the caller's own context,
 *     and a refusal is a typed result. A change cannot be invoked at all: it throws the typed "checkpoint required"
 *     refusal before anything is validated or called. A preview cannot be invoked either.
 *  5. The registry: contracts belong to the pack that registers them and names are unique.
 *  6. The coverage check, on a stub facade.
 *
 * No database. The Leave pack's real contracts are checked by test/tool-contract-pack-drift.test.ts (coverage) and
 * test/leave-tool-contract-db.test.ts (as real fixture users). */
import {inspect} from 'node:util';
import {describe,expect,it} from 'vitest';
import {z} from 'zod';
import * as kernel from '../core/tool-contract';
import {ALWAYS_A_PERSON,HeldValue,TOOL_ID_LIST_MAX,ToolCheckpointRequiredError,ToolContractError,ToolFailedError,ToolNotInvocableError,ToolRegistryError,
 applyOutputClasses,defineTool,facadeFunctions,invokeRead,isToolContract,listTools,packTools,registerPackTools,revealHeld,revealInProduct,toolByName,
 toolCoverage,toolCoverageReport,toolOwnerIs,toolPacks,type ToolContract,type ToolDefinition,type ToolFacts,type ToolInternalRule,type ToolOutput,
 type ToolOwner} from '../core/tool-contract';
import type {DisclosureClass,FieldType,SemanticField} from '../core/semantic-model/types';

type Ctx=Parameters<typeof invokeRead>[1];
const ctx:Ctx={tenantId:'00000000-0000-4000-8000-0000000000aa',userId:'00000000-0000-4000-8000-0000000000bb'};

const f=(name:string,type:FieldType,disclosure:DisclosureClass,meaning='A fictional field.',extra:Partial<Pick<SemanticField,'values'|'of'|'screen'>>={}):SemanticField=>
 ({name,type,disclosure,meaning,...extra});

type Thing={id:string;label:string;figure:number;note:string;extra:string};
const THING:Thing={id:'11111111-1111-4111-8111-111111111111',label:'Fictional label',figure:73125.55,note:'Fictional typed note',extra:'Fictional undeclared value'};
const calls:{ctx:Ctx;input:unknown}[]=[];
async function readThing(caller:Ctx,input:{id:string}):Promise<Thing>{calls.push({ctx:caller,input});return {...THING,id:input.id};}
const OUTPUT:ToolOutput={shape:'object',audience:'self',fields:[f('id','id','never'),f('label','label','full'),f('figure','number','bands'),f('note','text','never')]};
const FACTS:ToolFacts={undo:{possible:false,why:'A fictional change that stays.'},movesMoney:false,affects:'self',regulated:false,alwaysAPerson:null};
const base=()=>({name:'fixture.read_thing',pack:'fixture',effect:'read',purpose:'Reads one fictional thing.',owner:'packs/fixture/service.ts#readThing',
 ownerFunction:readThing,input:z.strictObject({id:z.guid()}),call:(owner:typeof readThing,caller:Ctx,input:{id:string})=>owner(caller,input),output:OUTPUT});
/** The valid declaration with some parts replaced. Cast on purpose: most cases below are declarations the types forbid. */
const declare=(over:Record<string,unknown>={}):ToolContract=>defineTool({...base(),...over} as unknown as ToolDefinition<z.ZodType,ToolOwner>);
const inPack=(pack:string,what:string,over:Record<string,unknown>={})=>declare({pack,name:pack+'.'+what,owner:'packs/'+pack+'/service.ts#readThing',...over});
const rejection=(promise:Promise<unknown>)=>promise.then(()=>{throw Error('expected a rejection');},(error:unknown)=>error);
const hasFunction=(value:unknown):boolean=>typeof value==='function'||(typeof value==='object'&&value!==null&&Object.values(value).some(hasFunction));

describe('declaring a contract',()=>{
 it('returns a frozen description that carries no function outside its input schema',()=>{
  const read=declare(),change=declare({name:'fixture.change_thing',effect:'change',facts:FACTS,refusals:[{code:'not_yours',when:()=>false}]});
  expect(Object.keys(change).sort()).toEqual(['effect','facts','input','name','output','owner','pack','purpose','refusals']);
  expect(read).toMatchObject({name:'fixture.read_thing',pack:'fixture',effect:'read',owner:'packs/fixture/service.ts#readThing',facts:null,refusals:[]});
  expect(change.facts).toEqual(FACTS);
  expect(change.refusals).toEqual(['not_yours']);
  for(const contract of [read,change]){
   expect(Object.isFrozen(contract)).toBe(true);
   expect(Object.isFrozen(contract.output)).toBe(true);
   expect(Object.isFrozen(contract.output.fields[0])).toBe(true);
   for(const [key,value] of Object.entries(contract))if(key!=='input')expect(hasFunction(value),key).toBe(false);
  }
  expect(()=>{(read as {name:string}).name='fixture.other_name';}).toThrow(TypeError);
  // The declaration's own objects are copied, so editing them afterwards changes nothing.
  const facts={...FACTS,undo:{possible:true as const,how:'Save the earlier value again.'}},kept=declare({name:'fixture.kept_thing',effect:'change',facts});
  (facts as {movesMoney:boolean}).movesMoney=true;
  expect(kept.facts).toMatchObject({movesMoney:false,undo:{possible:true,how:'Save the earlier value again.'}});
  expect(isToolContract(read)).toBe(true);
  // A look-alike is not a contract: only defineTool makes one.
  expect(isToolContract({...read})).toBe(false);
  expect(toolOwnerIs(read,readThing)).toBe(true);
  expect(toolOwnerIs(read,async()=>THING)).toBe(false);
  expect(toolOwnerIs({...read},readThing)).toBe(false);
 });

 it('refuses a name, pack, effect, purpose or owner that does not fit',()=>{
  const cases:[string,Record<string,unknown>,RegExp][]=[
   ['a name in another pack',{name:'other.read_thing'},/start with its own pack id/],
   ['a name that is not lower snake case',{name:'fixture.ReadThing'},/start with its own pack id/],
   ['a name with no pack',{name:'read_thing'},/start with its own pack id/],
   ['a name too short to mean anything',{name:'fixture.x'},/start with its own pack id/],
   ['a pack id that is not one',{pack:'Fixture Pack',name:'Fixture Pack.read_thing'},/pack must be a module pack id/],
   ['an unknown effect',{effect:'delete'},/effect must be read, preview or change/],
   ['an empty purpose',{purpose:'  '},/purpose must be one plain sentence/],
   ['a purpose that is an essay',{purpose:'x'.repeat(301)},/purpose must be one plain sentence/],
   ['an owner outside the service facade',{owner:'core/leave.ts#requestLeave'},/wraps a function its own pack exports/],
   ['an owner in another pack\'s facade',{owner:'packs/other/service.ts#readThing'},/wraps a function its own pack exports/],
   ['an owner with no export',{owner:'packs/fixture/service.ts'},/wraps a function its own pack exports/],
   ['an owner path without its extension',{owner:'packs/fixture/service#readThing'},/wraps a function its own pack exports/],
   ['an owner function that is not one',{ownerFunction:'readThing'},/ownerFunction must be the function/],
   ['no adapter',{call:undefined},/call must pass the validated input/],
  ];
  for(const [label,over,message] of cases){
   expect(()=>declare(over),label).toThrow(ToolContractError);
   expect(()=>declare(over),label).toThrow(message);
  }
  expect(()=>defineTool(null as unknown as ToolDefinition<z.ZodType,ToolOwner>)).toThrow(/must be an object/);
 });

 it('refuses an input schema that does not refuse unknown keys',()=>{
  const loose:[string,unknown][]=[['a plain object schema',z.object({id:z.guid()})],['a loose object schema',z.looseObject({id:z.guid()})],
   ['a schema that is not an object',z.string()],['a transformed object',z.strictObject({id:z.guid()}).transform(value=>value)],
   ['a JSON-schema-like object',{type:'object',properties:{}}],['nothing',undefined]];
  for(const [label,input] of loose)expect(()=>declare({input}),label).toThrow(/refuses unknown keys/);
  expect(declare({input:z.strictObject({})}).effect).toBe('read');
 });

 it('requires the checkpoint facts of a change, complete, and refuses them on anything else',()=>{
  const change=(facts:unknown)=>()=>declare({name:'fixture.change_thing',effect:'change',facts});
  expect(change(undefined)).toThrow(/a change must declare its checkpoint facts/);
  expect(change({...FACTS,undo:undefined})).toThrow(/whether the change can be undone/);
  expect(change({...FACTS,undo:{possible:true}})).toThrow(/how the change is undone/);
  expect(change({...FACTS,undo:{possible:false}})).toThrow(/why the change cannot be undone/);
  expect(change({...FACTS,undo:{possible:true,how:'With another contract.',with:[]}})).toThrow(/name the contracts that undo/);
  expect(change({...FACTS,undo:{possible:true,how:'With another contract.',with:['Not A Name']}})).toThrow(/name the contracts that undo/);
  expect(change({...FACTS,movesMoney:undefined})).toThrow(/movesMoney must be true or false/);
  expect(change({...FACTS,affects:'everyone'})).toThrow(/affects must be self, others or many/);
  expect(change({...FACTS,regulated:'yes'})).toThrow(/regulated must be true or false/);
  // Always-a-person is answered every time: left out is refused, and so is an entry the list does not have.
  expect(change({undo:FACTS.undo,movesMoney:false,affects:'self',regulated:false})).toThrow(/always-a-person list/);
  expect(change({...FACTS,alwaysAPerson:'anything_risky'})).toThrow(/always-a-person list/);
  expect(change({...FACTS,alwaysAPerson:'toString'})).toThrow(/always-a-person list/);
  for(const entry of Object.keys(ALWAYS_A_PERSON))expect(declare({name:'fixture.change_thing',effect:'change',facts:{...FACTS,alwaysAPerson:entry}}).facts?.alwaysAPerson).toBe(entry);
  for(const effect of ['read','preview'])expect(()=>declare({effect,facts:FACTS}),effect).toThrow(/only a change declares checkpoint facts/);
  // The ADR's list, pinned: an entry cannot be added or dropped without this test changing.
  expect(Object.keys(ALWAYS_A_PERSON).sort()).toEqual(['access_and_roles','hiring_termination_review_outcome','leaver_final_pay','pay_or_tax_rules',
   'payroll_close_and_bank_file','production_release','statutory_submission']);
  expect(Object.isFrozen(ALWAYS_A_PERSON)).toBe(true);
  // A product choice, pinned so that changing it is deliberate.
  expect(TOOL_ID_LIST_MAX).toBe(50);
 });

 it('refuses an output field with no disclosure class, at any depth',()=>{
  const output=(fields:unknown,over:Record<string,unknown>={})=>()=>declare({output:{shape:'object',audience:'self',fields,...over}});
  const classless={name:'figure',type:'number',meaning:'A figure nobody classed.'};
  expect(output([classless])).toThrow(/output\.figure has no disclosure class/);
  expect(output([{...classless,disclosure:'range'}])).toThrow(/output\.figure has no disclosure class/);
  expect(output([f('rows','list','minimum','Rows.',{of:[classless as unknown as SemanticField]})])).toThrow(/output\.rows\.figure has no disclosure class/);
  expect(output([f('record','object','minimum','A record.',{of:[f('inner','object','full','Deeper.',{of:[classless as unknown as SemanticField]})]})]))
   .toThrow(/output\.record\.inner\.figure has no disclosure class/);
  // The semantic model's rule: a record id and free text a person typed never leave.
  expect(output([f('requestId','id','full')])).toThrow(/class must be never/);
  expect(output([f('reason','text','minimum')])).toThrow(/class must be never/);
  expect(output([f('record','object','full')])).toThrow(/object with no declared fields/);
  expect(output([f('figure','number','bands','A figure.',{of:[f('inner','number','bands')]})])).toThrow(/declares a row shape/);
  expect(output([f('rows','list','minimum','Rows.',{of:[]})])).toThrow(/output\.rows must declare at least one field/);
  expect(output([f('figure','number','bands'),f('figure','number','full')])).toThrow(/declared twice/);
  expect(output([{...f('label','label','full'),screen:'whatever'}])).toThrow(/unknown screen/);
  expect(output([{...f('label','label','full'),meaning:''}])).toThrow(/has no meaning/);
  expect(output([{disclosure:'full',type:'label',meaning:'No name.'}])).toThrow(/field with no name/);
  expect(output([])).toThrow(/at least one field/);
  expect(output([f('label','label','full')],{audience:'everyone'})).toThrow(/who the result is about/);
  expect(output([f('label','label','full')],{shape:'table'})).toThrow(/shape must be object or list/);
  expect(()=>declare({output:undefined})).toThrow(/shape must be object or list/);
 });

 it('refuses a refusal rule with no code or no test, and a code used twice',()=>{
  const when=()=>false;
  expect(()=>declare({refusals:[{code:'Not Allowed',when}]})).toThrow(/lower_snake_case code/);
  expect(()=>declare({refusals:[{code:'not_allowed'}]})).toThrow(/lower_snake_case code/);
  expect(()=>declare({refusals:'not_allowed'})).toThrow(/lower_snake_case code/);
  expect(()=>declare({refusals:[{code:'not_allowed',when},{code:'not_allowed',when}]})).toThrow(/declared twice/);
 });
});

describe('output classes',()=>{
 const OUT:ToolOutput={shape:'list',audience:'manager',fields:[
  f('requestId','id','never'),f('status','enum','full'),f('leaveType','label','full','A leave type name.',{screen:'sensitive_label'}),
  f('balance','number','bands'),f('startDate','date','minimum'),f('appliedAt','datetime','minimum'),f('decidedAt','datetime','full'),f('tags','list','full'),
  f('dates','list','minimum','Each day.',{of:[f('id','id','never'),f('date','date','minimum'),f('status','enum','full')]}),
  f('credit','object','minimum','A nested record.',{of:[f('accrualId','id','never'),f('remaining','number','bands'),
   f('settled','object','minimum','Nested again.',{of:[f('kind','enum','full'),f('days','number','minimum')]})]}),
  f('opaque','object','never')]};
 const raw=[
  {requestId:'r-1-fictional',status:'pending',leaveType:'Fictional Sensitive Leave',balance:12.625,startDate:'2026-11-10',appliedAt:new Date('2026-11-03T01:02:03.000Z'),decidedAt:null,
   tags:['a',{nested:'Fictional object in a plain list'},2,null],
   dates:[{id:'d-1-fictional',date:'2026-11-10',status:'pending',note:'Fictional undeclared child'},'not a row'],
   credit:{accrualId:'a-1-fictional',remaining:3.875,settled:{kind:'expired',days:1.125,amount:99.375},stray:true},
   opaque:{anything:'Fictional never object'},undeclaredTop:'Fictional undeclared top',missing:undefined},
  {requestId:'r-2-fictional',status:'approved',leaveType:null,balance:Number.NaN,startDate:{not:'a date'},appliedAt:'2026-11-04T00:00:00.000Z',decidedAt:new Date('not a date'),
   tags:'not a list',dates:null,credit:null},
  'not a row at all'];
 const out=applyOutputClasses(OUT,raw);

 it('removes what is undeclared or never, keeps what is open, and holds the rest',()=>{
  expect(revealInProduct(out.value)).toEqual([
   {status:'pending',leaveType:'Fictional Sensitive Leave',balance:12.625,startDate:'2026-11-10',appliedAt:'2026-11-03T01:02:03.000Z',decidedAt:null,tags:['a',2,null],
    dates:[{date:'2026-11-10',status:'pending'}],credit:{remaining:3.875,settled:{kind:'expired',days:1.125}}},
   {status:'approved',leaveType:null,appliedAt:'2026-11-04T00:00:00.000Z',dates:null,credit:null}]);
  expect(out.held).toEqual(['appliedAt','balance','credit.remaining','credit.settled.days','dates.date','leaveType','startDate']);
  expect(out.removed.map(removal=>removal.reason+':'+removal.path).sort()).toEqual([
   'never:credit.accrualId','never:dates.id','never:opaque','never:requestId',
   'undeclared:credit.settled.amount','undeclared:credit.stray','undeclared:dates.note','undeclared:tags','undeclared:undeclaredTop',
   'unreadable:','unreadable:balance','unreadable:dates','unreadable:decidedAt','unreadable:startDate','unreadable:tags'].sort());
  const [first]=out.value as readonly Record<string,unknown>[];
  expect(first.status).toBe('pending');
  for(const key of ['leaveType','balance','startDate','appliedAt'])expect(first[key],key).toBeInstanceOf(HeldValue);
  expect((first.leaveType as HeldValue).reason).toBe('sensitive_label');
  expect((first.balance as HeldValue).reason).toBe('bands');
  expect((first.startDate as HeldValue).reason).toBe('minimum');
  for(const frozen of [out,out.value,first,first.dates,first.credit,out.removed,out.held])expect(Object.isFrozen(frozen)).toBe(true);
 });

 it('lets nothing but the open fields be read from the result, however it is printed',()=>{
  expect(JSON.parse(JSON.stringify(out.value))).toEqual([
   {status:'pending',leaveType:{held:'sensitive_label'},balance:{held:'bands'},startDate:{held:'minimum'},appliedAt:{held:'minimum'},decidedAt:null,tags:['a',2,null],
    dates:[{date:{held:'minimum'},status:'pending'}],credit:{remaining:{held:'bands'},settled:{kind:'expired',days:{held:'minimum'}}}},
   {status:'approved',leaveType:null,appliedAt:{held:'minimum'},dates:null,credit:null}]);
  const printed=[JSON.stringify(out),inspect(out,{depth:null,showHidden:true,getters:true}),String(out.value),`${JSON.stringify(out.value)}`];
  for(const text of printed)for(const secret of ['Fictional','12.625','3.875','1.125','99.375','2026-11-10','2026-11-03','2026-11-04','fictional'])
   expect(text,secret).not.toContain(secret);
 });

 it('fails closed on a shape it was not told about',()=>{
  expect(applyOutputClasses(OUT,{not:'a list'})).toEqual({value:[],removed:[{path:'',reason:'unreadable'}],held:[]});
  expect(applyOutputClasses(OUT,null)).toEqual({value:[],removed:[],held:[]});
  expect(applyOutputClasses(OUT,undefined)).toEqual({value:[],removed:[],held:[]});
  const single:ToolOutput={shape:'object',audience:'self',fields:[f('day','date','minimum'),f('count','integer','full')]};
  expect(applyOutputClasses(single,null)).toEqual({value:null,removed:[],held:[]});
  expect(applyOutputClasses(single,[{count:1}])).toEqual({value:null,removed:[{path:'',reason:'unreadable'}],held:[]});
  // A date object is only readable where a moment in time is declared.
  expect(applyOutputClasses(single,{day:new Date('2026-11-10T00:00:00.000Z'),count:2})).toEqual({value:{count:2},removed:[{path:'day',reason:'unreadable'}],held:[]});
  expect(applyOutputClasses(single,{count:Number.POSITIVE_INFINITY})).toEqual({value:{},removed:[{path:'count',reason:'unreadable'}],held:[]});
  expect(applyOutputClasses(single,{count:()=>1})).toEqual({value:{},removed:[{path:'count',reason:'unreadable'}],held:[]});
  // A field that reaches this step with no class (it could not have passed defineTool) is removed, not kept.
  const classless={shape:'object',audience:'self',fields:[{name:'figure',type:'number',meaning:'A figure nobody classed.'}]} as unknown as ToolOutput;
  expect(applyOutputClasses(classless,{figure:42})).toEqual({value:{},removed:[{path:'figure',reason:'undeclared'}],held:[]});
 });
});

describe('a held value',()=>{
 it('never serialises its value: JSON, String(), a template literal and util.inspect show a marker',()=>{
  const secrets:[kernel.HeldReason,string|number|boolean,string][]=[['bands',73125.55,'73125'],['minimum','Fictional-Secret-Name-4471','Fictional-Secret'],
   ['sensitive_label','Fictional Hospitalisation Leave','Hospitalisation'],['minimum',true,'true']];
  for(const [reason,value,token] of secrets){
   const held=new HeldValue(reason,value),marker='[held:'+reason+']';
   expect(JSON.stringify(held)).toBe('{"held":"'+reason+'"}');
   expect(String(held)).toBe(marker);
   expect(`${held}`).toBe(marker);
   expect(''+held).toBe(marker);
   expect(held.toString()).toBe(marker);
   const printed=[JSON.stringify(held),JSON.stringify({rows:[{value:held}]}),JSON.stringify([held],null,1),String(held),`${held}`,`a ${held} b`,''+held,[held].join(','),
    inspect(held),inspect(held,{depth:null,showHidden:true,getters:true,showProxy:true}),inspect({rows:[{value:held}]},{depth:null,showHidden:true}),
    JSON.stringify(structuredClone(held)),JSON.stringify(Object.entries(held)),JSON.stringify({...held})];
   for(const text of printed)expect(text,reason+' in '+text).not.toContain(token);
   // The value is not a property of the holder at all.
   expect(Object.getOwnPropertyNames(held)).toEqual(['reason']);
   expect(Object.getOwnPropertySymbols(held)).toEqual([]);
   expect(Object.values(held)).toEqual([reason]);
   expect(Object.isFrozen(held)).toBe(true);
   expect(Number.isNaN(Number(held))).toBe(true);
   // Only the product's own reveal gives it back.
   expect(revealHeld(held)).toBe(value);
   expect(revealInProduct({rows:[{value:held,open:1}]})).toEqual({rows:[{value,open:1}]});
  }
  // A forged holder has nothing to reveal.
  expect(()=>revealHeld(Object.create(HeldValue.prototype))).toThrow(/Not a held value/);
 });
});

describe('reading through a contract',()=>{
 it('validates the input, calls the owner with the caller\'s own context, and applies the output classes',async()=>{
  const read=declare(),before=calls.length;
  const result=await invokeRead(read,ctx,{id:THING.id});
  expect(calls.slice(before)).toEqual([{ctx,input:{id:THING.id}}]);
  // The very context object the caller came with: nothing is added to it and nothing stands in for it.
  expect(calls[before].ctx).toBe(ctx);
  if(!result.ok)throw Error('expected a result, got '+JSON.stringify(result.refusal));
  expect(result.tool).toBe('fixture.read_thing');
  expect(revealInProduct(result.output.value)).toEqual({label:'Fictional label',figure:73125.55});
  expect(result.output.removed).toEqual([{path:'id',reason:'never'},{path:'note',reason:'never'},{path:'extra',reason:'undeclared'}]);
  expect(result.output.held).toEqual(['figure']);
  expect(JSON.stringify(result)).not.toContain('73125');
  expect(Object.isFrozen(result)).toBe(true);
 });

 it('answers bad input with a typed refusal and does not call the owner',async()=>{
  const read=declare(),before=calls.length;
  const bad:[string,unknown,string][]=[['a missing id',{},'id'],['a malformed id',{id:'not-an-id-0123'},'id'],['an unknown key',{id:THING.id,tenantId:'another-tenant-0456'},''],
   ['text',THING.id,''],['nothing',undefined,''],['null',null,''],['a list',[THING.id],'']];
  for(const [label,input,path] of bad){
   const result=await invokeRead(read,ctx,input);
   expect(result,label).toMatchObject({ok:false,tool:'fixture.read_thing',refusal:{kind:'invalid_input'}});
   if(result.ok||result.refusal.kind!=='invalid_input')throw Error('expected invalid input for '+label);
   expect(result.refusal.issues.length,label).toBeGreaterThan(0);
   expect(result.refusal.issues[0].path,label).toBe(path);
   for(const issue of result.refusal.issues)expect(Object.keys(issue).sort(),label).toEqual(['code','message','path']);
   // The refusal names what is wrong, never the value that was sent.
   for(const sent of ['not-an-id-0123','another-tenant-0456'])expect(JSON.stringify(result),label).not.toContain(sent);
  }
  const unknownKey=await invokeRead(read,ctx,{id:THING.id,tenantId:'another-tenant-0456'});
  expect(unknownKey).toMatchObject({refusal:{issues:[{code:'unrecognized_keys'}]}});
  expect(calls.length).toBe(before);
 });

 it('cannot invoke a change: the typed checkpoint refusal, before anything is validated or called',async()=>{
  const change=declare({name:'fixture.change_thing',effect:'change',facts:FACTS}),before=calls.length;
  for(const input of [{id:THING.id},{nonsense:true},undefined]){
   const error=await rejection(invokeRead(change,ctx,input));
   expect(error).toBeInstanceOf(ToolCheckpointRequiredError);
   expect(error).toBeInstanceOf(ToolNotInvocableError);
   expect(error).toMatchObject({name:'ToolCheckpointRequiredError',tool:'fixture.change_thing',effect:'change',kind:'checkpoint_required'});
   expect((error as Error).message).toContain('Nothing was called');
  }
  expect(calls.length).toBe(before);
  // The module offers one way to run an owner, and it is the read path.
  expect(Object.keys(kernel).filter(name=>/invoke|call|run|execute|perform|apply(?!OutputClasses)/i.test(name))).toEqual(['invokeRead']);
 });

 it('cannot invoke a preview either, and refuses an object that only looks like a contract',async()=>{
  const preview=declare({name:'fixture.preview_thing',effect:'preview'}),before=calls.length;
  const error=await rejection(invokeRead(preview,ctx,{id:THING.id}));
  expect(error).toBeInstanceOf(ToolNotInvocableError);
  expect(error).not.toBeInstanceOf(ToolCheckpointRequiredError);
  expect(error).toMatchObject({tool:'fixture.preview_thing',effect:'preview',kind:'preview_path_not_built'});
  const forged=await rejection(invokeRead({...declare()},ctx,{id:THING.id}));
  expect(forged).toBeInstanceOf(ToolContractError);
  // A read that was relabelled after the fact is a different object, so it is not a contract either.
  const relabelled=await rejection(invokeRead({...declare({name:'fixture.change_thing',effect:'change',facts:FACTS}),effect:'read'},ctx,{id:THING.id}));
  expect(relabelled).toBeInstanceOf(ToolContractError);
  expect(calls.length).toBe(before);
 });

 class FictionalRefusal extends Error{constructor(){super('You cannot read that fictional thing.');this.name='FictionalRefusal';}}
 const databaseError=(sqlState?:string)=>Object.assign(new Error('Failed query: select fictional_secret_sql params: fictional-bound-value-9931'),
  {cause:Object.assign(new Error('fictional driver message 5512'),sqlState?{code:sqlState}:{})});
 const throwing=(error:unknown,refusals:unknown=[{code:'not_yours',when:(thrown:unknown)=>thrown instanceof FictionalRefusal}])=>
  declare({ownerFunction:async()=>{throw error;},call:(owner:()=>Promise<never>)=>owner(),refusals});

 it('returns the owner\'s refusal as a typed result, with the owner\'s own sentence',async()=>{
  expect(await invokeRead(throwing(new FictionalRefusal()),ctx,{id:THING.id})).toEqual(
   {ok:false,tool:'fixture.read_thing',refusal:{kind:'owner_refused',code:'not_yours',message:'You cannot read that fictional thing.'}});
 });

 it('never passes a database error on: a permission refusal is typed, anything else is a safe failure',async()=>{
  const denied=await invokeRead(throwing(databaseError('42501')),ctx,{id:THING.id});
  expect(denied).toEqual({ok:false,tool:'fixture.read_thing',refusal:{kind:'access_denied'}});
  const cases:[unknown,string][]=[[databaseError('23505'),'duplicate'],[databaseError('P0001'),'rule'],[databaseError(),'system'],[new Error('Fictional internal detail 4471'),'owner'],
   ['a thrown string 4471','owner']];
  for(const [thrown,category] of cases){
   const error=await rejection(invokeRead(throwing(thrown),ctx,{id:THING.id}));
   expect(error).toBeInstanceOf(ToolFailedError);
   expect(error).toMatchObject({tool:'fixture.read_thing',category,message:'Tool fixture.read_thing failed ('+category+').'});
   // The original stays on the server side of the error, for the log.
   expect((error as Error).cause).toBe(thrown);
  }
  // A contract may name a database refusal as one of its own; the sentence is still never the database's.
  const original=databaseError('P0001');
  const named=await invokeRead(throwing(original,[{code:'rule_refused',when:(thrown:unknown)=>thrown===original}]),ctx,{id:THING.id});
  expect(named).toEqual({ok:false,tool:'fixture.read_thing',refusal:{kind:'owner_refused',code:'rule_refused',message:''}});
  for(const result of [denied,named])for(const leak of ['Failed query','fictional-bound-value','fictional driver message'])expect(JSON.stringify(result)).not.toContain(leak);
  // A rule that itself fails recognises nothing.
  const broken=await rejection(invokeRead(throwing(new FictionalRefusal(),[{code:'broken_rule',when:()=>{throw Error('the rule failed');}}]),ctx,{id:THING.id}));
  expect(broken).toMatchObject({name:'ToolFailedError',category:'owner'});
 });
});

describe('the registry',()=>{
 const internal:ToolInternalRule[]=[{suffix:'Tx',reason:'Runs inside a caller\'s transaction.'}];
 it('holds each pack\'s contracts by name and replaces a pack that registers again',()=>{
  const read=inPack('alpha','read_thing'),change=inPack('alpha','change_thing',{effect:'change',facts:{...FACTS,undo:{possible:true,how:'Run it again.',with:['alpha.change_thing']}}});
  registerPackTools({pack:'alpha',contracts:[read],internal});
  expect(listTools('alpha')).toEqual([read]);
  registerPackTools({pack:'alpha',contracts:[read,change],internal});
  registerPackTools({pack:'beta',contracts:[inPack('beta','read_thing')],internal:[]});
  expect(toolPacks()).toEqual(['alpha','beta']);
  expect(listTools('alpha').map(contract=>contract.name)).toEqual(['alpha.change_thing','alpha.read_thing']);
  expect(listTools().map(contract=>contract.name)).toEqual(['alpha.change_thing','alpha.read_thing','beta.read_thing']);
  expect(new Set(listTools().map(contract=>contract.name)).size).toBe(listTools().length);
  expect(toolByName('alpha.read_thing')).toBe(read);
  expect(toolByName('alpha.missing_thing')).toBeUndefined();
  expect(listTools('gamma')).toEqual([]);
  expect(packTools('gamma')).toBeUndefined();
  expect(packTools('alpha')).toMatchObject({pack:'alpha',internal});
  expect(Object.isFrozen(packTools('alpha'))).toBe(true);
  expect(Object.isFrozen(listTools())).toBe(true);
 });

 it('refuses a name used twice, another pack\'s contract and anything defineTool did not make',()=>{
  const first=inPack('delta','read_thing'),again=inPack('delta','read_thing');
  const refused=(registration:unknown)=>()=>registerPackTools(registration as Parameters<typeof registerPackTools>[0]);
  expect(refused({pack:'delta',contracts:[first,again],internal:[]})).toThrow(ToolRegistryError);
  expect(refused({pack:'delta',contracts:[first,again],internal:[]})).toThrow(/delta\.read_thing is declared twice/);
  // A name starts with its pack and a pack registers only its own, so one name cannot be held by two packs.
  expect(refused({pack:'epsilon',contracts:[first],internal:[]})).toThrow(/belongs to pack delta/);
  expect(refused({pack:'delta',contracts:[{...first}],internal:[]})).toThrow(/not a contract made by defineTool/);
  expect(refused({pack:'Delta Pack',contracts:[],internal:[]})).toThrow(/not a module pack id/);
  expect(refused({pack:'delta',contracts:'none',internal:[]})).toThrow(/contracts must be a list/);
  expect(refused({pack:'delta',contracts:[first]})).toThrow(/internal must be a list/);
  expect(refused(undefined)).toThrow(ToolRegistryError);
  // Nothing of a refused registration is kept.
  expect(packTools('delta')).toBeUndefined();
  expect(toolByName('delta.read_thing')).toBeUndefined();
  registerPackTools({pack:'delta',contracts:[first],internal:[]});
  expect(refused({pack:'delta',contracts:[first,again],internal:[]})).toThrow(/declared twice/);
  expect(listTools('delta')).toEqual([first]);
 });

 it('checks that a change is undone with changes of the same pack, and that an internal mark has a reason',()=>{
  const read=inPack('zeta','read_thing');
  const undoneWith=(name:string)=>inPack('zeta','change_thing',{effect:'change',facts:{...FACTS,undo:{possible:true,how:'With another contract.',with:[name]}}});
  const refused=(registration:unknown)=>()=>registerPackTools(registration as Parameters<typeof registerPackTools>[0]);
  expect(refused({pack:'zeta',contracts:[read,undoneWith('zeta.missing_thing')],internal:[]})).toThrow(/which this pack does not register/);
  expect(refused({pack:'zeta',contracts:[read,undoneWith('zeta.read_thing')],internal:[]})).toThrow(/which is not a change/);
  for(const mark of [{suffix:'Tx'},{suffix:'Tx',reason:' '},{reason:'No target.'},{reason:'Both.',suffix:'Tx',names:['helper']},{reason:'Empty.',names:[]},null])
   expect(refused({pack:'zeta',contracts:[read],internal:[mark]}),JSON.stringify(mark)).toThrow(/internal mark/);
  expect(packTools('zeta')).toBeUndefined();
 });
});

describe('the coverage check',()=>{
 const changeThing=async()=>1,helperTx=()=>1,buildSql=()=>1,sharedHelper=()=>1,later=()=>1;
 class FictionalError extends Error{}
 const facade={readThing,changeThing,helperTx,buildSql,sharedHelper,later,FictionalError,LIMIT:5,LABELS:['a']};
 const read=inPack('eta','read_thing');
 const internal:ToolInternalRule[]=[{suffix:'Tx',reason:'Runs inside a caller\'s transaction.'},{names:['sharedHelper'],reason:'A shared helper the facade re-exports.'}];
 const cover=(over:Partial<{contracts:readonly ToolContract[];internal:readonly ToolInternalRule[];facade:object;pending:readonly string[]}>={})=>
  toolCoverage({registration:{pack:'eta',contracts:over.contracts??[read],internal:over.internal??internal},facade:over.facade??facade,pending:over.pending??['buildSql','changeThing','later']});

 it('counts functions only, and places each as contracted, internal or pending',()=>{
  expect(facadeFunctions(facade)).toEqual(['buildSql','changeThing','helperTx','later','readThing','sharedHelper']);
  const coverage=cover();
  expect(coverage.problems).toEqual([]);
  expect(coverage.contracted).toEqual(['readThing']);
  expect(coverage.internal).toEqual([{name:'helperTx',reason:'Runs inside a caller\'s transaction.'},{name:'sharedHelper',reason:'A shared helper the facade re-exports.'}]);
  expect(coverage.pending).toEqual(['buildSql','changeThing','later']);
  expect(coverage.shrunkPending).toBeNull();
  expect(toolCoverageReport(coverage,'the-pending-file.json')).toBe('Tool coverage, pack eta: 1 contracted, 2 internal, 3 pending, of 6 functions.');
 });

 it('fails on a new function with no contract, and never offers the pending list as the answer',()=>{
  const coverage=cover({facade:{...facade,freshExport:()=>1}});
  expect(coverage.problems).toEqual([expect.stringMatching(/^freshExport is exported by packs\/eta\/service\.ts with no contract: .* Do not add it to the pending list$/)]);
  expect(coverage.shrunkPending).toBeNull();
  expect(toolCoverageReport(coverage,'the-pending-file.json')).not.toContain('Replace');
 });

 it('fails until an entry that is contracted, marked internal or gone is removed, and prints the smaller list',()=>{
  const coverage=cover({pending:['buildSql','changeThing','helperTx','later','readThing','removedExport']});
  expect(coverage.problems).toEqual([
   'helperTx is on the pending list but is marked internal: remove it from the list',
   'readThing is on the pending list but now has a contract: remove it from the list',
   'removedExport is on the pending list but is no longer a function packs/eta/service.ts exports: remove it from the list']);
  expect(coverage.shrunkPending).toEqual(['buildSql','changeThing','later']);
  expect(toolCoverageReport(coverage,'the-pending-file.json')).toContain('Replace the-pending-file.json with:\n'+JSON.stringify(['buildSql','changeThing','later'],null,1));
  expect(cover({pending:['later','buildSql','changeThing']}).problems).toEqual(['the pending list is not sorted by name']);
  expect(cover({pending:['buildSql','buildSql','changeThing','later']}).problems).toEqual(['the pending list names a function twice']);
 });

 it('counts a contract only when it wraps the very function the facade exports',()=>{
  const impostor=cover({facade:{...facade,readThing:async()=>THING}});
  expect(impostor.contracted).toEqual([]);
  expect(impostor.problems).toEqual(expect.arrayContaining([
   'eta.read_thing names owner packs/eta/service.ts#readThing but wraps a different function',
   expect.stringMatching(/^readThing is exported by packs\/eta\/service\.ts with no contract/)]));
  const missing=cover({contracts:[inPack('eta','read_other',{owner:'packs/eta/service.ts#notExported'})]});
  expect(missing.problems).toEqual(expect.arrayContaining(['eta.read_other names owner packs/eta/service.ts#notExported, which is not a function packs/eta/service.ts exports']));
  // A class is not a function to contract, even when a contract names it.
  expect(cover({contracts:[inPack('eta','read_error',{owner:'packs/eta/service.ts#FictionalError',ownerFunction:FictionalError})]}).problems)
   .toEqual(expect.arrayContaining([expect.stringContaining('FictionalError, which is not a function')]));
 });

 it('fails on a stale or contradictory internal mark',()=>{
  expect(cover({internal:[...internal,{names:['goneHelper'],reason:'No longer there.'}]}).problems).toEqual(['internal mark "goneHelper" is not a function packs/eta/service.ts exports: remove the mark']);
  expect(cover({internal:[...internal,{suffix:'Unused',reason:'Matches nothing.'}]}).problems).toEqual(['internal suffix "Unused" matches no function packs/eta/service.ts exports: remove the mark']);
  expect(cover({internal:[...internal,{names:['readThing'],reason:'Also contracted.'}]}).problems).toEqual(['readThing has a contract (eta.read_thing) and is also marked internal: remove the mark']);
  expect(cover({internal:[...internal,{names:['sharedHelper'],reason:'Again.'}]}).problems).toEqual(['internal mark "sharedHelper" is listed twice']);
 });
});
