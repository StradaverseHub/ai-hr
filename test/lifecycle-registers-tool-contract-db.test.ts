/** AI-native rebuild, phase 3 slice P3-5 — the open cases on HR's registers (New Joiners, Leavers) as a tool on On/Off
 * Boarding's staff row, on real cases, as real fixture logins on fictional data.
 *
 *  1. A group HR administrator in On/Off Boarding's access reads every open joiner and leaver, soonest date first: whether
 *     it is a joiner or a leaver, its stage and date, its open and overdue tasks, the items not returned, the person and
 *     the company. A closed joiner and a cancelled one are not listed.
 *  2. A company-scoped HR administrator in the same access reads only their own company's cases (the register page's own
 *     narrowing), a member of a joiner viewing group only the joiners of their own company. An HR
 *     administrator who only works at, or only manages in, another company reads none of its cases. An employee with no place
 *     in that access, the person a task is assigned to and the leaver read nothing. Another tenant reads nothing of this one.
 *  3. Never read, never sent: a joiner's case carrying an IC, a passport, a personal email, a phone, an address, a salary,
 *     a bank account, a typed note, a contact address and a replaced person's name sends none of them, nor any task or item
 *     name, exit type, case number, record id or employee number. The dates, the names and the companies leave only held.
 *  4. One read-only transaction: the identity statement, the caller's company list and one statement over both registers,
 *     with no lock. At most fifty, soonest first, with whether there are more and how many.
 *  5. The tool session: offered exactly to the logins the shell shows New Joiners or Leavers (onboardingNavigation), asked
 *     in the session's one statement; a login not offered it is answered as if the tool did not exist; it takes no input;
 *     a tenant without the V9 set-up and a switched-off module are offered nothing.
 *  6. The register page itself (app/lifecycle/v9/read-workspace.ts) keeps the same companies, and what the server hands
 *     the browser holds no joiner of any other company: narrowing on the screen alone would still send them. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {saveEmployeeDraft} from '../core/employee-draft';
import {openToolSession,readTool} from '../core/tool-catalogue';
import {invokeRead,revealInProduct,toolByName,type ToolContract} from '../core/tool-contract';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addHrDays} from '../lib/today/audience';
import {LIFECYCLE_OPEN_CASES_MAX,onboardingContext,onboardingNavigation,onboardingSaveConfig,openLifecycleCases,v9CaseDetail,v9Command,
 v9CreateOffboarding,v9SaveConfig,v9Setup,v9Workspace} from '../packs/lifecycle/service';
import {openCasesOf} from '../packs/lifecycle/tools';
import {observeStatements} from './helpers/statement-observer';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

/** The page reads the header's company pick from a cookie; there is no request here, so the test holds it. */
const header=vi.hoisted(()=>({companies:undefined as string|undefined}));
vi.mock('next/headers',()=>({cookies:async()=>({get:(name:string)=>name==='company_scope'&&header.companies!==undefined?{value:header.companies}:undefined})}));
vi.mock('../lib/session',()=>({getSession:vi.fn()}));
vi.mock('../lib/authz',()=>({requireAdmin:vi.fn()}));

type Role='employee'|'hr_admin';
type Login={employmentId:string;personId:string;userId:string;ctx:SessionContext};
type Listed=ReturnType<typeof openCasesOf>;
type NativeCase=Record<string,unknown>&{source:Record<string,unknown>;local:Record<string,unknown>};
type LeaverCase=Awaited<ReturnType<typeof v9CaseDetail>>['case'];
type Row=Listed['cases'][number];
const NAME='lifecycle.open_cases';
const COMPANY_B='Fictional Registers Second Company';
const LEAVER_A='Fictional Register Leaver A',LEAVER_B='Fictional Register Leaver B';
const JOINER_A='Fictional Register Joiner A',JOINER_B='Fictional Register Joiner B';
const JOINER_PRIVATE='Fictional Register Joiner Private',JOINER_REQUISITION='Fictional Register Joiner Requisition';
const JOINER_CLOSED='Fictional Register Joiner Closed',JOINER_CANCELLED='Fictional Register Joiner Cancelled';
/** What the private joiner's case carries, on the row itself, and must never be read or sent. */
const PRIVATE={ic:'880101-14-0FIC',passport:'FICTIONAL-P1234567',email:'private.joiner@fictional.invalid',phone:'+60-3-0000-0FIC',
 address:'7 Fictional Lane, Fictional Town',salary:'9876.54',bank:'FICTIONAL-BANK-000111',note:'Fictional private joiner note',
 replaced:'Fictional Replaced Person',contact:'case.contact@fictional.invalid',cancellation:'Fictional cancellation reason',
 draftIc:'880202-14-0FIC',draftEmail:'joiner.a@fictional.invalid'};
const WORDING=['Fictional laptop setup','Fictional access badge','Fictional VPN','Fictional handover note','Fictional desk clearance','Resignation'];

let b:Base,admin:SessionContext,companyA:string,companyB:string,nameA:string,today:string,template:NativeCase;
let scoped:Login,viewer:Login,plain:Login,desk:Login,leaverA:Login,leaverB:Login;
let leaverCases:string[],leaverNumbers:string[],employeeNos:string[],joinerIds:string[],joinerNumbers:string[],draftJoiners:string[];
const group=(base:Base)=>({...adminCtx(base),grants:[{role:'hr_admin' as const,companyId:null}]}) as SessionContext;

/** A login of `base` employed at `companyId`. An HR administrator's role assignment and grant name that company. */
async function login(base:Base,name:string,companyId=base.companyId,departmentId=base.deptA,role:Role='employee'):Promise<Login>{
 // A distinctive employee number, so that its absence from what is sent proves something.
 const hired=await hireEmployee(group(base),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId,departmentId,
  employmentType:'full_time',hiredOn:'2020-01-01',employeeCode:'FICREG-'+randomUUID().slice(0,8).toUpperCase()});
 const userId=await createAppUser(base.tenantId,hired.personId,role);
 const grantCompany=role==='hr_admin'?companyId:null;
 if(grantCompany)await owner.client`update role_assignment set company_id=${grantCompany}::uuid where tenant_id=${base.tenantId}::uuid and app_user_id=${userId}::uuid and role='hr_admin'`;
 await grantAssistant(group(base),{appUserId:userId});
 return {employmentId:hired.employmentId as string,personId:hired.personId,userId,
  ctx:{...await entitledCtx(base,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:grantCompany}]} as SessionContext};
}
/** A group HR administrator of `base`: its seeded login, with no person record. */
async function groupAdmin(base:Base):Promise<SessionContext>{
 await grantAssistant(group(base),{appUserId:base.adminUserId});
 return {...(await entitledCtx(base)),grants:[{role:'hr_admin',companyId:null}]} as SessionContext;
}
const contract=():ToolContract=>{const found=toolByName(NAME);if(!found)throw Error('no contract named '+NAME);return found;};
async function read(ctx:SessionContext){
 const result=await invokeRead(contract(),ctx,{});
 if(!result.ok)throw Error(NAME+' was refused: '+JSON.stringify(result.refusal));
 return {product:revealInProduct(result.output.value) as Listed,sent:JSON.stringify(result.output.value)};
}
const NOTHING={cases:[],more:false,total:0};

// Native onboarding cases shaped as the onboarding owner stores them: a copy of a real draft-made case of company A.
const task=(id:string,name:string,status:'todo'|'progress'|'done',dueOn:string)=>({id,name,by:'group',group:'group-tech',method:'manual',opens:null,
 due:0,gate:false,required:true,checklistId:'fallback',checklistName:'General onboarding',status,assignee:null,failure:null,assignedAt:null,opensOn:null,
 dueOn,completedAt:null,completedBy:null});
const requisition=(id:string,cancelledAt:string|null,handedAt:string|null)=>({id,number:'RQ-FIXTURE-'+id,createdAt:'2026-01-01T00:00:00.000Z',
 cancelledAt,handedAt,items:[],hrNote:'',noteVersion:0});
const ISO=/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
/** What the registers should say of a stored leaver case, computed here from the owner's own detail, apart from the read. */
function leaverRow(c:LeaverCase,company:string):Row{
 const open=c.tasks.filter(t=>t.status==='todo'||t.status==='progress');
 return {kind:'leaver',stage:c.state as Row['stage'],date:c.facts.lastDay,openTasks:open.length,overdueTasks:open.filter(t=>ISO.test(t.dueOn)&&t.dueOn<today).length,
  itemsNotReturned:c.items.filter(i=>i.status==='todo'||i.status==='progress'||i.status==='notReturned').length,name:c.facts.name,company};
}
/** The same for a stored joiner case, from its row as the onboarding owner wrote it. */
async function joinerRow(draftId:string,company:string):Promise<Row>{
 const [row]=await owner.client`select data from lc_onboarding_case where tenant_id=${b.tenantId}::uuid and source_draft_id=${draftId}::uuid`;
 const c=row.data as {state:string;source:{fullName:string;joinDate:string};tasks:{status:string;dueOn:string}[]};
 const open=c.tasks.filter(t=>t.status!=='done');
 return {kind:'joiner',stage:c.state as Row['stage'],date:c.source.joinDate,openTasks:open.length,overdueTasks:open.filter(t=>ISO.test(t.dueOn)&&t.dueOn<today).length,
  itemsNotReturned:0,name:c.source.fullName,company};
}
function joiner(name:string,joinDate:string,over:Record<string,unknown>):NativeCase{
 const id=randomUUID();
 return {...structuredClone(template),id,number:'OB-FIXTURE-'+id.slice(0,8),sourceDraftId:null,source:{...template.source,fullName:name,joinDate},...over};
}
async function insertJoiners(rows:readonly NativeCase[]){
 await owner.client`insert into lc_onboarding_case(id,tenant_id,company_id,data)
  select (x->>'id')::uuid,${b.tenantId}::uuid,${companyA}::uuid,x from jsonb_array_elements(${JSON.stringify(rows)}::jsonb) x`;
}

beforeAll(async()=>{vi.stubEnv('AI_CONFIG_SECRET','fictional-lifecycle-registers-storage-passphrase-12345');await migrateTestDb();},120_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});
beforeEach(async()=>{
 header.companies=undefined;
 await resetDb();
 b=await seedBase();
 await setModule(b.tenantId,'assistant','active');
 await setModule(b.tenantId,'lifecycle','active');
 today=todayInKualaLumpur();
 companyA=b.companyId;
 [{legal_name:nameA}]=await owner.client`select legal_name from company where id=${companyA}::uuid` as unknown as {legal_name:string}[];
 admin=await groupAdmin(b);
 const [second]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:COMPANY_B}).returning({id:schema.company.id});
 companyB=second.id;
 const [department]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:companyB,name:'Fictional Registers Department'})
  .returning({id:schema.department.id});
 const [title]=await owner.db.insert(schema.position).values({tenantId:b.tenantId,companyId:companyB,title:'Fictional Registers Analyst'})
  .returning({id:schema.position.id});
 scoped=await login(b,'Fictional Register Company Administrator',companyA,b.deptA,'hr_admin');
 viewer=await login(b,'Fictional Register Joiner Viewer');
 plain=await login(b,'Fictional Register Bystander');
 desk=await login(b,'Fictional Register Desk');
 leaverA=await login(b,LEAVER_A);
 leaverB=await login(b,LEAVER_B,companyB,department.id);
 await v9Setup(admin);
 // One offboarding checklist, as P3-1: a task for the leaver and one for the desk team, both due on the last working day.
 const config=(await v9Workspace(admin)).config!;
 const team=config.groups.find(entry=>entry.name==='Group Tech')!;
 team.members=[desk.userId];
 config.checklists=[...config.checklists.filter(checklist=>checklist.module==='onb'),{id:'fixture-exit',name:'Fictional exit',module:'off',rules:{},tasks:[
  {id:'handover',name:'Fictional handover note',by:'employee',group:null,mode:'manual',opens:null,due:0,required:true,documentTemplate:null,documentAction:'completed'},
  {id:'desk',name:'Fictional desk clearance',by:'group',group:team.id,mode:'manual',opens:null,due:0,required:true,documentTemplate:null,documentAction:'completed'}]}];
 for(const workflow of config.workflows)workflow.status='draft';
 await v9SaveConfig(admin,config.revision,config);
 // On/Off Boarding's access: the company administrator in both modules, a viewing group for joiners, and one system
 // account to revoke when someone leaves.
 const context=await onboardingContext(admin);
 context.config.access.onboarding=[...context.config.access.onboarding,scoped.userId];
 context.config.access.offboarding=[...context.config.access.offboarding,scoped.userId];
 context.config.groups.find(entry=>entry.id===context.config.techGroup)!.members=[desk.userId];
 context.config.groups.push({id:'register-viewers',name:'Fictional register viewers',members:[viewer.userId],limit:0});
 context.config.access.joinerViewGroups=['register-viewers'];
 context.config.access.joinerSections={'register-viewers':{preset:'coord'}};
 context.config.catalogue=[{id:'vpn',name:'Fictional VPN',type:'system',active:true,rules:{},workflow:null,team:context.config.techGroup,card:false}];
 await onboardingSaveConfig(admin,context.revision,context.config);

 // Leavers. Company A's last working day was three HR days ago: both tasks are overdue, and the VPN is still to revoke.
 // Company B's is being prepared.
 const first=await v9CreateOffboarding(admin,{employmentId:leaverA.employmentId,type:'Resignation',noticeDate:addHrDays(today,-33),lastDay:addHrDays(today,-3)});
 await v9Command(admin,first,(await v9CaseDetail(admin,first)).case.revision,{type:'returnSelections',ids:['vpn']});
 await v9Command(admin,first,(await v9CaseDetail(admin,first)).case.revision,{type:'submit'});
 await v9Command(admin,first,(await v9CaseDetail(admin,first)).case.revision,{type:'assign',id:'desk',userId:desk.userId});
 const secondLeaver=await v9CreateOffboarding(admin,{employmentId:leaverB.employmentId,type:'Resignation',noticeDate:today,lastDay:addHrDays(today,20)});
 const details=[(await v9CaseDetail(admin,first)).case,(await v9CaseDetail(admin,secondLeaver)).case];
 leaverCases=[first,secondLeaver];leaverNumbers=details.map(c=>c.number);employeeNos=details.map(c=>c.facts.employeeNo);

 // Joiners: one Personnel draft in each company (the onboarding owner opens their cases), and four more of company A
 // shaped as that owner stores them: submitted with an overdue task, submitted with its current requisition not handed
 // over, closed (every task done and the requisition handed over) and cancelled.
 const draftA=await saveEmployeeDraft(admin,{currentStep:1,data:{profile:{fullName:JOINER_A,primaryEmail:PRIVATE.draftEmail,icNumber:PRIVATE.draftIc},
  employment:{companyId:companyA,departmentId:b.deptA,positionId:b.positionId,hiredOn:addHrDays(today,10)}}});
 const draftB=await saveEmployeeDraft(admin,{currentStep:1,data:{profile:{fullName:JOINER_B,primaryEmail:'joiner.b@fictional.invalid'},
  employment:{companyId:companyB,departmentId:department.id,positionId:title.id,hiredOn:addHrDays(today,15)}}});
 const [made]=await owner.client`select data from lc_onboarding_case where tenant_id=${b.tenantId}::uuid and source_draft_id=${draftA.id}::uuid`;
 template=made.data as NativeCase;
 draftJoiners=[draftA.id,draftB.id];
 const past=addHrDays(today,-5);
 await insertJoiners([
  joiner(JOINER_PRIVATE,addHrDays(today,-2),{state:'submitted',
   source:{...template.source,fullName:JOINER_PRIVATE,joinDate:addHrDays(today,-2),ic:PRIVATE.ic,passport:PRIVATE.passport,email:PRIVATE.email},
   local:{...template.local,phone:PRIVATE.phone,address:PRIVATE.address,salary:PRIVATE.salary,bankAccount:PRIVATE.bank},
   notes:PRIVATE.note,replacedEmployee:PRIVATE.replaced,caseContactEmail:PRIVATE.contact,hiring:'replacement',
   tasks:[task('setup','Fictional laptop setup','todo',past),task('badge','Fictional access badge','done',past)],requisitions:[]}),
  joiner(JOINER_REQUISITION,addHrDays(today,-1),{state:'submitted',tasks:[task('badge','Fictional access badge','done',past)],
   requisitions:[requisition('1','2026-01-05T00:00:00.000Z',null),requisition('2',null,null)]}),
  joiner(JOINER_CLOSED,addHrDays(today,-1),{state:'submitted',tasks:[task('badge','Fictional access badge','done',past)],
   requisitions:[requisition('3',null,'2026-01-06T00:00:00.000Z')]}),
  joiner(JOINER_CANCELLED,addHrDays(today,-1),{state:'cancelled',cancelReason:PRIVATE.cancellation,tasks:[task('setup','Fictional laptop setup','todo',past)],requisitions:[]}),
 ]);
 const joiners=await owner.client`select id,data->>'number' as number from lc_onboarding_case where tenant_id=${b.tenantId}::uuid`;
 joinerIds=joiners.map(row=>row.id as string);joinerNumbers=joiners.map(row=>row.number as string);
},180_000);

/** Never read and never sent: personal values, company wording other than the company's name, and every number and id. */
const never=()=>[...Object.values(PRIVATE),JOINER_CLOSED,JOINER_CANCELLED,...WORDING,...leaverCases,...leaverNumbers,...employeeNos,...joinerIds,
 ...joinerNumbers,...draftJoiners,leaverA.employmentId,leaverB.employmentId,companyA,companyB];
/** Sent only held: the names, the dates and the companies' names. */
const held=()=>[LEAVER_A,LEAVER_B,JOINER_A,JOINER_B,JOINER_PRIVATE,JOINER_REQUISITION,nameA,COMPANY_B,
 ...[-3,-2,-1,10,15,20].map(days=>addHrDays(today,days))];

/** Employed at company A, HR administrator of company B only, and in On/Off Boarding's access: as that alone, and as a
 * group-wide manager too. */
async function administratorElsewhere(){
 const elsewhere=await login(b,'Fictional Register Administrator Elsewhere');
 await owner.client`insert into role_assignment(tenant_id,app_user_id,role,company_id)
  values(${b.tenantId}::uuid,${elsewhere.userId}::uuid,'hr_admin',${companyB}::uuid),(${b.tenantId}::uuid,${elsewhere.userId}::uuid,'manager',null)`;
 const context=await onboardingContext(admin);
 context.config.access.onboarding=[...context.config.access.onboarding,elsewhere.userId];
 context.config.access.offboarding=[...context.config.access.offboarding,elsewhere.userId];
 await onboardingSaveConfig(admin,context.revision,context.config);
 const asAdministrator={...elsewhere.ctx,roles:['employee','hr_admin'],
  grants:[{role:'employee',companyId:null},{role:'hr_admin',companyId:companyB}]} as SessionContext;
 const asManagerToo={...asAdministrator,roles:['employee','manager','hr_admin'],
  grants:[...asAdministrator.grants!,{role:'manager',companyId:null}]} as SessionContext;
 return {asAdministrator,asManagerToo};
}

describe('the registers\' open cases',()=>{
 it('reads every open joiner and leaver for a group administrator, soonest date first, with nothing personal read or unheld',async()=>{
  const {product,sent}=await read(admin);
  const [first,second]=await Promise.all(leaverCases.map(async id=>(await v9CaseDetail(admin,id)).case));
  const expectedA=leaverRow(first,nameA);
  // Not vacuous: the submitted leaver's two tasks are past due and the VPN is still to revoke.
  expect(expectedA).toMatchObject({stage:'submitted',date:addHrDays(today,-3),openTasks:2,overdueTasks:2,name:LEAVER_A});
  expect(expectedA.itemsNotReturned).toBeGreaterThanOrEqual(1);
  expect(product.cases).toEqual([
   expectedA,
   {kind:'joiner',stage:'submitted',date:addHrDays(today,-2),openTasks:1,overdueTasks:1,itemsNotReturned:0,name:JOINER_PRIVATE,company:nameA},
   {kind:'joiner',stage:'submitted',date:addHrDays(today,-1),openTasks:0,overdueTasks:0,itemsNotReturned:0,name:JOINER_REQUISITION,company:nameA},
   {...await joinerRow(draftJoiners[0],nameA),stage:'pending',date:addHrDays(today,10),name:JOINER_A},
   {...await joinerRow(draftJoiners[1],COMPANY_B),stage:'pending',date:addHrDays(today,15),name:JOINER_B},
   {...leaverRow(second,COMPANY_B),stage:'pending',date:addHrDays(today,20),name:LEAVER_B},
  ]);
  expect(product.more).toBe(false);
  expect(product.total).toBe(6);
  expect(employeeNos).toHaveLength(2);
  for(const value of never()){expect(sent,value).not.toContain(value);expect(JSON.stringify(product),value).not.toContain(value);}
  for(const value of held())expect(sent,value).not.toContain(value);
 });

 it('reads only their own company for a company administrator, and only their company\'s joiners for a joiner viewer',async()=>{
  const company=await read(scoped.ctx);
  expect(company.product.cases.map(c=>[c.kind,c.name,c.company])).toEqual([['leaver',LEAVER_A,nameA],['joiner',JOINER_PRIVATE,nameA],
   ['joiner',JOINER_REQUISITION,nameA],['joiner',JOINER_A,nameA]]);
  expect(company.product.total).toBe(4);
  const joiners=await read(viewer.ctx);
  expect(joiners.product.cases.map(c=>[c.kind,c.name])).toEqual([['joiner',JOINER_PRIVATE],['joiner',JOINER_REQUISITION],['joiner',JOINER_A]]);
  expect(joiners.product.total).toBe(3);
  for(const {product,sent} of [company,joiners]){
   for(const value of [LEAVER_B,JOINER_B,COMPANY_B])expect(JSON.stringify(product),value).not.toContain(value);
   for(const value of never())expect(sent,value).not.toContain(value);
  }
 });

 it('reads no joiner of a company an HR administrator only works at, nor of one where they are only a manager',async()=>{
  const {asAdministrator,asManagerToo}=await administratorElsewhere();
  for(const ctx of [asAdministrator,asManagerToo]){
   // Row security itself shows this login no joiner of company A (migration 10520).
   const visible=await withTenant(ctx,tx=>tx.execute<{n:number}>(sql`select count(*)::int as n from lc_onboarding_case where company_id=${companyA}::uuid`));
   expect(Number(visible[0].n)).toBe(0);
   const {product,sent}=await read(ctx);
   expect(product.cases.map(c=>[c.kind,c.name,c.company])).toEqual([['joiner',JOINER_B,COMPANY_B],['leaver',LEAVER_B,COMPANY_B]]);
   expect(product.total).toBe(2);
   for(const value of [LEAVER_A,JOINER_A,JOINER_PRIVATE,JOINER_REQUISITION,nameA])expect(JSON.stringify(product),value).not.toContain(value);
   for(const value of never())expect(sent,value).not.toContain(value);
  }
 });

 it('reads nothing for an employee with no place in On/Off Boarding\'s access, the desk, the leaver, or another tenant',async()=>{
  for(const who of [plain,desk,leaverA])expect((await read(who.ctx)).product).toEqual(NOTHING);
  const foreign=await seedBase();
  await setModule(foreign.tenantId,'assistant','active');
  await setModule(foreign.tenantId,'lifecycle','active');
  const {product,sent}=await read(await groupAdmin(foreign));
  expect(product).toEqual(NOTHING);
  for(const value of [...never(),...held()])expect(sent,value).not.toContain(value);
 });

 it('reads in one read-only transaction: the caller\'s company list, then one statement over both registers, with no lock',async()=>{
  const observed=await observeStatements(()=>openLifecycleCases(admin));
  expect(observed.result.total).toBe(6);
  expect(observed.transactions).toBe(1);
  expect(observed.statements).toHaveLength(3);
  const [identity,companies,cases]=observed.statements.map(statement=>statement.sql);
  expect(identity).toMatch(/^select set_config\('app\.tenant_id'/i);
  expect(companies).toMatch(/from "company"/);
  expect(cases).toMatch(/from lc_onboarding_case j/);
  expect(cases).toMatch(/from lc_v9_case l/);
  for(const statement of observed.statements)expect(statement.sql).not.toMatch(/\bfor (update|share|no key update|key share)\b|\block table\b|pg_(try_)?advisory/i);
  // Nothing personal is even selected, nor the personnel projection that reads it.
  expect(cases).not.toMatch(/'ic'|passport|email|phone|address|salary|bank|notes|reason|employment_id|employee|number|onboarding_current_personnel/i);
 });

 it('lists at most fifty, soonest date first, and says there are more and how many',async()=>{
  await insertJoiners(Array.from({length:52},(_,index)=>joiner('Fictional Register Joiner '+(100+index),addHrDays(today,100+index),{state:'pending',tasks:[],requisitions:[]})));
  const {product}=await read(admin);
  expect(product.cases).toHaveLength(LIFECYCLE_OPEN_CASES_MAX);
  expect(product.more).toBe(true);
  expect(product.total).toBe(58);
  expect(product.cases.slice(0,6).map(c=>c.name)).toEqual([LEAVER_A,JOINER_PRIVATE,JOINER_REQUISITION,JOINER_A,JOINER_B,LEAVER_B]);
  expect(product.cases[LIFECYCLE_OPEN_CASES_MAX-1]).toMatchObject({kind:'joiner',stage:'pending',name:'Fictional Register Joiner 143',date:addHrDays(today,143)});
  const dates=product.cases.map(c=>c.date as string);
  expect([...dates].sort()).toEqual(dates);
  // The owner reads one more than the tool lists, to know there are more.
  const owned=await openLifecycleCases(admin);
  expect(owned.cases).toHaveLength(LIFECYCLE_OPEN_CASES_MAX+1);
  expect(owned.total).toBe(58);
 });
});

describe('the New Joiners page',()=>{
 /** What the server hands the browser, whole, and the joiners in it. */
 async function page(ctx:SessionContext){
  const {readV9Workspace}=await import('../app/lifecycle/v9/read-workspace');
  const workspace=await readV9Workspace(ctx);
  return {companies:[...workspace.companyScope].sort(),sent:JSON.stringify(workspace),
   joiners:(workspace.joiners?.rows??[]).map(row=>row.case.source.fullName as string).sort()};
 }
 const OF_A=[JOINER_A,JOINER_CANCELLED,JOINER_CLOSED,JOINER_PRIVATE,JOINER_REQUISITION].sort();

 it('sends an HR administrator no joiner of a company they only work at, nor of one where they are only a manager',async()=>{
  const {asAdministrator,asManagerToo}=await administratorElsewhere();
  for(const ctx of [asAdministrator,asManagerToo]){
   // Row security itself shows this login no joiner of company A (migration 10520), and the fixture holds some.
   const [held]=await owner.client`select count(*)::int as n from lc_onboarding_case where company_id=${companyA}::uuid`;
   expect(held.n).toBe(OF_A.length);
   const visible=await withTenant(ctx,tx=>tx.execute<{n:number}>(sql`select count(*)::int as n from lc_onboarding_case where company_id=${companyA}::uuid`));
   expect(Number(visible[0].n)).toBe(0);
   // Nor when the header's pick is the company they only work at: that pick counts for nothing here.
   for(const pick of [undefined,companyA,companyA+','+companyB]){
    header.companies=pick;
    const {companies,joiners,sent}=await page(ctx);
    expect(companies).toEqual([companyB]);
    expect(joiners).toEqual([JOINER_B]);
    for(const name of OF_A)expect(sent,name).not.toContain(name);
   }
  }
 });

 it('sends a company administrator and a joiner viewer only their own company\'s joiners, in the page\'s data too',async()=>{
  for(const who of [scoped,viewer]){
   const {companies,joiners,sent}=await page(who.ctx);
   expect(companies).toEqual([companyA]);
   expect(joiners).toEqual(OF_A);
   expect(sent).not.toContain(JOINER_B);
  }
 });

 it('still sends a group administrator every company\'s joiners, or those of the company picked in the header',async()=>{
  const everything=await page(admin);
  expect(everything.companies).toEqual(expect.arrayContaining([companyA,companyB]));
  expect(everything.joiners).toEqual([...OF_A,JOINER_B].sort());
  header.companies=companyB;
  const picked=await page(admin);
  expect(picked.companies).toEqual([companyB]);
  expect(picked.joiners).toEqual([JOINER_B]);
 });
});

describe('the tool session',()=>{
 it('is offered exactly to the logins the shell shows New Joiners or Leavers, asked in the session\'s one statement',async()=>{
  const offered=async(ctx:SessionContext)=>(await openToolSession(ctx,{companyId:companyA})).tools.some(entry=>entry.name===NAME);
  const logins:readonly (readonly [string,SessionContext,boolean])[]=[['group administrator',admin,true],['company administrator',scoped.ctx,true],
   ['joiner viewer',viewer.ctx,true],['bystander',plain.ctx,false],['desk',desk.ctx,false],['leaver',leaverA.ctx,false]];
  for(const [who,ctx,expected] of logins){
   // The shell's own rule (lib/navigation/shell-resolver.ts): V9 access, then New Joiners' or Leavers' reader.
   const navigation=await onboardingNavigation(ctx);
   expect(navigation.v9&&(navigation.v9Navigation.onboarding||navigation.v9Navigation.offboarding),who).toBe(expected);
   expect(await offered(ctx),who).toBe(expected);
  }
  // No grant decides it: every login's session asks the registers' presence in its one statement.
  const observed=await observeStatements(()=>openToolSession(scoped.ctx,{companyId:companyA}));
  expect(observed.result.tools.map(entry=>entry.name)).toContain(NAME);
  expect(observed.transactions).toBe(1);
  expect(observed.statements).toHaveLength(2);
  expect(observed.statements[1].sql).toMatch(/app\.onboarding_v9_page_reader\(\) or app\.lc_v9_off_access\(\)/);

  const session=await openToolSession(scoped.ctx,{companyId:companyA});
  const reply=await readTool(session,{name:NAME,input:{}});
  expect(reply).toMatchObject({ok:true,tool:'read',name:NAME});
  for(const value of [...never(),...held()])expect(JSON.stringify(reply),value).not.toContain(value);
  // The model may not pass anything: the read takes no input.
  expect(await readTool(session,{name:NAME,input:{companyId:companyB}})).toMatchObject({ok:false,refusal:{kind:'invalid_input'}});
  // Not offered: answered exactly as a name that does not exist.
  const theirs=await openToolSession(plain.ctx,{companyId:companyA});
  expect(await readTool(theirs,{name:NAME,input:{}})).toEqual(await readTool(theirs,{name:'lifecycle.no_such_read',input:{}}));
  expect(await readTool(theirs,{name:NAME,input:{}})).toEqual({ok:false,tool:'read',refusal:{kind:'unknown_tool'}});
 },120_000);

 it('is offered nobody in a tenant without the V9 set-up, nor anyone once On/Off Boarding is switched off',async()=>{
  const foreign=await seedBase();
  await setModule(foreign.tenantId,'assistant','active');
  await setModule(foreign.tenantId,'lifecycle','active');
  const theirAdmin=await groupAdmin(foreign);
  expect((await openToolSession(theirAdmin,{companyId:foreign.companyId})).tools.map(entry=>entry.name)).not.toContain(NAME);
  // Another tenant's administrator naming this tenant's company is offered nothing at all.
  expect((await openToolSession(theirAdmin,{companyId:companyA})).tools).toEqual([]);
  await setModule(b.tenantId,'lifecycle','disabled');
  const off=await openToolSession({...admin,entitlements:(await entitledCtx(b)).entitlements},{companyId:companyA});
  expect(off.tools.map(entry=>entry.name).filter(name=>name.startsWith('lifecycle.'))).toEqual([]);
 },120_000);
});
