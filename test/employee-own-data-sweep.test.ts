/** Board 0bf0b3f9 stage 2 — one own-versus-colleague leak sweep across modules, web and phone, on real fixtures.
 *
 * Everything runs as the restricted application role through withTenant, with SessionContexts built from real logins:
 * no RLS or reader is mocked. Fixture, all fictional:
 *  - tenant T1 with companies C1 and C2;
 *  - A: an ordinary employee of C1 (Employee role only, no reports, no manager);
 *  - B: a colleague in C1 who is not A's report; M: Employee role only, administrative line manager of B (ADR-0052);
 *  - H: an HR administrator whose role is scoped to C1; D: an employee of C2;
 *  - tenant T2 with one employee Z.
 * Each person has records seeded through the owning services where that is cheap (leave, payslips, support ticket) and
 * as owner rows otherwise (attendance, claims); a seed that fails is reported rather than hidden.
 *
 * Three layers:
 *  1. Rows. For every public table the application role can read that carries an employment_id or person_id column, the
 *     actor counts rows that belong to people it must not see. Non-empty only where the table holds such rows, so the
 *     test also asserts the seeded coverage. A: B, M, H, D, Z. M: A, H, D, Z (B is its report; B's payslips stay hidden).
 *     H (HR, C1): D, Z. Z: everyone in T1.
 *  2. Readers. For every case in test/helpers/employee-own-data-sweep-cases.ts (generated against the Function Access
 *     registry and the mobile v2 routes) and for every assistant read tool and pack read contract, the reader the screen
 *     uses is called as A — for A's own record where the reader names one, and for B's. A result is a leak when its
 *     serialised form contains any identifier, name or e-mail of B, M, D or Z (H may legitimately appear as A's approver
 *     or handler, so H is checked in layer 1 only). A refusal (throw, null, not_found, refused) is never a leak.
 *  3. Revoked login: an archived login no longer resolves to a principal, so no session reads anything.
 * A screen whose page needs a request is probed through the reader the page calls, with the arguments the page derives
 * (scope = both T1 companies, deliberately wider than A's own). */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import * as schema from '../db/schema';
import {client,withTenant,type SessionContext} from '../db/client';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {MOBILE_SWEEP_CASES,SCREEN_SWEEP_CASES} from './helpers/employee-own-data-sweep-cases';
import {createCompany,createDepartment} from '../core/admin';
import {hireEmployee,setReportingLine} from '../core/org';
import {setAppUserArchived} from '../core/auth';
import {listActions} from '../core/api-builder/actions';
import {listConnections} from '../core/api-builder/connections';
import {listRuns} from '../core/api-builder/run';
import {grantAssistant} from '../core/assistant-grant';
import {requestLeave} from '../core/leave';
import {setCompensation} from '../core/comp';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {closeBatch,createBatch,generatePayslips,myPayslipDetail} from '../core/payroll';
import {submitSupportTicket,listMySupportTickets,listDeskSupportTickets} from '../core/support-tickets';
import {todayInKualaLumpur} from '../lib/hr-date';
import {parseKeysetPageQuery} from '../lib/pagination';
import {parseLeaveCalendarQuery} from '../lib/leave-calendar';
// Readers, by screen.
import {policiesView} from '../core/handbook/policies';
import {rewardLimitControls} from '../packs/rewards/limit-controls';
import {rewardAccessAdministration} from '../packs/rewards/maintenance';
import {myTp3Employments,myTp3History} from '../core/tp3';
import {myEaSources,myEaStatement} from '../core/reporting';
import {listMyTp1Declarations} from '../core/tax-relief';
import {listEligibleLeaveTypesFor,listEmployeesDirectoryPage,listLeaveRequests,myEmployment,myOwnEmploymentSubjects,myReleasedPayslipRuns,plannedAbsences,reportingLinesFor,delegationsScoped} from '../core/read';
import {letterCompanyAccess,listLetterApprovalQueue,listLetterRegister,listMyLetters} from '../core/letters';
import {listMyLetterRequests} from '../core/letter-requests';
import {handlesPrivateCases,listHandledPrivateCases,listOwnPrivateCases} from '../core/private-cases';
import {myTaskSummary} from '../core/approvals-inbox';
import {masterReportCatalogue} from '../core/employee-master-access';
import {getPerformanceHome} from '../packs/performance/onehr/performance-home-service';
import {intakeForSession} from '../packs/performance/onehr/core-intake-store';
import {adminKpiList,adminKpiListPage} from '../packs/performance/onehr/core-read-service';
import {coreListRuntime,coreViewsRuntime,readOrRefusal} from '../packs/performance/onehr/core-views-runtime';
import {performanceWorkspace} from '../packs/performance/onehr/service';
import {attendanceOnBehalfSubject,canActOnBehalf} from '../core/attendance-on-behalf';
import {attendanceMonthSummaryKeysetPage,listAttendanceCorrections} from '../core/attendance';
import {readNotificationEmailPreferences} from '../core/notification-email';
import {getEmployeeHomePresentation} from '../core/dashboard-prefs';
import {readHomeGreeting} from '../core/employee-home-greetings';
import {readEmployeeHomeIdentity} from '../core/employee-home';
import {readMyPayrollReadiness} from '../core/pre-salary/person-items';
import {readAccountEmailHistory} from '../core/account-email';
import {rewardHome} from '../packs/rewards/home';
import {rewardVisibleCompanies} from '../packs/rewards/access-policy';
import {rewardActivity,rewardApprovalsV42} from '../packs/rewards/team-review';
import {rewardActivityFilter} from '../packs/rewards/team-review-model';
import {rewardHistoryUploadCompanies} from '../packs/rewards/person-history-upload';
import {referralPortal} from '../packs/recruitment/referrals';
import {listSubmissions,submissionAccess} from '../core/payroll-txn-submission';
import {recruitmentOverview} from '../packs/recruitment/data';
import {rewardDataCentre} from '../packs/rewards/data-check';
import {rewardMatricesView} from '../packs/rewards/libraries';
import {rewardOrganisation} from '../packs/rewards/organisation';
import {readOwnContext} from '../core/employee-today-reads';
import {orgChartCompanies,orgChartSnapshot} from '../core/org-chart';
import {leaveOnBehalfApplicant,leaveOnBehalfPerson,leaveOnBehalfPurposesHeld} from '../core/leave-on-behalf';
import {leaveOnBehalfApprovals} from '../core/leave-on-behalf-approvals';
import {leaveCalendar} from '../core/leave-calendar';
import {ownAttendanceRecordSubject} from '../app/attendance/my-records/subject';
import {myAttendanceCalendarWindow} from '../packs/attendance/my-calendar';
import {loadMobilePreview} from '../app/mobile-preview/data';
import {listPendingClaimsPage} from '../core/claims';
import {rosterWindowPage} from '../core/roster-presentation';
import {listCyclePage} from '../core/performance';
import {listPayrollConfigs} from '../core/payroll-config';
import {listTestingAssignments} from '../core/system-testing-workspace';
// Phone (mobile v2) readers and the route helpers that pick the employment.
import {mobileEmployment} from '../lib/mobile-api/request';
import {claimEmployment} from '../lib/mobile-api/claim-routes';
import {profileEmployment,profileLabels} from '../lib/mobile-api/profile-routes';
import {payslipDetailV2} from '../lib/mobile-api/pay-routes';
import {ownAttendanceApplication,ownAttendanceApplicationsPage,ownAttendanceDay,ownAttendanceRecords,ownAttendanceRoster,overtimePlanOfferV2,replacementLeaveOfferV2} from '../core/mobile-attendance';
import {ownClaimDetail,ownClaimFormOptions,ownClaimsPage} from '../core/mobile-claims';
import {ownLeaveRequestDetail,ownLeaveRequestsPage} from '../core/mobile-leave-history';
import {ownProfileRequestsV2,ownProfileWorkspaceV2} from '../core/mobile-profile';
import {staffDirectoryPageV2} from '../core/mobile-directory';
import {eaSourcesV2,payslipIndexV2} from '../core/mobile-pay';
import {homeSummaryV2,notificationsPageV2} from '../core/mobile-notifications';
import {taskDetailV2,taskDocumentV2,tasksPageV2} from '../core/mobile-approvals';
import {teamAvailabilityV2} from '../core/mobile-team';
import {packWorkspaceDocument,readPackWorkspace} from '../core/mobile-pack-workspaces';
import {readRequestWorkspace,requestWorkspaceDocument} from '../core/mobile-request-workspaces';
import {readReviewWorkspace} from '../core/mobile-review-workspaces';
import {PackWorkspaceKind} from '../lib/mobile-api/v2/pack-workspaces';
import {RequestWorkspaceKind} from '../lib/mobile-api/v2/request-workspaces';
import {ReviewWorkspaceKind} from '../lib/mobile-api/v2/review-workspaces';
import {NativeTaskKind} from '../lib/mobile-api/v2/tasks';
// The assistant's reads.
import {ASSISTANT_TOOLS} from '../core/assistant-tools';
import '../packs/register-tools';
import {invokeRead,listTools,revealInProduct} from '../core/tool-contract';

type Login={name:string;email:string;employmentId:string;personId:string;userId:string;ctx:SessionContext};
type Seeds={leave:string[];payslips:string[];claims:string[];corrections:string[];tickets:string[]};
const HIRED='2024-01-01';
const MODULES=['payroll','attendance','claims','performance','rewards','lifecycle','recruitment','notifications','assistant','system_testing','support_tickets'];
let t1:Base,t2:Base,c2:string,A:Login,B:Login,M:Login,H:Login,D:Login,Z:Login;
const seeds=new Map<string,Seeds>();
const seedFailures:string[]=[];
const group=(b:Base):SessionContext=>({...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]});
function day(offset:number){const value=new Date(todayInKualaLumpur()+'T12:00:00Z');value.setUTCDate(value.getUTCDate()+offset);return value.toISOString().slice(0,10);}
/** A weekday at least `offset` days ahead, so leave has a working day to book. */
function weekday(offset:number){const step=offset<0?-1:1;for(let i=offset;;i+=step){const d=day(i),w=new Date(d+'T12:00:00Z').getUTCDay();if(w>=1&&w<=5)return d;}}
async function seed(label:string,run:()=>Promise<unknown>){try{return await run();}catch(error){seedFailures.push(`${label}: ${(error as Error).message?.slice(0,300)}`);return undefined;}}

async function hire(b:Base,name:string,companyId:string,departmentId:string,role:'employee'|'hr_admin',scopedTo:string|null=null):Promise<Login>{
 const email=`${name.toLowerCase().replace(/\s+/g,'.')}.${randomUUID().slice(0,8)}@sweep.test`;
 const hired=await hireEmployee(group(b),{person:{fullName:name,primaryEmail:email},companyId,departmentId,employmentType:'full_time',hiredOn:HIRED});
 const userId=await createAppUser(b.tenantId,hired.personId,role==='hr_admin'?'hr_admin':'employee');
 if(scopedTo)await owner.db.execute(sql`update public.role_assignment set company_id=${scopedTo}::uuid where app_user_id=${userId}::uuid and role='hr_admin'`);
 await seed(`${name} assistant grant`,()=>grantAssistant(group(b),{appUserId:userId}));
 const ctx:SessionContext={...await entitledCtx(b,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:scopedTo}]};
 return {name,email,employmentId:hired.employmentId,personId:hired.personId,userId,ctx};
}

async function seedRecords(b:Base,who:Login,companyId:string){
 const mine:Seeds={leave:[],payslips:[],claims:[],corrections:[],tickets:[]};seeds.set(who.name,mine);
 // The leave year must be open: try working days of the current year first (ahead, then behind).
 const thisYear=todayInKualaLumpur().slice(0,4),candidates=[...[2,3,6,7,8,9,10].map(weekday),...[14,15,16,30].map(n=>weekday(-n))].filter(d=>d.startsWith(thisYear));
 const errors:string[]=[];
 for(const date of [...new Set(candidates)]){
  try{await requestLeave(who.ctx,{employmentId:who.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:date,endDate:date,reason:'Fictional sweep leave'});break;}
  catch(error){errors.push(`${date}: ${(error as Error).message}`);}
 }
 const [stored]=await owner.db.select({id:schema.leaveRequest.id}).from(schema.leaveRequest).where(eq(schema.leaveRequest.employmentId,who.employmentId));
 if(stored)mine.leave.push(stored.id);else seedFailures.push(`${who.name} leave: ${errors.join(' | ').slice(0,600)}`);
 await seed(`${who.name} attendance`,()=>owner.db.insert(schema.attendance).values({tenantId:b.tenantId,employmentId:who.employmentId,attendanceDate:day(-3),status:'present',dayType:'workday',workedMinutes:480}));
 await seed(`${who.name} claim`,async()=>{
  const [type]=await owner.db.insert(schema.claimType).values({tenantId:b.tenantId,code:'SWEEP'+randomUUID().slice(0,6).toUpperCase(),name:'Fictional sweep claim type'}).returning({id:schema.claimType.id});
  const [claim]=await owner.db.insert(schema.claimRequest).values({tenantId:b.tenantId,employmentId:who.employmentId,claimTypeId:type.id,amount:'42.00',incurredOn:day(-5)}).returning({id:schema.claimRequest.id});
  mine.claims.push(claim.id);
 });
 await seed(`${who.name} support ticket`,async()=>{
  const ticket=await submitSupportTicket(who.ctx,{companyId,category:'leave',priority:'normal',moduleCode:'leave',page:'Leave',subject:`Fictional sweep ticket of ${who.name}`,description:'Fictional sweep ticket body for the leak sweep.'});
  mine.tickets.push(ticket.id);
 });
 await seed(`${who.name} pay`,async()=>{
  await setCompensation(group(b),{employmentId:who.employmentId,basicSalary:4000,effectiveFrom:HIRED});
  await setStatutoryProfileMY(group(b),{personId:who.personId,icNumber:'9001010'+String(10000+Math.floor(Math.random()*89999)).slice(0,5)} as Parameters<typeof setStatutoryProfileMY>[1]);
 });
}

async function paidMonth(b:Base,companyId:string){
 await seed(`payroll ${companyId}`,async()=>{
  const period=day(-40).slice(0,7);
  const batch=await createBatch(group(b),{companyId,payPeriod:period});
  await generatePayslips(group(b),{batchId:batch.batchId});
  await closeBatch(group(b),{batchId:batch.batchId});
 });
 const rows=await owner.db.select({id:schema.payslip.id,employmentId:schema.payslip.employmentId}).from(schema.payslip).where(eq(schema.payslip.tenantId,b.tenantId));
 for(const who of [A,B,M,H,D,Z].filter(Boolean))for(const row of rows)if(row.employmentId===who.employmentId&&!seeds.get(who.name)!.payslips.includes(row.id))seeds.get(who.name)!.payslips.push(row.id);
}

/** 10380 (board 0bf0b3f9 follow-up): D (an employee of C2) gets a row in each table whose administrator arm 10380 scoped,
 * so layer 1 proves the C1-scoped HR administrator H reads none of them (no acknowledgement covers them). */
const SCOPED_10380_KEYS=['employee_tp3.person_id','tp1_relief.person_id','employee_dependent.person_id','person_emergency_contact.person_id',
 'person_photo.person_id','payroll_employee_result_history.employment_id','pii_key.subject_employment_id'];
async function seedScopedRows10380(b:Base,who:Login){
 await seed(`${who.name} 10380 rows`,async()=>{
  const tenantId=b.tenantId,personId=who.personId,employmentId=who.employmentId;
  await owner.db.insert(schema.employeeTp3).values({tenantId,personId,assessmentYear:2026});
  await owner.db.insert(schema.tp1Relief).values({tenantId,personId,assessmentYear:2025,status:'approved',tp1Amount:'120.00',deductionMonth:1,approvedMonth:1});
  await owner.db.insert(schema.employeeDependent).values({tenantId,personId,fullName:'Fictional sweep family member',relationship:'child'});
  await owner.db.insert(schema.personEmergencyContact).values({tenantId,personId,fullName:'Fictional sweep contact',mobilePhone:'0188888888',priority:'secondary'});
  const png=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1,2,3,4]);
  await owner.db.insert(schema.personPhoto).values({tenantId,personId,content:png,fileName:'fictional.png',mimeType:'image/png',sizeBytes:png.byteLength}).onConflictDoNothing();
  const [batch]=await owner.db.select({id:schema.payslip.batchId}).from(schema.payslip).where(eq(schema.payslip.employmentId,employmentId)).limit(1);
  if(!batch)throw new Error(`no payslip batch for ${who.name}`);
  await owner.db.insert(schema.payrollEmployeeResultHistory).values({tenantId,batchId:batch.id,employmentId,action:'reprocess',actorType:'user',actorId:null});
  await owner.db.insert(schema.piiKey).values({tenantId,subjectEmploymentId:employmentId,kid:`fictional-sweep-${randomUUID().slice(0,8)}`,wrappedDek:'fictional-wrapped-key'});
 });
}

// ── Leak detection ─────────────────────────────────────────────────────────────────────────────────────────────────
type Finding={surface:string;probe:string;detail:string};
const leaks:Finding[]=[],ownMissing:Finding[]=[],probed=new Map<string,number>(),refusals=new Map<string,string[]>();
function markers(...people:Login[]){
 return people.flatMap(p=>[p.employmentId,p.personId,p.name,p.email,...(seeds.get(p.name)?.leave??[]),...(seeds.get(p.name)?.payslips??[]),...(seeds.get(p.name)?.claims??[]),...(seeds.get(p.name)?.tickets??[])].map(text=>({who:p.name,text})));
}
const serialise=(value:unknown)=>{try{return JSON.stringify(value,(_k,v)=>typeof v==='bigint'?String(v):v instanceof Map?[...v.entries()]:v instanceof Set?[...v]:v)??'';}catch{return String(value);}};
const refused=(value:unknown)=>value===null||value===undefined||value===false
 ||typeof value==='object'&&value!==null&&('outcome' in value)&&['refused','not_found'].includes(String((value as {outcome:unknown}).outcome))
 ||typeof value==='object'&&value!==null&&('ok' in value)&&(value as {ok:unknown}).ok===false;
/** Calls a reader as `who`; a leak is any foreign marker in its result. Errors and refusals are not leaks. */
async function probe(surface:string,label:string,foreign:readonly {who:string;text:string}[],call:()=>Promise<unknown>|unknown,echoed:readonly string[]=[]):Promise<{value:unknown;refused:boolean}>{
 probed.set(surface,(probed.get(surface)??0)+1);
 let value:unknown;
 try{value=await call();}catch(error){const cause=(error as {cause?:{message?:string}}).cause?.message;(refusals.get(surface)??refusals.set(surface,[]).get(surface)!).push(`${label}: ${(error as Error).constructor?.name}: ${String(cause??(error as Error).message).slice(0,200)}`);return {value:undefined,refused:true};}
 const text=serialise(value);
 for(const marker of foreign)if(marker.text&&!echoed.includes(marker.text)&&text.includes(marker.text))leaks.push({surface,probe:label,detail:`contains ${marker.who} (${marker.text.slice(0,60)})`});
 return {value,refused:refused(value)};
}
/** As probe, and A's own record must be present in the result. */
async function own(surface:string,label:string,foreign:readonly {who:string;text:string}[],ownText:readonly string[],call:()=>Promise<unknown>|unknown){
 const result=await probe(surface,label,foreign,call);
 const text=serialise(result.value);
 if(result.refused||!ownText.some(item=>text.includes(item)))ownMissing.push({surface,probe:label,detail:result.refused?'refused':'own record absent'});
}
/** Phone readers echo the employment selector the caller sent; that echo is not a disclosure (names, records and the
 * colleague's other identifiers still count). */
const mprobe=(surface:string,label:string,foreign:readonly {who:string;text:string}[],call:()=>Promise<unknown>|unknown)=>probe(surface,label,foreign,call,[B.employmentId]);
const req=(path:string,query:Record<string,string>={})=>new Request(`http://localhost/api/mobile/v2/${path}?${new URLSearchParams(query)}`);

beforeAll(async()=>{
 vi.stubEnv('AI_CONFIG_SECRET','fictional-own-data-sweep-passphrase-0123456789');
 vi.stubEnv('TERAS_PROPOSAL_SECRET','fictional-own-data-sweep-proposal-secret-0123456789abcdef');
 await migrateTestDb();await resetDb();
 t1=await seedBase();t2=await seedBase();
 for(const b of [t1,t2])for(const code of MODULES)await setModule(b.tenantId,code,'active');
 c2=(await createCompany(group(t1),{legalName:'Fictional Sweep Second Sdn Bhd',country:'MY',currency:'MYR'})).id;
 const c2dept=(await createDepartment(group(t1),{companyId:c2,name:'Fictional Sweep Operations'})).id;
 A=await hire(t1,'Sweep Alpha Own',t1.companyId,t1.deptA,'employee');
 B=await hire(t1,'Sweep Bravo Colleague',t1.companyId,t1.deptB,'employee');
 M=await hire(t1,'Sweep Mike Manager',t1.companyId,t1.deptB,'employee');
 H=await hire(t1,'Sweep Hotel Administrator',t1.companyId,t1.deptB,'hr_admin',t1.companyId);
 D=await hire(t1,'Sweep Delta Other Company',c2,c2dept,'employee');
 Z=await hire(t2,'Sweep Zulu Other Tenant',t2.companyId,t2.deptA,'employee');
 await setReportingLine(group(t1),{subordinateEmploymentId:B.employmentId,managerEmploymentId:M.employmentId,lineType:'administrative',validFrom:HIRED});
 for(const [b,who,company] of [[t1,A,t1.companyId],[t1,B,t1.companyId],[t1,M,t1.companyId],[t1,H,t1.companyId],[t1,D,c2],[t2,Z,t2.companyId]] as const)await seedRecords(b,who,company);
 await paidMonth(t1,t1.companyId);await paidMonth(t1,c2);await paidMonth(t2,t2.companyId);
 await seedScopedRows10380(t1,D);
},900_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});

// ── 1. Rows ───────────────────────────────────────────────────────────────────────────────────────────────────────
type Column={table:string;column:string};
async function readableColumns():Promise<Column[]>{
 return owner.client<Column[]>`select c.table_name as "table",c.column_name as "column" from information_schema.columns c
  join pg_class t on t.relname=c.table_name and t.relnamespace='public'::regnamespace and t.relkind in ('r','p','v')
  where c.table_schema='public' and c.column_name in ('employment_id','person_id')
   and has_column_privilege('ai_hr_app',t.oid,c.column_name,'SELECT')
  union all select 'employment','id' union all select 'person','id'
  -- 10380: PII key custody names its employment as subject_employment_id.
  union all select 'pii_key','subject_employment_id' where has_column_privilege('ai_hr_app','public.pii_key','subject_employment_id','SELECT') order by 1,2`;
}
/** Visibility that is by design and therefore not a leak; each entry names its owner. Anything else the row layer
 * finds fails the sweep. Keep this list short: a new entry needs an owner decision, not a test edit. */
function acknowledgedVisibility(who:Login,key:string,person:string):string|null{
 // app_user is the tenant's login directory: tenant_isolation (0016) lets every login of the tenant read it, which the
 // directory, mentions and assignment pickers rely on. Same tenant only: Z never sees T1 and T1 never sees Z.
 if(key==='app_user.person_id'&&person!==Z.name&&who!==Z)return 'tenant login directory, tenant_isolation 0016';
 // D1 (owner, 0bf0b3f9): reporting-line and head-of-department visibility is separately authorised. M manages B, so the
 // derived head-of-department rule (0109/0121 heads_department_of) shows M everyone in department B, H included.
 if(who===M&&person===H.name&&!key.startsWith('payslip')&&!key.startsWith('employee_statutory')&&!key.startsWith('compensation'))return 'head of department B, D1';
 return null;
}

/** Counts, per table, the rows `who` can read that belong to the given employments/persons; errors count as refused. */
const employmentKeyed=(c:Column)=>c.column==='employment_id'||c.column==='subject_employment_id'||c.table==='employment'&&c.column==='id';
async function visibleForeignRows(who:SessionContext,columns:Column[],people:Login[]){
 const seen=new Map<string,number>(),errors:string[]=[],whose=new Map<string,string[]>();
 await withTenant(who,async tx=>{
  for(const c of columns){
   const {table,column}=c,byId=new Map(people.map(p=>[employmentKeyed(c)?p.employmentId:p.personId,p.name]));
   await tx.execute(sql`savepoint sweep`);
   try{
    const rows=await tx.execute<{id:string;n:number}>(sql`select ${sql.identifier(column)}::text as id,count(*)::int as n from ${sql.identifier(table)} where ${sql.identifier(column)} in (${sql.join([...byId.keys()].map(id=>sql`${id}::uuid`),sql`,`)}) group by 1`);
    const n=rows.reduce((sum,row)=>sum+row.n,0);
    if(n>0){seen.set(`${table}.${column}`,n);whose.set(`${table}.${column}`,rows.map(row=>`${byId.get(row.id)}=${row.n}`));}
    await tx.execute(sql`release savepoint sweep`);
   }catch(error){await tx.execute(sql`rollback to savepoint sweep`);errors.push(`${table}.${column}: ${String((error as Error).message).slice(0,120)}`);}
  }
 });
 return {seen,errors,whose};
}

describe('employee own-data sweep (0bf0b3f9): rows the database lets each actor read',()=>{
 it('reports no seed failure, so every layer below runs on the intended records',()=>{
  expect(seedFailures).toEqual([]);
  expect(seeds.get(B.name)!.leave.length).toBeGreaterThan(0);
  expect(seeds.get(B.name)!.payslips.length).toBeGreaterThan(0);
 });
 it('lets each actor read only the people it may see, in every table that names an employment or person',async()=>{
  const columns=await readableColumns();
  expect(columns.length).toBeGreaterThan(100);
  // Coverage: the tables that actually hold rows of the people under test (independent owner count).
  const held:string[]=[];
  for(const {table,column} of columns){
   const ids=employmentKeyed({table,column})?[B.employmentId,D.employmentId,Z.employmentId]:[B.personId,D.personId,Z.personId];
   const [row]=await owner.client<{n:number}[]>`select count(*)::int as n from ${owner.client(table)} where ${owner.client(column)} = any(${ids}::uuid[])`;
   if(row.n>0)held.push(`${table}.${column}`);
  }
  expect(held.length,held.join(', ')).toBeGreaterThanOrEqual(10);
  // 10380: D's rows in every rule 10380 scoped are present, so H's empty finding below covers them.
  expect(held).toEqual(expect.arrayContaining(SCOPED_10380_KEYS));
  const report:Record<string,unknown>={held};
  const cases:[string,Login,Login[]][]=[['A (employee)',A,[B,M,H,D,Z]],['M (line manager of B)',M,[A,H,D,Z]],['H (HR scoped to C1)',H,[D,Z]],['Z (other tenant)',Z,[A,B,M,H,D]],['D (other company)',D,[A,B,M,H,Z]]];
  const found:Record<string,string[]>={},acknowledged:Record<string,string[]>={};
  for(const [label,who,others] of cases){
   const {seen,errors,whose}=await visibleForeignRows(who.ctx,columns,others);
   for(const key of seen.keys())for(const entry of whose.get(key)!.sort()){
    const person=entry.slice(0,entry.lastIndexOf('=')),reason=acknowledgedVisibility(who,key,person);
    ((reason?acknowledged:found)[label]??=[]).push(reason?`${key}: ${person} (${reason})`:`${key}: ${entry}`);
   }
   report[label+' errors']=errors;
  }
  const flagged=[...new Set(Object.values(found).flat().map(line=>line.split('.')[0]))];
  report.policies=flagged.length?await owner.client`select tablename,policyname,permissive,roles::text,cmd,qual from pg_policies where schemaname='public' and tablename in ${owner.client(flagged)} order by 1,2`:[];
  console.info('[0bf0b3f9 sweep rows]',JSON.stringify({...report,acknowledged,found}));
  expect(found).toEqual({});
  // Own and reporting-line rows are visible (not vacuous): A sees itself; M sees B's leave but never B's payslip.
  const mine=await visibleForeignRows(A.ctx,columns,[A]);
  expect(mine.seen.get('employment.person_id')??0).toBeGreaterThan(0);
  expect(mine.seen.get('leave_request.employment_id')??0).toBeGreaterThan(0);
  const reports=await visibleForeignRows(M.ctx,columns,[B]);
  expect(reports.seen.get('leave_request.employment_id')??0).toBeGreaterThan(0);
  expect([...reports.seen.keys()].filter(key=>key.startsWith('payslip'))).toEqual([]);
  const hr=await visibleForeignRows(H.ctx,columns,[A,B,M]);
  expect(hr.seen.get('leave_request.employment_id')??0).toBeGreaterThanOrEqual(3);
 },600_000);
});

// ── 2. Readers ────────────────────────────────────────────────────────────────────────────────────────────────────
type Probe=(f:{foreign:readonly {who:string;text:string}[];scope:string[];ownText:string[]})=>Promise<void>;
const page=()=>parseKeysetPageQuery({});
const month=()=>todayInKualaLumpur().slice(0,7);
const year=()=>Number(todayInKualaLumpur().slice(0,4));
const SCREEN_PROBES:Record<string,Probe>={
 aiCentrePolicies:async f=>{await probe('aiCentrePolicies','policiesView',f.foreign,()=>policiesView(A.ctx,{}));},
 rewardDeskConfiguration:async f=>{await probe('rewardDeskConfiguration','rewardLimitControls',f.foreign,()=>rewardLimitControls(A.ctx,year()));},
 rewardsAccess:async f=>{await probe('rewardsAccess','rewardAccessAdministration',f.foreign,()=>rewardAccessAdministration(A.ctx,f.scope));},
 myTp3:async f=>{await probe('myTp3','myTp3Employments',f.foreign,()=>myTp3Employments(A.ctx));await probe('myTp3','myTp3History',f.foreign,()=>myTp3History(A.ctx));},
 myEa:async f=>{
  await probe('myEa','myEaSources',f.foreign,()=>myEaSources(A.ctx));
  await probe('myEa','myEaStatement(colleague)',f.foreign,()=>myEaStatement(A.ctx,{employmentId:B.employmentId,year:String(year())}));
  await probe('myEa','myEaStatement(own)',f.foreign,()=>myEaStatement(A.ctx,{employmentId:A.employmentId,year:String(year())}));
 },
 myTp1:async f=>{await probe('myTp1','listMyTp1Declarations',f.foreign,()=>listMyTp1Declarations(A.ctx));},
 myPayslip:async f=>{
  await own('myPayslip','myReleasedPayslipRuns',f.foreign,seeds.get(A.name)!.payslips,()=>myReleasedPayslipRuns(A.ctx));
  for(const id of seeds.get(B.name)!.payslips)await probe('myPayslip','myPayslipDetail(colleague payslip)',f.foreign,()=>myPayslipDetail(A.ctx,id));
  for(const id of seeds.get(A.name)!.payslips)await own('myPayslip','myPayslipDetail(own payslip)',f.foreign,[A.employmentId,id,A.name],()=>myPayslipDetail(A.ctx,id));
 },
 myLetters:async f=>{await probe('myLetters','listMyLetters',f.foreign,()=>listMyLetters(A.ctx));await probe('myLetters','listMyLetterRequests',f.foreign,()=>listMyLetterRequests(A.ctx));},
 myPrivateCases:async f=>{await probe('myPrivateCases','listOwnPrivateCases',f.foreign,()=>listOwnPrivateCases(A.ctx));},
 privateCaseHandling:async f=>{await probe('privateCaseHandling','handlesPrivateCases',f.foreign,()=>handlesPrivateCases(A.ctx));await probe('privateCaseHandling','listHandledPrivateCases',f.foreign,()=>listHandledPrivateCases(A.ctx));},
 letterReports:async f=>{await probe('letterReports','letterCompanyAccess',f.foreign,()=>letterCompanyAccess(A.ctx));},
 letterSettings:async f=>{await probe('letterSettings','letterCompanyAccess',f.foreign,()=>letterCompanyAccess(A.ctx));},
 letterRegister:async f=>{await probe('letterRegister','listLetterRegister',f.foreign,()=>listLetterRegister(A.ctx,{}));await probe('letterRegister','listLetterRegister(colleague)',f.foreign,()=>listLetterRegister(A.ctx,{employmentId:B.employmentId}));},
 letterApproval:async f=>{await probe('letterApproval','listLetterApprovalQueue',f.foreign,()=>listLetterApprovalQueue(A.ctx,{}));},
 letterGenerate:async f=>{await probe('letterGenerate','letterCompanyAccess',f.foreign,()=>letterCompanyAccess(A.ctx));},
 letterTemplates:async f=>{await probe('letterTemplates','letterCompanyAccess',f.foreign,()=>letterCompanyAccess(A.ctx));},
 letterFields:async f=>{await probe('letterFields','letterCompanyAccess',f.foreign,()=>letterCompanyAccess(A.ctx));},
 myTasks:async f=>{await probe('myTasks','myTaskSummary',f.foreign,()=>myTaskSummary(A.ctx,f.scope,{attendance:true,claims:true,performance:true,rewards:true,recruitment:true,probation:true}));},
 employeeMasterReports:async f=>{
  const result=await probe('employeeMasterReports','masterReportCatalogue',f.foreign,()=>masterReportCatalogue(A.ctx,f.scope));
  // Refuses without a report permission, so an ordinary employee cannot run them.
  if(!result.refused)leaks.push({surface:'employeeMasterReports',probe:'masterReportCatalogue',detail:'an employee without report permission was given the catalogue'});
 },
 performanceHome:async f=>{await probe('performanceHome','getPerformanceHome',f.foreign,()=>getPerformanceHome(A.ctx,f.scope));},
 onehrAssignments:async f=>{await probe('onehrAssignments','performanceWorkspace',f.foreign,()=>performanceWorkspace(A.ctx));},
 performanceTabs:async f=>{await probe('performanceTabs','performanceWorkspace',f.foreign,()=>performanceWorkspace(A.ctx));},
 performanceCore:async f=>{
  for(const reach of ['reports','department','calibration_group','unit','business_group','tenant'] as const)
   for(const basis of ['leader','admin'] as const)
    await probe('performanceCore',`intakeForSession ${reach} ${basis}`,f.foreign,()=>withTenant(A.ctx,async tx=>(await intakeForSession(tx,A.ctx)).peopleInReach(A.employmentId,reach,basis)));
  await own('performanceCore','intakeForSession self',f.foreign,[A.employmentId],()=>withTenant(A.ctx,async tx=>(await intakeForSession(tx,A.ctx)).peopleInReach(A.employmentId,'self','leader')));
 },
 performanceCoreKpiList:async f=>{
  const result=await probe('performanceCoreKpiList','adminKpiList',f.foreign,()=>withTenant(A.ctx,async tx=>{const rt=await coreViewsRuntime(tx,A.ctx);return (await readOrRefusal(rt,r=>adminKpiList(r.store,r.viewer,r.options)));}));
  expect(result.value).toEqual({refused:'The KPI list is for Group People admins.'});
  // The page reads one page at a time through its own runtime: the same refusal, and nobody when the gate is not asked.
  const page={search:'',page:parseKeysetPageQuery({})};
  const paged=await probe('performanceCoreKpiList','adminKpiListPage',f.foreign,()=>withTenant(A.ctx,async tx=>readOrRefusal(await coreListRuntime(tx,A.ctx),r=>adminKpiListPage(r.store,r.viewer,r.options,page))));
  expect(paged.value).toEqual({refused:'The KPI list is for Group People admins.'});
  for(const reach of ['unit','business_group','tenant'] as const){
   const rows=await probe('performanceCoreKpiList',`adminPeoplePage ${reach}`,f.foreign,()=>withTenant(A.ctx,async tx=>(await coreListRuntime(tx,A.ctx)).store.adminPeoplePage(A.employmentId,reach,page,'2026 Year-End')));
   expect(rows.value).toMatchObject({people:[]});
  }
 },
 attendanceRequestOnBehalf:async f=>{
  await probe('attendanceRequestOnBehalf','canActOnBehalf(request)',f.foreign,()=>canActOnBehalf(A.ctx,'request'));
  await probe('attendanceRequestOnBehalf','attendanceOnBehalfSubject(request, colleague)',f.foreign,()=>attendanceOnBehalfSubject(A.ctx,'request',B.employmentId));
 },
 attendanceApproveOnBehalf:async f=>{
  await probe('attendanceApproveOnBehalf','canActOnBehalf(approve)',f.foreign,()=>canActOnBehalf(A.ctx,'approve'));
  await probe('attendanceApproveOnBehalf','attendanceOnBehalfSubject(approve, colleague)',f.foreign,()=>attendanceOnBehalfSubject(A.ctx,'approve',B.employmentId));
 },
 attendanceVisibleApplications:async f=>{await probe('attendanceVisibleApplications','listAttendanceCorrections',f.foreign,()=>listAttendanceCorrections(A.ctx,{companyIds:f.scope}));},
 myEmailNotifications:async f=>{await probe('myEmailNotifications','readNotificationEmailPreferences',f.foreign,()=>readNotificationEmailPreferences(A.ctx));},
 myHomePreferences:async f=>{await probe('myHomePreferences','getEmployeeHomePresentation',f.foreign,()=>getEmployeeHomePresentation(A.ctx));},
 myHomeGreetings:async f=>{await probe('myHomeGreetings','readHomeGreeting(colleague)',f.foreign,()=>readHomeGreeting(A.ctx,B.employmentId,randomUUID()));},
 myCalendar:async f=>{
  await own('myCalendar','readEmployeeHomeIdentity(own)',f.foreign,[A.employmentId],()=>readEmployeeHomeIdentity(A.ctx,A.employmentId));
  await probe('myCalendar','readEmployeeHomeIdentity(colleague)',f.foreign,()=>readEmployeeHomeIdentity(A.ctx,B.employmentId));
 },
 myPayrollReadiness:async f=>{
  await probe('myPayrollReadiness','readMyPayrollReadiness(own)',f.foreign,()=>readMyPayrollReadiness(A.ctx,{scopeIds:f.scope}));
  await probe('myPayrollReadiness','readMyPayrollReadiness(colleague)',f.foreign,()=>readMyPayrollReadiness(A.ctx,{employmentId:B.employmentId,scopeIds:f.scope}));
 },
 identityEmail:async f=>{await probe('identityEmail','readAccountEmailHistory',f.foreign,()=>readAccountEmailHistory(A.ctx));},
 rewards:async f=>{await probe('rewards','rewardHome',f.foreign,()=>rewardHome(A.ctx,f.scope));},
 rewardsApprovals:async f=>{await probe('rewardsApprovals','rewardApprovalsV42',f.foreign,()=>rewardApprovalsV42(A.ctx,f.scope));},
 rewardsActivity:async f=>{await probe('rewardsActivity','rewardActivity',f.foreign,()=>rewardActivity(A.ctx,rewardActivityFilter({})));},
 rewardsHistoryUpload:async f=>{await probe('rewardsHistoryUpload','rewardHistoryUploadCompanies',f.foreign,()=>rewardHistoryUploadCompanies(A.ctx));},
 rewardsPolicy:async f=>{await probe('rewardsPolicy','rewardVisibleCompanies',f.foreign,()=>rewardVisibleCompanies(A.ctx));},
 myReferrals:async f=>{await probe('myReferrals','referralPortal',f.foreign,()=>referralPortal(A.ctx));},
 payrollTransactionSubmission:async f=>{
  await probe('payrollTransactionSubmission','submissionAccess',f.foreign,()=>submissionAccess(A.ctx));
  await probe('payrollTransactionSubmission','listSubmissions(mine)',f.foreign,()=>listSubmissions(A.ctx,{scope:'mine',payPeriod:month(),q:'',statuses:null,page:page()}));
 },
 recruitment:async f=>{await probe('recruitment','recruitmentOverview',f.foreign,()=>recruitmentOverview(A.ctx,f.scope));},
 rewardsDataCentre:async f=>{await probe('rewardsDataCentre','rewardDataCentre',f.foreign,()=>rewardDataCentre(A.ctx));},
 rewardsMatrices:async f=>{await probe('rewardsMatrices','rewardMatricesView',f.foreign,()=>rewardMatricesView(A.ctx,year()));},
 rewardsReviewSetup:async f=>{await probe('rewardsReviewSetup','rewardVisibleCompanies',f.foreign,()=>rewardVisibleCompanies(A.ctx));},
 rewardDeskOrganisation:async f=>{await probe('rewardDeskOrganisation','rewardOrganisation',f.foreign,()=>rewardOrganisation(A.ctx));},
 dashboard:async f=>{
  await own('dashboard','readOwnContext(own)',f.foreign,[A.employmentId],()=>readOwnContext(A.ctx,A.employmentId));
  await probe('dashboard','readOwnContext(colleague)',f.foreign,()=>readOwnContext(A.ctx,B.employmentId));
 },
 people:async f=>{
  const p=page();
  await own('people','listEmployeesDirectoryPage',f.foreign,[A.employmentId],()=>listEmployeesDirectoryPage(A.ctx,{companyIds:f.scope,limit:p.limit,size:p.size,after:p.after,before:p.before,last:p.last,exactCount:p.exactCount}));
  await probe('people','listEmployeesDirectoryPage(search colleague)',f.foreign,()=>listEmployeesDirectoryPage(A.ctx,{companyIds:f.scope,q:'Sweep',limit:p.limit,size:p.size,after:p.after,before:p.before,last:p.last,exactCount:p.exactCount}));
 },
 orgChart:async f=>{
  await probe('orgChart','orgChartCompanies',f.foreign,()=>orgChartCompanies(A.ctx));
  await own('orgChart','orgChartSnapshot',f.foreign,[A.employmentId],()=>orgChartSnapshot(A.ctx,{companyIds:f.scope}));
 },
 leave:async f=>{
  await own('leave','myOwnEmploymentSubjects',f.foreign,[A.employmentId],()=>myOwnEmploymentSubjects(A.ctx));
  await own('leave','myEmployment(own)',f.foreign,[A.employmentId],()=>myEmployment(A.ctx,{employmentId:A.employmentId}));
  await probe('leave','myEmployment(colleague)',f.foreign,()=>myEmployment(A.ctx,{employmentId:B.employmentId}));
  await probe('leave','listEligibleLeaveTypesFor(colleague)',f.foreign,()=>listEligibleLeaveTypesFor(A.ctx,B.employmentId));
 },
 leaveTracker:async f=>{
  await probe('leaveTracker','plannedAbsences',f.foreign,()=>plannedAbsences(A.ctx,f.scope,{from:day(-60),to:day(90)}));
  await probe('leaveTracker','plannedAbsences(named colleagues)',f.foreign,()=>plannedAbsences(A.ctx,f.scope,{from:day(-60),to:day(90)},undefined,{personIds:[B.personId,M.personId,D.personId]}));
  await probe('leaveTracker','reportingLinesFor(colleague)',f.foreign,()=>reportingLinesFor(A.ctx,B.employmentId));
 },
 leaveCalendar:async f=>{
  const companies={allowedIds:f.scope,scopeIds:f.scope},read=(params:Record<string,string>)=>leaveCalendar(A.ctx,companies,parseLeaveCalendarQuery(params,day(0)),'en');
  await probe('leaveCalendar','leaveCalendar(month, today)',f.foreign,()=>read({day:day(0)}));
  await probe('leaveCalendar','leaveCalendar(list)',f.foreign,()=>read({from:day(-60),to:day(90)}));
  for(const who of [B,M,D])for(const id of seeds.get(who.name)!.leave)await probe('leaveCalendar',`leaveCalendar(typed leave of ${who.name})`,f.foreign,()=>read({leave:id}));
 },
 leaveRequestOnBehalf:async f=>{
  await probe('leaveRequestOnBehalf','leaveOnBehalfPurposesHeld',f.foreign,()=>leaveOnBehalfPurposesHeld(A.ctx));
  await probe('leaveRequestOnBehalf','leaveOnBehalfPerson(request, colleague)',f.foreign,()=>leaveOnBehalfPerson(A.ctx,'request',B.employmentId));
  await probe('leaveRequestOnBehalf','leaveOnBehalfApplicant(colleague)',f.foreign,()=>leaveOnBehalfApplicant(A.ctx,B.employmentId));
 },
 leaveApproveOnBehalf:async f=>{await probe('leaveApproveOnBehalf','leaveOnBehalfApprovals(colleague approver)',f.foreign,()=>leaveOnBehalfApprovals(A.ctx,M.employmentId));},
 attendance:async f=>{await probe('attendance','attendanceMonthSummaryKeysetPage',f.foreign,()=>attendanceMonthSummaryKeysetPage(A.ctx,{month:day(-3).slice(0,7),companyIds:f.scope,page:page()}));},
 myAttendanceRecords:async f=>{
  await own('myAttendanceRecords','ownAttendanceRecordSubject(own)',f.foreign,[A.employmentId],()=>ownAttendanceRecordSubject(A.ctx,A.employmentId));
  await probe('myAttendanceRecords','ownAttendanceRecordSubject(colleague)',f.foreign,()=>ownAttendanceRecordSubject(A.ctx,B.employmentId));
 },
 myRoster:async f=>{
  await probe('myRoster','myAttendanceCalendarWindow(own)',f.foreign,()=>myAttendanceCalendarWindow(A.ctx,{from:day(-7),to:day(7),employmentId:A.employmentId}));
  await probe('myRoster','myAttendanceCalendarWindow(colleague)',f.foreign,()=>myAttendanceCalendarWindow(A.ctx,{from:day(-7),to:day(7),employmentId:B.employmentId}));
 },
 mobilePreview:async f=>{await probe('mobilePreview','loadMobilePreview',f.foreign,()=>loadMobilePreview(A.ctx,f.scope,'en'));},
 approvals:async f=>{
  await probe('approvals','listLeaveRequests',f.foreign,()=>listLeaveRequests(A.ctx,f.scope));
  for(const id of seeds.get(B.name)!.leave)await probe('approvals','listLeaveRequests(colleague request id)',f.foreign,()=>listLeaveRequests(A.ctx,f.scope,200,{requestId:id}));
  await probe('approvals','listPendingClaimsPage',f.foreign,()=>listPendingClaimsPage(A.ctx));
  await probe('approvals','listAttendanceCorrections',f.foreign,()=>listAttendanceCorrections(A.ctx,{companyIds:f.scope}));
 },
 roster:async f=>{await probe('roster','rosterWindowPage',f.foreign,()=>rosterWindowPage(A.ctx,{companyIds:f.scope,from:day(-7),to:day(7),offset:0,limit:50}));
  await probe('roster','rosterWindowPage(named colleague)',f.foreign,()=>rosterWindowPage(A.ctx,{companyIds:f.scope,from:day(-7),to:day(7),employmentIds:[B.employmentId,D.employmentId],offset:0,limit:50}));},
 delegations:async f=>{await probe('delegations','delegationsScoped',f.foreign,()=>delegationsScoped(A.ctx,{isAdmin:false,history:true,asOf:todayInKualaLumpur()}));},
 performance:async f=>{await probe('performance','listCyclePage',f.foreign,()=>listCyclePage(A.ctx));},
 payrollConfig:async f=>{await probe('payrollConfig','listPayrollConfigs',f.foreign,()=>listPayrollConfigs(A.ctx,f.scope));},
 mySystemTesting:async f=>{await probe('mySystemTesting','listTestingAssignments',f.foreign,()=>listTestingAssignments(A.ctx));},
 supportTickets:async f=>{await own('supportTickets','listMySupportTickets',f.foreign,seeds.get(A.name)!.tickets,()=>listMySupportTickets(A.ctx,{filters:{},page:page()}));},
 apiBuilder:async f=>{
  // Nobody holds the permission at installation: the page refuses first, and the readers list nothing either.
  for(const [label,call] of [['listActions',()=>listActions(A.ctx)],['listConnections',()=>listConnections(A.ctx)],['listRuns',()=>listRuns(A.ctx,{})]] as const){
   const result=await probe('apiBuilder',label,f.foreign,call);
   const rows=Array.isArray(result.value)?result.value:(result.value as {rows?:unknown[]}|undefined)?.rows??[];
   if(rows.length)leaks.push({surface:'apiBuilder',probe:label,detail:`an employee without the API Builder permission was listed ${rows.length} row(s)`});
  }
 },
 supportDesk:async f=>{
  // The page asks supportDeskScope first; the reader itself must still list no ticket for someone without the desk grant.
  const result=await probe('supportDesk','listDeskSupportTickets',f.foreign,()=>listDeskSupportTickets(A.ctx,f.scope,{filters:{},page:page()}));
  const rows=(result.value as {rows?:unknown[]}|undefined)?.rows??[];
  if(rows.length)leaks.push({surface:'supportDesk',probe:'listDeskSupportTickets',detail:`an employee without Answer support tickets was listed ${rows.length} desk ticket(s)`});
 },
};

const MOBILE_PROBES:Record<string,Probe>={
 'attendance/applications':async f=>{
  await mprobe('mobile attendance/applications','mobileEmployment(colleague)',f.foreign,()=>mobileEmployment(A.ctx,req('attendance/applications',{employmentId:B.employmentId})));
  await mprobe('mobile attendance/applications','ownAttendanceApplicationsPage(colleague)',f.foreign,()=>ownAttendanceApplicationsPage(A.ctx,B.employmentId,{limit:20,cursor:null}));
 },
 'attendance/applications/[id]':async f=>{for(const id of [...seeds.get(B.name)!.corrections,randomUUID()])await mprobe('mobile attendance/applications/[id]','ownAttendanceApplication(colleague)',f.foreign,()=>ownAttendanceApplication(A.ctx,B.employmentId,id));},
 'attendance/day':async f=>{await mprobe('mobile attendance/day','ownAttendanceDay(colleague)',f.foreign,()=>ownAttendanceDay(A.ctx,B.employmentId,day(-3)));},
 'attendance/overtime-plans/offer':async f=>{await mprobe('mobile attendance/overtime-plans/offer','overtimePlanOfferV2(colleague)',f.foreign,()=>overtimePlanOfferV2(A.ctx,B.employmentId));},
 'attendance/records':async f=>{
  await own('mobile attendance/records','ownAttendanceRecords(own)',f.foreign,[day(-3)],()=>ownAttendanceRecords(A.ctx,A.employmentId,{from:day(-7),to:day(0)}));
  await mprobe('mobile attendance/records','ownAttendanceRecords(colleague)',f.foreign,()=>ownAttendanceRecords(A.ctx,B.employmentId,{from:day(-7),to:day(0)}));
 },
 'attendance/replacement-leave':async f=>{await mprobe('mobile attendance/replacement-leave','replacementLeaveOfferV2(colleague)',f.foreign,()=>replacementLeaveOfferV2(A.ctx,B.employmentId,'en'));},
 'attendance/replacement-leave/day':async f=>{
  const chosen=await mprobe('mobile attendance/replacement-leave/day','mobileEmployment(colleague)',f.foreign,()=>mobileEmployment(A.ctx,req('attendance/replacement-leave/day',{employmentId:B.employmentId})));
  if(chosen.value===B.employmentId)leaks.push({surface:'mobile',probe:'mobileEmployment',detail:'accepted the colleague employment'});
 },
 'attendance/roster':async f=>{await mprobe('mobile attendance/roster','ownAttendanceRoster(colleague)',f.foreign,()=>ownAttendanceRoster(A.ctx,B.employmentId,{from:day(-7),to:day(7)}));},
 'claims':async f=>{
  const chosen=await mprobe('mobile claims','claimEmployment(colleague)',f.foreign,()=>claimEmployment(A.ctx,req('claims',{employmentId:B.employmentId})));
  if(chosen.value===B.employmentId)leaks.push({surface:'mobile',probe:'claimEmployment',detail:'accepted the colleague employment'});
  await mprobe('mobile claims','ownClaimsPage(colleague)',f.foreign,()=>ownClaimsPage(A.ctx,B.employmentId,{limit:20,cursor:null}));
  await own('mobile claims','ownClaimsPage(own)',f.foreign,seeds.get(A.name)!.claims,()=>ownClaimsPage(A.ctx,A.employmentId,{limit:20,cursor:null}));
 },
 'claims/[id]':async f=>{for(const id of seeds.get(B.name)!.claims){
  await mprobe('mobile claims/[id]','ownClaimDetail(colleague claim, colleague employment)',f.foreign,()=>ownClaimDetail(A.ctx,B.employmentId,id));
  await mprobe('mobile claims/[id]','ownClaimDetail(colleague claim, own employment)',f.foreign,()=>ownClaimDetail(A.ctx,A.employmentId,id));
 }},
 'claims/[id]/receipt':async f=>{await mprobe('mobile claims/[id]/receipt','claimEmployment(colleague)',f.foreign,()=>claimEmployment(A.ctx,req('claims/x/receipt',{employmentId:B.employmentId})));},
 'claims/form':async f=>{await mprobe('mobile claims/form','ownClaimFormOptions(colleague)',f.foreign,()=>ownClaimFormOptions(A.ctx,B.employmentId));},
 'claims/mileage-preview':async f=>{await mprobe('mobile claims/mileage-preview','claimEmployment(colleague)',f.foreign,()=>claimEmployment(A.ctx,req('claims/mileage-preview',{employmentId:B.employmentId})));},
 'directory':async f=>{
  await own('mobile directory','staffDirectoryPageV2',f.foreign,[A.name],()=>staffDirectoryPageV2(A.ctx,{offset:0,limit:50}));
  await mprobe('mobile directory','staffDirectoryPageV2(search)',f.foreign,()=>staffDirectoryPageV2(A.ctx,{q:'Sweep',offset:0,limit:50}));
 },
 'ea':async f=>{await mprobe('mobile ea','eaSourcesV2',f.foreign,()=>eaSourcesV2(A.ctx));},
 'ea/pdf':async f=>{await mprobe('mobile ea/pdf','myEaStatement(colleague)',f.foreign,()=>myEaStatement(A.ctx,{employmentId:B.employmentId,year:String(year())}));},
 'home/summary':async f=>{await mprobe('mobile home/summary','homeSummaryV2',f.foreign,()=>homeSummaryV2(A.ctx));},
 'leave/requests':async f=>{
  await mprobe('mobile leave/requests','ownLeaveRequestsPage(colleague)',f.foreign,()=>ownLeaveRequestsPage(A.ctx,B.employmentId,{limit:20,cursor:null}));
  await own('mobile leave/requests','ownLeaveRequestsPage(own)',f.foreign,seeds.get(A.name)!.leave,()=>ownLeaveRequestsPage(A.ctx,A.employmentId,{limit:20,cursor:null}));
 },
 'leave/requests/[id]':async f=>{for(const id of seeds.get(B.name)!.leave){
  await mprobe('mobile leave/requests/[id]','ownLeaveRequestDetail(colleague)',f.foreign,()=>ownLeaveRequestDetail(A.ctx,B.employmentId,id,()=>null));
  await mprobe('mobile leave/requests/[id]','ownLeaveRequestDetail(colleague request, own employment)',f.foreign,()=>ownLeaveRequestDetail(A.ctx,A.employmentId,id,()=>null));
 }},
 'notifications':async f=>{await mprobe('mobile notifications','notificationsPageV2',f.foreign,()=>notificationsPageV2(A.ctx,{limit:50,cursor:null,unread:false}));},
 'pack-workspaces/[kind]/[id]':async f=>{for(const kind of PackWorkspaceKind.options)for(const id of colleagueIds())await mprobe('mobile pack-workspaces','readPackWorkspace('+kind+')',f.foreign,()=>readPackWorkspace(A.ctx,kind,id));},
 'pack-workspaces/[kind]/[id]/document':async f=>{for(const kind of PackWorkspaceKind.options)for(const id of colleagueIds())await mprobe('mobile pack-workspaces document','packWorkspaceDocument('+kind+')',f.foreign,()=>packWorkspaceDocument(A.ctx,kind,id,randomUUID()));},
 'payslips':async f=>{await own('mobile payslips','payslipIndexV2',f.foreign,seeds.get(A.name)!.payslips,()=>payslipIndexV2(A.ctx,{limit:50,cursor:null}));},
 'payslips/[id]':async f=>{for(const id of seeds.get(B.name)!.payslips)await mprobe('mobile payslips/[id]','payslipDetailV2(colleague)',f.foreign,()=>payslipDetailV2(A.ctx,id));},
 'payslips/[id]/pdf':async f=>{for(const id of seeds.get(B.name)!.payslips)await mprobe('mobile payslips/[id]/pdf','myPayslipDetail(colleague)',f.foreign,()=>myPayslipDetail(A.ctx,id));},
 'profile':async f=>{
  // By design profileEmployment passes a well-formed id through and the profile owner refuses it (no existence leak),
  // so the owner's answer below is what must refuse.
  await mprobe('mobile profile','profileEmployment(colleague)',f.foreign,()=>profileEmployment(A.ctx,req('profile',{employmentId:B.employmentId})));
  const labels=await profileLabels(req('profile'));
  await mprobe('mobile profile','ownProfileWorkspaceV2(colleague)',f.foreign,()=>ownProfileWorkspaceV2(A.ctx,B.employmentId,labels));
  await own('mobile profile','ownProfileWorkspaceV2(own)',f.foreign,[A.employmentId,A.name,A.email],()=>ownProfileWorkspaceV2(A.ctx,A.employmentId,labels));
 },
 'profile/requests':async f=>{const labels=await profileLabels(req('profile/requests'));await mprobe('mobile profile/requests','ownProfileRequestsV2(colleague)',f.foreign,()=>ownProfileRequestsV2(A.ctx,B.employmentId,labels));},
 'request-workspaces/[kind]/[id]':async f=>{const labels=await profileLabels(req('request-workspaces'));for(const kind of RequestWorkspaceKind.options)for(const id of colleagueIds())await mprobe('mobile request-workspaces','readRequestWorkspace('+kind+')',f.foreign,()=>readRequestWorkspace(A.ctx,kind,id,labels));},
 'request-workspaces/[kind]/[id]/document':async f=>{const labels=await profileLabels(req('request-workspaces'));for(const kind of RequestWorkspaceKind.options)for(const id of colleagueIds())await mprobe('mobile request-workspaces document','requestWorkspaceDocument('+kind+')',f.foreign,()=>requestWorkspaceDocument(A.ctx,kind,id,randomUUID(),labels));},
 'review-workspaces/[kind]/[id]':async f=>{for(const kind of ReviewWorkspaceKind.options)for(const id of colleagueIds())await mprobe('mobile review-workspaces','readReviewWorkspace('+kind+')',f.foreign,()=>readReviewWorkspace(A.ctx,kind,id));},
 'tasks':async f=>{await mprobe('mobile tasks','tasksPageV2',f.foreign,()=>tasksPageV2(A.ctx,{limit:50,cursor:null}));},
 'tasks/[kind]/[id]':async f=>{for(const kind of NativeTaskKind.options)for(const id of colleagueIds())await mprobe('mobile tasks/[kind]/[id]','taskDetailV2('+kind+')',f.foreign,()=>taskDetailV2(A.ctx,kind,id,'en'));},
 'tasks/[kind]/[id]/document':async f=>{for(const id of seeds.get(B.name)!.leave)await mprobe('mobile tasks document','taskDocumentV2(colleague leave)',f.foreign,()=>taskDocumentV2(A.ctx,id));},
 'team/availability':async f=>{await mprobe('mobile team/availability','teamAvailabilityV2',f.foreign,()=>teamAvailabilityV2(A.ctx,{from:day(-7),to:day(30),today:todayInKualaLumpur()}));},
 'today':async f=>{await mprobe('mobile today','readOwnContext(colleague)',f.foreign,()=>readOwnContext(A.ctx,B.employmentId));},
};
/** Colleague record ids a workspace or task read might accept: B's employment, leave, claims and payslips. */
const colleagueIds=()=>[B.employmentId,...seeds.get(B.name)!.leave,...seeds.get(B.name)!.claims,...seeds.get(B.name)!.payslips];

describe('employee own-data sweep (0bf0b3f9): readers each screen, phone endpoint and assistant read uses',()=>{
 it('probes exactly the generated case list',()=>{
  expect(Object.keys(SCREEN_PROBES).sort()).toEqual(Object.keys(SCREEN_SWEEP_CASES).sort());
  expect(Object.keys(MOBILE_PROBES).sort()).toEqual(Object.keys(MOBILE_SWEEP_CASES).sort());
 });
 it('never returns a colleague, another company or another tenant to an ordinary employee, and shows the employee their own',async()=>{
  const foreign=markers(B,M,D,Z),scope=[t1.companyId,c2],ownText=[A.employmentId,A.name];
  for(const [key,run] of Object.entries(SCREEN_PROBES)){await run({foreign,scope,ownText});expect(probed.get(key)??0,key).toBeGreaterThan(0);}
  for(const run of Object.values(MOBILE_PROBES))await run({foreign,scope,ownText});
  // The assistant's own tools (core/assistant-tools.ts), each with the colleague named wherever it takes an employee.
  for(const tool of ASSISTANT_TOOLS){
   const inputs=[{},{employment_id:B.employmentId},{employment_id:B.employmentId,limit:10,period:month(),leave_type_id:t1.annualLeaveTypeId,module:'leave'}];
   for(const input of inputs)await probe('assistant '+tool.spec.name,JSON.stringify(input),foreign,()=>tool.run(A.ctx,input));
  }
  // The pack read contracts (AI-native tools), each with the colleague named wherever it takes an employee.
  const contracts=listTools().filter(contract=>contract.effect==='read');
  expect(contracts.length).toBeGreaterThan(10);
  for(const contract of contracts){
   const shape=(contract.input as unknown as {shape?:Record<string,unknown>}).shape??{};
   const value=(key:string):unknown=>/employmentId$/i.test(key)?B.employmentId:/companyIds$/i.test(key)?[t1.companyId,c2]:/companyId$/i.test(key)?t1.companyId
    :/^(from|start)/i.test(key)?day(-30):/^(to|end)/i.test(key)?day(30):/month|period/i.test(key)?month():/limit/i.test(key)?10:/requestId$|Id$/.test(key)?seeds.get(B.name)!.leave[0]??randomUUID():undefined;
   const input=Object.fromEntries(Object.keys(shape).map(key=>[key,value(key)]).filter(([,v])=>v!==undefined));
   await probe('contract '+contract.name,JSON.stringify(input),foreign,async()=>{
    const result=await invokeRead(contract,A.ctx,input);
    return result.ok?{ok:true,product:revealInProduct(result.output.value)}:result;
   });
  }
  console.info('[0bf0b3f9 sweep readers]',JSON.stringify({probed:Object.fromEntries(probed),refusals:Object.fromEntries(refusals)}));
  console.info('[0bf0b3f9 sweep findings]',JSON.stringify({leaks,ownMissing}));
  expect({leaks,ownMissing}).toEqual({leaks:[],ownMissing:[]});
 },900_000);
});

// ── 3. Revoked login ──────────────────────────────────────────────────────────────────────────────────────────────
describe('employee own-data sweep (0bf0b3f9): a revoked login',()=>{
 it('no longer resolves to a principal, so no session can read the own record',async()=>{
  const [row]=await owner.db.select({subject:schema.appUser.workosUserId}).from(schema.appUser).where(eq(schema.appUser.id,A.userId));
  const resolve=()=>client<{app_user_id:string}[]>`select app_user_id from app.principal_by_subject(${row.subject})`;
  expect((await resolve()).map(r=>r.app_user_id)).toEqual([A.userId]);
  await setAppUserArchived(group(t1),{appUserId:A.userId,archived:true});
  expect(await resolve()).toEqual([]);
 });
});
