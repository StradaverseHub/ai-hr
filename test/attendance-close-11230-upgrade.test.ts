/** Board 77cc26d7, step 2 — migration 11230 over a POPULATED database, applied by a restricted owner (no superuser, no BYPASSRLS), as an
 * installation applies it. A scratch database is brought to the migration before it and given two customers with a row in each of the eight
 * tables that the lock watches. Then the ordinary migrator runs:
 *  - while somebody is writing attendance it gives up after its five seconds, and nothing of it stays; the next run succeeds;
 *  - no existing row changes and the new tables are empty, so a customer who never closes keeps exactly what they had;
 *  - the functions that run as their owner do their work under that owner: a closed date refuses a write in the application role, the next date
 *    and the other customer accept one, leave on a closed date is noted, and somebody who is writing is seen;
 *  - what the application role may do with each new table is what the services need and no more; a second run changes nothing.
 * Fictional rows only; hosted only. */
import {randomUUID} from 'node:crypto';
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {sql} from 'drizzle-orm';
import {migrate} from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import {expect,it} from 'vitest';
import {createDb,type SessionContext,type Tx} from '../db/client';
import * as s from '../db/schema';
import {pgErrorDetail,pgSqlState} from '../lib/db-error';

const TAG='11230_attendance_close',DATE='2026-05-04',NEXT='2026-05-05';
const SOURCES=['attendance','attendance_punch','attendance_correction','attendance_day_adjustment','attendance_overtime_source','roster_assignment','employment_shift_arrangement','toil_accrual'] as const;
const CREATED=['attendance_close','attendance_close_allowance','attendance_close_check','attendance_close_event','attendance_close_line','attendance_close_result'] as const;
type Customer={session:SessionContext;tenant:string;company:string;worker:string;attendance:string;request:string};

it('11230 applies as the restricted owner over existing rows, changes none of them, and locks a closed date under that owner',async()=>{
 const sourceUrl=new URL(process.env.TEST_MIGRATION_DATABASE_URL!);expect(['127.0.0.1','localhost']).toContain(sourceUrl.hostname);expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
 const suffix=randomUUID().replaceAll('-',''),name='ai_hr_attendance_close_'+suffix,role='ac_owner_'+suffix.slice(0,12),password=randomUUID();
 const adminUrl=new URL(sourceUrl);adminUrl.pathname='/postgres';const admin=postgres(adminUrl.toString(),{max:1});
 const targetUrl=new URL(sourceUrl);targetUrl.pathname='/'+name;const ownerUrl=new URL(targetUrl);ownerUrl.username=role;ownerUrl.password=password;
 const before=mkdtempSync(join(tmpdir(),'aihr-pre11230-')),journal=JSON.parse(readFileSync('db/migrations/meta/_journal.json','utf8')) as {entries:{tag:string}[]},start=journal.entries.findIndex(entry=>entry.tag===TAG);expect(start).toBeGreaterThan(0);
 mkdirSync(join(before,'meta'));
 const folder=(entries:typeof journal.entries)=>{writeFileSync(join(before,'meta','_journal.json'),JSON.stringify({...journal,entries}));for(const entry of entries)copyFileSync(join('db/migrations',entry.tag+'.sql'),join(before,entry.tag+'.sql'));};
 folder(journal.entries.slice(0,start));
 let target:ReturnType<typeof createDb>|undefined,restricted:ReturnType<typeof createDb>|undefined;
 try{
  await admin.unsafe(`CREATE DATABASE "${name}"`);target=createDb(targetUrl.toString(),{max:3});const db=target;await migrate(db.db,{migrationsFolder:before});

  const customer=(label:string)=>db.db.transaction(async tx=>{
   await tx.execute(sql`set local session_replication_role = replica`);
   const [tenant,company,person,user,worker,shift,leaveType,department]=Array.from({length:8},()=>randomUUID()),on={tenantId:tenant,employmentId:worker,attendanceDate:DATE};
   await tx.insert(s.tenant).values({id:tenant,workosOrgId:`org_${randomUUID()}`,name:`Fictional ${label}`});await tx.insert(s.company).values({id:company,tenantId:tenant,legalName:`Fictional ${label} Sdn Bhd`});
   await tx.insert(s.person).values({id:person,tenantId:tenant,fullName:'Fictional Worker',primaryEmail:`${randomUUID()}@fixture.invalid`});await tx.insert(s.appUser).values({id:user,tenantId:tenant,workosUserId:`user_${randomUUID()}`});
   await tx.insert(s.roleAssignment).values({tenantId:tenant,appUserId:user,role:'hr_admin'});await tx.insert(s.employment).values({id:worker,tenantId:tenant,companyId:company,personId:person,hiredOn:'2026-01-01'});
   await tx.insert(s.department).values({id:department,tenantId:tenant,companyId:company,name:'Fictional department'});await tx.insert(s.assignment).values({tenantId:tenant,employmentId:worker,companyId:company,departmentId:department,employmentType:'full_time',validFrom:'2026-01-01'});
   await tx.insert(s.shift).values({id:shift,tenantId:tenant,name:'Fictional day',code:'DAY',startTime:'09:00',endTime:'18:00'} as never);await tx.insert(s.leaveType).values({id:leaveType,tenantId:tenant,code:'FICT',name:'Fictional leave',category:'operational'});
   const [{id:attendance}]=await tx.insert(s.attendance).values({...on,status:'present',dayType:'workday',workedMinutes:540}).returning({id:s.attendance.id});
   await tx.insert(s.attendancePunch).values({...on,attendanceId:attendance,punchAt:'09:00',direction:'in'});await tx.insert(s.attendanceCorrection).values({...on,requestedOtMinutes:30,reason:'Fictional reason',status:'pending'});
   await tx.insert(s.attendanceDayAdjustment).values({...on,shiftId:shift,dayKind:'workday',reason:'Fictional reason',updatedBy:'fixture'});await tx.insert(s.attendanceOvertimeSource).values({...on,companyId:company,attendanceId:attendance});
   await tx.insert(s.rosterAssignment).values({tenantId:tenant,employmentId:worker,shiftDate:DATE,shiftId:shift,isRestDay:false});await tx.insert(s.employmentShiftArrangement).values({tenantId:tenant,employmentId:worker,shiftType:'fixed',shiftId:shift,validFrom:'2026-01-01'});
   await tx.insert(s.toilAccrual).values({tenantId:tenant,employmentId:worker,workedDate:DATE,dayType:'workday',otMinutes:60,daysCredited:'1.00',accrualBasis:'hours_worked',expiresOn:'2027-12-31',source:'hr_manual_grant'});
   const [{id:request}]=await tx.insert(s.leaveRequest).values({tenantId:tenant,employmentId:worker,leaveTypeId:leaveType,startDate:DATE,endDate:NEXT,days:'2',durationType:'full_day',status:'approved'}).returning({id:s.leaveRequest.id});
   return {session:{tenantId:tenant,userId:user,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]} as unknown as SessionContext,tenant,company,worker,attendance,request} satisfies Customer;
  });
  const [closes,never]=[await customer('closes'),await customer('never closes')];

  // Everything the superuser created so far belongs to a login that is no superuser and bypasses no row rule, as on an installation.
  await admin.unsafe(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`);await admin.unsafe(`GRANT CREATE ON DATABASE "${name}" TO "${role}"`);
  await db.client.unsafe(`DO $owners$ DECLARE r record; BEGIN
   FOR r IN SELECT n.oid::regnamespace AS object FROM pg_namespace n WHERE n.nspname IN ('public','app','drizzle','online_migration') LOOP EXECUTE format('ALTER SCHEMA %s OWNER TO "${role}"', r.object); END LOOP;
   FOR r IN SELECT c.oid::regclass AS object, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('public','app','drizzle','online_migration') AND c.relkind IN ('r','p','v','m','S')
     AND c.relowner = current_user::regrole AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype IN ('e','a','i') AND (d.deptype = 'e' OR c.relkind = 'S')) LOOP
     EXECUTE format('ALTER %s %s OWNER TO "${role}"', CASE r.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, r.object); END LOOP;
   FOR r IN SELECT p.oid::regprocedure AS object FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('public','app','online_migration') AND p.proowner = current_user::regrole
     AND p.prokind = 'f' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e') LOOP EXECUTE format('ALTER FUNCTION %s OWNER TO "${role}"', r.object); END LOOP;
  END $owners$`);

  const table=async(relation:string)=>(await db.client.unsafe<{value:unknown}[]>(`select to_jsonb(t) as value from public.${relation} t order by to_jsonb(t)::text`)).map(row=>row.value);
  const existing=async()=>Object.fromEntries(await Promise.all([...SOURCES,'leave_request','employment','bulk_job'].map(async relation=>[relation,await table(relation)] as const)));
  const ledger=async()=>(await db.client`select hash,created_at::text as at from drizzle.__drizzle_migrations order by created_at,id`).map(row=>({...row}));
  const kept=await existing(),applied=await ledger(),kinds=await table('bulk_job_kind');expect(applied).toHaveLength(start);for(const relation of SOURCES)expect(kept[relation],relation).toHaveLength(2);

  restricted=createDb(ownerUrl.toString(),{max:1});expect((await restricted.client`select rolsuper,rolbypassrls from pg_roles where rolname=current_user`)[0]).toEqual({rolsuper:false,rolbypassrls:false});
  folder(journal.entries.slice(0,start+1));
  // Somebody is clocking: the migration waits for five seconds, no longer, and leaves nothing behind.
  let release!:()=>void,begun!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),started=new Promise<void>(resolve=>{begun=resolve;});
  const writer=db.client.begin(async tx=>{await tx`update attendance set late_minutes=late_minutes where id=${closes.attendance}::uuid`;begun();await gate;});await Promise.race([started,writer]);
  const waited=performance.now();
  try{const refused=await migrate(restricted.db,{migrationsFolder:before}).then(()=>null,(error:unknown)=>error);expect(pgSqlState(refused)).toBe('55P03');}finally{release();await writer;}
  expect(performance.now()-waited).toBeLessThan(30_000);expect(await ledger()).toEqual(applied);expect((await db.client`select to_regclass('public.attendance_close') is null as none`)[0].none).toBe(true);
  const began=performance.now();await migrate(restricted.db,{migrationsFolder:before});console.log('ATTENDANCE_CLOSE_11230_APPLIED '+JSON.stringify({ms:Math.round(performance.now()-began)}));

  expect(await existing()).toEqual(kept);for(const relation of CREATED)expect(await table(relation),relation).toEqual([]);
  const newKinds=(await table('bulk_job_kind')).filter(row=>!kinds.some(old=>JSON.stringify(old)===JSON.stringify(row)));expect(newKinds).toHaveLength(2);expect(newKinds).toEqual(expect.arrayContaining([expect.objectContaining({kind:'attendance_close',exclusive:'tenant_queue'}),expect.objectContaining({kind:'attendance_close_check',exclusive:'creator'})]));
  const objects=await db.client.unsafe<{name:string;owner:string;rls:boolean;grants:string}[]>(`select c.relname as name,c.relowner::regrole::text as owner,c.relrowsecurity as rls,
    (select string_agg(p,',' order by p) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','TRIGGER','REFERENCES']) p where has_table_privilege('ai_hr_app',c.oid,p)) as grants from pg_class c where c.relname in (${CREATED.map(relation=>`'${relation}'`).join(',')}) and c.relkind='r' order by 1`);
  expect(objects.map(row=>({...row}))).toEqual([['attendance_close','INSERT,SELECT,UPDATE'],['attendance_close_allowance','INSERT,SELECT'],['attendance_close_check','DELETE,INSERT,SELECT'],['attendance_close_event','INSERT,SELECT'],['attendance_close_line','INSERT,SELECT'],['attendance_close_result','INSERT,SELECT']]
   .map(([relation,grants])=>({name:relation,owner:role,rls:true,grants})));
  expect((await db.client<{column:string}[]>`select a.attname as column from pg_attribute a where a.attrelid='attendance_close_allowance'::regclass and a.attnum>0 and not a.attisdropped and has_column_privilege('ai_hr_app',a.attrelid,a.attnum,'UPDATE') order by 1`).map(row=>row.column)).toEqual(['withdrawn_at','withdrawn_by','withdrawn_reason']);
  const functions=await db.client<{fn:string;definer:boolean;app:boolean;everybody:boolean}[]>`select p.proname as fn,p.prosecdef as definer,has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app,exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0) as everybody
   from pg_proc p where p.pronamespace='app'::regnamespace and (p.proname like 'attendance\\_clos%' or p.proname like 'guard\\_closed\\_attendance%' or p.proname in ('attendance_source_digests','mark_closed_attendance_leave')) order by 1`;
  const guard=(fn:string)=>({fn,definer:true,app:false,everybody:false}),asked=(fn:string,definer=true)=>({fn,definer,app:true,everybody:false});
  expect(functions.map(row=>({...row}))).toEqual([asked('attendance_close_transition',false),asked('attendance_close_writers'),asked('attendance_closed_days'),asked('attendance_source_digests',false),
   guard('guard_closed_attendance_arrangement'),guard('guard_closed_attendance_credit'),guard('guard_closed_attendance_day'),guard('guard_closed_attendance_roster'),asked('mark_closed_attendance_leave')].map(row=>row.fn==='attendance_close_transition'?{...row,app:false}:row));

  // In the application role, under the restricted owner.
  const asApp=<T,>(who:Customer,work:(tx:Tx)=>Promise<T>)=>db.withTenant(who.session,async tx=>{await tx.execute(sql`set local role ai_hr_app`);return work(tx);});
  const outcome=(work:Promise<unknown>)=>work.then(()=>'accepted',(error:unknown)=>`${pgSqlState(error)} ${pgErrorDetail(error).constraint??''}`.trim()),LOCKED='23514 attendance_closed';
  const late=(who:Customer,date=DATE)=>outcome(asApp(who,tx=>tx.execute(sql`update attendance set late_minutes=coalesce(late_minutes,0)+1 where employment_id=${who.worker}::uuid and attendance_date=${date}::date`)));
  const clock=(who:Customer,date:string)=>outcome(asApp(who,tx=>tx.execute(sql`insert into attendance(tenant_id,employment_id,attendance_date,status,day_type) values(${who.tenant}::uuid,${who.worker}::uuid,${date}::date,'present','workday')`)));
  expect(await late(closes)).toBe('accepted');const job=randomUUID();
  const mark=(date:string)=>asApp(closes,tx=>tx.execute(sql`insert into attendance_close(tenant_id,employment_id,attendance_date,company_id,state,job_id) values(${closes.tenant}::uuid,${closes.worker}::uuid,${date}::date,${closes.company}::uuid,'closing',${job}::uuid)`));
  await mark(DATE);expect(await late(closes)).toBe(LOCKED);
  await asApp(closes,async tx=>{
   await tx.execute(sql`insert into attendance_close_result(tenant_id,employment_id,attendance_date,revision,company_id,job_id,source_digest,payroll,closed_by) select c.tenant_id,c.employment_id,c.attendance_date,1,c.company_id,c.job_id,d.digest,'included',${closes.session.userId!}::uuid from attendance_close c cross join lateral app.attendance_source_digests(array[c.employment_id],array[c.attendance_date]) d`);
   await tx.execute(sql`update attendance_close set state='closed',revision=1,closed_by=${closes.session.userId!}::uuid`);
  });
  expect(await late(closes)).toBe(LOCKED);
  // With HR signed in: under this owner the guards of Attendance that came before ask who is writing, before the change reaches this one.
  const changed:Record<string,string>={};for(const [relation,change] of [['attendance_punch',"punch_at='09:05'"],['attendance_correction','requested_ot_minutes=45'],['attendance_day_adjustment',"day_kind='off_day'"],['attendance_overtime_source','revision=revision+1,current_calculation_id=null'],['roster_assignment','is_rest_day=true,shift_id=null'],['toil_accrual',"status='reversed'"],['employment_shift_arrangement','superseded_at=now()']] as const)
   changed[relation]=await outcome(db.withTenant(closes.session,tx=>tx.execute(sql.raw(`update ${relation} set ${change} where employment_id='${closes.worker}'::uuid`))));
  expect(changed).toEqual(Object.fromEntries(SOURCES.filter(relation=>relation!=='attendance').map(relation=>[relation,LOCKED])));
  // The next date, the other customer, and a date nobody closed: as before.
  expect(await clock(closes,NEXT)).toBe('accepted');expect(await late(never)).toBe('accepted');expect(await clock(never,NEXT)).toBe('accepted');
  const closedDays=(who:Customer)=>asApp(who,async tx=>Array.from(await tx.execute<{date:string}>(sql`select attendance_date::text as date from app.attendance_closed_days(array[${closes.worker}::uuid,${never.worker}::uuid],'2026-01-01','2026-12-31')`),row=>row.date));
  expect(await closedDays(closes)).toEqual([DATE]);expect(await closedDays(never)).toEqual([]);
  const note=(who:Customer)=>asApp(who,async tx=>Number((await tx.execute<{n:number}>(sql`select app.mark_closed_attendance_leave('cancellation',${JSON.stringify([{requestId:closes.request,dates:[DATE,NEXT]}])}::text::jsonb) as n`))[0].n));
  expect(await note(never)).toBe(0);expect(await note(closes)).toBe(1);expect(await note(closes)).toBe(0);
  // Who is writing is seen by the restricted owner's function, also when another login does it.
  const writers=()=>asApp(closes,async tx=>(await tx.execute<{writers:string[]}>(sql`select to_jsonb(app.attendance_close_writers()) as writers`))[0].writers);
  expect(await writers()).toEqual([]);
  await restricted.client.begin(async tx=>{await tx`update roster_assignment set is_rest_day=is_rest_day where false`;expect(await writers()).toHaveLength(1);});expect(await writers()).toEqual([]);
  await asApp(closes,tx=>tx.execute(sql`update attendance_close set state='unlocked',unlocked_by=${closes.session.userId!}::uuid,unlock_reason='Fictional reason'`));expect(await late(closes)).toBe('accepted');

  const rows=await existing(),done=await ledger();expect(done).toHaveLength(start+1);await migrate(restricted.db,{migrationsFolder:before});expect(await ledger()).toEqual(done);expect(await existing()).toEqual(rows);
 }finally{
  if(restricted)await restricted.client.end();if(target)await target.client.end();
  await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);await admin.unsafe(`DROP ROLE IF EXISTS "${role}"`);await admin.end();rmSync(before,{recursive:true,force:true});
 }
 // Every migration up to this one, applied to an empty database, and a wait of five seconds.
},420_000);
