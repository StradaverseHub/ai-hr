/** AI-native S6b part B review (spec v33; ADR-0169 addendum of 14 December 2026): every field across the harness's
 * catalogue that may carry a leave type, claim type, claim item or pay item name is screened as one, so a type marked
 * sensitive never reaches the model through a field nobody screened. Two sources of type names are covered:
 *  - the semantic model's declared fields (core/semantic-model/generate.ts terasEntities, nested rows included): a field
 *    is a carrier when its name is one the model uses for type names, or its meaning says it names such a type. Every
 *    carrier must be `screen:'sensitive_label'`, and every screened field must read as a carrier, so the vocabulary and
 *    the marks stay in step. A new field named leaveType, or meant as "Claim item name.", fails here until screened. A
 *    field typed `name` in an entity whose names the turn never sends (every entity but the two whose administered names
 *    review M15 releases) is always a placeholder, so it needs no screen: the module rows' `name`, which may be a pay
 *    item's name, is one;
 *  - the two context tools with no entity that return type names, company_setup and setup_readiness: their paths are
 *    listed in CONTEXT_TYPE_NAME_PATHS, and their owners' output types still put the names at those paths.
 * And the other way (S6b follow-up, 15 December 2026): the only tool inputs where a type name's placeholder goes back to
 * the name are the ones declared as type names (SemanticInput.typeName, SUGGEST_TYPE_NAME_DETAILS), every binding the
 * native provider makes carries them, and the runner resolves nowhere else.
 * The disclosure itself is proved in test/harness-type-marks.test.ts and, with the real owners,
 * test/harness-turn-disclosure-db.test.ts. Pure: no database, no provider. */
import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {terasEntities} from '../core/semantic-model/generate';
import {CONTEXT_TYPE_NAME_PATHS} from '../core/semantic-model/entities-setup';
import {CONTEXT_TOOL_SPECS} from '../core/product-context/tools';
import type {SemanticField} from '../core/semantic-model/types';
import {SEMANTIC_READS} from '../core/semantic-model/entities';
import {TERAS_READS} from '../core/semantic-model/generate';
import {SUGGEST_TYPE_NAME_DETAILS,topicBindings,typeNameInputsOf} from '../core/harness/tools';
import type {TerasCapability} from '../core/explainers/capabilities';
import type {SessionContext} from '../db/client';

/** Field names the semantic model gives type names, and the names of shared leave groups and pools (S6b follow-up). */
const CARRIER_NAME=/^(leaveTypes?|claimTypes?|claimItems?|payItems?|sharedPoolName|claimTypeName|itemName|exclusions?|(?:shared)?(?:[Pp]ool|[Gg]roup)Names?|sharedGroups?|pools?)$/;
/** Meanings that say a field names a leave type, claim type, claim item, sub-claim or pay item (or pay pattern), or a
 * shared leave group or pool, whose name may tell as much as a type's (S6b follow-up). */
const CARRIER_MEANING=/\b(leave|claim)(?: or claim)? types?\b|\bclaim items?\b|\bsub-claims?\b|\bpay items?\b|\bpay patterns?\b|\bpay components?\b|\bshared (?:leave )?groups?\b|\bgroup(?:'s)? names?\b|\bpool(?:'s)? names?\b|\bleave pools?\b/i;
const TEXT_TYPES:ReadonlySet<SemanticField['type']>=new Set<SemanticField['type']>(['label','name','code','text','list']);

type Row=Readonly<{entity:string;path:string;field:SemanticField}>;
function leaves(entity:string,fields:readonly SemanticField[],path='',out:Row[]=[]):Row[]{
 for(const field of fields){
  const at=path?path+'.'+field.name:field.name;
  if(field.of)leaves(entity,field.of,at+'[]',out);else out.push({entity,path:at,field});
 }
 return out;
}
const ROWS=terasEntities().flatMap(entity=>leaves(entity.id,entity.fields));
const carries=(field:SemanticField)=>field.disclosure!=='never'&&TEXT_TYPES.has(field.type)&&(CARRIER_NAME.test(field.name)||CARRIER_MEANING.test(field.meaning));
/** The entities whose `name` fields a turn may send, for names in the caller's administered scope (core/harness/tools.ts
 * NAMED_OTHERS, review M15). Pinned against that source below. */
const NAMED_OTHERS=['absence','employment_profile'];
/** A carrier the turn can never send as written: a `name` field outside NAMED_OTHERS always leaves as a placeholder. */
const neverSent=(row:Row)=>row.field.type==='name'&&!NAMED_OTHERS.includes(row.entity);
const label=(row:Row)=>`${row.entity}:${row.path}`;

describe('every field that may carry a type name',()=>{
 it('is screened as one, across every entity the harness discloses by',()=>{
  expect(ROWS.length).toBeGreaterThan(300);
  const carriers=ROWS.filter(row=>carries(row.field));
  // The known carriers, so an empty filter cannot pass: leave balances, claims, module rows, explainers, decisions, loops.
  expect(carriers.length).toBeGreaterThan(30);
  for(const [entity,field] of [['leave_balance','leaveType'],['claim_status','claimType'],['entitlement_explanation','leaveType'],['setup_copilot','subject'],
   ['payroll_loop_setting','exclusion'],['leave_balance','sharedPoolName']] as const)
   expect(carriers.some(row=>row.entity===entity&&row.path.split('.').at(-1)===field),entity+' '+field).toBe(true);
  expect(carriers.filter(row=>row.field.screen!=='sensitive_label'&&!neverSent(row)).map(label)).toEqual([]);
  // The one carrier left unscreened on purpose, and why it may be: module_work never sends a name field.
  expect(carriers.filter(row=>row.field.screen!=='sensitive_label').map(label)).toEqual(['module_work:data[].name']);
  // S6b follow-up: a shared leave group's own name is a carrier, and screened.
  expect(carriers.filter(row=>row.entity==='shared_leave_group').map(row=>[row.path,row.field.screen])).toEqual([['groups[].name','sensitive_label'],['groups[].leaveTypes[].name','sensitive_label']]);
  expect(readFileSync('core/harness/tools.ts','utf8')).toContain(`const NAMED_OTHERS:ReadonlySet<EntityId>=new Set<EntityId>(['absence','employment_profile']);`);
 });
 it('and every screened field reads as one, so the marks and the vocabulary stay in step',()=>{
  const screened=ROWS.filter(row=>row.field.screen==='sensitive_label');
  expect(screened.length).toBeGreaterThan(30);
  expect(screened.filter(row=>!carries(row.field)).map(label)).toEqual([]);
  // A screened field is never one the model may not read at all, nor a container: the screen applies to its strings.
  expect(screened.filter(row=>row.field.disclosure==='never'||row.field.of).map(label)).toEqual([]);
 });
 it('catches a new unscreened carrier, by name or by meaning',()=>{
  const field=(name:string,meaning:string):SemanticField=>({name,type:'label',disclosure:'full',meaning});
  for(const added of [field('leaveType','A type.'),field('typeLabel','Claim item name.'),field('component','The pay item it pays.'),field('pool','Leave type whose pool it shares.'),
   field('name','The shared leave group\'s name.'),field('label','The group\'s name, as configured.'),field('poolName','Where it draws from.'),field('title','The pool name.')])
   expect(carries(added),added.name).toBe(true);
  for(const ordinary of [field('status','Where the record stands.'),field('company','Company the record belongs to.'),field('cycleName','Pay cycle name.'),
   field('holidayGroupName','Holiday calendar.'),field('withheldBecause','Why the group is not shown.')])
   expect(carries(ordinary),ordinary.name).toBe(false);
 });
});

describe('the context tools with no entity',()=>{
 it('list exactly the paths where company_setup and setup_readiness return type names',()=>{
  expect(CONTEXT_TYPE_NAME_PATHS).toEqual({company_setup:['leaveTypes[].code','leaveTypes[].name'],setup_readiness:['modules.leave.types[].name']});
  for(const tool of Object.keys(CONTEXT_TYPE_NAME_PATHS))expect(Object.keys(CONTEXT_TOOL_SPECS),tool).toContain(tool);
 });
 it('match the owners\' output types: a renamed field fails here before it goes unscreened',()=>{
  const setup=readFileSync('core/product-context/company-setup.ts','utf8'),readiness=readFileSync('core/product-context/module-readiness.ts','utf8'),
   summary=readFileSync('core/product-context/setup-readiness.ts','utf8');
  for(const source of [setup,readiness,summary])expect(source.length).toBeGreaterThan(500);
  expect(setup).toMatch(/\bleaveTypes:readonly Readonly<\{code:string;name:string;paid:boolean\}>\[\];/);
  expect(setup).toMatch(/leaveTypes:Object\.freeze\(types\.map\(type=>Object\.freeze\(\{code:type\.code,name:type\.name,paid:type\.paid\}\)\)\)/);
  expect(summary).toMatch(/\bmodules:ModuleReadiness;/);
  expect(readiness).toMatch(/export type ModuleReadiness=Readonly<\{leave:LeaveReadiness\|null;/);
  expect(readiness).toMatch(/export type LeaveReadiness=Readonly<\{\n types:readonly Readonly<\{name:string;status:/);
  // The other context tools return no type name of the tenant's: destinations, guides, actions and the approval queue
  // (which has its own declared entity, checked above).
  expect(Object.keys(CONTEXT_TOOL_SPECS).filter(name=>!(name in CONTEXT_TYPE_NAME_PATHS)).sort())
   .toEqual(['approval_queue','available_actions','product_destinations','product_guidance']);
 });
});

describe('the tool inputs that take a type name (S6b follow-up)',()=>{
 const READS=[...SEMANTIC_READS,...TERAS_READS];
 it('are exactly the two explainers\' type inputs, and every input named for a type is one of them',()=>{
  const flagged=READS.flatMap(read=>typeNameInputsOf(read).map(name=>read.name+'.'+name)).sort();
  expect(flagged).toEqual(['explain_claim_limit.claim_type','explain_leave_entitlement.leave_type']);
  // A new input named for a type fails here until it is declared (or shown to be an identifier handle).
  const named=READS.flatMap(read=>read.input.filter(input=>!input.identifier&&/(^|_)(leave_type|claim_type|claim_item|pay_item|pay_component)s?$/.test(input.name))
   .map(input=>read.name+'.'+input.name)).sort();
  expect(named).toEqual(flagged);
  // An input whose words select what the owner returns never takes a name.
  for(const [read,input] of [['my_policy_handbook','topic'],['product_capabilities','area']] as const){
   const row=READS.find(item=>item.name===read);
   if(row){expect(row.input.some(item=>item.name===input),read).toBe(true);expect(typeNameInputsOf(row),read).toEqual([]);}
  }
  expect(READS.some(read=>read.name==='my_policy_handbook')).toBe(true);
  expect(SUGGEST_TYPE_NAME_DETAILS).toEqual(['details.leaveType','details.claimType','details.claimItem']);
 });
 it('follow the topic a topic tool is called with',()=>{
  const capabilities=['explain_leave_entitlement','explain_claim_limit','explain_pay_difference'].map(name=>({name})) as unknown as TerasCapability[];
  const [why]=topicBindings({} as SessionContext,capabilities,{companyId:'00000000-0000-4000-8000-0000000000dd'});
  expect(why.name).toBe('explain_why');
  expect(why.typeNameInputs?.({topic:'leave_entitlement'})).toEqual(['leave_type']);
  expect(why.typeNameInputs?.({topic:'claim_limit'})).toEqual(['claim_type']);
  for(const topic of ['pay_difference','not_a_topic',undefined])expect(why.typeNameInputs?.({topic}),String(topic)).toEqual([]);
 });
 it('are carried by every binding the native provider makes, and the runner resolves a type name nowhere else',()=>{
  const tools=readFileSync('core/harness/tools.ts','utf8'),runner=readFileSync('core/harness/runner.ts','utf8');
  expect(tools.length).toBeGreaterThan(5000);expect(runner.length).toBeGreaterThan(5000);
  // The semantic reads and the step 4 capabilities, from their declarations; suggest_action, from its three details.
  expect(tools.match(/typeNameInputs:\(\)=>typeNameInputsOf\(declared\),/g)).toHaveLength(2);
  expect(tools).toContain('typeNameInputs:()=>SUGGEST_TYPE_NAME_DETAILS,');
  expect(tools).toContain('typeNameInputs:input=>{const read=topicRead(tool.name,input.topic);return read?typeNameInputsOf(read):[];},');
  expect(runner).toContain('ledger.toolArguments(input,binding.typeNameInputs?.(input)??[])');
  expect(runner).not.toMatch(/typeNameText|mapStrings\(input/);
 });
});
