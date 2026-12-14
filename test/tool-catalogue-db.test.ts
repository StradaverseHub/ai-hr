/** AI-native rebuild, slice S2 — the tool session and the five fixed tools, as real fixture users on fictional data.
 *
 *  1. Read budget: opening a session is one transaction with one statement after its identity statement, for six, ten
 *     or twelve tools alike, and none at all when nothing could be offered. find, describe and run send nothing. read
 *     and preview send the kernel's own statements in one read-only snapshot: a balance in 2 transactions where the
 *     kernel alone takes 3 (own) or 4 (a team member's), a preview in 1 where it takes 2. Invalid input sends none.
 *  2. Each role sees the Leave tools its menu leads to; a switched-off module hides them all.
 *  3. Isolation: another tenant's administrator, naming this tenant's company, gets an empty session, and the tools
 *     answer it as if no tool existed. So does a context claiming a role its login does not hold.
 *  4. A hidden tool answers exactly as a name that does not exist, for every fixed tool.
 *  5. read runs only reads, preview only previews, run only changes; run changes nothing (rows counted).
 *  6. An input error names the field and the check, never the value or an unknown key.
 *  7. read and preview end to end: the owner's own figures, compared with values worked out independently. */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,describe,expect,it} from 'vitest';
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee,setReportingLine} from '../core/org';
import {myCurrentLeaveCards,requestLeave} from '../packs/leave/service';
import {todayInKualaLumpur} from '../lib/hr-date';
import {invokePreview,invokeRead,revealInProduct,toolByName,type ToolContract} from '../core/tool-contract';
import {describeTool,findTool,openToolSession,previewTool,readTool,runTool,type FixedToolReply,type ToolSession} from '../core/tool-catalogue';
import {isIdentityStatement,observeStatements} from './helpers/statement-observer';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

type Role='employee'|'manager'|'hr_admin';
type Login={employmentId:string;personId:string;ctx:SessionContext};
let b:Base,otherTenant:Base,hr:Login,boss:Login,applicant:Login,colleague:Login,foreignAdmin:Login,requestId:string,date:string;

async function login(base:Base,name:string,role:Role):Promise<Login>{
 const hired=await hireEmployee(adminCtx(base),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:base.companyId,departmentId:base.deptA,employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(base.tenantId,hired.personId,role);
 await owner.db.insert(schema.leaveLedger).values({tenantId:base.tenantId,employmentId:hired.employmentId,leaveTypeId:base.annualLeaveTypeId,entryType:'accrual',days:'10',effectiveOn:todayInKualaLumpur()});
 return {employmentId:hired.employmentId,personId:hired.personId,ctx:{...await entitledCtx(base,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:null}]} as SessionContext};
}
/** The next weekday strictly after `after`: date arithmetic on a given day, not a reading of the clock. */
function weekdayAfter(after:string):string{
 const day=new Date(after+'T00:00:00Z');
 do{day.setUTCDate(day.getUTCDate()+1);}while([0,6].includes(day.getUTCDay()));
 return day.toISOString().slice(0,10);
}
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
const LEAVE_OWN=['leave.apply','leave.balance','leave.cancel_own_request','leave.own_credit_history','leave.preview_application','leave.request_cancellation'];
const LEAVE_TEAM=['leave.team_away'];
const LEAVE_APPROVALS=['leave.decide_request','leave.requests_to_decide','leave.team_presence_for_request'];
const LEAVE_ADMIN=['leave.set_team_minimum','leave.team_minimums'];
const sorted=(...lists:string[][])=>lists.flat().sort();
const ALL_LEAVE=sorted(LEAVE_OWN,LEAVE_TEAM,LEAVE_APPROVALS,LEAVE_ADMIN);
const EMPTY={companyId:null,tools:[]};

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
 date=weekdayAfter(todayInKualaLumpur());
 requestId=(await requestLeave(applicant.ctx,{employmentId:applicant.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:date,endDate:date,durationType:'full_day',reason:'Fictional catalogue reason'})).leaveRequestId;
 otherTenant=await seedBase();
 foreignAdmin=await login(otherTenant,'Fictional Other Tenant Administrator','hr_admin');
},120_000);
afterAll(closeAll);

describe('opening a session',()=>{
 it('costs one transaction and one statement, for six, ten or twelve tools alike',async()=>{
  const expected:[Login,string[]][]=[[applicant,LEAVE_OWN],[boss,sorted(LEAVE_OWN,LEAVE_TEAM,LEAVE_APPROVALS)],[hr,ALL_LEAVE]];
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

 it('sends nothing when nothing could be offered: Leave switched off, or no login to prove',async()=>{
  process.env.MODULE_KILL='leave';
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
  expect(toolNames(await openToolSession(foreignAdmin.ctx,{companyId:otherTenant.companyId}))).toEqual(ALL_LEAVE);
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

 it('gives nothing to a context that claims a role its login does not hold',async()=>{
  const claimed={...applicant.ctx,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]} as SessionContext;
  expect(await openToolSession(claimed,{companyId:b.companyId})).toEqual(EMPTY);
 });
});

describe('the fixed tools in a session',()=>{
 it('answer a hidden tool exactly as a tool that does not exist, and reach no owner for either',async()=>{
  const session=await open(applicant);
  const hidden=[...LEAVE_TEAM,...LEAVE_APPROVALS,...LEAVE_ADMIN];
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
  // find never lists them either. "team" and "minimum" are in the names of four of them; of this employee's tools,
  // only the balance has one of the words, "team", in its purpose.
  const found=findTool(session,{query:'team minimum'});
  expect(found.ok&&'matches' in found?found.matches.map(match=>match.name):null).toEqual(['leave.balance']);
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
   ['read',name=>readTool(session,{name,input:{}}),'leave.set_team_minimum','change','run'],
   ['preview',name=>previewTool(session,{name,input:{}}),'leave.team_minimums','read','read'],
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

 it('run answers "checkpoint required" and changes nothing',async()=>{
  const before=await rowCounts();
  const status=await statusOf(requestId);
  expect(status).toBe('pending');
  const changes:[Login,string,Record<string,unknown>][]=[
   [boss,'leave.decide_request',{leaveRequestId:requestId,decision:'approved'}],
   [applicant,'leave.cancel_own_request',{leaveRequestId:requestId}],
   [colleague,'leave.apply',{employmentId:colleague.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:date,endDate:date,durationType:'full_day'}],
  ];
  for(const [who,name,input] of changes){
   const session=await open(who);
   const observed=await observeStatements(async()=>runTool(session,{name,input}));
   expect(observed.result,name).toEqual({ok:false,tool:'run',name,refusal:{kind:'checkpoint_required',changed:false}});
   expect(observed.statements,name).toEqual([]);
  }
  expect(await rowCounts()).toEqual(before);
  expect(await statusOf(requestId)).toBe('pending');
 });

 it('reports an input error by field and check, never the value sent or a key it does not declare',async()=>{
  const secret='Fictional-Secret-5583';
  const applicantSession=await open(applicant),adminSession=await open(hr);
  const cases:[ToolSession,'read'|'run',string,Record<string,unknown>,{path:string;code:string}[]][]=[
   [applicantSession,'read','leave.balance',{employmentId:secret,smuggledKey:secret},[{path:'',code:'unrecognized_keys'},{path:'employmentId',code:'invalid_format'}]],
   [applicantSession,'run','leave.request_cancellation',{leaveRequestId:requestId,cancelDates:['2026-13-45',secret]},
    [{path:'cancelDates.0',code:'invalid_format'},{path:'cancelDates.1',code:'invalid_format'}]],
   [adminSession,'run','leave.set_team_minimum',{companyId:b.companyId,minimum:-1},[{path:'minimum',code:'too_small'}]],
   [adminSession,'read','leave.team_minimums',{[secret]:1},[{path:'',code:'unrecognized_keys'}]],
  ];
  for(const [session,tool,name,input,issues] of cases){
   const reply=tool==='read'?await readTool(session,{name,input}):runTool(session,{name,input});
   if(reply.ok||!('refusal' in reply)||reply.refusal.kind!=='invalid_input')throw Error('expected invalid_input, got '+JSON.stringify(reply));
   const byPath=[...reply.refusal.issues].sort((x,y)=>x.path<y.path?-1:x.path>y.path?1:0);
   expect(byPath,name).toEqual(issues);
   expect(reply).toMatchObject({ok:false,tool,name});
   for(const leak of [secret,'smuggledKey','2026-13-45','-1'])expect(JSON.stringify(reply),name).not.toContain(leak);
  }
 });

 it('read returns what the kernel\'s own read returns, with the same statements in one snapshot',async()=>{
  // The driver's own array-type lookup, sent once on each connection the pool newly opens, is connection set-up and
  // not part of any read: whether it appears depends on the pool, not on the work observed.
  const driverSetUp=(text:string)=>/^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i.test(text);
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
  expect(reply.output.removed).toEqual([{path:'leaveTypeId',reason:'never'}]);
  expect(reads(direct.statements).length).toBeGreaterThan(2);
  expect(reads(fixed.statements)).toEqual(reads(direct.statements));
  expect(direct.transactions).toBe(3);
  expect(fixed.transactions).toBe(2);
  // The owner's rows, as the page shows them.
  const cards=await myCurrentLeaveCards(applicant.ctx,applicant.employmentId,{today:todayInKualaLumpur()});
  expect(cards.length).toBeGreaterThan(0);
  expect(revealInProduct(reply.output.value)).toEqual(cards.map(({leaveType,annualLeave,canApplyFor,pending})=>({leaveType,annualLeave,canApplyFor,pending})));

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
  const day=weekdayAfter(date);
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
  // The kernel alone: the login check and the owner, a transaction each. The fixed tool: one snapshot for both.
  expect(direct.transactions).toBe(2);
  expect(observed.transactions).toBe(1);
  expect(reply).toMatchObject({ok:true,tool:'preview',name:'leave.preview_application'});
  // One weekday, a full day: one day off a balance of `recorded`.
  expect(revealInProduct(reply.output.value)).toMatchObject({days:1,balanceAvailable:recorded,balanceAfter:recorded-1});
  expect(reply.output.removed.map(removal=>removal.path)).not.toContain('days');
  expect(JSON.parse(JSON.stringify(reply.output.value))).toMatchObject({days:{held:'minimum'},balanceAvailable:{held:'bands'},balanceAfter:{held:'bands'}});
  expect(await rowCounts()).toEqual(before);
 });
});
