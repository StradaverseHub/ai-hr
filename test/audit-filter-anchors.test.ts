/**
 * ADR 0181 Audit Trail filter reads (migration 8040): the record-type and user dropdowns read from the viewer's scope
 * anchors instead of proving every type and user absent event by event, inert behind its own step of the 7460 read
 * switch ('audit_filter_anchors').
 *
 * Fixture: test/access-visible-employment-fixture.ts (70 fictional companies in a three-level tree, 1,000 employments,
 * an administrative reporting tree, departments, and its actors: group, subtree, leaf, second-tree, super, archived,
 * login-blocked and both-role administrators, claims narrower and wider than the grant, line managers at several
 * depths, partners, an employee), plus a three-company administrator, a company-scoped Payroll partner and an agent
 * principal, and about 22,000 fictional audit events: subject events on every employment across twelve record types
 * (feedback and tax-updated events among them, some carrying a payload companyId, some import-pending), payload-company
 * events per company (notices, notice acknowledgements and clock-policy schedules among them), department, company,
 * person and login events, and group-level events with no company. Actors are drawn from the tenant's users and the
 * system (no user).
 *
 * Proves, for every actor, with 7240 legacy and precomputed: the same record types in the same order and the same users
 * for every area, step legacy against step precomputed, and both against the 27 November statements (copied below);
 * shadow mode serves the legacy answer; fewer buffers and no sequential scan of domain_event where the step serves,
 * from EXPLAIN (ANALYZE, BUFFERS) (deterministic; timing is logged only); a clean every-user comparison and the legacy
 * answer for an untrusted tenant; the pins on the policies and bodies the anchors rely on, and the legacy fallback when
 * a policy changes; grants. Fictional data only; expectations come from the fixture, never the readers.
 */
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {type SessionContext} from '../db/client';
import {type ModuleKey} from '../lib/audit-format';
import {owner} from './harness';
import {beta,leaf,teardownFixture} from './access-effective-company-fixture';
import {actors,b,setMode as setVisibilityMode} from './access-visible-employment-fixture';
import {asApp,must,setStepMode} from './helpers/payroll-read-access';
import {COMPANY_TYPES,GROUP_ONLY,MIGRATION,STEP,SUBJECT_TYPES,buildAuditFilterFixture,look,lookAll,previousActors,previousTypes,probes,traced} from './helpers/audit-filter-anchors-fixture';
import {DIGEST_10390,DIGEST_12130,DIGEST_8040} from './helpers/domain-event-scope-10390';

beforeAll(buildAuditFilterFixture,1_800_000);
afterAll(async()=>{try{await setStepMode(STEP,'legacy');await owner.client`delete from payroll_read_access_tenant where step=${STEP}`;}finally{await teardownFixture();}});

describe('Audit Trail filter reads from the scope anchors (8040)',()=>{
 it('installs inert: the step legacy, the readers executable by the application role, the comparison by operators only',traced('installs inert: the step legacy, the readers executable by the application role, the comparison by operators only',async()=>{
  expect(await owner.client`select mode from payroll_read_access_control where step=${STEP}`).toEqual([{mode:'legacy'}]);
  expect(await owner.client`select count(*)::int as n from payroll_read_access_fragment where step=${STEP}`).toEqual([{n:0}]);
  const fns=await owner.client<{fn:string;app:boolean;pub:boolean;definer:boolean}[]>`select p.oid::regprocedure::text as fn,has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app,
   exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') as pub,p.prosecdef as definer
   from pg_proc p where p.pronamespace='app'::regnamespace and p.proname like 'audit\\_filter\\_%'`;
  expect([...fns].sort((x,y)=>x.fn<y.fn?-1:1)).toEqual([
   {fn:'app.audit_filter_actors(text[],boolean)',app:true,pub:false,definer:false},
   {fn:'app.audit_filter_actors_anchored(text[],boolean)',app:true,pub:false,definer:false},
   {fn:'app.audit_filter_actors_legacy(text[],boolean)',app:true,pub:false,definer:false},
   {fn:'app.audit_filter_anchor_set()',app:true,pub:false,definer:true},
   {fn:'app.audit_filter_compare(uuid)',app:false,pub:false,definer:false},
   {fn:'app.audit_filter_mode()',app:true,pub:false,definer:true},
   {fn:'app.audit_filter_pins_hold()',app:false,pub:false,definer:false},
   {fn:'app.audit_filter_policy_digest()',app:false,pub:false,definer:false},
   {fn:'app.audit_filter_retrust(uuid)',app:false,pub:false,definer:false},
   {fn:'app.audit_filter_types()',app:true,pub:false,definer:false},
   {fn:'app.audit_filter_types_anchored()',app:true,pub:false,definer:false},
   {fn:'app.audit_filter_types_legacy()',app:true,pub:false,definer:false},
  ]);
  const indexes=await owner.client<{name:string;def:string}[]>`select indexname as name,indexdef as def from pg_indexes where tablename='domain_event'
   and indexname in ('domain_event_subject_idx','domain_event_subject_type_idx','domain_event_payload_company_idx','domain_event_audit_invoker_arm_idx') order by 1`;
  // Built inside the migration here (domain_event was under 8 MB); a populated installation builds them concurrently.
  expect(indexes.map(i=>i.name).sort()).toEqual(['domain_event_audit_invoker_arm_idx','domain_event_payload_company_idx','domain_event_subject_idx','domain_event_subject_type_idx']);
  expect(indexes.find(i=>i.name==='domain_event_subject_idx')!.def).toContain('(tenant_id, subject_employment_id)');
  expect(indexes.find(i=>i.name==='domain_event_subject_type_idx')!.def).toContain('(tenant_id, subject_employment_id, aggregate_type, actor_id)');
  expect(await owner.client`select count(*)::int as n from online_migration.deferred_index where index_name in ('domain_event_subject_type_idx','domain_event_payload_company_idx','domain_event_audit_invoker_arm_idx')`).toEqual([{n:0}]);
  // Every reader that filters domain_event by subject employment keeps its index: (tenant_id, subject_employment_id)
  // is the rebuilt index's leading prefix (deterministic plan check, as the owner so row security does not apply).
  const[subject]=await owner.client<{id:string}[]>`select subject_employment_id::text as id from domain_event where tenant_id=${b.tenantId}::uuid and subject_employment_id is not null limit 1`;
  const plan=(await owner.client<{p:string}[]>`explain (costs off) select count(*) from domain_event where tenant_id=${b.tenantId}::uuid and subject_employment_id=${subject.id}::uuid`.then(r=>r.map(x=>Object.values(x)[0] as string))).join('\n');
  expect(plan).toMatch(/domain_event_subject(_type)?_idx/);
  // No write-path maintenance: no trigger calls any of the new functions.
  expect(await owner.client`select t.tgname from pg_trigger t join pg_proc p on p.oid=t.tgfoid where not t.tgisinternal and p.proname like 'audit\\_filter\\_%'`).toEqual([]);
 }));

 it('pins the policies and bodies the anchors rely on; a changed domain_event policy serves legacy',traced('pins the policies and bodies the anchors rely on; a changed domain_event policy serves legacy',async()=>{
  const migration=readFileSync(MIGRATION,'utf8');
  const pinned=[...new Map([...migration.matchAll(/\('(app\.[a-z_]+\([a-z_,]*\))','([0-9a-f]{32})'\)/g)].map(m=>[m[1],{fn:m[1],md5:m[2]}])).values()];
  expect(pinned.map(p=>p.fn).sort()).toEqual(['app.access_tax_audit_read(uuid)','app.access_visible_employment_ids()','app.admin_company_ids()',
   'app.audit_admin_aggregates()','app.current_agent_principal()','app.current_tenant_id()','app.current_user_id()','app.feedback_event_readable(uuid,uuid)',
   'app.import_released_attempt_ids()','app.is_admin()','app.is_group_admin()','app.notice_event_readable(uuid,jsonb)','app.payroll_read_access_on(text)',
   'app.visible_employment_ids()']);
  for(const p of pinned){
   const[row]=await owner.client<{md5:string}[]>`select md5(prosrc) as md5 from pg_proc where oid=to_regprocedure(${p.fn})`;
   expect(row?.md5,p.fn).toBe(p.md5);
  }
  // 8040 pinned this digest; 10390 (board 0bf0b3f9, "Narrow them (b)") restated domain_event_read and moved the pin to the
  // digest of the restated policies (test/domain-event-admin-scope-10390.test.ts).
  expect(migration.match(/app\.audit_filter_policy_digest\(\)='([0-9a-f]{32})'/)![1]).toBe(DIGEST_8040);
  // 12130 added a restrictive rule for the 360 card events and moved the pin again.
  expect(DIGEST_12130).not.toBe(DIGEST_10390);
  const digest=DIGEST_12130;
  expect(await owner.client`select app.audit_filter_policy_digest() as d,app.audit_filter_pins_hold() as held`).toEqual([{d:digest,held:true}]);
  // A new permissive policy would let a non-administrator read events outside the anchors: the pins no longer hold, and
  // the anchor set serves legacy for everyone.
  const leafAdmin=actors['leaf administrator'];
  await owner.client.begin(async tx=>{
   await tx`select set_config('app.tenant_id',${leafAdmin.tenantId},true),set_config('app.user_id',${leafAdmin.userId!},true),set_config('app.roles','hr_admin',true),
    set_config('app.grants',${JSON.stringify(leafAdmin.grants)},true)`;
   expect(await tx`select kind from app.audit_filter_anchor_set()`).toEqual([{kind:'admin'}]);
   await tx`create policy audit_filter_probe on public.domain_event for select to ai_hr_app using (false)`;
   const[held]=await tx<{held:boolean}[]>`select app.audit_filter_pins_hold() as held`;
   expect(held.held).toBe(false);
   expect(await tx`select kind from app.audit_filter_anchor_set()`).toEqual([{kind:'legacy'}]);
   throw new Error('rolled back');
  }).catch(e=>{if(!String(e).includes('rolled back'))throw e;});
  // A changed body of a function the anchor set evaluates as a restrictive policy does (here the same text plus a
  // comment), or a changed restrictive policy (4342's clock-policy check, 5012's import-pending guard), serves legacy.
  const changes:[string,(tx:typeof owner.client)=>Promise<unknown>][]=[
   ['feedback_event_readable body',async tx=>{
    const[{d}]=await tx<{d:string}[]>`select pg_get_functiondef('app.feedback_event_readable(uuid,uuid)'::regprocedure) as d`;
    await tx.unsafe(d.replace(/AS \$function\$/,'AS $function$\n -- fictional probe: the same rule, another text'));}],
   ['import_released_attempt_ids body',async tx=>{
    const[{d}]=await tx<{d:string}[]>`select pg_get_functiondef('app.import_released_attempt_ids()'::regprocedure) as d`;
    await tx.unsafe(d.replace(/AS \$function\$/,'AS $function$\n -- fictional probe'));}],
   // A definer turned invoker, or a changed SET clause, with the same body (the review's item 1).
   ['notice_event_readable turned invoker',async tx=>{await tx.unsafe('alter function app.notice_event_readable(uuid,jsonb) security invoker');}],
   ['feedback_event_readable search path changed',async tx=>{await tx.unsafe('alter function app.feedback_event_readable(uuid,uuid) set search_path = pg_catalog, public');}],
   // A deferred index not built yet (or a failed concurrent build left invalid): the walk would scan, so legacy.
   ['payload-company index missing',async tx=>{await tx.unsafe('drop index public.domain_event_payload_company_idx');}],
   ...(['attendance_clock_policy_audit_read','domain_event_import_pending'] as const).map(name=>[`${name} policy`,async(tx:typeof owner.client)=>{
    const[{q}]=await tx<{q:string}[]>`select pg_get_expr(polqual,polrelid) as q from pg_policy where polrelid='public.domain_event'::regclass and polname=${name}`;
    await tx.unsafe(`alter policy ${name} on public.domain_event using ((${q}) or false)`);}] as [string,(tx:typeof owner.client)=>Promise<unknown>]),
  ];
  for(const [label,change] of changes){
   await owner.client.begin(async tx=>{
    await tx`select set_config('app.tenant_id',${leafAdmin.tenantId},true),set_config('app.user_id',${leafAdmin.userId!},true),set_config('app.roles','hr_admin',true),
     set_config('app.grants',${JSON.stringify(leafAdmin.grants)},true)`;
    await change(tx as unknown as typeof owner.client);
    expect(await tx`select app.audit_filter_pins_hold() as held`,label).toEqual([{held:false}]);
    expect(await tx`select kind from app.audit_filter_anchor_set()`,label).toEqual([{kind:'legacy'}]);
    throw new Error('rolled back');
   }).catch(e=>{if(!String(e).includes('rolled back'))throw e;});
  }
  expect(await owner.client`select app.audit_filter_pins_hold() as held`).toEqual([{held:true}]);
 }));

 it('reads the same types in order and the same users for every area, for every actor, with 7240 legacy and precomputed',traced('reads the same types in order and the same users for every area, for every actor, with 7240 legacy and precomputed',async()=>{
  for(const visibility of ['legacy','precomputed'] as const){
   await setVisibilityMode(visibility);
   await setStepMode(STEP,'legacy');
   const before=await lookAll();
   await setStepMode(STEP,'shadow');
   const shadow=await lookAll();
   await setStepMode(STEP,'precomputed');
   const after=await lookAll();
   await setStepMode(STEP,'legacy');
   for(const label of Object.keys(before)){
    expect(after[label],`7240 ${visibility} · ${label} · precomputed`).toEqual(before[label]);
    expect(shadow[label],`7240 ${visibility} · ${label} · shadow`).toEqual(before[label]);
   }
   // The legacy readers are the 27 November statements: the same answer as those statements, copied above.
   for(const label of ['group administrator','leaf administrator','three-company administrator','manager EQ100','employee','company Payroll partner (A1)']){
    const types=before[label].types as string[];
    expect(types,`${label} · previous types`).toEqual(await previousTypes(actors[label]));
    for(const module of [undefined,'payroll','other'] as (ModuleKey|undefined)[]){
     const users=(before[label].users[module??'all'] as string[]).map(u=>u.split('|')[0]).sort();
     expect(users,`${label} · previous users · ${module??'all'}`).toEqual(await previousActors(actors[label],module));
    }
   }
   // Independent expectations from the fixture.
   const types=(label:string)=>before[label].types as string[];
   for(const t of [...SUBJECT_TYPES,...COMPANY_TYPES,...GROUP_ONLY,'department','company','person','app-user'])
    expect(types('group administrator'),t).toContain(t);
   for(const label of ['leaf administrator','three-company administrator','second-tree administrator (Beta)']){
    for(const t of GROUP_ONLY)expect(types(label),`${label} · ${t}`).not.toContain(t);
    for(const t of ['department','company','payroll-access','employment'])expect(types(label),`${label} · ${t}`).toContain(t);
   }
   // No revision backs any clock-policy schedule yet: row security hides every one, for everyone.
   for(const label of Object.keys(before))if(Array.isArray(before[label].types))expect(types(label),label).not.toContain('attendance-rule');
   for(const t of ['probe-pending-employment','probe-pending-payload'])for(const label of Object.keys(before))
    if(Array.isArray(before[label].types))expect(types(label),`${label} · ${t}`).not.toContain(t);
   expect(types('leaf administrator')).toContain('probe-leaf-payload');expect(types('leaf administrator')).not.toContain('probe-beta-payload');
   expect(types('manager EQ100').length).toBeGreaterThan(0);
   for(const t of GROUP_ONLY)expect(types('manager EQ100'),t).not.toContain(t);
   console.info('AUDIT_FILTER_ANCHORS_EQUIVALENCE',JSON.stringify({visibility,actors:Object.keys(before).length,
    types:Object.fromEntries(Object.entries(before).map(([k,v])=>[k,Array.isArray(v.types)?v.types.length:v.types]))}));
  }
  await setVisibilityMode('legacy');
 }),3_600_000);

 it('the two invoker-context policy arms decide the answer the same way in both modes (clock-policy schedule, notice acknowledgement)',traced('the two invoker-context policy arms decide the answer the same way in both modes (clock-policy schedule, notice acknowledgement)',async()=>{
  const both=async(ctx:SessionContext)=>{
   await setStepMode(STEP,'legacy');const legacy=await look(ctx);
   await setStepMode(STEP,'precomputed');const anchored=await look(ctx);
   await setStepMode(STEP,'legacy');
   expect(anchored).toEqual(legacy);
   return{types:legacy.types as string[],users:(legacy.users.all as string[]).map(u=>u.split('|')[0])};
  };
  const leafAdmin=actors['leaf administrator'],betaAdmin=actors['second-tree administrator (Beta)'];
  const writeRows=(body:(tx:typeof owner.client)=>Promise<unknown>)=>owner.client.begin(async tx=>{
   await tx`set local session_replication_role = replica`;await body(tx as unknown as typeof owner.client);});
  // 4342: a clock-policy schedule is readable only when its revision exists, belongs to the payload company and that
  // company is the reader's. Every schedule in the fixture so far names a revision that does not exist.
  const[author]=await owner.client<{id:string}[]>`insert into app_user(tenant_id,workos_user_id) values(${b.tenantId}::uuid,${'fixture_'+randomUUID()}) returning id::text`;
  const rule=randomUUID(),version=randomUUID(),foreignVersion=randomUUID();
  await writeRows(async tx=>{
   await tx`insert into attendance_clock_policy_revision(id,tenant_id,company_id,rule_id,ordinal,effective_from,policy,reason,created_by_user_id)
    values(${foreignVersion}::uuid,${b.tenantId}::uuid,${beta}::uuid,${rule}::uuid,1,'2025-01-06','{"pairing":{"normal":"auto","rest":"auto","off":"auto","publicHoliday":"auto"},"minimumIntervalMinutes":5}'::jsonb,'Fictional revision of another company',${author.id}::uuid)`;
   await tx`insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
    values(${b.tenantId}::uuid,'attendance-rule',${rule}::uuid,'attendance-rule.clock-policy.scheduled','user',${author.id}::uuid,
     ${JSON.stringify({companyId:leaf,versionId:foreignVersion,scope:'company'})}::jsonb)`;
  });
  let leafView=await both(leafAdmin);
  expect(leafView.types,'a schedule whose revision belongs to another company stays hidden').not.toContain('attendance-rule');
  expect(leafView.users).not.toContain(author.id);
  await writeRows(async tx=>{
   await tx`insert into attendance_clock_policy_revision(id,tenant_id,company_id,rule_id,ordinal,effective_from,policy,reason,created_by_user_id)
    values(${version}::uuid,${b.tenantId}::uuid,${leaf}::uuid,${rule}::uuid,2,'2025-02-03','{"pairing":{"normal":"auto","rest":"auto","off":"auto","publicHoliday":"auto"},"minimumIntervalMinutes":5}'::jsonb,'Fictional revision',${author.id}::uuid)`;
   await tx`insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
    values(${b.tenantId}::uuid,'attendance-rule',${rule}::uuid,'attendance-rule.clock-policy.scheduled','user',${author.id}::uuid,
     ${JSON.stringify({companyId:leaf,versionId:version,scope:'company'})}::jsonb)`;
  });
  leafView=await both(leafAdmin);
  expect(leafView.types,'the leaf schedule with its revision is readable').toContain('attendance-rule');
  expect(leafView.users).toContain(author.id);
  const betaView=await both(betaAdmin);
  expect(betaView.types,'not by an administrator of another company').not.toContain('attendance-rule');
  expect(betaView.users).not.toContain(author.id);
  // The notice acknowledgement arm: an acknowledgement event of a notice owned by Beta, carrying the leaf company, is
  // readable by the leaf administrator who made it, through their own acknowledgement receipt, and by no one else here.
  // The acknowledging administrator is also an employee of the leaf company (the receipt names their own employment).
  const[ackPerson]=await owner.client<{id:string}[]>`insert into person(tenant_id,full_name,primary_email) values(${b.tenantId}::uuid,'Fictional acknowledging administrator','ack-admin@example.test') returning id::text`;
  const[ackEmployment]=await owner.client<{id:string}[]>`insert into employment(tenant_id,person_id,company_id,employee_code,hired_on) values(${b.tenantId}::uuid,${ackPerson.id}::uuid,${leaf}::uuid,'EQACKADMIN','2025-01-06') returning id::text`;
  const employee={id:ackEmployment.id,person:ackPerson.id};
  const[ackUser]=await owner.client<{id:string}[]>`insert into app_user(tenant_id,workos_user_id,person_id) values(${b.tenantId}::uuid,${'fixture_'+randomUUID()},${employee.person}::uuid) returning id::text`;
  await owner.client`insert into role_assignment(tenant_id,app_user_id,role,company_id) values(${b.tenantId}::uuid,${ackUser.id}::uuid,'hr_admin',${leaf}::uuid)`;
  const acknowledger={tenantId:b.tenantId,userId:ackUser.id,personId:employee.person,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:leaf}]} as SessionContext;
  actors['acknowledging leaf administrator']=acknowledger;
  const notice=randomUUID(),ackEvent=randomUUID();
  await writeRows(async tx=>{
   await tx`insert into notice(id,tenant_id,owner_company_id,title,body,start_on,end_on) values(${notice}::uuid,${b.tenantId}::uuid,${beta}::uuid,'Fictional notice','Fictional body','2025-01-06','2027-01-06')`;
   await tx`insert into domain_event(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
    values(${ackEvent}::uuid,${b.tenantId}::uuid,'probe-notice-ack',${notice}::uuid,'notice.acknowledged','user',${ackUser.id}::uuid,${JSON.stringify({companyId:leaf})}::jsonb)`;
  });
  let ackView=await both(acknowledger);
  expect(ackView.types,'without the receipt the acknowledgement stays hidden').not.toContain('probe-notice-ack');
  expect(ackView.users).not.toContain(ackUser.id);
  await writeRows(async tx=>{
   await tx`insert into notice_acknowledgement(tenant_id,notice_id,revision_id,content_version,recipient_id,employment_id,actor_user_id,source_event_id)
    values(${b.tenantId}::uuid,${notice}::uuid,${randomUUID()}::uuid,1,${randomUUID()}::uuid,${employee.id}::uuid,${ackUser.id}::uuid,${ackEvent}::uuid)`;
  });
  ackView=await both(acknowledger);
  expect(ackView.types,'with its own receipt the acknowledger reads it').toContain('probe-notice-ack');
  expect(ackView.users).toContain(ackUser.id);
  leafView=await both(leafAdmin);
  expect(leafView.types,'another leaf administrator does not').not.toContain('probe-notice-ack');
  // The two arms are read by the invoker, never returned by the definer.
  const keys=must(await asApp(acknowledger,'1',async tx=>(await tx.execute<{k:string[]|null}>(sql`select key_types as k from app.audit_filter_anchor_set()`))[0].k??[]));
  expect(keys).not.toContain('probe-notice-ack');expect(keys).not.toContain('attendance-rule');
 }),1_800_000);

 it('the definer returns keys of the caller\'s own companies only, and never of an import-pending event',traced('the definer returns keys of the caller\'s own companies only, and never of an import-pending event',async()=>{
  const read=async(label:string)=>must(await asApp(actors[label],'1',async tx=>(await tx.execute<{kind:string;k:string[]|null;c:string[]|null}>(sql`
   select kind,key_types as k,companies::text[] as c from app.audit_filter_anchor_set()`))[0]));
  const leafKeys=await read('leaf administrator');
  expect(leafKeys.kind).toBe('admin');
  expect(leafKeys.c).toEqual([leaf]);
  expect(leafKeys.k).toContain('probe-leaf-payload');
  for(const t of ['probe-beta-payload','probe-pending-payload','probe-pending-employment'])expect(leafKeys.k,t).not.toContain(t);
  // Beta's subtree administrator sees more than 64 employments and is served legacy: no keys at all.
  expect((await read('second-tree administrator (Beta)')).k).toBeNull();
  // Independently: every key the leaf administrator gets is a record type of a leaf payload event.
  const leafTypes=(await owner.client<{t:string}[]>`select distinct aggregate_type as t from domain_event where tenant_id=${b.tenantId}::uuid and payload->>'companyId'=${leaf}`).map(r=>r.t);
  for(const k of leafKeys.k??[])expect(leafTypes,k).toContain(k);
  // Definer denials (the review's item 3), each decided by a restrictive policy's own definer function, and hidden the
  // same way in both modes: a notice-type event of Beta's notice; a feedback event without subject or request (its
  // user appears nowhere else); a tax update read by an administrator whose account is archived.
  const pairs=must(await asApp(actors['leaf administrator'],'1',async tx=>(await tx.execute<{u:string[]|null}>(sql`select key_actors::text[] as u from app.audit_filter_anchor_set()`))[0].u??[]));
  expect(leafKeys.k).not.toContain('probe-notice-denied');
  expect(pairs).not.toContain(probes.feedbackActor);
  expect(leafKeys.k,'a live administrator reads the tax update').toContain('probe-tax');
  const archivedKeys=await read('archived leaf administrator');
  expect(archivedKeys.kind).toBe('admin');
  for(const t of ['probe-tax','probe-notice-denied'])expect(archivedKeys.k??[],t).not.toContain(t);
  for(const mode of ['legacy','precomputed'] as const){
   await setStepMode(STEP,mode);
   const leafView=await look(actors['leaf administrator']),archivedView=await look(actors['archived leaf administrator']);
   expect(leafView.types,mode).not.toContain('probe-notice-denied');expect(leafView.types,mode).toContain('probe-tax');
   expect((leafView.users.all as string[]).map(u=>u.split('|')[0]),mode).not.toContain(probes.feedbackActor);
   expect(archivedView.types,mode).not.toContain('probe-tax');
  }
  await setStepMode(STEP,'legacy');
  // Not a group administrator, an employee or a session without a user: no keys at all.
  for(const label of ['group administrator','employee','manager EQ100']){const r=await read(label);expect(r.k,label).toBeNull();}
 }));

 it('restates no policy and changes no other function',traced('restates no policy and changes no other function',async()=>{
  const migration=readFileSync(MIGRATION,'utf8');
  expect(migration).not.toMatch(/\b(CREATE|ALTER|DROP)\s+POLICY\b/i);
  expect(migration).not.toMatch(/CREATE\s+OR\s+REPLACE\s+FUNCTION/i);
  for(const fn of [...migration.matchAll(/CREATE FUNCTION (app\.[a-z_]+)\(/g)].map(m=>m[1]))expect(fn).toMatch(/^app\.audit_filter_/);
 }));
});
