/** Attendance task headers (app.attendance_pending_visible_headers, 2503/2507; 9440) on a fixture shaped like a real
 * group (test/helpers/ai-centre-scale-fixture.ts: 71 companies, about 1,000 employments) with about 430 pending
 * Attendance requests over every routing version.
 *
 * Home and Today, the Approvals inbox and the assigned-approval focus list a caller's pending Attendance requests through
 * this one definer. Before 9440 every pending request outside the caller's visible employments ran four definer readers
 * (app.attendance_workflow_delegate_request, app.attendance_workflow_v2_read, app.attendance_workflow_v3_read, which
 * walks every level and participant, and app.unrouted_attendance_delegate), so a line manager or a company-scoped HR
 * administrator paid them for nearly every pending request of the tenant on every Home load. 9440 reads the caller's own
 * facts once and runs a reader only for a request one of those facts can admit.
 *
 * The first test drives one dedicated connection through a group administrator's calls first (the history a pooled
 * connection has) and counts the readers with the transaction's own function statistics, not a timer. The second
 * compares the listed requests with the 2507 body, installed in a transaction that is rolled back, for every grant shape
 * the readers distinguish: group, multi-company and single-company HR administrators, a line manager who is also a
 * frozen participant, a stand-in (delegate) approver and an employee with no workflow role. */
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import postgres from 'postgres';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import * as schema from '../db/schema';
import {withTenant,type SessionContext} from '../db/client';
import {buildScaleFixture} from './helpers/ai-centre-scale-fixture';
import {asIdentity,functionStatement,rolledBack,type Identity} from './helpers/function-predecessor';
import {isIdentityStatement,observeStatements} from './helpers/statement-observer';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

type Employment={id:string;personId:string;companyId:string};
type Persona=Employment&{ctx:SessionContext;userId:string};
const READERS=['attendance_workflow_delegate_request','attendance_workflow_v2_read','attendance_workflow_v3_read','unrouted_attendance_delegate'];
const PARTICIPANT_CHECKS=['attendance_workflow_v2_assigned_allowed','attendance_workflow_v3_assigned_allowed'];
const PREVIOUS=functionStatement('db/migrations/2507_attendance_header_column_grants.sql','app.attendance_pending_visible_headers');

let b:Base,group:SessionContext,multi:SessionContext,single:SessionContext,singleCompanyId:string;
let manager:Persona,stand:Persona,employee:Persona;
let all:string[],reportRows:string[],named:string[],delegated:string[],administered:string[],singleCompanyRows:string[];
let otherOutside:string;

async function identityOf(ctx:SessionContext):Promise<Identity>{
 const captured=await observeStatements(()=>withTenant(ctx,tx=>tx.execute(sql`select 1`)));
 const identity=captured.statements.find(row=>isIdentityStatement(row.sql));
 if(!identity)throw new Error('No identity statement was observed.');
 return{sql:identity.sql,params:identity.params};
}

async function persona(name:string,companyId:string,role:'employee'|'manager'):Promise<Persona>{
 const [p]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:name,primaryEmail:`${randomUUID()}@fixture.test`}).returning({id:schema.person.id});
 const [e]=await owner.db.insert(schema.employment).values({tenantId:b.tenantId,personId:p.id,companyId,employeeCode:`FX-9440-${name.slice(-4)}`,hiredOn:'2020-01-01'})
  .returning({id:schema.employment.id});
 const userId=await createAppUser(b.tenantId,p.id,role);
 return{id:e.id,personId:p.id,companyId,userId,
  ctx:{...adminCtx(b),userId,personId:p.id,roles:[role],grants:[{role,companyId:null}]} as SessionContext};
}

const day=(start:string,n:number)=>new Date(Date.parse(start)+n*86_400_000).toISOString().slice(0,10);
const actor=(who:Employment&{userId?:string|null},slot:string,kind='specific_employee')=>
 ({kind,slot,employmentId:who.id,personId:who.personId,userId:who.userId??null,name:'Fictional approver'});
type Spec={subject:Employment;date:string;routing:0|1|2|3|4;stages?:unknown[];company?:string;reassignedTo?:Persona};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();
 b=await seedBase();
 const fixture=await buildScaleFixture(b);
 ({group,multi,single}=fixture.personas);singleCompanyId=fixture.singleCompanyId;
 const staff=(await owner.client<{id:string;person_id:string;company_id:string}[]>`select id,person_id,company_id from employment
  where tenant_id=${b.tenantId} and employee_code ~ '^FX-[0-9]{4}$' and terminated_on is null order by employee_code`)
  .map(row=>({id:row.id,personId:row.person_id,companyId:row.company_id}));
 const inGroup=staff.filter(e=>e.companyId===b.companyId),elsewhere=staff.filter(e=>e.companyId!==b.companyId&&e.companyId!==singleCompanyId);
 manager=await persona('Fictional Line Manager MGR1',b.companyId,'manager');
 stand=await persona('Fictional Stand-in Approver DLG1',b.companyId,'employee');
 employee=await persona('Fictional Employee EMP1',elsewhere[0].companyId,'employee');
 const reports=inGroup.slice(0,5);
 await owner.db.insert(schema.reportingLine).values([
  ...reports.map(r=>({tenantId:b.tenantId,subordinateEmploymentId:r.id,managerEmploymentId:manager.id,lineType:'administrative' as const,validFrom:'2020-01-01'})),
  // The stand-in holds the manager's current delegate line: the manager's reports, same company, no scope.
  {tenantId:b.tenantId,subordinateEmploymentId:manager.id,managerEmploymentId:stand.id,lineType:'delegate' as const,validFrom:'2020-01-01',reason:'Fictional cover'},
 ]);
 // About 430 pending requests: the bulk over every routing version with a participant who has no login, then the
 // requests one persona can act on outside its visible employments.
 const specs:Spec[]=Array.from({length:420},(_,i)=>{const subject=staff[(i*7)%staff.length],other=staff[(i*7+11)%staff.length],routing=(i%5) as Spec['routing'];
  const stages=routing===1?[{name:'Level 1',approvers:[{kind:'direct_manager',employmentId:other.id,name:'Fictional line manager'}]}]
   :routing===2?[{name:'Level 1',approvers:[{kind:'direct_manager',employmentId:other.id,personId:other.personId,userId:null,name:'Fictional line manager'}]}]
   :routing===3?[{name:'Level 1',source:{kind:'specific_employee',employmentId:other.id},approvers:[actor(other,'0:0')]}]
   :[{name:'Level 1',mode:'any_one',sources:[{kind:'specific_employee',employmentId:other.id}],approvers:[actor(other,'0:0')]}];
  return{subject,date:day('2025-01-01',i),routing,stages};});
 const special=(n:number)=>day('2027-01-01',n);
 const namedSpecs:Spec[]=[
  ...elsewhere.slice(1,4).map((subject,k)=>({subject,date:special(k),routing:3 as const,stages:[{name:'Level 1',source:{kind:'specific_employee',employmentId:manager.id},approvers:[actor(manager,'0:0')]}]})),
  // Reassigned to the manager after submission (the participant reassignment names the manager, the stage does not).
  {subject:elsewhere[4],date:special(3),routing:4,stages:[{name:'Level 1',mode:'any_one',sources:[{kind:'specific_employee',employmentId:elsewhere[5].id}],approvers:[actor(elsewhere[5],'0:0')]}],reassignedTo:manager},
 ];
 const delegatedSpecs:Spec[]=[
  {subject:reports[0],date:special(10),routing:0},{subject:reports[1],date:special(11),routing:0},
  {subject:reports[2],date:special(12),routing:1,stages:[{name:'Level 1',approvers:[{kind:'direct_manager',employmentId:manager.id,name:'Fictional line manager'}]}]},
 ];
 const notVisibleToSingle=inGroup.slice(10,12);
 const administeredSpecs:Spec[]=[
  // A cross-company request (5140): routed in the single administrator's company for an employment of another company.
  {subject:notVisibleToSingle[0],date:special(20),routing:3,company:singleCompanyId,
   stages:[{name:'Level 1',source:{kind:'direct_manager'},hrAlternative:true,approvers:[{kind:'direct_manager',slot:'0:0',employmentId:inGroup[20].id,personId:inGroup[20].personId,userId:null,name:'Fictional line manager'}]}]},
  {subject:notVisibleToSingle[1],date:special(21),routing:2,company:singleCompanyId,stages:[{name:'Level 1',approvers:[{kind:'hr_admin',employmentId:null,name:'HR administrators'}]}]},
 ];
 const ids=new Map<Spec,string>();
 await owner.db.transaction(async tx=>{
  // Written as the owner with triggers off, like the scale fixture: the readers under test only read these rows.
  await tx.execute(sql`set local session_replication_role = replica`);
  const [template]=await tx.insert(schema.attendanceWorkflowTemplate).values({tenantId:b.tenantId,companyId:b.companyId,code:'FX-9440',name:'Fictional 9440 workflow',
   applicationType:'irregularity',priority:1,criteria:{} as never,stages:[{name:'Level 1',approvers:[]}] as never,version:1,lineageId:randomUUID()}).returning({id:schema.attendanceWorkflowTemplate.id});
  const everything=[...specs,...namedSpecs,...delegatedSpecs,...administeredSpecs];
  for(const spec of everything)ids.set(spec,randomUUID());
  for(let i=0;i<everything.length;i+=200){
   const part=everything.slice(i,i+200);
   await tx.insert(schema.attendanceCorrection).values(part.map(s=>({id:ids.get(s)!,tenantId:b.tenantId,employmentId:s.subject.id,attendanceDate:s.date,proposedCheckIn:'09:00:00'})));
   const routed=part.filter(s=>s.routing>0);
   if(routed.length)await tx.insert(schema.attendanceWorkflowRequest).values(routed.map(s=>({id:ids.get(s)!,tenantId:b.tenantId,correctionId:ids.get(s)!,employmentId:s.subject.id,
    companyId:s.company??s.subject.companyId,templateId:template.id,templateCode:'FX-9440',templateName:'Fictional 9440 workflow',templateVersion:1,
    applicationType:'irregularity' as const,routingVersion:s.routing as 1|2|3|4,stages:s.stages as never,currentStage:0})));
  }
  for(const spec of everything.filter(s=>s.reassignedTo)){
   const previous=(spec.stages as {approvers:unknown[]}[])[0].approvers[0],assigned=actor(spec.reassignedTo!,'0:0');
   await tx.execute(sql`insert into attendance_workflow_participant_reassignment(tenant_id,request_id,stage_index,participant_slot,previous_assigned,assigned,reason,actual_user_id,actual_person_id,actual_actor_name)
    values(${b.tenantId}::uuid,${ids.get(spec)!}::uuid,0,'0:0',${JSON.stringify(previous)}::jsonb,${JSON.stringify(assigned)}::jsonb,'Fictional reassignment',${b.adminUserId}::uuid,${manager.personId}::uuid,'Fictional administrator')`);
  }
 });
 await owner.db.execute(sql`analyze public.attendance_correction, public.attendance_workflow_request, public.attendance_workflow_participant_reassignment, public.reporting_line`);
 // Independent expectations, from the specs rather than from any reader.
 const idsOf=(list:Spec[])=>list.map(s=>ids.get(s)!).sort();
 const reportIds=new Set(reports.map(r=>r.id)),everySpec=[...specs,...namedSpecs,...delegatedSpecs,...administeredSpecs];
 all=idsOf(everySpec);
 reportRows=idsOf(everySpec.filter(s=>reportIds.has(s.subject.id)));
 named=idsOf(namedSpecs);
 delegated=idsOf([...everySpec.filter(s=>s.routing===0&&reportIds.has(s.subject.id)),delegatedSpecs[2]]);
 administered=idsOf(administeredSpecs);
 singleCompanyRows=idsOf(everySpec.filter(s=>s.subject.companyId===singleCompanyId));
 otherOutside=ids.get(specs.find(s=>!reportIds.has(s.subject.id)&&s.routing===3)!)!;
},600_000);
afterAll(closeAll);

/** One headers read on `connection` as `identity`: the listed requests and the readers it ran. The backend's pending
 * function counts can still hold calls of earlier transactions not yet flushed, so the count is taken before and after. */
const list=(names:string[])=>names.map(name=>`'${name}'`).join(',');
const COUNTS=`select coalesce(sum(calls) filter(where funcname in (${list(READERS)})),0)::int as readers,
 coalesce(sum(calls) filter(where funcname in (${list(PARTICIPANT_CHECKS)})),0)::int as participants
 from pg_stat_xact_user_functions where schemaname='app'`;
async function headersOn(connection:ReturnType<typeof postgres>,identity:Identity){
 return connection.begin(async tx=>{
  await asIdentity(tx,identity);
  await tx.unsafe(`set local track_functions='all'`);
  await tx.unsafe(`set local statement_timeout='60s'`);
  const [before]=await tx.unsafe<{readers:number;participants:number}[]>(COUNTS);
  const rows=await tx.unsafe<{id:string}[]>(`select id from app.attendance_pending_visible_headers(null)`);
  const [after]=await tx.unsafe<{readers:number;participants:number}[]>(COUNTS);
  return{ids:rows.map(row=>row.id).sort(),readers:after.readers-before.readers,participants:after.participants-before.participants};
 });
}

describe('Attendance task headers on a connection that served a group administrator first',()=>{
 it('runs a per-request reader only for the requests a caller\'s own facts can admit, and lists the same requests',async()=>{
  const identities={group:await identityOf(group),manager:await identityOf(manager.ctx),single:await identityOf(single),employee:await identityOf(employee.ctx)};
  expect(all.length).toBeGreaterThan(400);
  const connection=postgres(process.env.TEST_MIGRATION_DATABASE_URL!,{max:1,onnotice:()=>{}});
  try{
   // More than five administrator calls, so the connection keeps a generic plan built for about 1,000 visible employments.
   for(let call=0;call<8;call++){
    const admin=await headersOn(connection,identities.group);
    expect(admin.ids).toEqual(all);
    expect(admin.readers).toBe(0);
   }
   for(let call=0;call<3;call++){
    const own=await headersOn(connection,identities.manager);
    expect(own.ids).toEqual([...new Set([...reportRows,...named])].sort());
    // Before 9440: four readers for each of the ~420 requests outside the manager's five reports.
    expect(own.readers,`manager call ${call}: ${own.readers} readers, ${own.participants} participant checks`).toBeLessThanOrEqual(named.length);
    expect(own.participants).toBeLessThanOrEqual(3*named.length);
   }
   for(let call=0;call<3;call++){
    const own=await headersOn(connection,identities.single);
    expect(own.ids).toEqual([...new Set([...singleCompanyRows,...administered])].sort());
    expect(own.readers,`single-company administrator call ${call}: ${own.readers} readers`).toBeLessThanOrEqual(administered.length);
   }
   for(let call=0;call<3;call++){
    const own=await headersOn(connection,identities.employee);
    expect(own.ids).toEqual([]);
    expect(own.readers,`employee call ${call}`).toBe(0);
   }
  }finally{await connection.end();}
 },300_000);

 it('lists exactly what the 2507 body lists, for every grant shape, whole and for one request',async()=>{
  // The comparison is with the body 9440's predecessor guard pins.
  expect(PREVIOUS.md5).toBe('83bf76cd6275143c996fc969f36e483c');
  const read=(identity:Identity,wanted:string|null,previous:boolean)=>rolledBack(async tx=>{
   await tx.unsafe(`set local statement_timeout='60s'`);
   if(previous)await tx.unsafe(PREVIOUS.statement);
   await asIdentity(tx,identity);
   return(await tx.unsafe<{id:string}[]>(`select id from app.attendance_pending_visible_headers($1::uuid)`,[wanted])).map(row=>row.id).sort();
  });
  const cases:[string,SessionContext,(string|null)[],string[]][]=[
   ['group administrator',group,[null],all],
   ['multi-company administrator',multi,[null],all],
   ['single-company administrator',single,[null,administered[0],administered[1],otherOutside],[...new Set([...singleCompanyRows,...administered])].sort()],
   ['line manager and frozen participant',manager.ctx,[null,named[0],named[3],otherOutside],[...new Set([...reportRows,...named])].sort()],
   ['stand-in approver',stand.ctx,[null,delegated[0],named[0]],delegated],
   ['employee',employee.ctx,[null,named[0]],[]],
  ];
  for(const [label,ctx,wanted,expected] of cases){
   const identity=await identityOf(ctx);
   for(const one of wanted){
    const [current,previous]=[await read(identity,one,false),await read(identity,one,true)];
    expect(current,`${label}, ${one??'all requests'}`).toEqual(previous);
    expect(current,`${label}, ${one??'all requests'} (expected)`).toEqual(one===null?expected:expected.filter(id=>id===one));
   }
  }
 },300_000);

 it('keeps the reader\'s signature, rights and column-privilege refusal, and pins its predecessor',async()=>{
  const [attrs]=await owner.client`select prosecdef,provolatile,proconfig,l.lanname,pg_get_userbyid(p.proowner)=current_user as owned,
   has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app_execute,
   exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0) as public_execute
   from pg_proc p join pg_language l on l.oid=p.prolang where p.oid='app.attendance_pending_visible_headers(uuid)'::regprocedure`;
  expect(attrs).toMatchObject({prosecdef:true,provolatile:'s',lanname:'plpgsql',owned:true,app_execute:true,public_execute:false});
  expect(attrs.proconfig).toEqual(['search_path=pg_catalog, public, pg_temp']);
  await expect(rolledBack(async tx=>{
   await tx.unsafe('REVOKE SELECT ON public.attendance_correction FROM ai_hr_app');
   await asIdentity(tx,await identityOf(manager.ctx));
   return tx.unsafe(`select id from app.attendance_pending_visible_headers(null)`);
  })).rejects.toMatchObject({code:'42501'});
  // The migration accepts the 2507 body and refuses any other.
  const migration=readFileSync('db/migrations/9440_attendance_headers_reader_gates.sql','utf8');
  const guard=migration.slice(migration.indexOf('DO $preimage$'),migration.indexOf('END $preimage$;')+'END $preimage$;'.length);
  expect(guard.length).toBeGreaterThan(100);
  await rolledBack(async tx=>{await tx.unsafe(PREVIOUS.statement);return tx.unsafe(guard);});
  await expect(rolledBack(async tx=>{
   await tx.unsafe(PREVIOUS.statement.replace(`WHERE q.status='pending'`,`WHERE q.status='pending' AND true`));
   return tx.unsafe(guard);
  })).rejects.toMatchObject({code:'55000'});
 },120_000);
});
