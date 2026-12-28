/** AI-native rebuild, slice S2 — the tool session and the five fixed tools, as real fixture users on fictional data.
 *
 *  1. Read budget: opening a session is one transaction with one statement after its identity statement, however
 *     many tools the role is offered, and none at all when nothing could be offered. find and describe send nothing, and
 *     run sends nothing before the checkpoint's prepare step (test/checkpoint-leave-db.test.ts runs that end to end).
 *     read sends the kernel's own statements in one read-only snapshot: a balance in 2 transactions where the kernel
 *     alone takes 3 (own) or 4 (a team member's). preview is the kernel's one read-only transaction. Invalid input
 *     sends none.
 *  2. Each role sees the tools its menu leads to; a switched-off module hides its own, and Leave Credit History
 *     needs the paid `toil` add-on, which these fixture tenants do not have until a test switches it on. P3-4:
 *     Recruitment › Approvals sits on the Recruitment row, offered to a Recruitment administrator by grant and to anyone
 *     else only when the Recruitment row's own presence expression, asked in the session's same one statement, finds
 *     them on an approval step; never across tenants.
 *  3. Isolation: another tenant's administrator, naming this tenant's company, gets an empty session, and the tools
 *     answer it as if no tool existed. So does a context claiming a role its login does not hold.
 *  4. A hidden tool answers exactly as a name that does not exist, for every fixed tool. So does a tool that was removed.
 *  5. read runs only reads, preview only previews, run only changes; run commits nothing (rows counted): a change
 *     whose steps are not built answers "checkpoint required", a human input from the model is refused, and without
 *     the Assistant the checkpoint's guard refuses before any record.
 *  6. An input error names the field and the check, never the value or an unknown key.
 *  7. read and preview end to end: the owner's own figures, compared with values worked out independently.
 *  8. A preview saves nothing, by construction: every registered preview runs in the kernel's one REPEATABLE READ READ
 *     ONLY transaction and leaves every row as it was, and a preview owner that tries to write is refused by the
 *     database. */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,describe,expect,it} from 'vitest';
import {z} from 'zod';
import * as schema from '../db/schema';
import type {SessionContext,Tx} from '../db/client';
import {hireEmployee,setReportingLine} from '../core/org';
import {myCurrentLeaveCards,requestLeave} from '../packs/leave/service';
import {createRequisition,saveApprovalFlow,submitRequisition} from '../packs/recruitment/service';
import {todayInKualaLumpur} from '../lib/hr-date';
import {bookableWeekdays} from './helpers/leave-year-days';
import {ToolFailedError,defineTool,invokePreview,invokeRead,listTools,revealInProduct,toolByName,type ToolContract,type ToolDefinition,
 type ToolOwner} from '../core/tool-contract';
import {pgSqlState} from '../lib/db-error';
import {describeTool,findTool,openToolSession,previewTool,readTool,runTool,type FixedToolReply,type ToolSession} from '../core/tool-catalogue';
import {isSavedAskTool} from '../core/teams/saved-ask-rules';
import {isIdentityStatement,observeStatements} from './helpers/statement-observer';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

type Role='employee'|'manager'|'hr_admin';
type Login={employmentId:string;personId:string;ctx:SessionContext};
let b:Base,otherTenant:Base,hr:Login,boss:Login,applicant:Login,colleague:Login,foreignAdmin:Login,requestId:string,date:string,previewDay:string;

async function login(base:Base,name:string,role:Role):Promise<Login>{
 const hired=await hireEmployee(adminCtx(base),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:base.companyId,departmentId:base.deptA,employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(base.tenantId,hired.personId,role);
 await owner.db.insert(schema.leaveLedger).values({tenantId:base.tenantId,employmentId:hired.employmentId,leaveTypeId:base.annualLeaveTypeId,entryType:'accrual',days:'10',effectiveOn:todayInKualaLumpur()});
 return {employmentId:hired.employmentId,personId:hired.personId,ctx:{...await entitledCtx(base,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:null}]} as SessionContext};
}
/** The next weekday strictly after `after`: date arithmetic on a given day, not a reading of the clock. */
const contract=(name:string):ToolContract=>{const found=toolByName(name);if(!found)throw Error('no contract named '+name);return found;};
const open=(who:Login)=>openToolSession(who.ctx,{companyId:b.companyId});
const toolNames=(session:ToolSession)=>session.tools.map(entry=>entry.name);
/** Rows of the tables a Leave change writes, counted on the owner connection. */
async function rowCounts(){
 const [row]=await owner.db.execute<Record<string,string>>(sql`select (select count(*) from leave_request)::text as requests,
  (select count(*) from leave_request_date)::text as request_dates,(select count(*) from leave_ledger)::text as ledger,
  (select count(*) from domain_event)::text as events`);
 return {...row};
}
const statusOf=async(id:string)=>(await owner.db.select({status:schema.leaveRequest.status}).from(schema.leaveRequest).where(eq(schema.leaveRequest.id,id)))[0]?.status;

// Where each Leave tool sits in the menu, by name. Written out here from the menu, not read from the code under test.
const LEAVE_OWN=['leave.apply','leave.balance','leave.cancel_own_request','leave.edit_own_request','leave.preview_application','leave.request_cancellation'];
// My Leave › Leave Credit History: offered only with the paid `toil` add-on, which test/env.ts leaves off.
const LEAVE_CREDIT=['leave.own_credit_history'];
const LEAVE_TEAM=['leave.team_away'];
const LEAVE_APPROVALS=['leave.decide_request','leave.requests_to_decide'];
const sorted=(...lists:string[][])=>lists.flat().sort();
// Phase 1: the Claims, Attendance and Payroll tools, placed by the same menu. Every one of those modules is on in these tenants.
// Phase 4 (P4-1): the person's own Performance reads; Performance is on in these tenants too (packs/catalog.ts gates it with
// no environment switch).
const OTHER_OWN=['attendance.cancel_own_request','attendance.own_requests','attendance.request_correction',
 'claims.cancel_own_request','claims.own_limits','claims.own_statuses','claims.submit_own_draft','payroll.own_next_payday',
 'performance.own_check_ins','performance.own_goals'];
const OTHER_LEAD=['attendance.decide_request','attendance.team_today','claims.decide_request','claims.requests_to_decide'];
const OTHER_ADMIN=['attendance.applications','attendance.month_summary','payroll.draft_checks','payroll.readiness','payroll.run_gaps','payroll.runs',
 'payroll.skipped_employees','payroll.start_run','payroll.tax_holds','payroll.unpaid_transactions'];
// Phase 2 (P2-1 to P2-6): the Employees tools, placed by the same menu (own record, approvals, admin). The module is on
// in these tenants. They add names only: opening a session still costs the same one statement.
const EMPLOYEES_OWN=['employees.own_profile_gaps','employees.own_profile_requests','employees.request_profile_change'];
const EMPLOYEES_APPROVALS=['employees.profile_requests_to_decide','employees.reject_profile_request'];
const EMPLOYEES_ADMIN=['employees.compliance_deadlines','employees.delete_document','employees.documents','employees.update_document_details'];
const OWN=sorted(LEAVE_OWN,OTHER_OWN,EMPLOYEES_OWN),LEAD=sorted(OWN,LEAVE_TEAM,LEAVE_APPROVALS,OTHER_LEAD,EMPLOYEES_APPROVALS);
const WITHOUT_TOIL=sorted(LEAD,OTHER_ADMIN,EMPLOYEES_ADMIN);
/** Every pack with a registered contract, for the incident switch. */
const ALL_PACKS=[...new Set(listTools().map(contract=>contract.pack))].join(',');
const EMPTY={companyId:null,tools:[]};
// The driver's own array-type lookup, sent once on each connection the pool newly opens, is connection set-up and not
// part of any read: whether it appears depends on the pool, not on the work observed.
const driverSetUp=(text:string)=>/^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i.test(text);

/** Every table the owner connection reads without row security deciding what it sees: its row count and its newest
 * row version (xmin), so an insert, an update and a delete all show. Read on the owner connection, as rowCounts is. */
async function databaseFingerprint():Promise<Record<string,string>>{
 const tables=await owner.db.execute<{name:string}>(sql`select format('%I.%I',n.nspname,c.relname) as name
  from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_roles r on r.rolname=current_user
  where c.relkind='r' and n.nspname not in ('information_schema') and left(n.nspname,3)<>'pg_'
   and has_table_privilege(c.oid,'select')
   and (r.rolsuper or r.rolbypassrls or not c.relrowsecurity or (c.relowner=r.oid and not c.relforcerowsecurity))
  order by 1`);
 const names=[...tables].map(table=>table.name);
 if(!names.length)return {};
 const literal=(text:string)=>"'"+text.replace(/'/g,"''")+"'";
 const rows=await owner.db.execute<{name:string;n:string;m:string|null}>(sql.raw(names.map(name=>
  'select '+literal(name)+' as name,count(*)::text as n,max(xmin::text::bigint)::text as m from '+name).join(' union all ')));
 return Object.fromEntries([...rows].map(row=>[row.name,row.n+'/'+(row.m??'-')]));
}

// A fictional preview whose owner tries to save a row through the transaction it is handed. Declared, never registered.
async function writingPreviewOwner(_ctx:SessionContext,_input:unknown,tx?:Tx){
 if(!tx)throw Error('a preview owner is always handed the kernel\'s transaction');
 await tx.execute(sql`insert into domain_event default values`);
 return {label:'Fictional label'};
}
const WRITING_PREVIEW=defineTool({name:'leave.fixture_writing_preview',pack:'leave',effect:'preview',purpose:'A fictional preview that tries to save a row.',
 owner:'packs/leave/service.ts#writingPreviewOwner',ownerFunction:writingPreviewOwner,input:z.strictObject({}),
 call:(owner:typeof writingPreviewOwner,ctx:SessionContext,input:unknown,tx?:Tx)=>owner(ctx,input,tx),
 output:{shape:'object',audience:'self',fields:[{name:'label',type:'label',disclosure:'full',meaning:'A fictional label.'}]}} as unknown as ToolDefinition<z.ZodType,ToolOwner>);

// One caller and one valid input for every registered preview. A new preview fails the test below until it has one.
const PREVIEW_CASES:Record<string,()=>[Login,Record<string,unknown>]>={
 'leave.preview_application':()=>[colleague,{employmentId:colleague.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:previewDay,endDate:previewDay}],
};

const killBefore=process.env.MODULE_KILL;
afterEach(()=>{if(killBefore===undefined)delete process.env.MODULE_KILL;else process.env.MODULE_KILL=killBefore;});

beforeAll(async()=>{
 await migrateTestDb();
 await resetDb();
 b=await seedBase();
 hr=await login(b,'Fictional Catalogue Administrator','hr_admin');
 boss=await login(b,'Fictional Catalogue Team Lead','manager');
 applicant=await login(b,'Fictional Catalogue Applicant','employee');
 colleague=await login(b,'Fictional Catalogue Colleague','employee');
 for(const report of [applicant.employmentId,colleague.employmentId])
  await setReportingLine(adminCtx(b),{subordinateEmploymentId:report,managerEmploymentId:boss.employmentId,lineType:'administrative',validFrom:'2020-01-01'});
 // The applicant's own application, and another day for the colleague's preview: the next two weekdays, or today
 // and before on the leave year's last weekdays, when the next are next year's and an ordinary employee may not apply
 // for them (core/leave.ts LeaveYearNotOpenError).
 [date,previewDay]=bookableWeekdays(2);
 requestId=(await requestLeave(applicant.ctx,{employmentId:applicant.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:date,endDate:date,durationType:'full_day',reason:'Fictional catalogue reason'})).leaveRequestId;
 otherTenant=await seedBase();
 foreignAdmin=await login(otherTenant,'Fictional Other Tenant Administrator','hr_admin');
},120_000);
afterAll(closeAll);

describe('opening a session',()=>{
 it('costs one transaction and one statement, however many tools the role is offered',async()=>{
  const expected:[Login,string[]][]=[[applicant,OWN],[boss,LEAD],[hr,WITHOUT_TOIL]];
  for(const [who,names] of expected){
   const observed=await observeStatements(()=>open(who));
   expect(toolNames(observed.result)).toEqual(names);
   expect(observed.result.companyId).toBe(b.companyId);
   expect(observed.transactions).toBe(1);
   expect(observed.statements).toHaveLength(2);
   expect(isIdentityStatement(observed.statements[0].sql)).toBe(true);
   expect(observed.statements[1].sql).toMatch(/from public\.company c/);
  }
 });

 it('sends nothing when nothing could be offered: every module switched off, or no login to prove',async()=>{
  // Leave off hides the Leave tools and no other.
  process.env.MODULE_KILL='leave';
  expect(toolNames(await open(applicant))).toEqual(sorted(OTHER_OWN,EMPLOYEES_OWN));
  process.env.MODULE_KILL=ALL_PACKS;
  for(const who of [applicant,hr]){
   const observed=await observeStatements(()=>open(who));
   expect(observed.result).toEqual(EMPTY);
   expect(observed.statements).toEqual([]);
  }
  delete process.env.MODULE_KILL;
  const observed=await observeStatements(()=>openToolSession({...hr.ctx,userId:undefined},{companyId:b.companyId}));
  expect(observed.result).toEqual(EMPTY);
  expect(observed.statements).toEqual([]);
 });

 it('gives another tenant\'s administrator nothing of this tenant\'s company',async()=>{
  // The same login sees its own company's tools: the emptiness below is the company check, not a broken login.
  expect(toolNames(await openToolSession(foreignAdmin.ctx,{companyId:otherTenant.companyId}))).toEqual(WITHOUT_TOIL);
  for(const ctx of [foreignAdmin.ctx,adminCtx(otherTenant)]){
   const session=await openToolSession(ctx,{companyId:b.companyId});
   expect(session).toEqual(EMPTY);
   expect(describeTool(session,{name:'leave.balance'})).toEqual({ok:false,tool:'describe',refusal:{kind:'unknown_tool'}});
   expect(await readTool(session,{name:'leave.balance',input:{employmentId:applicant.employmentId}})).toEqual({ok:false,tool:'read',refusal:{kind:'unknown_tool'}});
   expect(findTool(session,{query:'leave'})).toEqual({ok:true,tool:'find',matches:[],more:false});
  }
  // A company id that exists nowhere reads the same.
  expect(await openToolSession(hr.ctx,{companyId:randomUUID()})).toEqual(EMPTY);
 });

 it('offers Leave Credit History once the tenant has the toil add-on, in the same one statement',async()=>{
  expect(toolNames(await open(applicant))).not.toContain('leave.own_credit_history');
  await setModule(b.tenantId,'toil','active');
  try{
   // A session made after the grant, as a real sign-in would be: its snapshot is resolved from the tenant's rows.
   const withToil={...applicant.ctx,entitlements:(await entitledCtx(b,['employee'])).entitlements} as SessionContext;
   const observed=await observeStatements(()=>openToolSession(withToil,{companyId:b.companyId}));
   expect(toolNames(observed.result)).toEqual(sorted(OWN,LEAVE_CREDIT));
   expect(observed.transactions).toBe(1);
   expect(observed.statements).toHaveLength(2);
   const found=findTool(observed.result,{query:'credit history'});
   expect(found.ok&&'matches' in found?found.matches.map(match=>match.name):null).toContain('leave.own_credit_history');
  }finally{await setModule(b.tenantId,'toil',null);}
 });

 it('offers Recruitment › Approvals by the Recruitment row\'s own rule, asking its presence in the same one statement',async()=>{
  const MY_APPROVALS='recruitment.my_approvals';
  const staffOf=(session:ToolSession)=>toolNames(session).filter(name=>name===MY_APPROVALS);
  await setModule(b.tenantId,'recruitment','active');
  await setModule(otherTenant.tenantId,'recruitment','active');
  try{
   // Sessions made after the switch-on, as a real sign-in would be: each snapshot is resolved from the tenant's rows.
   const fresh=async(who:Login,role:Role,base:Base=b):Promise<Login>=>({...who,ctx:{...who.ctx,entitlements:(await entitledCtx(base,[role])).entitlements} as SessionContext});
   const admin=await fresh(hr,'hr_admin'),lead=await fresh(boss,'manager'),approver=await fresh(applicant,'employee'),bystander=await fresh(colleague,'employee');
   // An administrator has the row by grant alone (canAdminRecruitment): one statement, which asks no presence.
   let observed=await observeStatements(()=>open(admin));
   expect(staffOf(observed.result)).toEqual([MY_APPROVALS]);
   expect(observed.transactions).toBe(1);
   expect(observed.statements).toHaveLength(2);
   expect(observed.statements[1].sql).toMatch(/from public\.company c/);
   expect(observed.statements[1].sql).not.toMatch(/recruitment_/);
   // Nobody is on a job team, an interview or an approval step yet: the others' presence is asked in the same one
   // statement, answers no, and hides only this tool (their own referral pages stay).
   for(const who of [lead,approver,bystander]){
    observed=await observeStatements(()=>open(who));
    expect(staffOf(observed.result)).toEqual([]);
    expect(toolNames(observed.result)).toContain('recruitment.own_referrals');
    expect(observed.transactions).toBe(1);
    expect(observed.statements).toHaveLength(2);
    expect(observed.statements[1].sql).toMatch(/from public\.company c/);
    expect(observed.statements[1].sql).toMatch(/recruitment_requisition r/);
   }
   // The applicant is asked to approve a requisition: now the Recruitment row is theirs, and so is the tool, still in one
   // statement. The colleague is not asked, and stays without it.
   await saveApprovalFlow(admin.ctx,b.companyId,'requisition',[approver.ctx.userId]);
   const {id}=await createRequisition(admin.ctx,{companyId:b.companyId,title:'Fictional catalogue analysts',vacancies:'2',workLocation:'Fictional Location',
    employmentType:'full_time',recruitmentType:'budgeted'});
   expect(await submitRequisition(admin.ctx,id)).toBe('pending');
   observed=await observeStatements(()=>open(approver));
   expect(staffOf(observed.result)).toEqual([MY_APPROVALS]);
   expect(observed.transactions).toBe(1);
   expect(observed.statements).toHaveLength(2);
   expect(staffOf(await open(bystander))).toEqual([]);
   expect(staffOf(await open(lead))).toEqual([]);
   // Another tenant: its administrator naming this tenant's company gets nothing at all, and its employee, with no
   // assignment of their own, is not offered the tool in their own company, whoever is assigned here.
   expect(await openToolSession((await fresh(foreignAdmin,'hr_admin',otherTenant)).ctx,{companyId:b.companyId})).toEqual(EMPTY);
   const outsider=await fresh(await login(otherTenant,'Fictional Other Tenant Employee','employee'),'employee',otherTenant);
   const theirs=await openToolSession(outsider.ctx,{companyId:otherTenant.companyId});
   expect(theirs.companyId).toBe(otherTenant.companyId);
   expect(staffOf(theirs)).toEqual([]);
   expect(await openToolSession(outsider.ctx,{companyId:b.companyId})).toEqual(EMPTY);
  }finally{
   await setModule(b.tenantId,'recruitment',null);
   await setModule(otherTenant.tenantId,'recruitment',null);
  }
 });

 it('gives nothing to a context that claims a role its login does not hold',async()=>{
  const claimed={...applicant.ctx,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]} as SessionContext;
  expect(await openToolSession(claimed,{companyId:b.companyId})).toEqual(EMPTY);
 });
});

describe('the fixed tools in a session',()=>{
 it('answer a hidden tool exactly as a tool that does not exist, and reach no owner for either',async()=>{
  const session=await open(applicant);
  const hidden=[...LEAVE_CREDIT,...LEAVE_TEAM,...LEAVE_APPROVALS,...OTHER_LEAD,...OTHER_ADMIN,...EMPLOYEES_APPROVALS,...EMPLOYEES_ADMIN];
  for(const name of hidden)expect(toolNames(session)).not.toContain(name);
  const ask=async(tool:'describe'|'read'|'preview'|'run',name:string):Promise<FixedToolReply>=>
   tool==='describe'?describeTool(session,{name}):tool==='read'?readTool(session,{name,input:{}}):tool==='preview'?previewTool(session,{name,input:{}}):runTool(session,{name,input:{}});
  for(const tool of ['describe','read','preview','run'] as const){
   const absent=await ask(tool,'leave.no_such_tool');
   expect(absent).toEqual({ok:false,tool,refusal:{kind:'unknown_tool'}});
   for(const name of hidden){
    const observed=await observeStatements(()=>ask(tool,name));
    expect(observed.result,tool+' '+name).toEqual(absent);
    expect(JSON.stringify(observed.result)).not.toContain(name);
    expect(observed.statements).toEqual([]);
   }
  }
  // find never lists them either. "team" is in the names of two of them; of this employee's tools, only the balance has
  // it, in its purpose. And Leave Credit History, without the add-on, is
  // not found by its own words (the add-on test below finds it by the same query).
  const credit=findTool(session,{query:'credit history'});
  if(!credit.ok||!('matches' in credit))throw Error('expected matches, got '+JSON.stringify(credit));
  expect(credit.matches.map(match=>match.name)).not.toContain('leave.own_credit_history');
  const found=findTool(session,{query:'team'});
  expect(found.ok&&'matches' in found?found.matches.map(match=>match.name):null).toEqual(['leave.balance']);
 });

 it('a tool that was removed is refused by its name, to the administrator who had it too (a708233b)',async()=>{
  const session=await open(hr);
  for(const name of ['leave.set_team_minimum','leave.team_minimums','leave.team_presence_for_request']){
   expect(toolByName(name),name).toBeUndefined();
   expect(toolNames(session)).not.toContain(name);
   expect(isSavedAskTool(name),name).toBe(false);
   const input={companyId:b.companyId,minimum:1,leaveRequestId:requestId};
   const observed=await observeStatements(async()=>[describeTool(session,{name}),await readTool(session,{name,input}),await previewTool(session,{name,input}),await runTool(session,{name,input})]);
   expect(observed.result,name).toEqual((['describe','read','preview','run'] as const).map(tool=>({ok:false,tool,refusal:{kind:'unknown_tool'}})));
   expect(observed.statements,name).toEqual([]);
  }
  const found=findTool(session,{query:'minimum people present'});
  expect(found.ok&&'matches' in found?found.matches.map(match=>match.name).filter(name=>name.startsWith('leave.')):null).toEqual([]);
 });

 it('describe gives the session\'s entry, and find and describe send nothing',async()=>{
  const session=await open(boss);
  const observed=await observeStatements(async()=>[findTool(session,{query:'decide leave requests'}),describeTool(session,{name:'leave.decide_request'})]);
  expect(observed.statements).toEqual([]);
  const [found,described]=observed.result;
  expect(found).toMatchObject({ok:true,tool:'find'});
  expect(found.ok&&'matches' in found?found.matches.slice(0,2).map(match=>match.name):[]).toEqual(['leave.decide_request','leave.requests_to_decide']);
  expect(described).toEqual({ok:true,tool:'describe',entry:session.tools.find(entry=>entry.name==='leave.decide_request')});
  expect(described.ok&&'entry' in described?described.entry.checkpoint:null).toMatchObject({movesMoney:true,regulated:true,affects:'others'});
 });

 it('read runs only reads, preview only previews and run only changes, without reaching an owner',async()=>{
  const session=await open(hr);
  const cases:[string,(name:string)=>Promise<FixedToolReply>|FixedToolReply,string,'read'|'preview'|'change','read'|'preview'|'run'][]=[
   ['read',name=>readTool(session,{name,input:{}}),'leave.preview_application','preview','preview'],
   ['read',name=>readTool(session,{name,input:{}}),'leave.request_cancellation','change','run'],
   ['preview',name=>previewTool(session,{name,input:{}}),'leave.requests_to_decide','read','read'],
   ['preview',name=>previewTool(session,{name,input:{}}),'leave.apply','change','run'],
   ['run',name=>runTool(session,{name,input:{}}),'leave.balance','read','read'],
   ['run',name=>runTool(session,{name,input:{}}),'leave.preview_application','preview','preview'],
  ];
  for(const [tool,call,name,effect,use] of cases){
   const observed=await observeStatements(async()=>call(name));
   expect(observed.result,tool+' '+name).toEqual({ok:false,tool,name,refusal:{kind:'wrong_effect',effect,use}});
   expect(observed.statements,tool+' '+name).toEqual([]);
  }
 });

 it('run commits nothing: a human input from the model, or no Assistant, each answered before any record',async()=>{
  const before=await rowCounts(),reviews=async()=>(await owner.db.execute<{n:string}>(sql`select count(*)::text as n from app.ai_change_review`))[0]?.n;
  expect(await statusOf(requestId)).toBe('pending');
  expect(await reviews()).toBe('0');
  // Every registered change has its steps (slice S3b); a change without steps is still answered
  // checkpoint_required before anything is sent (test/tool-contract.test.ts, with a fixture contract).
  // The decision is the person's, typed on the card (ADR-0151): sent by a model, it is a key the tool does not take.
  const decider=await open(boss);
  const smuggled=await observeStatements(()=>runTool(decider,{name:'leave.decide_request',input:{leaveRequestId:requestId,decision:'approved'}}));
  expect(smuggled.result).toEqual({ok:false,tool:'run',name:'leave.decide_request',refusal:{kind:'invalid_input',issues:[{path:'',code:'unrecognized_keys'}]}});
  expect(smuggled.statements).toEqual([]);
  // These fixture logins hold no Assistant grant: the checkpoint's guard refuses, and no record is made.
  const changes:[Login,string,Record<string,unknown>][]=[
   [boss,'leave.decide_request',{leaveRequestId:requestId}],
   [applicant,'leave.cancel_own_request',{leaveRequestId:requestId}],
   [applicant,'leave.edit_own_request',{leaveRequestId:requestId,startDate:date,endDate:date}],
   [applicant,'leave.request_cancellation',{leaveRequestId:requestId,cancelDates:[date]}],
   [colleague,'leave.apply',{employmentId:colleague.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:date,endDate:date,durationType:'full_day'}],
   // An administrator is answered by the same guard.
   [hr,'leave.decide_request',{leaveRequestId:requestId}],
  ];
  for(const [who,name,input] of changes){
   const reply=await runTool(await open(who),{name,input});
   expect(reply,name).toEqual({ok:false,tool:'run',name,refusal:{kind:'checkpoint_unavailable',code:'not_allowed',changed:false}});
  }
  expect(await rowCounts()).toEqual(before);
  expect(await statusOf(requestId)).toBe('pending');
  expect(await reviews()).toBe('0');
 });

 it('reports an input error by field and check, never the value sent or a key it does not declare',async()=>{
  const secret='Fictional-Secret-5583';
  const applicantSession=await open(applicant),adminSession=await open(hr);
  const cases:[ToolSession,'read'|'run',string,Record<string,unknown>,{path:string;code:string}[]][]=[
   [applicantSession,'read','leave.balance',{employmentId:secret,smuggledKey:secret},[{path:'',code:'unrecognized_keys'},{path:'employmentId',code:'invalid_format'}]],
   [applicantSession,'run','leave.request_cancellation',{leaveRequestId:requestId,cancelDates:['2026-13-45',secret]},
    [{path:'cancelDates.0',code:'invalid_format'},{path:'cancelDates.1',code:'invalid_format'}]],
   [adminSession,'read','attendance.applications',{companyIds:[b.companyId],page:-1},[{path:'page',code:'too_small'}]],
   [adminSession,'read','claims.requests_to_decide',{[secret]:1},[{path:'',code:'unrecognized_keys'}]],
  ];
  for(const [session,tool,name,input,issues] of cases){
   const reply=tool==='read'?await readTool(session,{name,input}):await runTool(session,{name,input});
   if(reply.ok||!('refusal' in reply)||reply.refusal.kind!=='invalid_input')throw Error('expected invalid_input, got '+JSON.stringify(reply));
   const byPath=[...reply.refusal.issues].sort((x,y)=>x.path<y.path?-1:x.path>y.path?1:0);
   expect(byPath,name).toEqual(issues);
   expect(reply).toMatchObject({ok:false,tool,name});
   for(const leak of [secret,'smuggledKey','2026-13-45','-1'])expect(JSON.stringify(reply),name).not.toContain(leak);
  }
 });

 it('read returns what the kernel\'s own read returns, with the same statements in one snapshot',async()=>{
  const reads=(statements:readonly {sql:string}[])=>statements.map(statement=>statement.sql).filter(text=>!isIdentityStatement(text)&&!driverSetUp(text));
  // The caller's own balance. The kernel alone: the login check, the own-employment proof and the owner, each in a
  // transaction of its own. Through the fixed tool the two checks share one snapshot; the owner requires a Read
  // Committed transaction of its own (core/my-leave.ts), so it keeps one, and nothing is sent twice. The snapshot is
  // committed as the owner falls back, so the owner's BEGIN may overlap that COMMIT and the pool open a connection.
  const session=await open(applicant);
  const input={employmentId:applicant.employmentId};
  const direct=await observeStatements(()=>invokeRead(contract('leave.balance'),applicant.ctx,input));
  const fixed=await observeStatements(()=>readTool(session,{name:'leave.balance',input}));
  if(!direct.result.ok)throw Error('expected a result, got '+JSON.stringify(direct.result.refusal));
  const reply=fixed.result;
  if(!reply.ok||!('output' in reply))throw Error('expected a result, got '+JSON.stringify(reply));
  expect(reply).toMatchObject({ok:true,tool:'read',name:'leave.balance'});
  expect(revealInProduct(reply.output.value)).toEqual(revealInProduct(direct.result.output.value));
  expect(reply.output.held).toEqual(direct.result.output.held);
  // Slice S7: the type's record id is held (marked for a handle), not removed; nothing else is removed.
  expect(reply.output.removed).toEqual([]);
  expect(reply.output.held).toContain('leaveTypeId');
  expect(reads(direct.statements).length).toBeGreaterThan(2);
  expect(reads(fixed.statements)).toEqual(reads(direct.statements));
  expect(direct.transactions).toBe(3);
  expect(fixed.transactions).toBe(2);
  // The owner's rows, as the page shows them.
  const cards=await myCurrentLeaveCards(applicant.ctx,applicant.employmentId,{today:todayInKualaLumpur()});
  expect(cards.length).toBeGreaterThan(0);
  expect(revealInProduct(reply.output.value)).toEqual(cards.map(({leaveTypeId,leaveType,annualLeave,canApplyFor,pending})=>({leaveTypeId,leaveType,annualLeave,canApplyFor,pending})));

  // A team member's balance: the own-employment proof answers no, then the My Team scope answers yes. The kernel
  // alone takes four transactions; the fixed tool takes two, and still sends every check.
  const bossSession=await open(boss);
  const teamInput={employmentId:applicant.employmentId};
  const teamDirect=await observeStatements(()=>invokeRead(contract('leave.balance'),boss.ctx,teamInput));
  const teamFixed=await observeStatements(()=>readTool(bossSession,{name:'leave.balance',input:teamInput}));
  if(!teamDirect.result.ok)throw Error('expected a result, got '+JSON.stringify(teamDirect.result.refusal));
  const teamReply=teamFixed.result;
  if(!teamReply.ok||!('output' in teamReply))throw Error('expected a result, got '+JSON.stringify(teamReply));
  expect(revealInProduct(teamReply.output.value)).toEqual(revealInProduct(teamDirect.result.output.value));
  expect(revealInProduct(teamReply.output.value)).toEqual(revealInProduct(reply.output.value));
  expect(teamDirect.transactions).toBe(4);
  expect(teamFixed.transactions).toBe(2);
  // Nothing the kernel alone does not send; a statement repeated in one snapshot may be answered once.
  const teamSent=reads(teamDirect.statements);
  for(const text of reads(teamFixed.statements))expect(teamSent).toContain(text);
  expect(reads(teamFixed.statements).length).toBeLessThanOrEqual(teamSent.length);

  // Invalid input reaches no database at all, snapshot or not.
  const invalid=await observeStatements(()=>readTool(session,{name:'leave.balance',input:{employmentId:'not-an-id'}}));
  expect(invalid.result).toMatchObject({ok:false,tool:'read',refusal:{kind:'invalid_input'}});
  expect(invalid.statements).toEqual([]);
 });

 it('preview works out an application without saving anything',async()=>{
  const session=await open(colleague);
  const day=previewDay;
  // The recorded balance is the sum of the colleague's ledger rows for the type, read here without the owner.
  const [ledger]=await owner.db.execute<{days:string}>(sql`select coalesce(sum(days),0)::text as days from leave_ledger
   where employment_id=${colleague.employmentId}::uuid and leave_type_id=${b.annualLeaveTypeId}::uuid`);
  const recorded=Number(ledger.days);
  expect(recorded).toBeGreaterThanOrEqual(10);
  const before=await rowCounts();
  const input={employmentId:colleague.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:day,endDate:day};
  const direct=await observeStatements(()=>invokePreview(contract('leave.preview_application'),colleague.ctx,input));
  const observed=await observeStatements(()=>previewTool(session,{name:'leave.preview_application',input}));
  const reply=observed.result;
  if(!reply.ok||!('output' in reply))throw Error('expected a result, got '+JSON.stringify(reply));
  if(!direct.result.ok)throw Error('expected a result, got '+JSON.stringify(direct.result.refusal));
  expect(revealInProduct(reply.output.value)).toEqual(revealInProduct(direct.result.output.value));
  // The kernel's one READ ONLY transaction holds the login check and the owner, whether called directly or through the
  // fixed tool, and the two send the same statements.
  expect(direct.transactions).toBe(1);
  expect(observed.transactions).toBe(1);
  const reads=(statements:readonly {sql:string}[])=>statements.map(statement=>statement.sql).filter(text=>!isIdentityStatement(text)&&!driverSetUp(text));
  expect(reads(observed.statements)).toEqual(reads(direct.statements));
  expect(reply).toMatchObject({ok:true,tool:'preview',name:'leave.preview_application'});
  // One weekday, a full day: one day off a balance of `recorded`.
  expect(revealInProduct(reply.output.value)).toMatchObject({days:1,balanceAvailable:recorded,balanceAfter:recorded-1});
  expect(reply.output.removed.map(removal=>removal.path)).not.toContain('days');
  expect(JSON.parse(JSON.stringify(reply.output.value))).toMatchObject({days:{held:'minimum'},balanceAvailable:{held:'bands'},balanceAfter:{held:'bands'}});
  expect(await rowCounts()).toEqual(before);
 });
});

describe('a preview saves nothing',()=>{
 it('runs every registered preview in the kernel\'s one read-only transaction, and leaves every row as it was',async()=>{
  const previews=listTools().filter(contract=>contract.effect==='preview').map(contract=>contract.name);
  expect(previews.length).toBeGreaterThan(0);
  expect(Object.keys(PREVIEW_CASES).sort()).toEqual(previews);
  for(const name of previews){
   const [who,input]=PREVIEW_CASES[name]();
   const before=await databaseFingerprint();
   expect(Object.keys(before).length).toBeGreaterThan(20);
   const observed=await observeStatements(()=>invokePreview(contract(name),who.ctx,input));
   expect(observed.result.ok,name).toBe(true);
   // One transaction: the owner worked in the one it was handed and opened none of its own.
   expect(observed.transactions,name).toBe(1);
   expect(observed.statements.filter(statement=>/^\s*(insert|update|delete|merge)\b/i.test(statement.sql)),name).toEqual([]);
   expect(await databaseFingerprint(),name).toEqual(before);
  }
 });

 it('refuses, through the database, a preview owner that tries to write',async()=>{
  const before=await rowCounts();
  let error:unknown;
  try{await invokePreview(WRITING_PREVIEW,applicant.ctx,{});}catch(caught){error=caught;}
  expect(error).toBeInstanceOf(ToolFailedError);
  // 25006: "cannot execute INSERT in a read-only transaction".
  expect(pgSqlState((error as Error).cause)).toBe('25006');
  expect(await rowCounts()).toEqual(before);
 });
});
