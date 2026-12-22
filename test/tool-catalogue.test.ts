/** AI-native rebuild, slice S2 — the tool catalogue, the caller filter's rules and the five fixed tools, with no
 * database.
 *
 *  1. The Leave catalogue is generated from the registered contracts and pinned: test/tool-catalogue/leave-catalogue.json.
 *     Same input, same bytes, sorted by name; an input schema is a closed JSON Schema object.
 *  2. The fixed tools' definitions are what a provider's tool-calling interface takes, with short descriptions.
 *  3. The caller filter, without its one query: a pack must be active and in the menu, and the caller's menu must
 *     offer the tool's area. The billable Claims module shows the entitlement rules, for its own tools too; the
 *     Leave pack shows the menu areas, and Leave Credit History its paid `toil` add-on. Every registered contract sits
 *     on a real menu row whose role rule matches its area, and every module the shell inventory puts on that row is
 *     declared. Every doubt hides.
 *  4. find: words, not a model; deterministic; at most FIND_LIMIT matches.
 *  5. The fixed tools in an empty session: everything is unknown, nothing echoes what was sent.
 *
 * The session's query, the read budget, tenant isolation and the tools as real fixture users are in
 * test/tool-catalogue-db.test.ts. */
import {readFileSync} from 'node:fs';
import {afterEach,describe,expect,it} from 'vitest';
import {z} from 'zod';
import {ADDITIONAL_ROWS,GROUPS,MODULE_OF_HREF,RECRUITMENT_ROW,isCollapsible} from '../lib/navigation/shell-inventory';
import {V9_NAVIGATION} from '../lib/lifecycle-v9-navigation';
import {FIND_LIMIT,FIXED_TOOLS,FIXED_TOOL_NAMES,TOOL_MENU_AREAS,TOOL_MENU_ENTRIES,TOOL_MODULES,ToolCatalogueError,ToolSessionError,callFixedTool,callerToolCandidates,catalogueEntry,
 describeTool,findTool,inputJsonSchema,menuOffer,menuOffers,openToolSession,packInMenu,previewTool,readTool,runTool,searchCatalogue,toolCatalogue,type MenuArea,
 type ToolSession} from '../core/tool-catalogue';
import {defineTool,listTools,packTools,toolByName,toolPacks,type ToolContract,type ToolDefinition,type ToolOwner} from '../core/tool-contract';

type Ctx=Parameters<typeof callerToolCandidates>[0];
const TENANT='00000000-0000-4000-8000-00000000c0a1',OTHER_TENANT='00000000-0000-4000-8000-00000000c0a2';
const COMPANY='00000000-0000-4000-8000-00000000c0b1',OTHER_COMPANY='00000000-0000-4000-8000-00000000c0b2';
const USER='00000000-0000-4000-8000-00000000c0c1',PERSON='00000000-0000-4000-8000-00000000c0d1';
const snapshot=(over:Record<string,unknown>={})=>({tenantId:TENANT,enabledModules:[] as string[],scopedModules:{} as Record<string,string[]>,settings:{},tenantStatus:'active',...over});
const caller=(roles:string[],over:Partial<Ctx>&{snapshot?:Record<string,unknown>}={}):Ctx=>{
 const {snapshot:snap,...rest}=over;
 return {tenantId:TENANT,userId:USER,personId:PERSON,roles,grants:roles.map(role=>({role,companyId:null})),entitlements:snapshot(snap) as Ctx['entitlements'],...rest} as Ctx;
};
const names=(ctx:Ctx,companyId=COMPANY)=>callerToolCandidates(ctx,companyId).map(entry=>entry.name);

// Where each Leave tool sits in the menu, by name. Written out here from the menu, not read from the code under test.
const LEAVE_OWN=['leave.apply','leave.balance','leave.cancel_own_request','leave.edit_own_request','leave.preview_application','leave.request_cancellation'];
// My Leave › Leave Credit History: an own page too, offered only with the paid `toil` add-on.
const LEAVE_CREDIT=['leave.own_credit_history'];
const LEAVE_TEAM=['leave.team_away'];
const LEAVE_APPROVALS=['leave.decide_request','leave.requests_to_decide','leave.team_presence_for_request'];
const LEAVE_ADMIN=['leave.set_team_minimum','leave.team_minimums'];
const sorted=(...lists:string[][])=>lists.flat().sort();
const ALL_LEAVE=sorted(LEAVE_OWN,LEAVE_CREDIT,LEAVE_TEAM,LEAVE_APPROVALS,LEAVE_ADMIN);
const WITHOUT_TOIL=sorted(LEAVE_OWN,LEAVE_TEAM,LEAVE_APPROVALS,LEAVE_ADMIN);
// Claims (phase 1): My Claims and Approvals, offered only where the billable module is active.
const CLAIMS_OWN=['claims.cancel_own_request','claims.own_limits','claims.own_statuses','claims.submit_own_draft'];
const CLAIMS_APPROVALS=['claims.decide_request','claims.requests_to_decide'];
const ALL_CLAIMS=sorted(CLAIMS_OWN,CLAIMS_APPROVALS);
const CLAIMS={enabledModules:['claims']};
// Attendance (phase 1): offered only where the billable module is active.
const ATTENDANCE_OWN=['attendance.cancel_own_request','attendance.own_requests','attendance.request_correction'];
const ATTENDANCE_TEAM=['attendance.decide_request','attendance.team_today'];
const ATTENDANCE_ADMIN=['attendance.applications','attendance.month_summary'];
const ALL_ATTENDANCE=sorted(ATTENDANCE_OWN,ATTENDANCE_TEAM,ATTENDANCE_ADMIN);
// Payroll (phase 1): offered only where the billable module is active.
const PAYROLL_OWN=['payroll.own_next_payday'];
const PAYROLL_ADMIN=['payroll.draft_checks','payroll.readiness','payroll.run_gaps','payroll.runs','payroll.skipped_employees','payroll.start_run','payroll.tax_holds','payroll.unpaid_transactions'];
const ALL_PAYROLL=sorted(PAYROLL_OWN,PAYROLL_ADMIN);
// Time Off In Lieu needs Leave and Attendance (packs/catalog.ts).
const TOIL={enabledModules:['attendance','toil']};
// Employees (phase 2): a core module, so it needs no snapshot. P2-1: every administrator has the documents read, from
// Personnel. P2-2: everyone with a person record has their own profile (My Profile); Approvals has the profile requests
// (managerUp, like every Approvals row: the owner itself answers a manager with nothing); Personnel the document details.
const EMPLOYEES_OWN=['employees.own_profile_gaps','employees.own_profile_requests','employees.request_profile_change'];
const EMPLOYEES_APPROVALS=['employees.profile_requests_to_decide','employees.reject_profile_request'];
const EMPLOYEES_ADMIN=['employees.compliance_deadlines','employees.delete_document','employees.documents','employees.update_document_details'];
const ALL_EMPLOYEES=sorted(EMPLOYEES_OWN,EMPLOYEES_APPROVALS,EMPLOYEES_ADMIN);
const EMPLOYEES_NO_PERSON=sorted(EMPLOYEES_APPROVALS,EMPLOYEES_ADMIN);
// Lifecycle (phase 3, P3-1): the one read sits on My onboarding & offboarding, the person's own page, offered only where the
// billable On/Off Boarding module is active. The owner shows each person only their own case and the work assigned to them.
const LIFECYCLE_OWN=['lifecycle.my_work'];
const LIFECYCLE={enabledModules:['lifecycle']};
// Lifecycle (phase 3, P3-5): the open cases on HR's registers sit on the registers' staff row, /lifecycle/v9 (New Joiners,
// the page Leavers is a view of). The menu shows it only to a login On/Off Boarding's access gives one of the registers,
// which no grant alone decides: every login is left to the session's one statement (test/lifecycle-registers-tool-contract-db.test.ts).
const LIFECYCLE_STAFF=['lifecycle.open_cases'];
// Performance (phase 4, P4-1): the two reads sit on My Performance, the person's own page, reached from Performance &
// Talent and offered only where the billable Performance module is active. The owners read the person's own records only.
const PERFORMANCE_OWN=['performance.own_check_ins','performance.own_goals'];
const PERFORMANCE={enabledModules:['performance']};
// Recruitment (phase 3, P3-2): the two reads sit on My referrals, the person's own page, offered only where the billable
// Recruitment module is active. The owners answer each person with their own referrals and their own portal, nothing else.
const RECRUITMENT_OWN=['recruitment.own_referrals','recruitment.referral_jobs'];
const RECRUITMENT={enabledModules:['recruitment']};
// Recruitment (phase 3, P3-4): Recruitment › Approvals sits on the module's staff row, /recruitment. The menu shows that
// row to a Recruitment administrator (hr_admin, super_admin, recruiting_partner: grants only, so no query) or to a login on
// a job team, an interview or an approval step, which only the session's one statement can answer
// (test/tool-catalogue-db.test.ts). Before that statement such a login is not offered the tool.
const RECRUITMENT_STAFF=['recruitment.my_approvals'];
// Rewards (phase 4, P4-2): the one read sits on Approvals, beside its Rewards card, offered only where the billable Rewards
// module is active. Approvals is managerUp, so a manager or an administrator is offered it; the owner itself answers each
// caller with the reviews at their own approval step only. A step holder who is neither is not offered it yet (fail closed).
const REWARDS_APPROVALS=['rewards.reviews_waiting'];
const REWARDS={enabledModules:['rewards']};

// Every row of the shell's menu inventory, by href, with the role rule its row and its group put on it: each place an
// href appears, so that a page listed twice must carry the same rule in both.
type MenuRow={adminOnly:boolean;managerUp:boolean};
const MENU_ROWS=new Map<string,MenuRow[]>();
for(const group of GROUPS)for(const row of group.items)for(const item of isCollapsible(row)?row.children:[row])
 MENU_ROWS.set(item.href,[...MENU_ROWS.get(item.href)??[],{adminOnly:item.adminOnly===true||group.adminOnly===true,managerUp:item.managerUp===true||group.managerUp===true}]);
// The rows the menu places on their own (ADDITIONAL_ROWS), such as My Payslips.
for(const item of ADDITIONAL_ROWS)MENU_ROWS.set(item.href,[...MENU_ROWS.get(item.href)??[],{adminOnly:item.adminOnly===true,managerUp:item.managerUp===true}]);
// The menu's own rule for each area: an own page has no role rule, My Team and Approvals are managerUp, administration
// is adminOnly.
// A module's staff row carries neither flag: its pack's own rule decides it (checked below).
const AREA_ROWS:Readonly<Record<MenuArea,MenuRow>>={own_record:{adminOnly:false,managerUp:false},team:{adminOnly:false,managerUp:true},
 approvals:{adminOnly:false,managerUp:true},admin:{adminOnly:true,managerUp:false},module_staff:{adminOnly:false,managerUp:false}};

// A contract for the schema checks only: declared, never registered, its owner never called.
async function fixtureOwner(){return {label:'Fictional claim label'};}

const killBefore=process.env.MODULE_KILL;
afterEach(()=>{if(killBefore===undefined)delete process.env.MODULE_KILL;else process.env.MODULE_KILL=killBefore;});

describe('the catalogue',()=>{
 it('matches the pinned Leave catalogue, byte for byte',()=>{
  const pinned=readFileSync(new URL('./tool-catalogue/leave-catalogue.json',import.meta.url),'utf8');
  expect(JSON.parse(JSON.stringify(toolCatalogue('leave')))).toEqual(JSON.parse(pinned));
  // Key order too: the same contracts give the same bytes.
  expect(JSON.stringify(toolCatalogue('leave'),null,1)+'\n').toBe(pinned);
  expect(JSON.parse(pinned)).toHaveLength(13);
 });

 it('matches the pinned Attendance, Claims, Employees and Payroll catalogues, byte for byte',()=>{
  for(const [pack,count] of [['attendance',7],['claims',6],['employees',9],['lifecycle',2],['payroll',9],['performance',2],['recruitment',3],['rewards',1]] as const){
   const pinned=readFileSync(new URL('./tool-catalogue/'+pack+'-catalogue.json',import.meta.url),'utf8');
   expect(JSON.stringify(toolCatalogue(pack),null,1)+'\n',pack).toBe(pinned);
   expect(JSON.parse(pinned),pack).toHaveLength(count);
  }
 });

 it('is deterministic, sorted by name, frozen and built once per contract',()=>{
  const first=JSON.stringify(toolCatalogue()),again=JSON.stringify(toolCatalogue());
  expect(again).toBe(first);
  const all=toolCatalogue();
  expect(toolPacks()).toEqual(['attendance','claims','employees','leave','lifecycle','payroll','performance','recruitment','rewards']);
  expect(all.map(entry=>entry.name)).toEqual(sorted(ALL_ATTENDANCE,ALL_CLAIMS,ALL_EMPLOYEES,ALL_LEAVE,LIFECYCLE_OWN,LIFECYCLE_STAFF,ALL_PAYROLL,PERFORMANCE_OWN,RECRUITMENT_OWN,RECRUITMENT_STAFF,REWARDS_APPROVALS));
  expect(all.map(entry=>entry.name)).toEqual(listTools().map(contract=>contract.name));
  for(const entry of all){
   expect(Object.isFrozen(entry)).toBe(true);
   expect(Object.isFrozen(entry.input.properties)).toBe(true);
   expect(Object.isFrozen(entry.output.fields)).toBe(true);
   expect(catalogueEntry(toolByName(entry.name) as ToolContract)).toBe(entry);
  }
 });

 it('writes each input as a closed object, with a format instead of its pattern',()=>{
  for(const entry of toolCatalogue('leave')){
   expect(entry.input.type,entry.name).toBe('object');
   expect(entry.input.additionalProperties,entry.name).toBe(false);
   for(const key of entry.input.required)expect(Object.keys(entry.input.properties),entry.name).toContain(key);
   expect(JSON.stringify(entry.input),entry.name).not.toContain('pattern');
   expect(JSON.stringify(entry.input),entry.name).not.toContain('$schema');
  }
  const balance=toolCatalogue('leave').find(entry=>entry.name==='leave.balance');
  expect(balance?.input).toEqual({type:'object',properties:{employmentId:{type:'string',format:'uuid'}},required:['employmentId'],additionalProperties:false});
  // A property that happens to be called "pattern" is a property, not a keyword.
  const named=defineTool({name:'claims.fixture_pattern',pack:'claims',effect:'read',purpose:'A fictional read with a field named pattern.',
   owner:'packs/claims/service.ts#fixtureOwner',ownerFunction:fixtureOwner,input:z.strictObject({pattern:z.string().max(5),format:z.string().regex(/^a+$/).optional()}),
   call:(owner:typeof fixtureOwner)=>owner(),output:{shape:'object',audience:'self',fields:[{name:'label',type:'label',disclosure:'full',meaning:'A fictional label.'}]}} as unknown as ToolDefinition<z.ZodType,ToolOwner>);
  expect(inputJsonSchema(named)).toEqual({type:'object',properties:{pattern:{type:'string',maxLength:5},format:{type:'string',pattern:'^a+$'}},required:['pattern'],additionalProperties:false});
 });

 it('lists every output field by path with its class, and nothing inside a never field',()=>{
  const preview=toolCatalogue('leave').find(entry=>entry.name==='leave.preview_application');
  expect(preview?.output.fields.map(field=>field.path+':'+field.disclosure)).toEqual(['days:minimum','balanceAvailable:bands','balanceAfter:bands',
   'hasHalfScheduleDate:full','isEmergencySplit:full','availableBalance:bands','availableAfter:bands','unpaidDays:bands','holidayWarnings:full',
   'holidayWarnings.country:full','holidayWarnings.state:full','holidayWarnings.year:full','holidayWarnings.loaded:full','holidayWarnings.required:full',
   'dayRows:never','overrides:never','halfDayEdgeNotWorkingDay:never']);
  const balance=toolCatalogue('leave').find(entry=>entry.name==='leave.balance');
  expect(balance?.output.fields.find(field=>field.path==='leaveType')).toEqual({path:'leaveType',disclosure:'full',screen:'sensitive_label'});
 });

 it('carries the checkpoint facts of a change with its revision and human inputs, and none for a read or a preview',()=>{
  for(const entry of toolCatalogue('leave')){
   const contract=toolByName(entry.name) as ToolContract;
   if(entry.effect==='change'){
    expect(entry.checkpoint,entry.name).toEqual({...contract.facts,revision:contract.change?.revision,humanInputs:contract.change?.humanInputs});
    // One key order for every change, whatever order its contract declares the facts in.
    expect(Object.keys(entry.checkpoint??{}),entry.name).toEqual(['undo','movesMoney','affects','regulated','alwaysAPerson','changesControls','decision',
     'revision','humanInputs']);
    // A human input is the person's: the model's input schema does not offer it.
    for(const key of contract.change?.humanInputs??[]){
     expect(Object.keys(entry.input.properties),entry.name+' '+key).not.toContain(key);
     expect(entry.input.required,entry.name+' '+key).not.toContain(key);
    }
   }else expect(entry.checkpoint,entry.name).toBeNull();
  }
  expect(toolCatalogue('leave').find(entry=>entry.name==='leave.decide_request')?.checkpoint).toMatchObject({movesMoney:true,affects:'others',regulated:true,
   undo:{possible:false},changesControls:false,decision:true,revision:1,humanInputs:['decision','rejectReason']});
  expect(toolCatalogue('leave').find(entry=>entry.name==='leave.decide_request')?.input).toEqual({type:'object',
   properties:{leaveRequestId:{type:'string',format:'uuid'}},required:['leaveRequestId'],additionalProperties:false});
  expect(toolCatalogue('leave').filter(entry=>entry.checkpoint?.decision).map(entry=>entry.name)).toEqual(['leave.decide_request']);
  expect(toolCatalogue('leave').filter(entry=>entry.checkpoint?.changesControls).map(entry=>entry.name)).toEqual([]);
 });

 it('refuses a look-alike that defineTool did not make',()=>{
  expect(()=>catalogueEntry({...toolByName('leave.balance')} as ToolContract)).toThrow(ToolCatalogueError);
 });
});

describe('the fixed tools\' definitions',()=>{
 it('are the five, each a closed object schema with a short description',()=>{
  expect(FIXED_TOOLS.map(tool=>tool.name)).toEqual(['find','describe','read','preview','run']);
  expect(FIXED_TOOL_NAMES).toEqual(['find','describe','read','preview','run']);
  for(const tool of FIXED_TOOLS){
   expect(Object.keys(tool)).toEqual(['name','description','inputSchema']);
   expect(tool.description.length,tool.name).toBeLessThanOrEqual(120);
   expect(tool.inputSchema.type).toBe('object');
   expect(tool.inputSchema.additionalProperties).toBe(false);
   for(const key of tool.inputSchema.required)expect(Object.keys(tool.inputSchema.properties)).toContain(key);
   // Plain data: what is sent to a provider is exactly this.
   expect(JSON.parse(JSON.stringify(tool))).toEqual(tool);
   expect(Object.isFrozen(tool)&&Object.isFrozen(tool.inputSchema)).toBe(true);
  }
  expect(FIXED_TOOLS[0].inputSchema).toEqual({type:'object',properties:{query:{type:'string',minLength:1,maxLength:200,description:'Words to look for.'}},required:['query'],additionalProperties:false});
  for(const tool of FIXED_TOOLS.slice(2))expect(Object.keys(tool.inputSchema.properties)).toEqual(['name','input']);
  // Sent on every turn: about 1,700 characters for all five.
  expect(JSON.stringify(FIXED_TOOLS).length).toBeLessThan(2000);
 });
});

describe('the caller filter, before its query',()=>{
 it('places every registered contract in a menu area and on a real menu row whose role rule matches it',()=>{
  const names=listTools().map(contract=>contract.name);
  expect(Object.keys(TOOL_MENU_AREAS).sort()).toEqual(names);
  expect(Object.keys(TOOL_MENU_ENTRIES).sort()).toEqual(names);
  expect(Object.isFrozen(TOOL_MENU_AREAS)&&Object.isFrozen(TOOL_MENU_ENTRIES)&&Object.isFrozen(TOOL_MODULES)).toBe(true);
  expect(MENU_ROWS.size).toBeGreaterThan(20);
  for(const name of names){
   const rows=MENU_ROWS.get(TOOL_MENU_ENTRIES[name])??[];
   expect(rows.length,name+' names '+TOOL_MENU_ENTRIES[name]+', which is not a menu row').toBeGreaterThan(0);
   for(const row of rows)expect(row,name).toEqual(AREA_ROWS[TOOL_MENU_AREAS[name]]);
  }
 });

 it('declares every module the shell inventory puts on a tool\'s menu row beyond the tool\'s own pack',()=>{
  // Derived from MODULE_OF_HREF (lib/navigation/shell-inventory.ts), the menu's own map: never written out here.
  const required:Record<string,string>={};
  for(const contract of listTools()){
   const gate=MODULE_OF_HREF.get(TOOL_MENU_ENTRIES[contract.name]);
   if(gate!==undefined&&gate!==contract.pack)required[contract.name]=gate;
  }
  expect(TOOL_MODULES).toEqual(required);
  // The row the review found: Leave Credit History is offered only with the paid add-on.
  expect(required['leave.own_credit_history']).toBe('toil');
 });

 it('offers each role the Leave tools its menu leads to',()=>{
  expect(names(caller(['employee']))).toEqual(sorted(EMPLOYEES_OWN,LEAVE_OWN));
  expect(names(caller(['manager']))).toEqual(sorted(EMPLOYEES_OWN,EMPLOYEES_APPROVALS,LEAVE_OWN,LEAVE_TEAM,LEAVE_APPROVALS));
  for(const role of ['hr_admin','super_admin'])expect(names(caller([role])),role).toEqual(sorted(ALL_EMPLOYEES,WITHOUT_TOIL));
  // The add-on needs Attendance, so these callers have its tools too.
  expect(names(caller(['employee'],{snapshot:TOIL}))).toEqual(sorted(ATTENDANCE_OWN,EMPLOYEES_OWN,LEAVE_OWN,LEAVE_CREDIT));
  expect(names(caller(['manager'],{snapshot:{enabledModules:['attendance']}}))).toEqual(sorted(ATTENDANCE_OWN,ATTENDANCE_TEAM,EMPLOYEES_OWN,EMPLOYEES_APPROVALS,LEAVE_OWN,LEAVE_TEAM,LEAVE_APPROVALS));
  expect(names(caller(['hr_admin'],{snapshot:TOIL}))).toEqual(sorted(ALL_ATTENDANCE,ALL_EMPLOYEES,ALL_LEAVE));
  // Payroll: everyone their own pay date; the runs are administration, never a manager's.
  for(const role of ['employee','manager'])expect(names(caller([role],{snapshot:{enabledModules:['payroll']}})).filter(name=>name.startsWith('payroll.')),role).toEqual(PAYROLL_OWN);
  expect(names(caller(['hr_admin'],{snapshot:{enabledModules:['payroll']}})).filter(name=>name.startsWith('payroll.'))).toEqual(ALL_PAYROLL);
  // A login with no person record has no pages of its own: an administrator still has the rest.
  expect(names(caller(['employee'],{personId:undefined,snapshot:TOIL}))).toEqual([]);
  expect(names(caller(['hr_admin'],{personId:undefined,snapshot:TOIL}))).toEqual(sorted(ATTENDANCE_TEAM,ATTENDANCE_ADMIN,EMPLOYEES_NO_PERSON,LEAVE_TEAM,LEAVE_APPROVALS,LEAVE_ADMIN));
  // Roles the menu does not know offer nothing beyond the person's own pages.
  expect(names(caller(['auditor']))).toEqual(sorted(EMPLOYEES_OWN,LEAVE_OWN));
 });

 it('offers Leave Credit History only with the paid toil add-on, exactly as the menu does',()=>{
  const credit=(over:Record<string,unknown>)=>names(caller(['employee'],{snapshot:over})).includes('leave.own_credit_history');
  expect(credit({})).toBe(false);
  expect(credit(TOIL)).toBe(true);
  expect(credit({...TOIL,tenantStatus:'trial'})).toBe(true);
  // Without Attendance, which it depends on, the add-on is not active.
  expect(credit({enabledModules:['toil']})).toBe(false);
  // Bought for this one company only: active there, but not in the menu, which lists tenant-wide modules.
  expect(credit({enabledModules:['attendance'],scopedModules:{toil:[COMPANY]}})).toBe(false);
  for(const tenantStatus of ['suspended','closed'])expect(credit({...TOIL,tenantStatus}),tenantStatus).toBe(false);
  process.env.MODULE_KILL='toil';
  expect(credit(TOIL)).toBe(false);
  // The rest of Leave does not depend on the add-on.
  expect(names(caller(['employee'],{snapshot:TOIL}))).toEqual(sorted(ATTENDANCE_OWN,EMPLOYEES_OWN,LEAVE_OWN));
 });

 it('hides an employee\'s Leave tools when the Leave module is switched off',()=>{
  process.env.MODULE_KILL='leave';
  // The Employees pack does not depend on Leave: an employee keeps their profile, an administrator all of it.
  expect(names(caller(['employee']))).toEqual(EMPLOYEES_OWN);
  expect(names(caller(['hr_admin']))).toEqual(ALL_EMPLOYEES);
  // Leave needs Employees: switching that off takes Leave with it, as it does in the menu.
  process.env.MODULE_KILL='employees';
  expect(names(caller(['employee']))).toEqual([]);
  process.env.MODULE_KILL='claims';
  expect(names(caller(['employee']))).toEqual(sorted(EMPLOYEES_OWN,LEAVE_OWN));
 });

 it('opens a billable pack only when it is active for the tenant, as the menu does',()=>{
  const open=(ctx:Ctx,companyId=COMPANY)=>packInMenu(ctx,'claims',companyId);
  expect(open(caller(['employee']))).toBe(false);
  expect(open(caller(['employee'],{snapshot:{enabledModules:['claims']}}))).toBe(true);
  expect(open(caller(['employee'],{snapshot:{enabledModules:['claims'],tenantStatus:'trial'}}))).toBe(true);
  // Bought for this one company only: active there, but not in the menu, which lists tenant-wide modules.
  expect(open(caller(['employee'],{snapshot:{scopedModules:{claims:[COMPANY]}}}))).toBe(false);
  expect(open(caller(['employee'],{snapshot:{scopedModules:{claims:[OTHER_COMPANY]}}}))).toBe(false);
  for(const tenantStatus of ['suspended','closed'])expect(open(caller(['employee'],{snapshot:{enabledModules:['claims'],tenantStatus}})),tenantStatus).toBe(false);
  process.env.MODULE_KILL='claims';
  expect(open(caller(['employee'],{snapshot:{enabledModules:['claims']}}))).toBe(false);
  // A code no module has is never open.
  expect(packInMenu(caller(['hr_admin']),'no-such-pack',COMPANY)).toBe(false);
 });

 it('offers the Claims tools only where Claims is active, each to the role its menu row is for',()=>{
  expect(names(caller(['employee'],{snapshot:CLAIMS}))).toEqual(sorted(CLAIMS_OWN,EMPLOYEES_OWN,LEAVE_OWN));
  expect(names(caller(['manager'],{snapshot:CLAIMS}))).toEqual(sorted(ALL_CLAIMS,EMPLOYEES_OWN,EMPLOYEES_APPROVALS,LEAVE_OWN,LEAVE_TEAM,LEAVE_APPROVALS));
  expect(names(caller(['hr_admin'],{snapshot:CLAIMS}))).toEqual(sorted(ALL_CLAIMS,ALL_EMPLOYEES,WITHOUT_TOIL));
  expect(names(caller(['hr_admin'],{personId:undefined,snapshot:CLAIMS}))).toEqual(sorted(CLAIMS_APPROVALS,EMPLOYEES_NO_PERSON,LEAVE_TEAM,LEAVE_APPROVALS,LEAVE_ADMIN));
  expect(names(caller(['hr_admin']))).toEqual(sorted(ALL_EMPLOYEES,WITHOUT_TOIL));
  process.env.MODULE_KILL='claims';
  expect(names(caller(['hr_admin'],{snapshot:CLAIMS}))).toEqual(sorted(ALL_EMPLOYEES,WITHOUT_TOIL));
 });

 it('offers the Lifecycle read only where On/Off Boarding is active, to anyone with a person record',()=>{
  const lifecycle=(ctx:Ctx)=>names(ctx).filter(name=>name.startsWith('lifecycle.'));
  for(const role of ['employee','manager','hr_admin'])expect(lifecycle(caller([role],{snapshot:LIFECYCLE})),role).toEqual(LIFECYCLE_OWN);
  expect(names(caller(['employee'],{snapshot:LIFECYCLE}))).toEqual(sorted(EMPLOYEES_OWN,LEAVE_OWN,LIFECYCLE_OWN));
  // Not bought, bought for one company only, switched off, or a login with no person record: not offered.
  expect(lifecycle(caller(['hr_admin']))).toEqual([]);
  expect(lifecycle(caller(['employee'],{snapshot:{scopedModules:{lifecycle:[COMPANY]}}}))).toEqual([]);
  expect(lifecycle(caller(['hr_admin'],{personId:undefined,snapshot:LIFECYCLE}))).toEqual([]);
  process.env.MODULE_KILL='lifecycle';
  expect(lifecycle(caller(['employee'],{snapshot:LIFECYCLE}))).toEqual([]);
 });

 it('offers the Performance reads only where Performance is active, to anyone with a person record',()=>{
  const performance=(ctx:Ctx)=>names(ctx).filter(name=>name.startsWith('performance.'));
  for(const role of ['employee','manager','hr_admin'])expect(performance(caller([role],{snapshot:PERFORMANCE})),role).toEqual(PERFORMANCE_OWN);
  expect(names(caller(['employee'],{snapshot:PERFORMANCE}))).toEqual(sorted(EMPLOYEES_OWN,LEAVE_OWN,PERFORMANCE_OWN));
  // Not bought, bought for one company only, switched off, or a login with no person record: not offered.
  expect(performance(caller(['hr_admin']))).toEqual([]);
  expect(performance(caller(['employee'],{snapshot:{scopedModules:{performance:[COMPANY]}}}))).toEqual([]);
  expect(performance(caller(['hr_admin'],{personId:undefined,snapshot:PERFORMANCE}))).toEqual([]);
  process.env.MODULE_KILL='performance';
  expect(performance(caller(['employee'],{snapshot:PERFORMANCE}))).toEqual([]);
 });

 it('offers the Recruitment referral reads only where Recruitment is active, to anyone with a person record',()=>{
  const recruitment=(ctx:Ctx)=>names(ctx).filter(name=>RECRUITMENT_OWN.includes(name));
  for(const role of ['employee','manager','hr_admin'])expect(recruitment(caller([role],{snapshot:RECRUITMENT})),role).toEqual(RECRUITMENT_OWN);
  expect(names(caller(['employee'],{snapshot:RECRUITMENT}))).toEqual(sorted(EMPLOYEES_OWN,LEAVE_OWN,RECRUITMENT_OWN));
  // Not bought, bought for one company only, switched off, or a login with no person record: not offered.
  expect(recruitment(caller(['hr_admin']))).toEqual([]);
  expect(recruitment(caller(['employee'],{snapshot:{scopedModules:{recruitment:[COMPANY]}}}))).toEqual([]);
  expect(recruitment(caller(['hr_admin'],{personId:undefined,snapshot:RECRUITMENT}))).toEqual([]);
  process.env.MODULE_KILL='recruitment';
  expect(recruitment(caller(['employee'],{snapshot:RECRUITMENT}))).toEqual([]);
 });

 it('places a staff-row tool on its pack\'s staff row, the module row the shell gates by the pack\'s own rule',()=>{
  const staff=listTools().filter(contract=>TOOL_MENU_AREAS[contract.name]==='module_staff');
  expect(staff.map(contract=>contract.name)).toEqual(sorted(LIFECYCLE_STAFF,RECRUITMENT_STAFF));
  for(const contract of staff){
   const row=packTools(contract.pack)?.staffRow;
   expect(row,contract.name).toBeDefined();
   expect(TOOL_MENU_ENTRIES[contract.name],contract.name).toBe(row?.href);
   // The row is the pack's own module row: the shell inventory gates it behind this pack and nothing else.
   expect(MODULE_OF_HREF.get(row?.href as string),contract.name).toBe(contract.pack);
  }
  // Recruitment's is the pack's own navLink, the row lib/navigation/shell-resolver.ts shows by canAdministerRecruitment.
  expect(packTools('recruitment')?.staffRow?.href).toBe(RECRUITMENT_ROW.href);
  // Lifecycle's is New Joiners (/lifecycle/v9), the V9 hierarchy's own row, the page both registers are views of.
  expect(packTools('lifecycle')?.staffRow?.href).toBe('/lifecycle/v9');
  expect(V9_NAVIGATION.find(item=>item.view==='joiners')?.href).toBe('/lifecycle/v9');
  // Recruitment and Lifecycle hand one over so far.
  expect(toolPacks().filter(pack=>packTools(pack)?.staffRow!==undefined)).toEqual(['lifecycle','recruitment']);
 });

 it('offers the registers\' open cases to nobody by grant alone, leaving every login to the session\'s statement',()=>{
  const staff=(ctx:Ctx)=>names(ctx).filter(name=>LIFECYCLE_STAFF.includes(name));
  // Whatever the role, the registers need a place in On/Off Boarding's access, which only the database knows: hidden
  // before the session's statement (fail closed), with the pack's one presence expression to ask.
  for(const role of ['employee','manager','hr_admin','super_admin']){
   const ctx=caller([role],{snapshot:LIFECYCLE});
   expect(staff(ctx),role).toEqual([]);
   expect(menuOffers(ctx,'lifecycle.open_cases'),role).toBe(false);
   const offer=menuOffer(ctx,toolByName('lifecycle.open_cases') as ToolContract);
   expect(offer.offer,role).toBe('presence');
   expect(offer.offer==='presence'&&offer.pack,role).toBe('lifecycle');
  }
  // A login with no person record is asked too: the registers are module access, not the person's own page.
  expect(menuOffer(caller(['hr_admin'],{personId:undefined,snapshot:LIFECYCLE}),toolByName('lifecycle.open_cases') as ToolContract).offer).toBe('presence');
  // No login: no presence to ask, so nothing.
  expect(menuOffer(caller(['hr_admin'],{userId:undefined,snapshot:LIFECYCLE}),toolByName('lifecycle.open_cases') as ToolContract)).toEqual({offer:'no'});
  // Not bought, bought for one company only, or switched off: the pack is not in the menu, so nothing is asked.
  expect(packInMenu(caller(['hr_admin'],{snapshot:LIFECYCLE}),'lifecycle',COMPANY)).toBe(true);
  expect(packInMenu(caller(['hr_admin']),'lifecycle',COMPANY)).toBe(false);
  expect(packInMenu(caller(['hr_admin'],{snapshot:{scopedModules:{lifecycle:[COMPANY]}}}),'lifecycle',COMPANY)).toBe(false);
  process.env.MODULE_KILL='lifecycle';
  expect(packInMenu(caller(['hr_admin'],{snapshot:LIFECYCLE}),'lifecycle',COMPANY)).toBe(false);
 });

 it('offers Recruitment › Approvals to a Recruitment administrator with no query, and leaves anyone else to the session\'s statement',()=>{
  const staff=(ctx:Ctx)=>names(ctx).filter(name=>RECRUITMENT_STAFF.includes(name));
  // The grants the shell's own rule reads (canAdminRecruitment): an administrator and a recruiting partner, company-wide
  // or for one company.
  for(const role of ['hr_admin','super_admin','recruiting_partner'])expect(staff(caller([role],{snapshot:RECRUITMENT})),role).toEqual(RECRUITMENT_STAFF);
  expect(staff(caller(['employee'],{snapshot:RECRUITMENT,grants:[{role:'recruiting_partner',companyId:OTHER_COMPANY}]}))).toEqual(RECRUITMENT_STAFF);
  // A staff row needs no person record: an administrator's login without one keeps it.
  expect(staff(caller(['hr_admin'],{personId:undefined,snapshot:RECRUITMENT}))).toEqual(RECRUITMENT_STAFF);
  // Anyone else: hidden until the session's statement answers (fail closed), with the pack's one presence expression.
  for(const role of ['employee','manager','auditor']){
   const ctx=caller([role],{snapshot:RECRUITMENT});
   expect(staff(ctx),role).toEqual([]);
   expect(menuOffers(ctx,'recruitment.my_approvals'),role).toBe(false);
   const offer=menuOffer(ctx,toolByName('recruitment.my_approvals') as ToolContract);
   expect(offer.offer,role).toBe('presence');
   expect(offer.offer==='presence'&&offer.pack,role).toBe('recruitment');
  }
  // No login: no presence to ask, so nothing.
  expect(menuOffer(caller(['employee'],{userId:undefined,snapshot:RECRUITMENT}),toolByName('recruitment.my_approvals') as ToolContract)).toEqual({offer:'no'});
  // A staff-row tool the pack has no row for, or placed on another row, is hidden whatever the role.
  expect(menuOffer(caller(['hr_admin']),{name:'recruitment.no_such_tool',pack:'recruitment'})).toEqual({offer:'no'});
  expect(menuOffer(caller(['hr_admin']),{name:'recruitment.my_approvals',pack:'claims'})).toEqual({offer:'no'});
  // Not bought, bought for one company only, or switched off: not offered, administrator or not.
  expect(staff(caller(['hr_admin']))).toEqual([]);
  expect(staff(caller(['hr_admin'],{snapshot:{scopedModules:{recruitment:[COMPANY]}}}))).toEqual([]);
  process.env.MODULE_KILL='recruitment';
  expect(staff(caller(['hr_admin'],{snapshot:RECRUITMENT}))).toEqual([]);
 });

 it('offers the Rewards read only where Rewards is active, to the roles Approvals is for',()=>{
  const rewards=(ctx:Ctx)=>names(ctx).filter(name=>name.startsWith('rewards.'));
  for(const role of ['manager','hr_admin','super_admin'])expect(rewards(caller([role],{snapshot:REWARDS})),role).toEqual(REWARDS_APPROVALS);
  expect(names(caller(['manager'],{snapshot:REWARDS}))).toEqual(sorted(EMPLOYEES_OWN,EMPLOYEES_APPROVALS,LEAVE_OWN,LEAVE_TEAM,LEAVE_APPROVALS,REWARDS_APPROVALS));
  // An employee's menu has no Approvals row; a login with no person record keeps it, as administrators keep Approvals.
  expect(rewards(caller(['employee'],{snapshot:REWARDS}))).toEqual([]);
  expect(rewards(caller(['hr_admin'],{personId:undefined,snapshot:REWARDS}))).toEqual(REWARDS_APPROVALS);
  // Not bought, bought for one company only, or switched off: not offered.
  expect(rewards(caller(['hr_admin']))).toEqual([]);
  expect(rewards(caller(['manager'],{snapshot:{scopedModules:{rewards:[COMPANY]}}}))).toEqual([]);
  process.env.MODULE_KILL='rewards';
  expect(rewards(caller(['manager'],{snapshot:REWARDS}))).toEqual([]);
 });

 it('hides what it cannot decide: no snapshot, an exempt context, or another tenant\'s snapshot',()=>{
  // No snapshot, or an exemption marker: a paid module cannot be confirmed. Leave is a core module and needs neither.
  for(const over of [{entitlements:undefined},{entitlements:undefined,entitlementsExempt:'seeding'}] as Partial<Ctx>[]){
   expect(packInMenu(caller(['employee'],over),'claims',COMPANY)).toBe(false);
   expect(names(caller(['employee'],over))).toEqual(sorted(EMPLOYEES_OWN,LEAVE_OWN));
  }
  // A snapshot of another tenant on this context: nothing at all, Leave included.
  expect(packInMenu(caller(['hr_admin'],{snapshot:{tenantId:OTHER_TENANT,enabledModules:['claims']}}),'claims',COMPANY)).toBe(false);
  expect(names(caller(['hr_admin'],{snapshot:{tenantId:OTHER_TENANT}}))).toEqual([]);
 });
});

describe('find',()=>{
 const leave=()=>toolCatalogue('leave');
 const found=(query:string)=>searchCatalogue(leave(),query);
 it('matches words in the name first, then in the purpose, then by name',()=>{
  expect(found('balance').matches.map(entry=>entry.name)).toEqual(['leave.balance','leave.preview_application']);
  expect(found('Who is away?').matches.map(entry=>entry.name)).toEqual(['leave.team_away']);
  // Every Leave tool has "leave" in its name: the first FIND_LIMIT by name, and a flag that there are more.
  expect(found('leave')).toEqual({matches:leave().slice(0,FIND_LIMIT),more:true});
  expect(FIND_LIMIT).toBe(8);
  // Name words count twice: decide_request, edit_own_request, request_cancellation and team_presence_for_request have
  // "request" in the name and "approve(d)/approval" in the purpose; balance, own_credit_history and team_away only one
  // purpose word, so team_away (last by name) falls past the limit.
  expect(found('approve leave requests')).toEqual({more:true,matches:['leave.decide_request','leave.edit_own_request','leave.request_cancellation',
   'leave.team_presence_for_request','leave.cancel_own_request','leave.requests_to_decide','leave.balance','leave.own_credit_history']
   .map(name=>leave().find(entry=>entry.name===name))});
 });
 it('finds nothing for no words, stop words only, or words no tool has',()=>{
  for(const query of ['','  ','?!','the and for','payslip bonus'])expect(found(query),query).toEqual({matches:[],more:false});
 });
});

describe('the fixed tools in an empty session',()=>{
 const leaveAdmin=caller(['hr_admin']);
 // A malformed company, and a context with no login: both give an empty session without a query.
 const sessions=async()=>[await openToolSession(leaveAdmin,{companyId:'not-a-company'}),await openToolSession({...leaveAdmin,userId:undefined},{companyId:COMPANY})];

 it('opens empty, without asking the database, when the company or the login cannot be confirmed',async()=>{
  for(const session of await sessions())expect(session).toEqual({companyId:null,tools:[]});
  process.env.MODULE_KILL='leave,claims,employees';
  expect(await openToolSession(leaveAdmin,{companyId:COMPANY})).toEqual({companyId:null,tools:[]});
 });

 it('answers a known tool, a hidden tool and no tool at all the same way',async()=>{
  for(const session of await sessions()){
   const unknown={ok:false,refusal:{kind:'unknown_tool'}};
   expect(findTool(session,{query:'leave balance'})).toEqual({ok:true,tool:'find',matches:[],more:false});
   for(const name of ['leave.balance','leave.set_team_minimum','leave.no_such_tool']){
    expect(describeTool(session,{name})).toEqual({...unknown,tool:'describe'});
    expect(await readTool(session,{name,input:{}})).toEqual({...unknown,tool:'read'});
    expect(await previewTool(session,{name})).toEqual({...unknown,tool:'preview'});
    expect(await runTool(session,{name,input:{}})).toEqual({...unknown,tool:'run'});
   }
   expect(await callFixedTool(session,'delete_everything',{name:'leave.balance'})).toEqual({...unknown,tool:null});
  }
 });

 it('checks its own arguments and reports only the declared path and the check',async()=>{
  const [session]=await sessions();
  const secret='Fictional-Secret-4471';
  const cases:[string,unknown,{path:string;code:string}[]][]=[
   ['describe',{name:'leave.balance',smuggledKey:secret},[{path:'',code:'unrecognized_keys'}]],
   ['describe',{name:42},[{path:'name',code:'invalid_type'}]],
   ['describe',{},[{path:'name',code:'invalid_type'}]],
   ['find',{query:secret.repeat(20)},[{path:'query',code:'too_big'}]],
   ['read',{name:'',input:{}},[{path:'name',code:'too_small'}]],
   ['run',{name:'leave.apply',input:secret},[{path:'input',code:'invalid_type'}]],
   ['preview',null,[{path:'',code:'invalid_type'}]],
  ];
  for(const [tool,args,issues] of cases){
   const reply=await callFixedTool(session,tool,args);
   expect(reply,tool+' '+JSON.stringify(args)).toEqual({ok:false,tool,refusal:{kind:'invalid_arguments',issues}});
   for(const leak of [secret,'smuggledKey','42'])expect(JSON.stringify(reply)).not.toContain(leak);
  }
 });

 it('refuses a session it did not make',()=>{
  const forged={companyId:COMPANY,tools:toolCatalogue('leave')} as unknown as ToolSession;
  expect(()=>findTool(forged,{query:'leave'})).toThrow(ToolSessionError);
  expect(()=>describeTool(forged,{name:'leave.balance'})).toThrow(ToolSessionError);
  expect(()=>runTool(forged,{name:'leave.apply'})).toThrow(ToolSessionError);
  return expect(readTool(forged,{name:'leave.balance'})).rejects.toThrow(ToolSessionError);
 });
});
