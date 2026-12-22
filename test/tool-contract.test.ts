/** AI-native rebuild, slice S1 — the tool contract kernel (core/tool-contract), driven with local stub owners.
 *
 *  1. A declaration is checked when it is made: a name outside its pack, an owner that is not its pack's facade export,
 *     an input schema that lets unknown keys through, a change with no checkpoint facts and an output field with no
 *     disclosure class are all refused, so none can be registered.
 *  2. Output classes fail closed at every depth: undeclared and `never` fields are removed, a `full` field stays as it
 *     is only when the value is what the field declares, and everything else is kept only inside a sealed holder.
 *  3. A sealed holder never gives its value away by being printed or serialised.
 *  4. Reading through a contract, up to the owner: the input is validated first and bad input is a typed refusal. A
 *     change cannot be invoked at all: it throws the typed "checkpoint required" refusal before anything is validated
 *     or called. A read runs only through invokeRead and a preview only through invokePreview, under the same rules.
 *  5. The registry: contracts belong to the pack that registers them, names are unique, and a function is marked
 *     internal by name only.
 *  6. The coverage check, on a stub facade: a new export fails it, whatever its name ends in.
 *
 * No database, so nothing here reaches an owner: invokeRead and invokePreview confirm the calling login first, which
 * needs one. The
 * owner being called as the caller, an owner's refusal and a database error are in test/leave-tool-contract-db.test.ts,
 * as real fixture logins. The Leave pack's coverage is in test/tool-contract-pack-drift.test.ts. */
import {inspect} from 'node:util';
import {describe,expect,it} from 'vitest';
import {z} from 'zod';
import * as kernel from '../core/tool-contract';
import {invokeChangeTx} from '../core/tool-contract/contract';
import type {Tx} from '../db/client';
import {ALWAYS_A_PERSON,HeldValue,TOOL_ID_LIST_MAX,ToolCheckpointRequiredError,ToolContractError,ToolNotInvocableError,ToolRegistryError,
 applyOutputClasses,defineTool,facadeFunctions,invokePreview,invokeRead,isToolContract,listTools,packTools,registerPackTools,revealHeld,revealInProduct,toolByName,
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
const FACTS:ToolFacts={undo:{possible:false,why:'A fictional change that stays.'},movesMoney:false,affects:'self',regulated:false,alwaysAPerson:null,
 changesControls:false,decision:false};
const base=()=>({name:'fixture.read_thing',pack:'fixture',effect:'read',purpose:'Reads one fictional thing.',owner:'packs/fixture/service.ts#readThing',
 ownerFunction:readThing,input:z.strictObject({id:z.guid()}),call:(owner:typeof readThing,caller:Ctx,input:{id:string})=>owner(caller,input),output:OUTPUT});
/** The valid declaration with some parts replaced. Cast on purpose: most cases below are declarations the types forbid.
 * A change has no call and declares its revision (slice S3a): a case that sets either itself keeps its own. */
const declare=(over:Record<string,unknown>={}):ToolContract=>{
 const definition:Record<string,unknown>={...base(),...over};
 if(definition.effect==='change'){if(!('call' in over))delete definition.call;if(!('revision' in over))definition.revision=1;}
 return defineTool(definition as unknown as ToolDefinition<z.ZodType,ToolOwner>);
};
/** Fictional checkpoint steps: never run here (core/checkpoint runs them, in test/checkpoint-leave-db.test.ts). */
const STEPS={lock:async()=>{},preview:async()=>({allowed:false,code:'fictional',companyId:null,subject:null}),
 commit:async()=>{throw Error('never committed here');},reconcile:async()=>null};
const inPack=(pack:string,what:string,over:Record<string,unknown>={})=>declare({pack,name:pack+'.'+what,owner:'packs/'+pack+'/service.ts#readThing',...over});
const rejection=(promise:Promise<unknown>)=>promise.then(()=>{throw Error('expected a rejection');},(error:unknown)=>error);
const hasFunction=(value:unknown):boolean=>typeof value==='function'||(typeof value==='object'&&value!==null&&Object.values(value).some(hasFunction));

describe('declaring a contract',()=>{
 it('returns a frozen description that carries no function outside its input schema',()=>{
  const read=declare(),change=declare({name:'fixture.change_thing',effect:'change',facts:FACTS,refusals:[{code:'not_yours',when:()=>false}]});
  expect(Object.keys(change).sort()).toEqual(['change','effect','facts','input','name','output','owner','pack','purpose','refusals']);
  expect(read).toMatchObject({name:'fixture.read_thing',pack:'fixture',effect:'read',owner:'packs/fixture/service.ts#readThing',facts:null,change:null,refusals:[]});
  expect(change.change).toEqual({revision:1,humanInputs:[],steps:'pending',unusualVersion:null,approvers:false});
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
  // Who can undo it, when that is not whoever made the change.
  expect(change({...FACTS,undo:{possible:true,how:'The person it is about does.',onlyBy:'anyone'}})).toThrow(/onlyBy, when set, must be affected_person/);
  expect(change({...FACTS,undo:{possible:false,why:'It stays.',onlyBy:'affected_person'}})).toThrow(/onlyBy belongs to a change that can be undone/);
  expect(declare({name:'fixture.change_thing',effect:'change',facts:{...FACTS,undo:{possible:true,how:'The person it is about does.',onlyBy:'affected_person'}}}).facts?.undo)
   .toEqual({possible:true,how:'The person it is about does.',onlyBy:'affected_person'});
  expect(change({...FACTS,movesMoney:undefined})).toThrow(/movesMoney must be true or false/);
  expect(change({...FACTS,affects:'everyone'})).toThrow(/affects must be self, others or many/);
  expect(change({...FACTS,regulated:'yes'})).toThrow(/regulated must be true or false/);
  expect(change({...FACTS,changesControls:undefined})).toThrow(/changesControls must be true or false/);
  expect(change({...FACTS,decision:'yes'})).toThrow(/decision must be true or false/);
  // Always-a-person is answered every time: left out is refused, and so is an entry the list does not have.
  expect(change({undo:FACTS.undo,movesMoney:false,affects:'self',regulated:false,changesControls:false,decision:false})).toThrow(/always-a-person list/);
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
  // An open enum is kept only when the value is one of its listed codes, so the list is required.
  expect(output([f('status','enum','full')])).toThrow(/output\.status is an enum that does not list its values/);
  expect(output([f('rows','list','minimum','Rows.',{of:[f('status','enum','minimum')]})])).toThrow(/output\.rows\.status is an enum that does not list its values/);
  for(const values of [[],'pending',['pending',7],['']])expect(output([{...f('status','enum','full'),values}]),JSON.stringify(values)).toThrow(/lists values that are not a list of codes/);
  expect(declare({output:{shape:'object',audience:'self',fields:[f('status','enum','full','Where it stands.',{values:['pending']}),f('kind','enum','never')]}}).output.fields).toHaveLength(2);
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
 const STATUS=['pending','approved'];
 const OUT:ToolOutput={shape:'list',audience:'manager',fields:[
  f('requestId','id','never'),f('status','enum','full','Where it stands.',{values:STATUS}),f('leaveType','label','full','A leave type name.',{screen:'sensitive_label'}),
  f('balance','number','bands'),f('startDate','date','minimum'),f('appliedAt','datetime','minimum'),f('decidedAt','datetime','full'),
  f('tags','list','full','Short codes.',{values:['a','b']}),
  f('dates','list','minimum','Each day.',{of:[f('id','id','never'),f('date','date','minimum'),f('status','enum','full','Where the day stands.',{values:STATUS})]}),
  f('credit','object','minimum','A nested record.',{of:[f('accrualId','id','never'),f('remaining','number','bands'),
   f('settled','object','minimum','Nested again.',{of:[f('kind','enum','full','How it ended.',{values:['expired','paid_out']}),f('days','number','minimum')]})]}),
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
  // `tags` is held where an item is not one of the codes the field lists (the 2).
  expect(out.held).toEqual(['appliedAt','balance','credit.remaining','credit.settled.days','dates.date','leaveType','startDate','tags']);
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
   {status:'pending',leaveType:{held:'sensitive_label'},balance:{held:'bands'},startDate:{held:'minimum'},appliedAt:{held:'minimum'},decidedAt:null,
    tags:['a',{held:'not_as_declared'},null],
    dates:[{date:{held:'minimum'},status:'pending'}],credit:{remaining:{held:'bands'},settled:{kind:'expired',days:{held:'minimum'}}}},
   {status:'approved',leaveType:null,appliedAt:{held:'minimum'},dates:null,credit:null}]);
  const printed=[JSON.stringify(out),inspect(out,{depth:null,showHidden:true,getters:true}),String(out.value),`${JSON.stringify(out.value)}`];
  for(const text of printed)for(const secret of ['Fictional','12.625','3.875','1.125','99.375','2026-11-10','2026-11-03','2026-11-04','fictional'])
   expect(text,secret).not.toContain(secret);
 });

 it('keeps an open value open only when it is what its field declares, and seals it otherwise',()=>{
  const open:ToolOutput={shape:'object',audience:'self',fields:[f('flag','boolean','full'),f('status','enum','full','Where it stands.',{values:STATUS}),
   f('count','integer','full'),f('amount','number','full'),f('day','date','full'),f('at','datetime','full'),f('clock','time','full'),f('label','label','full'),
   f('codes','list','full','Short codes.',{values:['a','b']}),f('loose','list','full')]};
  const declared={flag:false,status:'approved',count:3,amount:2.5,day:'2026-11-10',at:new Date('2026-11-03T01:02:03.000Z'),clock:'09:30',label:'Fictional open label',
   codes:['a','b'],loose:[]};
  const kept=applyOutputClasses(open,declared);
  expect(kept.value).toEqual({...declared,at:'2026-11-03T01:02:03.000Z'});
  expect(kept.held).toEqual([]);
  // The same fields carrying something else: free text under an enum's name, a word where a flag is declared, a
  // list that never said what its items are.
  const free='Fictional-free-text-7719';
  const other={flag:free,status:free,count:3.5,amount:free,day:free,at:free,clock:free,label:7719.25,codes:['a',free],loose:[free,7719.25]};
  const sealed=applyOutputClasses(open,other),held={held:'not_as_declared'};
  expect(sealed.held).toEqual(['amount','at','clock','codes','count','day','flag','label','loose','status']);
  expect(sealed.removed).toEqual([]);
  expect(JSON.parse(JSON.stringify(sealed.value))).toEqual({flag:held,status:held,count:held,amount:held,day:held,at:held,clock:held,label:held,codes:['a',held],loose:[held,held]});
  for(const text of [JSON.stringify(sealed),inspect(sealed,{depth:null,showHidden:true,getters:true}),String(Object.values(sealed.value as object))])
   for(const leak of ['Fictional-free-text','7719','3.5'])expect(text,leak).not.toContain(leak);
  expect((sealed.value as Record<string,HeldValue>).status.reason).toBe('not_as_declared');
  // Nothing is lost: the product still reads exactly what the owner returned.
  expect(revealInProduct(sealed.value)).toEqual(other);
  // A value outside the listed codes is the same case as free text.
  expect(JSON.parse(JSON.stringify(applyOutputClasses(open,{status:'rejected',flag:1}).value))).toEqual({status:held,flag:held});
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
   ['sensitive_label','Fictional Hospitalisation Leave','Hospitalisation'],['minimum',true,'true'],['not_as_declared','Fictional-free-text-7719','free-text'],
   ['owner_sentence','Leave type "Fictional Hospitalisation Leave" may not go further negative than 2 days','Hospitalisation']];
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

describe('reading through a contract, up to the owner',()=>{
 it('answers bad input with a typed refusal and does not call the owner, for a read and a preview alike',async()=>{
  const read=declare(),preview=declare({name:'fixture.preview_thing',effect:'preview'}),before=calls.length;
  const bad:[string,unknown,string][]=[['a missing id',{},'id'],['a malformed id',{id:'not-an-id-0123'},'id'],['an unknown key',{id:THING.id,tenantId:'another-tenant-0456'},''],
   ['text',THING.id,''],['nothing',undefined,''],['null',null,''],['a list',[THING.id],'']];
  for(const [label,input,path] of bad)for(const [contract,invoke] of [[read,invokeRead],[preview,invokePreview]] as const){
   const result=await invoke(contract,ctx,input);
   expect(result,label).toMatchObject({ok:false,tool:contract.name,refusal:{kind:'invalid_input'}});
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

 it('declares a change\'s terms: no call, a revision, human inputs that are optional keys of its input, and its steps',()=>{
  const input=z.strictObject({id:z.guid(),reason:z.string().max(20).optional(),decision:z.enum(['yes','no']).optional()});
  const change=(over:Record<string,unknown>)=>()=>declare({name:'fixture.change_thing',effect:'change',facts:FACTS,input,...over});
  expect(change({call:(owner:typeof readThing,caller:Ctx,value:{id:string})=>owner(caller,value)})).toThrow(/a change has no call/);
  for(const revision of [undefined,0,1.5,1_000_001,'1'])expect(change({revision}),String(revision)).toThrow(/must declare its revision/);
  expect(change({humanInputs:'reason'})).toThrow(/humanInputs must list input keys/);
  expect(change({humanInputs:['reason','reason']})).toThrow(/names a key twice/);
  expect(change({humanInputs:['note']})).toThrow(/humanInputs.note is not a key of the input/);
  expect(change({humanInputs:['id']})).toThrow(/humanInputs.id must be optional/);
  expect(change({steps:{...STEPS,commit:undefined}})).toThrow(/steps.commit must be a function/);
  expect(change({steps:{...STEPS,undo:async()=>{}}})).toThrow(/a step the checkpoint does not know/);
  expect(change({steps:{...STEPS,unusual:{version:'Not A Version',read:async()=>false}}})).toThrow(/carry its version and its reader/);
  expect(change({steps:{...STEPS,approvers:async()=>[]}})).toThrow(/belongs to a decision contract/);
  const bound=declare({name:'fixture.change_thing',effect:'change',facts:{...FACTS,decision:true},input,revision:3,humanInputs:['reason','decision'],
   steps:{...STEPS,unusual:{version:'fixture.unusual:v1',read:async()=>false},approvers:async()=>[]}});
  expect(bound.change).toEqual({revision:3,humanInputs:['reason','decision'],steps:'bound',unusualVersion:'fixture.unusual:v1',approvers:true});
  expect(Object.isFrozen(bound.change)).toBe(true);
  for(const [key,value] of Object.entries(bound))if(key!=='input')expect(hasFunction(value),key).toBe(false);
  // A read or a preview has none of these.
  for(const extra of [{revision:1},{humanInputs:[]},{steps:STEPS}])expect(()=>declare(extra),JSON.stringify(Object.keys(extra))).toThrow(/only a change declares a revision/);
 });

 it('cannot invoke a change: the typed checkpoint refusal, before anything is validated or called',async()=>{
  const change=declare({name:'fixture.change_thing',effect:'change',facts:FACTS}),before=calls.length;
  for(const input of [{id:THING.id},{nonsense:true},undefined]){
   for(const invoke of [invokeRead,invokePreview]){
    const error=await rejection(invoke(change,ctx,input));
    expect(error).toBeInstanceOf(ToolCheckpointRequiredError);
    expect(error).toBeInstanceOf(ToolNotInvocableError);
    expect(error).toMatchObject({name:'ToolCheckpointRequiredError',tool:'fixture.change_thing',effect:'change',kind:'checkpoint_required'});
    expect((error as Error).message).toContain('Nothing was called');
   }
  }
  expect(calls.length).toBe(before);
  // The module offers two ways to run an owner, the read path and the preview path; neither runs a change.
  expect(Object.keys(kernel).filter(name=>/invoke|call|run|execute|perform|apply(?!OutputClasses)/i.test(name))).toEqual(['invokePreview','invokeRead']);
 });

 it('reaches a change\'s steps only through invokeChangeTx, which checks the input before any step and the login before a preview',async()=>{
  // No database here: every case below is answered before the login check, which is the first statement.
  const tx={} as Tx,locked:unknown[]=[];
  const steps={...STEPS,lock:async(_tx:Tx,_ctx:Ctx,input:unknown)=>{locked.push(input);}};
  const bound=declare({name:'fixture.change_thing',effect:'change',facts:FACTS,steps});
  expect(()=>invokeChangeTx(declare(),tx,ctx)).toThrow(ToolNotInvocableError);
  expect(()=>invokeChangeTx(declare(),tx,ctx)).toThrow(/is a read/);
  const pending=declare({name:'fixture.change_thing',effect:'change',facts:FACTS});
  expect(()=>invokeChangeTx(pending,tx,ctx)).toThrow(/has no checkpoint steps yet/);
  expect(()=>invokeChangeTx({...bound},tx,ctx)).toThrow(ToolContractError);
  const invocation=invokeChangeTx(bound,tx,ctx);
  for(const bad of [{},{id:'not-a-guid'},{id:THING.id,extra:true}]){
   await expect(invocation.lock(bad)).rejects.toBeInstanceOf(kernel.ToolChangeInputError);
   await expect(invocation.preview(bad)).rejects.toBeInstanceOf(kernel.ToolChangeInputError);
  }
  expect(locked).toEqual([]);
  // The lock is the owner's own and comes first at confirm: it gets the checked input and needs no login check.
  await invocation.lock({id:THING.id});
  expect(locked).toEqual([{id:THING.id}]);
  // The only way in: the module exports no other runner of a change.
  expect(Object.keys(kernel)).not.toContain('invokeChangeTx');
 });

 it('runs a read only as a read and a preview only as a preview, and refuses an object that only looks like a contract',async()=>{
  const read=declare(),preview=declare({name:'fixture.preview_thing',effect:'preview'}),before=calls.length;
  for(const [contract,wrong,effect,use] of [[preview,invokeRead,'preview','invokePreview'],[read,invokePreview,'read','invokeRead']] as const){
   const error=await rejection(wrong(contract,ctx,{id:THING.id}));
   expect(error).toBeInstanceOf(ToolNotInvocableError);
   expect(error).not.toBeInstanceOf(ToolCheckpointRequiredError);
   expect(error).toMatchObject({tool:contract.name,effect,kind:'wrong_effect'});
   expect((error as Error).message).toBe('Tool '+contract.name+' is a '+effect+'. Run it with '+use+'. Nothing was called.');
  }
  for(const invoke of [invokeRead,invokePreview]){
   const forged=await rejection(invoke({...declare()},ctx,{id:THING.id}));
   expect(forged).toBeInstanceOf(ToolContractError);
  }
  // A read that was relabelled after the fact is a different object, so it is not a contract either.
  const relabelled=await rejection(invokeRead({...declare({name:'fixture.change_thing',effect:'change',facts:FACTS}),effect:'read'},ctx,{id:THING.id}));
  expect(relabelled).toBeInstanceOf(ToolContractError);
  expect(calls.length).toBe(before);
 });
});

describe('the registry',()=>{
 const internal:ToolInternalRule[]=[{names:['helperTx'],reason:'Runs inside a caller\'s transaction.'}];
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
  // The marks are copied and frozen: editing the list a pack handed over changes nothing.
  expect(packTools('alpha')?.internal[0]).not.toBe(internal[0]);
  expect(Object.isFrozen(packTools('alpha')?.internal[0].names)).toBe(true);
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

 it('checks that a change is undone with changes of the same pack, and that an internal mark has a reason and names its exports',()=>{
  const read=inPack('zeta','read_thing');
  const undoneWith=(name:string)=>inPack('zeta','change_thing',{effect:'change',facts:{...FACTS,undo:{possible:true,how:'With another contract.',with:[name]}}});
  const refused=(registration:unknown)=>()=>registerPackTools(registration as Parameters<typeof registerPackTools>[0]);
  expect(refused({pack:'zeta',contracts:[read,undoneWith('zeta.missing_thing')],internal:[]})).toThrow(/which this pack does not register/);
  expect(refused({pack:'zeta',contracts:[read,undoneWith('zeta.read_thing')],internal:[]})).toThrow(/which is not a change/);
  for(const mark of [{names:['helperTx']},{names:['helperTx'],reason:' '},{reason:'No target.'},{reason:'Empty.',names:[]},{reason:'Not text.',names:['helperTx',7]},
   {reason:'Not a list.',names:'helperTx'},null])
   expect(refused({pack:'zeta',contracts:[read],internal:[mark]}),JSON.stringify(mark)).toThrow(/internal mark/);
  // A mark covers the exports it names and nothing else: no suffix, no pattern, alone or beside a list of names.
  for(const mark of [{reason:'Everything that ends in Tx.',suffix:'Tx'},{reason:'Both.',suffix:'Tx',names:['helperTx']},{reason:'A pattern.',pattern:'Tx$',names:['helperTx']}])
   expect(refused({pack:'zeta',contracts:[read],internal:[mark]}),JSON.stringify(mark)).toThrow(/a suffix or pattern is not accepted/);
  expect(packTools('zeta')).toBeUndefined();
 });

 it('keeps a pack\'s staff menu row only as an in-app href with its rule as two functions (P3-4)',()=>{
  const read=inPack('theta','read_thing');
  const shown=()=>false,presence=()=>null;
  const refused=(registration:unknown)=>()=>registerPackTools(registration as Parameters<typeof registerPackTools>[0]);
  for(const staffRow of [null,'/theta',{href:'/theta'},{href:'/theta',shown},{href:'/theta',presence},{href:'/theta',shown:true,presence},
   {href:'/theta',shown,presence:'select true'},{href:'theta',shown,presence},{href:'/Theta',shown,presence},{href:'//elsewhere.example/theta',shown,presence},
   {href:'/theta?x=1',shown,presence},{href:'/theta/',shown,presence},{href:'/theta',shown,presence,module:'theta'}])
   expect(refused({pack:'theta',contracts:[read],internal:[],staffRow}),JSON.stringify(staffRow)).toThrow(/staff row/);
  expect(packTools('theta')).toBeUndefined();
  // Absent, a pack has none; given, it is copied and frozen with the functions the pack handed over.
  registerPackTools({pack:'theta',contracts:[read],internal:[]});
  expect(packTools('theta')?.staffRow).toBeUndefined();
  expect('staffRow' in (packTools('theta') as object)).toBe(false);
  const row={href:'/theta/staff',shown,presence};
  registerPackTools({pack:'theta',contracts:[read],internal:[],staffRow:row});
  expect(packTools('theta')?.staffRow).toEqual(row);
  expect(packTools('theta')?.staffRow).not.toBe(row);
  expect(packTools('theta')?.staffRow?.shown).toBe(shown);
  expect(packTools('theta')?.staffRow?.presence).toBe(presence);
  expect(Object.isFrozen(packTools('theta')?.staffRow)).toBe(true);
 });
});

describe('the coverage check',()=>{
 const changeThing=async()=>1,helperTx=()=>1,buildSql=()=>1,sharedHelper=()=>1,later=()=>1;
 class FictionalError extends Error{}
 const facade={readThing,changeThing,helperTx,buildSql,sharedHelper,later,FictionalError,LIMIT:5,LABELS:['a']};
 const read=inPack('eta','read_thing');
 const internal:ToolInternalRule[]=[{names:['helperTx'],reason:'Runs inside a caller\'s transaction.'},{names:['sharedHelper'],reason:'A shared helper the facade re-exports.'}];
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

 it('a new export fails whatever its name ends in: another ...Tx is not covered by the one already listed',()=>{
  for(const name of ['freshHelperTx','otherBuildSql','helperTxAgain']){
   const coverage=cover({facade:{...facade,[name]:()=>1}});
   expect(coverage.problems,name).toEqual([expect.stringMatching(new RegExp('^'+name+' is exported by packs/eta/service\\.ts with no contract: .* Do not add it to the pending list$'))]);
   expect(coverage.internal.map(mark=>mark.name),name).toEqual(['helperTx','sharedHelper']);
   expect(coverage.pending,name).toContain(name);
  }
  // A mark that carries a suffix instead of names covers nothing, even when it is handed straight to the check.
  const bySuffix=cover({internal:[{suffix:'Tx',reason:'Everything that ends in Tx.'} as unknown as ToolInternalRule,{names:['sharedHelper'],reason:'A shared helper the facade re-exports.'}]});
  expect(bySuffix.internal.map(mark=>mark.name)).toEqual(['sharedHelper']);
  expect(bySuffix.problems).toEqual([expect.stringMatching(/^helperTx is exported by packs\/eta\/service\.ts with no contract/)]);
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
  expect(cover({internal:[...internal,{names:['readThing'],reason:'Also contracted.'}]}).problems).toEqual(['readThing has a contract (eta.read_thing) and is also marked internal: remove the mark']);
  expect(cover({internal:[...internal,{names:['sharedHelper'],reason:'Again.'}]}).problems).toEqual(['internal mark "sharedHelper" is listed twice']);
 });
});
