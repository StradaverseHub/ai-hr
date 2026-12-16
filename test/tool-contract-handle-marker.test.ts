/** AI-native rebuild, slice S7 — the handle marker on a tool contract's output field (core/tool-contract/field.ts; ADR
 * 2026-12-14, S7 addendum, section 2, and section 14, revision 1). No database: the registered contracts, the kernel's
 * own output classes and the catalogue's disclosure, with fictional values.
 *
 *  - every marker on a registered contract matches core/agent-run/handles.ts AGENT_HANDLES, both ways, and sits on a
 *    record id classed `never` (leave.balance's leaveTypeId, a leave type, is the only one);
 *  - defineTool refuses a marker anywhere else (a field of another type or class, a kind that is not one), at any depth,
 *    and still refuses a record id or typed text of any class but `never`;
 *  - applyOutputClasses holds a marked record id as `record_id` with its kind; an unmarked `never` field is removed as
 *    before, and so is a marked one whose value is not a string;
 *  - discloseFixedReply with no handle issuer (every caller but the agent runner) leaves it held, a marker with no
 *    value; with the runner's per-unit table it leaves as that table's handle, the same record as the same handle, and a
 *    path or kind the table does not declare, or a full table, keeps it held. */
import {describe,expect,it} from 'vitest';
import {z} from 'zod';
import {AGENT_HANDLES,HandleTable,declaredHandle} from '../core/agent-run/handles';
import {HANDLE_KINDS,HANDLE_MAX_PER_UNIT,HANDLE_PATTERN} from '../core/agent-run/planner-contract';
import {DisclosureLedger} from '../core/harness/disclosure';
import {discloseFixedReply,type FixedToolReply} from '../core/tool-catalogue';
import {HeldValue,ToolContractError,applyOutputClasses,defineTool,heldKind,listTools,revealHeld,toolByName,type ToolDefinition,type ToolField,
 type ToolOutput,type ToolOwner} from '../core/tool-contract';
import type {DisclosureClass,FieldType} from '../core/semantic-model/types';
import '../packs/register-tools';
import {openDisclosure} from './helpers/turn-disclosure';

const RUN='5b0c3c1e-7a51-4c3f-9d0e-2f1a4b6c8d90';
const TYPE_A='aaaa1111-1111-4111-8111-11111111111a',TYPE_B='bbbb2222-2222-4222-8222-22222222222b';
const f=(name:string,type:FieldType,disclosure:DisclosureClass,extra:Partial<Pick<ToolField,'of'|'handle'|'values'|'screen'>>={}):ToolField=>
 ({name,type,disclosure,meaning:'A fictional field.',...extra});
async function readThing():Promise<unknown>{return null;}
/** A fictional read whose output is `fields` (defineTool checks it; nothing is registered). */
const declare=(fields:readonly unknown[])=>defineTool({name:'fixture.read_thing',pack:'fixture',effect:'read',purpose:'Reads one fictional thing.',
 owner:'packs/fixture/service.ts#readThing',ownerFunction:readThing,input:z.strictObject({}),call:(owner:typeof readThing)=>owner(),
 output:{shape:'list',audience:'self',fields}} as unknown as ToolDefinition<z.ZodType,ToolOwner>);
type Marker=Readonly<{contract:string;path:string;kind:string;type:string;disclosure:string}>;
function markersOf(contract:string,fields:readonly ToolField[],prefix=''):Marker[]{
 return fields.flatMap(field=>{
  const path=prefix?prefix+'.'+field.name:field.name;
  const own=field.handle!==undefined?[{contract,path,kind:String(field.handle),type:field.type,disclosure:field.disclosure}]:[];
  return [...own,...(field.of?markersOf(contract,field.of,path):[])];
 });
}
const byKey=(a:Readonly<{contract:string;path:string}>,b:Readonly<{contract:string;path:string}>)=>(a.contract+' '+a.path).localeCompare(b.contract+' '+b.path);

describe('the markers on the registered contracts',()=>{
 it('match AGENT_HANDLES both ways, each on a record id classed never',()=>{
  const contracts=listTools();
  expect(contracts.map(contract=>contract.name)).toContain('leave.balance');
  const marked=contracts.flatMap(contract=>markersOf(contract.name,contract.output.fields)).sort(byKey);
  // The one marker S7 adds, written out: a leave type's id on the caller's own balance rows.
  expect(marked).toEqual([{contract:'leave.balance',path:'leaveTypeId',kind:'leave_type',type:'id',disclosure:'never'}]);
  const declared=Object.entries(AGENT_HANDLES).flatMap(([contract,paths])=>Object.entries(paths).map(([path,kind])=>({contract,path,kind}))).sort(byKey);
  expect(declared.length).toBeGreaterThan(0);
  expect(marked.map(({contract,path,kind})=>({contract,path,kind}))).toEqual(declared);
  for(const entry of declared){
   expect(toolByName(entry.contract),entry.contract).toBeDefined();
   expect(HANDLE_KINDS).toContain(entry.kind);
   expect(declaredHandle(entry.contract,entry.path)).toBe(entry.kind);
  }
  expect(declaredHandle('leave.balance','leaveType')).toBeNull();
  expect(declaredHandle('leave.preview_application','leaveTypeId')).toBeNull();
 });
});

describe('declaring a marker',()=>{
 it('accepts one on a record id classed never, and keeps its class',()=>{
  const contract=declare([f('typeId','id','never',{handle:'leave_type'}),f('rows','list','minimum',{of:[f('personId','id','never',{handle:'employment'})]})]);
  expect(contract.output.fields[0]).toMatchObject({name:'typeId',type:'id',disclosure:'never',handle:'leave_type'});
  expect(contract.output.fields[1].of?.[0]).toMatchObject({name:'personId',disclosure:'never',handle:'employment'});
 });
 it('refuses one anywhere else, at any depth, and still refuses an id or typed text that may leave',()=>{
  const cases:[string,readonly unknown[],RegExp][]=[
   ['a marker on a figure',[f('figure','number','never',{handle:'leave_type'})],/output\.figure carries a handle marker, which only a record id classed never may carry/],
   ['a marker on typed text',[f('note','text','never',{handle:'leave_request'})],/output\.note carries a handle marker, which only a record id classed never/],
   ['a marker on a label',[f('label','label','full',{handle:'leave_type'})],/output\.label carries a handle marker/],
   ['a kind that is not one',[f('typeId','id','never',{handle:'person' as never})],/output\.typeId carries a handle marker of no known kind/],
   ['a kind that is not a string',[{...f('typeId','id','never'),handle:7}],/output\.typeId carries a handle marker of no known kind/],
   ['a nested marker of no known kind',[f('rows','list','minimum',{of:[f('typeId','id','never',{handle:'payslip' as never})]})],
    /output\.rows\.typeId carries a handle marker of no known kind/],
   ['a nested marker on a figure',[f('rows','list','minimum',{of:[f('days','number','bands',{handle:'leave_type'})]})],
    /output\.rows\.days carries a handle marker, which only a record id classed never/],
   // The rule before the marker: an id classed anything but never is refused as it always was, marked or not.
   ['a marked id that may leave',[f('typeId','id','full',{handle:'leave_type'})],/output\.typeId is a record id or free text a person typed, so its class must be never/],
   ['an unmarked id that may leave',[f('typeId','id','minimum')],/class must be never/],
   ['typed text that may leave',[f('reason','text','bands')],/class must be never/],
  ];
  for(const [label,fields,message] of cases){
   expect(()=>declare(fields),label).toThrow(ToolContractError);
   expect(()=>declare(fields),label).toThrow(message);
  }
 });
});

const OUTPUT:ToolOutput={shape:'list',audience:'self',fields:[f('typeId','id','never',{handle:'leave_type'}),f('otherId','id','never'),
 f('name','label','full'),f('rows','list','minimum',{of:[f('typeId','id','never',{handle:'leave_type'})]})]};

describe('applying the output classes',()=>{
 it('holds a marked record id as record_id with its kind, and removes an unmarked never field as before',()=>{
  const classified=applyOutputClasses(OUTPUT,[{typeId:TYPE_A,otherId:TYPE_B,name:'Fictional Leave',rows:[{typeId:TYPE_B}]},{typeId:7,otherId:TYPE_A,name:'Other'}]);
  const rows=classified.value as readonly Readonly<Record<string,unknown>>[];
  expect(rows).toHaveLength(2);
  const held=rows[0].typeId as HeldValue;
  expect(held).toBeInstanceOf(HeldValue);
  expect(held.reason).toBe('record_id');
  expect(heldKind(held)).toBe('leave_type');
  expect(revealHeld(held)).toBe(TYPE_A);
  const nested=(rows[0].rows as readonly Readonly<Record<string,unknown>>[])[0].typeId as HeldValue;
  expect(nested.reason).toBe('record_id');
  expect(revealHeld(nested)).toBe(TYPE_B);
  expect(Object.keys(rows[0]).sort()).toEqual(['name','rows','typeId']);
  // A marked field whose value is not a record id is removed like any never field.
  expect(Object.keys(rows[1]).sort()).toEqual(['name']);
  expect(classified.held).toEqual(['rows.typeId','typeId']);
  expect(classified.removed.map(removal=>[removal.path,removal.reason]).sort()).toEqual([['otherId','never'],['typeId','never']]);
  // It travels as a marker with no value.
  const text=JSON.stringify(classified);
  expect(text).not.toContain(TYPE_A);
  expect(text).not.toContain(TYPE_B);
  expect(JSON.parse(JSON.stringify(rows[0].typeId))).toEqual({held:'record_id'});
  // A held value made any other way has no kind.
  expect(heldKind(new HeldValue('record_id',TYPE_A))).toBeNull();
 });
});

describe('disclosing a reply',()=>{
 const balance=():FixedToolReply=>{
  const found=toolByName('leave.balance');
  if(!found)throw Error('leave.balance is not registered');
  return Object.freeze({ok:true as const,tool:'read' as const,name:'leave.balance',output:applyOutputClasses(found.output,[
   {leaveTypeId:TYPE_A,leaveType:'Fictional Open Leave',annualLeave:true,canApplyFor:12,pending:0},
   {leaveTypeId:TYPE_B,leaveType:'Fictional Other Leave',annualLeave:false,canApplyFor:3,pending:1},
   {leaveTypeId:TYPE_A.toUpperCase(),leaveType:'Fictional Open Leave',annualLeave:true,canApplyFor:12,pending:0},
  ])});
 };
 const rowsOf=(reply:FixedToolReply,issuer:HandleTable['issuer']|null)=>{
  const done=discloseFixedReply(reply,toolByName('leave.balance')?.output,new DisclosureLedger('agent-run:test'),openDisclosure('Fictional Open Leave'),issuer);
  if(!done.reply.ok)throw Error('refused');
  return {rows:done.reply.output as readonly Readonly<Record<string,unknown>>[],text:JSON.stringify(done.reply)};
 };
 it('with no handle issuer, leaves the record id held: a marker with no value',()=>{
  const {rows,text}=rowsOf(balance(),null);
  expect(rows).toHaveLength(3);
  for(const row of rows){expect(row.leaveTypeId).toBeInstanceOf(HeldValue);expect((row.leaveTypeId as HeldValue).reason).toBe('record_id');}
  expect(text.match(/\{"held":"record_id"\}/g)).toHaveLength(3);
  expect(text).not.toContain(TYPE_A);
  expect(text).not.toMatch(/"H\d+-/);
 });
 it('with the runner\'s table, sends each record as its handle, the same record as the same handle',()=>{
  const table=new HandleTable(RUN,0);
  // The goal's handle comes first, as the runner issues it: the same type in a reply is that handle.
  const goalType=table.issue('leave_type',TYPE_A);
  expect(goalType).toBe('H1-'+table.tag);
  const {rows,text}=rowsOf(balance(),table.issuer);
  expect(rows.map(row=>row.leaveTypeId)).toEqual([goalType,'H2-'+table.tag,goalType]);
  for(const row of rows)expect(String(row.leaveTypeId)).toMatch(HANDLE_PATTERN);
  expect(table.size).toBe(2);
  expect(text).not.toContain(TYPE_A);
  expect(text).not.toContain(TYPE_B);
  expect(text).not.toContain(TYPE_A.toUpperCase());
  // The type's name, released, still goes on beside it.
  expect(rows[0].leaveType).toBe('Fictional Open Leave');
 });
 it('keeps it held at a path or of a kind the table does not declare, or once the table is full',()=>{
  const table=new HandleTable(RUN,1);
  expect(table.issuer('leave.team_away','leaveTypeId','leave_type',TYPE_A)).toBeNull();
  expect(table.issuer('leave.balance','leaveType','leave_type',TYPE_A)).toBeNull();
  expect(table.issuer('leave.balance','leaveTypeId','employment',TYPE_A)).toBeNull();
  expect(table.issuer('leave.balance','leaveTypeId','leave_type','not-a-record-id')).toBeNull();
  expect(table.size).toBe(0);
  // A marker the issuer was not told of (null) takes the declared kind.
  expect(table.issuer('leave.balance','leaveTypeId',null,TYPE_A)).toBe('H1-'+table.tag);
  for(let n=2;n<=HANDLE_MAX_PER_UNIT;n++)table.issue('employment','00000000-0000-4000-8000-'+String(n).padStart(12,'0'));
  expect(table.size).toBe(HANDLE_MAX_PER_UNIT);
  const {rows,text}=rowsOf(balance(),table.issuer);
  // TYPE_A has its handle already; TYPE_B would need a 65th, so it stays held.
  expect(rows.map(row=>row.leaveTypeId instanceof HeldValue?'held':row.leaveTypeId)).toEqual(['H1-'+table.tag,'held','H1-'+table.tag]);
  expect(text).not.toContain(TYPE_B);
 });
});
