/** Populated pre6501 proof: real morning admission, human no-workflow decision and native digest.
 * Retained provenance/flags/mail come only from those owners; constraint clones are rolled back. */
import {createHash,randomUUID} from 'node:crypto';
import {copyFileSync,mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import postgres from 'postgres';
import {drizzle} from 'drizzle-orm/postgres-js';
import {migrate} from 'drizzle-orm/postgres-js/migrator';
import {sql} from 'drizzle-orm';
import {expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import {apiBuilderAdministratorRoles,withoutApiBuilderAdministratorEvent} from './helpers/api-builder-administrator-event';

const companyConstraints={
 'app.contract_system_digest':'contract_system_digest_company_tenant_fk',
 'public.contract_access_member':'contract_access_member_company_tenant_fk',
 'public.contract_shared_settings':'contract_shared_settings_company_tenant_fk',
} as const;
function constraintRefusal(error:unknown):{code?:string;constraint_name?:string}{
 let current=error as {code?:unknown;constraint_name?:unknown;cause?:unknown}|null;
 for(let depth=0;current&&typeof current==='object'&&depth<4;depth++){
  if(typeof current.code==='string'&&/^[0-9A-Z]{5}$/.test(current.code))return {code:current.code,constraint_name:typeof current.constraint_name==='string'?current.constraint_name:undefined};
  current=current.cause as typeof current;
 }
 return {};
}

it('retains genuine scheduled Contract provenance and its scoped company without changing the native retention identity or granting private reads',async()=>{
 const journal=JSON.parse(readFileSync('db/migrations/meta/_journal.json','utf8')) as {entries:{tag:string;when:number}[]};
 const tag='6501_contract_company_scope_retention',boundary=journal.entries.findIndex(entry=>entry.tag===tag);
 expect(journal.entries.filter(entry=>entry.tag===tag)).toHaveLength(1);expect(boundary).toBeGreaterThan(0);
 const priorSource=readFileSync('db/migrations/0953_lifecycle_service_info_intents.sql','utf8');
 const oldBody=priorSource.split('CREATE FUNCTION app.replan_retained_company_in_use(wanted_company uuid) RETURNS boolean')[1].split('AS $$')[1].split('$$;')[0];
 const digestBranch='   OR EXISTS(SELECT 1 FROM app.contract_system_digest h WHERE h.tenant_id=app.current_tenant_id() AND h.company_id=wanted_company)\n';
 const newBody=oldBody.replace('  );\n',digestBranch+'  );\n');
 const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
 expect(hash(oldBody)).toBe('40f101a574fce8bb7c3631545db0f963040971b6118564af4132bd01f497fa92');
 expect(hash(newBody)).toBe('01ce52f540bce675ee5abcb0010323c01e32ac68d23d716cf7cc9bfd43ee9707');
 const keys=['TEST_DATABASE_URL','TEST_MIGRATION_DATABASE_URL','DATABASE_URL','MIGRATION_DATABASE_URL'] as const;
 const original=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
 const url=new URL(process.env.TEST_MIGRATION_DATABASE_URL!);expect(['localhost','127.0.0.1']).toContain(url.hostname);expect(url.username).not.toBe('ai_hr_app');
 const name='ai_hr_contract_company_scope_'+randomUUID().replaceAll('-','');url.pathname='/postgres';
 const adminConnection=postgres(url.toString(),{max:1,onnotice:()=>{}});url.pathname='/'+name;
 const directory=mkdtempSync(join(tmpdir(),'contract-company-scope-'));
 let created=false,storage:postgres.Sql|undefined,close:(()=>Promise<unknown>)|undefined;
 try{
  await adminConnection.unsafe(`CREATE DATABASE "${name}"`);created=true;
  storage=postgres(url.toString(),{max:1,onnotice:()=>{}});
  await storage.unsafe(`GRANT CONNECT ON DATABASE "${name}" TO ai_hr_app`);
  await storage.unsafe('GRANT USAGE, CREATE ON SCHEMA public TO ai_hr_app');
  await storage.unsafe('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ai_hr_app');
  await storage.unsafe('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ai_hr_app');
  mkdirSync(join(directory,'meta'));
  for(const entry of journal.entries.slice(0,boundary))copyFileSync('db/migrations/'+entry.tag+'.sql',join(directory,entry.tag+'.sql'));
  writeFileSync(join(directory,'meta/_journal.json'),JSON.stringify({...journal,entries:journal.entries.slice(0,boundary)}));
  await migrate(drizzle(storage),{migrationsFolder:directory});
  // 7390 (ADR 0183) adds two nullable columns that today's tax-selection writer lists in every insert. This fixture
  // seeds with today's kernel at the 6501 prefix, so the columns exist only while it seeds; they are dropped before the
  // first snapshot, and the ordinary journal migration below adds them for real. No snapshotted table carries them.
  await storage.unsafe('ALTER TABLE employment_tax_selection_my ADD COLUMN custom_pcb_amount numeric(12,2), ADD COLUMN custom_pcb_rate numeric(5,2)');
  // 9500 (AI-native S6b) adds ai_sensitive to the four type tables, and today's schema writes it on every insert (the
  // harness's leave type sets it). Same treatment: present, with 9500's final default, only while the fixture seeds; dropped
  // before the first snapshot, because 9500 refuses to run where the column already exists. No snapshotted table is one of them.
  for(const table of ['leave_type','claim_type','claim_item','pay_component'])
   await storage.unsafe(`ALTER TABLE public.${table} ADD COLUMN ai_sensitive boolean NOT NULL DEFAULT true`);
  // 9580 (board f9b437f4 r3) adds employee_statutory_my.socso_eis_permanent_resident, and 9600 (board 2e1666ba) adds the
  // Event / Lifetime Quota columns to leave_type and event_date to leave_request. Today's schema names all of them on every
  // insert (the harness's leave type, the hire's statutory record). Same treatment, with each migration's exact type and
  // final default: present only while the fixture seeds, dropped before the first snapshot, because both migrations add
  // them without IF NOT EXISTS. No snapshotted table is one of them.
  await storage.unsafe('ALTER TABLE public.employee_statutory_my ADD COLUMN socso_eis_permanent_resident boolean NOT NULL DEFAULT false');
  await storage.unsafe('ALTER TABLE public.leave_type ADD COLUMN event_days_per_event numeric(6,2), ADD COLUMN event_max_events integer, ADD COLUMN event_max_total_days numeric(7,2)');
  await storage.unsafe('ALTER TABLE public.leave_request ADD COLUMN event_date date');
  // 10030 (board 030d6d8d) adds leave_type.category, which today's schema also names on every insert (as DEFAULT when the
  // writer gives none; 10030's trigger then fills it). Same treatment, with 10030's type and no default: present and
  // nullable only while the fixture seeds (the prefix has no fill trigger, so the harness's type holds null), dropped
  // before the first snapshot, because 10030 adds it without IF NOT EXISTS.
  await storage.unsafe('ALTER TABLE public.leave_type ADD COLUMN category text');
  // 10170 (board 0a9934e0 stage 1) adds leave_type.min_days_per_application, which today's schema names on every insert
  // (as DEFAULT; the harness's type leaves it NULL). Same treatment, with 10170's exact type and CHECK: present only while
  // the fixture seeds, dropped before the first snapshot, because 10170 adds it without IF NOT EXISTS.
  await storage.unsafe('ALTER TABLE public.leave_type ADD COLUMN min_days_per_application numeric(6,2) CONSTRAINT leave_type_min_days_per_application_check CHECK (min_days_per_application IS NULL OR (min_days_per_application >= 0.5 AND mod(min_days_per_application, 0.5) = 0))');
  // 10370 (board a32e894e Stages 2-3) adds leave_type's carry switch and unpaid-leave pay item, which today's schema names
  // on every insert (as DEFAULT; the harness's type leaves them NULL). Same treatment, with 10370's exact types and foreign
  // key: present only while the fixture seeds, dropped before the first snapshot, because 10370 adds them without IF NOT EXISTS.
  await storage.unsafe('ALTER TABLE public.leave_type ADD COLUMN unpaid_pay_item_id uuid CONSTRAINT leave_type_unpaid_pay_item_id_pay_component_id_fk REFERENCES public.pay_component(id) ON DELETE SET NULL, ADD COLUMN carry_by_table_from_year integer, ADD COLUMN carry_by_table_confirmed_at timestamptz, ADD COLUMN carry_by_table_confirmed_by uuid');
  // 10670 (board b3a88b4c) adds leave_type.follow_replacement_credit, which today's schema names on every insert (as DEFAULT).
  // Same treatment, with 10670's exact type, default and CHECK: present only while the fixture seeds, dropped before the
  // first snapshot, because 10670 adds it without IF NOT EXISTS.
  await storage.unsafe("ALTER TABLE public.leave_type ADD COLUMN follow_replacement_credit boolean NOT NULL DEFAULT false, ADD CONSTRAINT leave_type_follow_replacement_credit_check CHECK (NOT follow_replacement_credit OR role IS NOT DISTINCT FROM 'replacement' OR (coalesce(role, '') = '' AND lower(code) = 'replacement'))");
  // 10820 (board d5444f97) adds leave_type's three pay items for leave when an employee resigns, which today's schema names on
  // every insert (as DEFAULT; the harness's type leaves them NULL). Same treatment, with 10820's exact types and foreign keys:
  // present only while the fixture seeds, dropped before the first snapshot, because 10820 adds them without IF NOT EXISTS.
  await storage.unsafe('ALTER TABLE public.leave_type ADD COLUMN encashment_pay_item_id uuid CONSTRAINT leave_type_encashment_pay_item_id_pay_component_id_fk REFERENCES public.pay_component(id) ON DELETE SET NULL, ADD COLUMN overtaken_pay_item_id uuid CONSTRAINT leave_type_overtaken_pay_item_id_pay_component_id_fk REFERENCES public.pay_component(id) ON DELETE SET NULL, ADD COLUMN negative_pay_item_id uuid CONSTRAINT leave_type_negative_pay_item_id_pay_component_id_fk REFERENCES public.pay_component(id) ON DELETE SET NULL');
  // 10850 (board c3d7050f) adds half_shift_full_deduction to leave_type and leave_request, and 10880 (board ba72bef2) adds
  // leave_type.approval_template_id; today's schema names them on every insert (as DEFAULT). Same treatment, with each
  // migration's type and default, without 10880's foreign key (its key on leave_approval_template is 10880's own): present
  // only while the fixture seeds, dropped before the first snapshot, because both migrations add them without IF NOT EXISTS.
  await storage.unsafe('ALTER TABLE public.leave_type ADD COLUMN half_shift_full_deduction boolean NOT NULL DEFAULT false, ADD COLUMN approval_template_id uuid');
  await storage.unsafe('ALTER TABLE public.leave_request ADD COLUMN half_shift_full_deduction boolean');
  // 10910 (board ea12f4c1) adds leave_type.entitlement_type, which today's schema names on every insert (as DEFAULT). Same
  // treatment, with 10910's exact type, default and CHECK: present only while the fixture seeds, dropped before the first
  // snapshot, because 10910 adds it without IF NOT EXISTS.
  await storage.unsafe("ALTER TABLE public.leave_type ADD COLUMN entitlement_type text NOT NULL DEFAULT 'balance' CONSTRAINT leave_type_entitlement_type_check CHECK (entitlement_type IN ('balance','none'))");
  // 10930 (board df384f3d) adds leave_type.reason_shown, which today's schema names on every insert (as DEFAULT). Same
  // treatment, with 10930's exact type and default: present only while the fixture seeds, dropped before the first snapshot,
  // because 10930 adds it without IF NOT EXISTS.
  await storage.unsafe('ALTER TABLE public.leave_type ADD COLUMN reason_shown boolean NOT NULL DEFAULT true');
  // 10940 (board 54667f1a) adds leave_type.earning_changed_at, which today's schema names on every insert (as DEFAULT). Same
  // treatment, with 10940's exact type: present only while the fixture seeds, dropped before the first snapshot, because
  // 10940 adds it without IF NOT EXISTS.
  await storage.unsafe('ALTER TABLE public.leave_type ADD COLUMN earning_changed_at timestamptz');
  // 11220 (board a57a182b) adds leave_type.replaces_annual_leave and leave_request.replaced_by_request_id, which today's schema names
  // on every insert (as DEFAULT). Same treatment, with 11220's types and default and without its key, check and index: present only
  // while the fixture seeds, dropped before the first snapshot, because 11220 adds them without IF NOT EXISTS.
  await storage.unsafe('ALTER TABLE public.leave_type ADD COLUMN replaces_annual_leave boolean NOT NULL DEFAULT false');
  await storage.unsafe('ALTER TABLE public.leave_request ADD COLUMN replaced_by_request_id uuid');
  // 11170 (board 80f9d462) adds employment.end_recorded_at, which today's schema names on every hire (as DEFAULT). Same treatment,
  // with 11170's exact type and without its triggers: present only while the fixture seeds, dropped before the first snapshot,
  // because 11170 adds it without IF NOT EXISTS.
  await storage.unsafe('ALTER TABLE public.employment ADD COLUMN end_recorded_at timestamptz');
  // 10360 (board 0bf0b3f9 D3) adds app.actor_display_names(uuid[]), which today's readers call to name configured people and
  // history actors (the lifecycle V9 workspace this fixture opens names its configuration's accounts). Same treatment for a
  // function: 10360's own three statements, read from the migration file rather than restated, run only while the fixture
  // seeds; the function is dropped before the first snapshot, because 10360 refuses to run where it already exists, and the
  // ordinary journal migration below installs it for real. No snapshot reads it.
  const actorNames=readFileSync('db/migrations/10360_person_statutory_admin_scope.sql','utf8').split('--> statement-breakpoint').map(part=>part.trim())
   .filter(part=>/^CREATE FUNCTION app\.actor_display_names\(/m.test(part)||/^(REVOKE ALL|GRANT EXECUTE) ON FUNCTION app\.actor_display_names\(uuid\[\]\) /.test(part));
  expect(actorNames).toHaveLength(3);
  for(const statement of actorNames)await storage.unsafe(statement);
  // The application and harness singleton must first resolve against this owned disposable database.
  for(const key of keys){const target=new URL(original[key]!);target.pathname='/'+name;process.env[key]=target.toString();}
  const h=await import('./harness');close=h.closeAll;
  const {seedCatalogs}=await import('../scripts/seed-catalogs');await seedCatalogs(h.owner.db);
  const {withTenant}=await import('../db/client');
  const {hireEmployee,setEmploymentInfo}=await import('../core/org');
  const {v9Setup,v9Workspace,v9SaveConfig}=await import('../packs/lifecycle/service');
  const contracts=await import('../packs/contracts/service');
  const {runBulkJobTick}=await import('../core/bulk-job-worker');
  const {readBulkJob}=await import('../core/bulk-job');
  const {companyDeleteStatus}=await import('../core/read');
  const {deleteCompany}=await import('../core/admin');
  const {todayInKualaLumpur,addCalendarMonths}=await import('../lib/hr-date');
  const {addDaysIso}=await import('../lib/roster-month');
  const {pgSqlState}=await import('../lib/db-error');
  const b=await h.seedBase();await h.setModule(b.tenantId,'lifecycle','active');
  const [person]=await h.owner.client<{id:string}[]>`insert into person(tenant_id,full_name,primary_email) values(${b.tenantId},'Fictional native retention administrator',${randomUUID()+'@retention.invalid'}) returning id`;
  await h.owner.client`update app_user set person_id=${person.id} where tenant_id=${b.tenantId} and id=${b.adminUserId}`;
  const admin:SessionContext={...await h.entitledCtx(b),personId:person.id};
  const origin='https://contract-retention-fixture.invalid',identitySubject=randomUUID();
  await h.owner.client`insert into app_external_identity(issuer,subject,app_user_id) values(${origin+'/auth/'+b.tenantId},${identitySubject},${admin.userId!})`;
  expect(await h.owner.client`select issuer,subject,app_user_id,revoked_at from app_external_identity where issuer=${origin+'/auth/'+b.tenantId} and subject=${identitySubject}`).toEqual([{issuer:origin+'/auth/'+b.tenantId,subject:identitySubject,app_user_id:admin.userId,revoked_at:null}]);
  await v9Setup(admin);const cfg=(await v9Workspace(admin)).config!,groupId=randomUUID();
  await v9SaveConfig(admin,cfg.revision,{...cfg,groups:[...cfg.groups,{id:groupId,name:'Native retention People Ops',members:[admin.userId!],limit:0}],peopleOpsGroup:groupId});
  const settings=await contracts.contractSharedSettings(admin,b.companyId);
  await contracts.saveContractSharedSettings(admin,{companyId:b.companyId,expectedRevision:settings.revision,settings:{...settings.settings,fallbackGroupId:groupId,postingApproverGroupId:groupId}});
  const roleId=randomUUID(),memberId=randomUUID(),tenantMemberId=randomUUID(),today=todayInKualaLumpur(),start=addCalendarMonths(today,-12),end=addDaysIso(today,-1);
  await contracts.saveContractSharedRole(admin,{id:roleId,name:'Native scoped retention viewer',permissions:['view'],expectedRevision:0});
  for(const [id,companyId] of [[memberId,b.companyId],[tenantMemberId,null]] as const)await contracts.saveContractSharedMember(admin,{id,roleId,userId:admin.userId,companyId,businessGroupId:null,validFrom:start,validTo:null,revoked:false,expectedRevision:0});
  const employee=await hireEmployee(admin,{person:{fullName:'Fictional retention fixed-term subject',primaryEmail:randomUUID()+'@retention.invalid'},companyId:b.companyId,departmentId:b.deptA,employmentType:'contract',hiredOn:start,provisionalEndOn:end});
  await setEmploymentInfo(admin,{employmentId:employee.employmentId,contractStartDate:start,contractEndDate:end,contractNumber:4});
  const scheduleId=await h.owner.client.begin(async tx=>{await tx`select set_config('app.tenant_id',${b.tenantId},true),set_config('app.user_id','',true)`;return(await tx<{id:string}[]>`select app.contract_shared_system_enqueue('contract_schedule',${randomUUID()}::uuid,jsonb_build_object('day',${today}::text),'morning',${today}::date) as id`)[0].id;});
  let caseId:string|undefined;
  for(let n=0;n<20&&!caseId;n++){await runBulkJobTick(h.owner.client,{handlers:[contracts.contractScheduleJobHandler]});caseId=(await h.owner.client<{id:string}[]>`select id from contract_case where tenant_id=${b.tenantId} and employment_id=${employee.employmentId}`)[0]?.id;}
  if(!caseId)throw Error('Actual scheduled period did not open');
  const openingEvents=await h.owner.client<{job_id:string;actor_type:string;actor_user_id:string|null;actor_person_id:string|null}[]>`select job_id,actor_type,actor_user_id,actor_person_id from contract_shared_event where tenant_id=${b.tenantId} and case_id=${caseId} and trigger_event='caseOpened'`;
  expect(openingEvents).toHaveLength(1);expect(openingEvents[0]).toMatchObject({actor_type:'system',actor_user_id:null,actor_person_id:null});
  // Finish the genuinely admitted opening event before a human changes its decision revision.
  // The original morning job remains live; it has not reached its later digest phase yet.
  for(let n=0;n<150;n++){
   const [opening]=await h.owner.client<{state:string;error:string|null}[]>`select state,error from bulk_job where id=${openingEvents[0].job_id}`;
   if(opening.state==='failed')throw Error(opening.error??'Native opening job failed');if(opening.state==='completed')break;
   if(!await runBulkJobTick(h.owner.client,{handlers:[contracts.contractScheduledAutomationJobHandler]}))await new Promise(resolve=>setTimeout(resolve,20));
  }
  expect((await h.owner.client`select state from bulk_job where id=${openingEvents[0].job_id}`)[0].state).toBe('completed');
  const view=await contracts.contractSharedContext(admin,caseId);expect(view.flow).not.toBeNull();
  const revision=view.flow!.revision;
  const preview=await contracts.previewContractSharedDecision(admin,{caseId,revision,draft:{kind:'renew',months:6,payChanges:false,reason:'Genuine no-workflow retention proof'}});
  async function finishHuman(jobId:string,kind:'contract_preview'|'contract_automation'){
   const handler=kind==='contract_preview'?contracts.contractPreviewJobHandler:contracts.contractAutomationJobHandler;
   for(let n=0;n<150;n++){const job=await readBulkJob(admin,jobId,kind);if(job.state==='failed')throw Error(job.error??'Native human job failed');if(job.state==='completed')return;if(!await runBulkJobTick(h.owner.client,{handlers:[handler]}))await new Promise(resolve=>setTimeout(resolve,20));}
   throw Error('Native human job did not finish');
  }
  await finishHuman(preview.jobId,'contract_preview');
  const submitted=await contracts.submitContractSharedDecision(admin,{caseId,revision,previewId:preview.previewId});await finishHuman(submitted.jobId,'contract_automation');
  expect((await contracts.contractSharedContext(admin,caseId)).flow!.flags).toContain('no_workflow');
  for(let n=0;n<150;n++){
   const [job]=await h.owner.client<{state:string;error:string|null}[]>`select state,error from bulk_job where id=${scheduleId}`;
   if(job.state==='failed')throw Error(job.error??'Native morning job failed');if(job.state==='completed')break;
   if(!await runBulkJobTick(h.owner.client,{handlers:[contracts.contractScheduleJobHandler,contracts.contractScheduledAutomationJobHandler]}))await new Promise(resolve=>setTimeout(resolve,20));
  }
  expect((await h.owner.client`select state,created_by from bulk_job where id=${scheduleId}`)[0]).toEqual({state:'completed',created_by:null});
  const digest=await h.owner.client`select * from app.contract_system_digest where tenant_id=${b.tenantId}`;
  expect(digest).toHaveLength(1);expect(digest[0]).toMatchObject({job_id:scheduleId,company_id:b.companyId,case_id:caseId,recipient_ids:[admin.userId]});
  const deliveries=await h.owner.client<{payload:{mail:{to:string[]};context:{recipientPeople:Record<string,string>}}}[]>`select payload from automation_email_delivery where tenant_id=${b.tenantId}`;
  expect(deliveries).toHaveLength(1);expect(deliveries[0].payload.mail.to).toEqual([admin.userId]);
  expect(deliveries[0].payload.context.recipientPeople[admin.userId!]).toBe(person.id);
  expect(await h.owner.client`select id from personnel_posting where tenant_id=${b.tenantId}`).toHaveLength(0);
  // Scale only the ordinary fixture spine after the genuine morning job has completed. These
  // additional sources never receive cases, settings, digest rows or a second scheduled admission.
  const added=await h.owner.client<{employmentId:string;personId:string;companyId:string;departmentId:string}[]>`
   with new_companies as(insert into company(tenant_id,legal_name) select ${b.tenantId}::uuid,'Retention scope employer '||lpad(n::text,2,'0') from generate_series(1,69) n returning id),
   new_departments as(insert into department(tenant_id,company_id,name) select ${b.tenantId}::uuid,id,'Retention scope department' from new_companies returning id,company_id),
   companies as materialized(select ${b.companyId}::uuid as id,${b.deptA}::uuid as department_id union all select company_id,id from new_departments),
   numbered as materialized(select *,row_number() over(order by id) as n from companies),
   fixture as materialized(select n.n as ordinal,gen_random_uuid() as person_id,gen_random_uuid() as employment_id,c.id as company_id,c.department_id from generate_series(1,999) n(n) join numbered c on c.n=((n.n-1)%70)+1),
   people as(insert into person(id,tenant_id,full_name,primary_email) select person_id,${b.tenantId}::uuid,'Retention scope employee '||ordinal,'retention-scope-'||ordinal||'@scope.invalid' from fixture),
   employments as(insert into employment(id,tenant_id,person_id,company_id,hired_on,employee_code,contract_start_date,contract_end_date,contract_number) select employment_id,${b.tenantId}::uuid,person_id,company_id,${start}::date,'RETENTION-'||ordinal,${start}::date,${end}::date,4 from fixture),
   assignments as(insert into assignment(tenant_id,employment_id,company_id,department_id,employment_type,valid_from) select ${b.tenantId}::uuid,employment_id,company_id,department_id,'contract',${start}::date from fixture returning id)
   select employment_id as "employmentId",person_id as "personId",company_id as "companyId",department_id as "departmentId" from fixture order by employment_id`;
  expect(added).toHaveLength(999);
  const expectedSources=[{employmentId:employee.employmentId,personId:employee.personId,companyId:b.companyId,departmentId:b.deptA},...added].sort((a,b)=>a.employmentId.localeCompare(b.employmentId));
  const cohortIds=[...new Set(expectedSources.map(row=>row.companyId))].sort();expect(cohortIds).toHaveLength(70);
  const sourceRows=await h.owner.client`select e.id as "employmentId",e.person_id as "personId",e.company_id as "companyId",a.department_id as "departmentId",a.employment_type as "employmentType",e.hired_on::text as "hiredOn",a.valid_from::text as "validFrom" from employment e join assignment a on a.tenant_id=e.tenant_id and a.employment_id=e.id and a.superseded_at is null where e.tenant_id=${b.tenantId} order by e.id`;
  expect(sourceRows).toEqual(expectedSources.map(row=>({...row,employmentType:'contract',hiredOn:start,validFrom:start})));
  // employment.end_recorded_at (11170) is left out: it comes with the journal below.
  const cohortFacts=async()=>(await h.owner.client<{companies:number;people:number;employments:number;assignments:number;fingerprint:string}[]>`
   with facts as(
    select 'company' as kind,c.id,to_jsonb(c) as image from company c where c.tenant_id=${b.tenantId} and c.id=any(${cohortIds}::uuid[])
    union all select 'person',p.id,to_jsonb(p) from person p join employment e on e.tenant_id=p.tenant_id and e.person_id=p.id where e.tenant_id=${b.tenantId}
    union all select 'employment',e.id,to_jsonb(e)-'end_recorded_at' from employment e where e.tenant_id=${b.tenantId}
    union all select 'assignment',a.id,to_jsonb(a) from assignment a where a.tenant_id=${b.tenantId}
   ) select count(*) filter(where kind='company')::int as companies,count(*) filter(where kind='person')::int as people,count(*) filter(where kind='employment')::int as employments,count(*) filter(where kind='assignment')::int as assignments,encode(sha256(convert_to(string_agg(kind||':'||image::text,E'\n' order by kind,id),'UTF8')),'hex') as fingerprint from facts`)[0];
  expect(await cohortFacts()).toMatchObject({companies:70,people:1000,employments:1000,assignments:1000});
  const foreign=await h.seedBase(),scopeActor=await h.createAppUser(b.tenantId,person.id,'hr_admin');
  const [foreignPerson]=await h.owner.client<{id:string}[]>`insert into person(tenant_id,full_name,primary_email) values(${foreign.tenantId},'Fictional foreign retention administrator',${randomUUID()+'@retention.invalid'}) returning id`;
  await h.owner.client`update app_user set person_id=${foreignPerson.id} where tenant_id=${foreign.tenantId} and id=${foreign.adminUserId}`;
  await h.owner.client`update role_assignment set company_id=${b.companyId} where tenant_id=${b.tenantId} and app_user_id=${scopeActor}`;
  const scopeAdmin:SessionContext={...admin,userId:scopeActor,grants:[{role:'hr_admin',companyId:b.companyId}]};
  const ordinaryId=await h.createAppUser(b.tenantId,employee.personId,'employee');
  const ordinary:SessionContext={...admin,userId:ordinaryId,personId:employee.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]};
  const staleId=await h.createAppUser(b.tenantId,person.id,'hr_admin');
  const stale:SessionContext={...admin,userId:staleId,grants:[{role:'hr_admin',companyId:null}]};
  await h.owner.client`update role_assignment set role='employee' where tenant_id=${b.tenantId} and app_user_id=${staleId}`;
  const foreignAdmin:SessionContext={...await h.entitledCtx(foreign),personId:foreignPerson.id};
  const audiences=[{ctx:admin,allowed:true,current:true},{ctx:scopeAdmin,allowed:true,current:true},{ctx:ordinary,allowed:false,current:true},{ctx:foreignAdmin,allowed:false,current:true},{ctx:stale,allowed:false,current:false}];
  const scaleReads=async()=>{
   const results=[],allIds='{'+cohortIds.join(',')+'}',oneId='{'+b.companyId+'}';
   for(const audience of audiences){
    const rows=await withTenant(audience.ctx,tx=>tx.execute<{id:string;used:boolean;current:boolean}>(sql`select source.id,app.replan_retained_company_in_use(source.id) as used,app.principal_snapshot_current() as current from unnest(${allIds}::uuid[]) source(id) order by source.id`));
    expect(rows).toEqual(cohortIds.map(id=>({id,used:audience.allowed&&id===b.companyId,current:audience.current})));
    const one=await withTenant(audience.ctx,tx=>tx.execute<{id:string;used:boolean;current:boolean}>(sql`select source.id,app.replan_retained_company_in_use(source.id) as used,app.principal_snapshot_current() as current from unnest(${oneId}::uuid[]) source(id) order by source.id`));
    expect(one).toEqual([{id:b.companyId,used:audience.allowed,current:audience.current}]);results.push({all:rows,one});
   }
   return results;
  };
  const readsBefore=await scaleReads();
  const snapshot=async()=>({
   cohort:await cohortFacts(),
   digestPermissions:await h.owner.client`select relowner,relacl from pg_class where oid='app.contract_system_digest'::regclass`,
   settings:await h.owner.client`select to_jsonb(s) as row from contract_shared_settings s where tenant_id=${b.tenantId} order by company_id`,
   members:await h.owner.client`select to_jsonb(m) as row from contract_access_member m where tenant_id=${b.tenantId} order by id`,
   digest:await h.owner.client`select to_jsonb(d) as row from app.contract_system_digest d where tenant_id=${b.tenantId} order by mail_key`,
   sources:await h.owner.client`select to_jsonb(s) as row from app.contract_system_job_source s where tenant_id=${b.tenantId} order by job_id`,
   seals:await h.owner.client`select to_jsonb(s) as row from app.bulk_job_seal s where tenant_id=${b.tenantId} order by job_id`,
   jobs:await h.owner.client`select to_jsonb(j) as row from bulk_job j where tenant_id=${b.tenantId} order by id`,
   events:await h.owner.client`select to_jsonb(e) as row from contract_shared_event e where tenant_id=${b.tenantId} order by id`,
   flows:await h.owner.client`select to_jsonb(f) as row from contract_shared_case f where tenant_id=${b.tenantId} order by case_id`,
   cases:await h.owner.client`select to_jsonb(c) as row from contract_case c where tenant_id=${b.tenantId} order by id`,
   mail:await h.owner.client`select to_jsonb(d) as row from automation_email_delivery d where tenant_id=${b.tenantId} order by id`,
   identity:await h.owner.client`select to_jsonb(i) as row from app_external_identity i where issuer=${origin+'/auth/'+b.tenantId} order by subject`,
   audit:await h.owner.client`select to_jsonb(e) as row from domain_event e where tenant_id=${b.tenantId} order by id`,
  });
  const proc=async()=>(await h.owner.client<{metadata:Record<string,unknown>;body:string;definition:string}[]>`select to_jsonb(p)-'prosrc' as metadata,prosrc as body,pg_get_functiondef(p.oid) as definition from pg_proc p where p.oid='app.replan_retained_company_in_use(uuid)'::regprocedure`)[0];
  await storage.unsafe('ALTER TABLE employment_tax_selection_my DROP COLUMN custom_pcb_amount, DROP COLUMN custom_pcb_rate');
  for(const table of ['leave_type','claim_type','claim_item','pay_component'])await storage.unsafe(`ALTER TABLE public.${table} DROP COLUMN ai_sensitive`);
  await storage.unsafe('ALTER TABLE public.employee_statutory_my DROP COLUMN socso_eis_permanent_resident');
  await storage.unsafe('ALTER TABLE public.leave_type DROP COLUMN event_days_per_event, DROP COLUMN event_max_events, DROP COLUMN event_max_total_days');
  await storage.unsafe('ALTER TABLE public.leave_request DROP COLUMN event_date');
  await storage.unsafe('ALTER TABLE public.leave_type DROP COLUMN category');
  await storage.unsafe('ALTER TABLE public.leave_type DROP COLUMN min_days_per_application');
  await storage.unsafe('ALTER TABLE public.leave_type DROP COLUMN unpaid_pay_item_id, DROP COLUMN carry_by_table_from_year, DROP COLUMN carry_by_table_confirmed_at, DROP COLUMN carry_by_table_confirmed_by');
  await storage.unsafe('ALTER TABLE public.leave_type DROP COLUMN follow_replacement_credit');
  await storage.unsafe('ALTER TABLE public.leave_type DROP COLUMN encashment_pay_item_id, DROP COLUMN overtaken_pay_item_id, DROP COLUMN negative_pay_item_id');
  await storage.unsafe('ALTER TABLE public.leave_type DROP COLUMN half_shift_full_deduction, DROP COLUMN approval_template_id');
  await storage.unsafe('ALTER TABLE public.leave_request DROP COLUMN half_shift_full_deduction');
  await storage.unsafe('ALTER TABLE public.leave_type DROP COLUMN entitlement_type');
  await storage.unsafe('ALTER TABLE public.leave_type DROP COLUMN reason_shown');
  await storage.unsafe('ALTER TABLE public.leave_type DROP COLUMN earning_changed_at');
  await storage.unsafe('ALTER TABLE public.leave_type DROP COLUMN replaces_annual_leave');
  await storage.unsafe('ALTER TABLE public.leave_request DROP COLUMN replaced_by_request_id');
  await storage.unsafe('ALTER TABLE public.employment DROP COLUMN end_recorded_at');
  await storage.unsafe('DROP FUNCTION app.actor_display_names(uuid[])');
  const before=await snapshot(),functionBefore=await proc(),ledger=await storage`select hash,created_at::text from drizzle.__drizzle_migrations order by created_at,id`;
  expect(functionBefore.body).toBe(oldBody);expect(ledger).toHaveLength(boundary);expect(before.sources.length).toBeGreaterThan(0);
  const code=async(work:()=>Promise<unknown>)=>{try{await work();return 'accepted';}catch(error){return pgSqlState(error);}};
  // Explicit negative legacy-data injection: an existing globally valid company UUID belongs to
  // another tenant. Ordinary VALIDATE must reject it and roll back both function and journal changes.
  for(const [table,constraint] of Object.entries(companyConstraints)){
   const key=table==='app.contract_system_digest'?'mail_key':table==='public.contract_access_member'?'id':'company_id';
   const selected=table==='app.contract_system_digest'?digest[0].mail_key:table==='public.contract_access_member'?memberId:b.companyId;
   await h.owner.client.unsafe(`update ${table} set company_id=$1::uuid where tenant_id=$2::uuid and ${key}=$3`,[foreign.companyId,b.tenantId,selected]);
   const corrupted=await snapshot();
   let refused:ReturnType<typeof constraintRefusal>={};
   try{await migrate(drizzle(storage),{migrationsFolder:'db/migrations'});}catch(error){refused=constraintRefusal(error);}
   expect(refused).toEqual({code:'23503',constraint_name:constraint});
   expect(await snapshot()).toEqual(corrupted);expect(await proc()).toEqual(functionBefore);
   expect((await h.owner.client`select to_regclass('app.contract_system_digest_company_lookup') as index`)[0].index).toBeNull();
   expect(await storage`select hash,created_at::text from drizzle.__drizzle_migrations order by created_at,id`).toEqual(ledger);
   const restoreKey=key==='company_id'?foreign.companyId:selected;
   await h.owner.client.unsafe(`update ${table} set company_id=$1::uuid where tenant_id=$2::uuid and ${key}=$3`,[b.companyId,b.tenantId,restoreKey]);
   expect(await snapshot()).toEqual(before);
  }
  // Ordinary journal migration, not executing the proposal body in a bespoke installer.
  await migrate(drizzle(storage),{migrationsFolder:'db/migrations'});
  // 10800 (55958aa0) adds exactly one system event for this customer's System and HR Administrators roles; it is checked
  // exactly and set aside, and every other snapshotted row, audit included, must be unchanged.
  const apiBuilderRoles=await apiBuilderAdministratorRoles(h.owner.client,b.tenantId);expect(apiBuilderRoles.length).toBeGreaterThan(0);
  const retainedAfterJournal=async()=>{const now=await snapshot();return {...now,audit:withoutApiBuilderAdministratorEvent(now.audit,item=>item.row as Record<string,unknown>,b.tenantId,apiBuilderRoles)};};
  expect(await retainedAfterJournal()).toEqual(before);
  expect(await scaleReads()).toEqual(readsBefore);
  const functionAfter=await proc();expect(functionAfter.metadata).toEqual(functionBefore.metadata);expect(functionAfter.body).toBe(newBody);
  expect(functionAfter.definition).toBe(functionBefore.definition.replace(oldBody,newBody));
  expect((await storage`select hash,created_at::text from drizzle.__drizzle_migrations order by created_at,id`).slice(0,ledger.length)).toEqual(ledger);
  const constraints=await h.owner.client`select conname,convalidated,confdeltype,pg_get_constraintdef(oid) as definition from pg_constraint where conname in('contract_system_digest_company_tenant_fk','contract_access_member_company_tenant_fk','contract_shared_settings_company_tenant_fk') order by conname`;
  expect(constraints).toHaveLength(3);for(const constraint of constraints){expect(constraint.convalidated).toBe(true);expect(constraint.confdeltype).toBe('a');expect(constraint.definition).toBe('FOREIGN KEY (company_id, tenant_id) REFERENCES company(id, tenant_id)');}
  const [migrationIdentity]=await storage<{role:string}[]>`select current_user as role`;
  const indexes=await h.owner.client`select c.relname as name,pg_get_userbyid(c.relowner) as owner,pg_get_userbyid(t.relowner) as table_owner,c.relacl,x.indisvalid as valid,x.indisready as ready,x.indisunique as unique,x.indexprs is null as plain,x.indpred is null as unfiltered,x.indnatts=x.indnkeyatts as no_include,(select array_agg(a.attname::text order by key.ordinality) from unnest(x.indkey::smallint[]) with ordinality key(attnum,ordinality) join pg_attribute a on a.attrelid=x.indrelid and a.attnum=key.attnum) as columns from pg_index x join pg_class c on c.oid=x.indexrelid join pg_class t on t.oid=x.indrelid where x.indrelid='app.contract_system_digest'::regclass and c.relname='contract_system_digest_company_lookup'`;
  expect(indexes).toEqual([{name:'contract_system_digest_company_lookup',owner:migrationIdentity.role,table_owner:migrationIdentity.role,relacl:null,valid:true,ready:true,unique:false,plain:true,unfiltered:true,no_include:true,columns:['tenant_id','company_id']}]);
  const [emptyCompany]=await h.owner.client<{id:string}[]>`insert into company(tenant_id,legal_name) values(${b.tenantId},'Fictional unretained employer') returning id`;
  const rollback=Symbol('constraint probe rollback');
  for(const [table,constraint] of Object.entries(companyConstraints)){
   for(const operation of ['insert','update'] as const){
    const probe=async(companyId:string)=>h.owner.client.begin(async tx=>{
     const patch={company_id:companyId,...(operation==='insert'&&table==='app.contract_system_digest'?{mail_key:'constraint-probe:'+randomUUID()}:{}),...(operation==='insert'&&table==='public.contract_access_member'?{id:randomUUID()}:{}),...(operation==='insert'&&table==='public.contract_shared_settings'?{company_id:companyId===b.companyId?emptyCompany.id:companyId}:{})};
     const key=table==='app.contract_system_digest'?'mail_key':table==='public.contract_access_member'?'id':'company_id';
     const selected=table==='app.contract_system_digest'?digest[0].mail_key:table==='public.contract_access_member'?memberId:b.companyId;
     if(operation==='insert')await tx.unsafe(`insert into ${table} select (jsonb_populate_record(null::${table},to_jsonb(t)||$1::jsonb)).* from ${table} t where tenant_id=$2::uuid and ${key}=$3`,[JSON.stringify(patch),b.tenantId,selected]);
     else await tx.unsafe(`update ${table} set company_id=$1::uuid where tenant_id=$2::uuid and ${key}=$3`,[companyId,b.tenantId,selected]);
     throw rollback;
    });
    // Only rollback sentinel means the genuine same-tenant constraint accepted the cloned source image.
    await expect(probe(b.companyId)).rejects.toBe(rollback);
    await expect(probe(foreign.companyId)).rejects.toMatchObject({code:'23503',constraint_name:constraint});
   }
  }
  expect(await retainedAfterJournal()).toEqual(before);
  // Exercise the retained nullable scope through its native CAS writer, rather than creating an overlapping grant.
  expect(await contracts.saveContractSharedMember(admin,{id:tenantMemberId,roleId,userId:admin.userId,companyId:null,businessGroupId:null,validFrom:start,validTo:null,revoked:false,expectedRevision:1})).toEqual({id:tenantMemberId});
  expect(await h.owner.client`select company_id,revision from contract_access_member where tenant_id=${b.tenantId} and id=${tenantMemberId}`).toEqual([{company_id:null,revision:2}]);
  const membersAfterUpdate=await h.owner.client`select to_jsonb(m) as row from contract_access_member m where tenant_id=${b.tenantId} order by id`;
  await expect(contracts.saveContractSharedMember(admin,{id:randomUUID(),roleId,userId:admin.userId,companyId:null,businessGroupId:null,validFrom:start,validTo:null,revoked:false,expectedRevision:0})).rejects.toMatchObject({code:'invalid'});
  expect(await h.owner.client`select to_jsonb(m) as row from contract_access_member m where tenant_id=${b.tenantId} order by id`).toEqual(membersAfterUpdate);
  const retained=(ctx:SessionContext,id:string|null)=>withTenant(ctx,async tx=>(await tx.execute<{used:boolean}>(sql`select app.replan_retained_company_in_use(${id}::uuid) as used`))[0].used);
  expect(await retained(admin,b.companyId)).toBe(true);expect(await retained(admin,emptyCompany.id)).toBe(false);
  expect(await retained(admin,foreign.companyId)).toBe(false);expect(await retained(admin,null)).toBe(false);
  const scopedId=await h.createAppUser(b.tenantId,person.id,'hr_admin');
  await h.owner.client`update role_assignment set company_id=${emptyCompany.id} where tenant_id=${b.tenantId} and app_user_id=${scopedId}`;
  const scoped:SessionContext={...admin,userId:scopedId,grants:[{role:'hr_admin',companyId:emptyCompany.id}]};
  expect(await withTenant(scoped,async tx=>(await tx.execute<{current:boolean}>(sql`select app.principal_snapshot_current() as current`))[0].current)).toBe(true);
  expect(await retained(scoped,b.companyId)).toBe(false);
  expect(await withTenant(ordinary,async tx=>(await tx.execute<{current:boolean}>(sql`select app.principal_snapshot_current() as current`))[0].current)).toBe(true);
  expect(await retained(ordinary,b.companyId)).toBe(false);
  expect(await retained(foreignAdmin,b.companyId)).toBe(false);
  expect(await code(()=>withTenant(admin,tx=>tx.execute(sql`select * from app.contract_system_digest`)))).toBe('42501');
  const [acl]=await h.owner.client`select has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app,exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') as public,has_table_privilege('ai_hr_app','app.contract_system_digest','SELECT') as digest_read from pg_proc p where p.oid='app.replan_retained_company_in_use(uuid)'::regprocedure`;
  expect(acl).toEqual({app:true,public:false,digest_read:false});
  expect(await companyDeleteStatus(admin,b.companyId)).toEqual({canDelete:true,blockedBy:'employees'});
  await expect(deleteCompany(admin,{id:b.companyId})).rejects.toMatchObject({name:'CompanyInUseError',reason:'employees'});
  await h.setModule(b.tenantId,'lifecycle','disabled');expect(await retained(admin,b.companyId)).toBe(true);
  expect(await companyDeleteStatus(admin,b.companyId)).toEqual({canDelete:true,blockedBy:'employees'});
  expect((await h.owner.client`select company_id from contract_access_member where tenant_id=${b.tenantId} and id=${tenantMemberId}`)[0].company_id).toBeNull();
  await h.owner.client`update role_assignment set role='employee' where tenant_id=${b.tenantId} and app_user_id=${admin.userId!}`;
  expect(await withTenant(admin,async tx=>(await tx.execute<{current:boolean;used:boolean}>(sql`select app.principal_snapshot_current() as current,app.replan_retained_company_in_use(${b.companyId}::uuid) as used`))[0])).toEqual({current:false,used:false});
 }finally{
  if(close)await close();if(storage)await storage.end({timeout:5});
  for(const key of keys){if(original[key]===undefined)delete process.env[key];else process.env[key]=original[key];}
  if(created)await adminConnection.unsafe(`DROP DATABASE "${name}" WITH (FORCE)`);await adminConnection.end();rmSync(directory,{recursive:true,force:true});
 }
 // Isolated full-prefix rehearsal plus genuine kernel units; no local execution is permitted.
},300000);
