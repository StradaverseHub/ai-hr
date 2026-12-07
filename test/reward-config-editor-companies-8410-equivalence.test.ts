/** Migration 8410 (boards 5932fc04 + 8144aa3b) gate fix: app.reward_config_editor_companies() is one set-based statement.
 *
 * The change-log read rule asks app.reward_config_editor_companies() once per statement (an InitPlan). Its first body asked
 * app.reward_config_editor(company) (8070 body) once for every company of the tenant: a per-company function loop inside a
 * request (scale rule 2). It now asks the principal's own questions once and joins the setup-grant, review-seat, role and
 * company-tree tables once. This case proves that it returns exactly the company set the old body returned, at the shape
 * of a real group (rule 3: the 71-company / 1,000-employment scale fixture), for every editor persona: the group editor,
 * a company-by-company editor of every company, a single-company editor, a region HR Admin whose region a published
 * mapping changed, HR Admins whose session grant and role assignment differ, whole-group CTRO and Group Rewards roles,
 * company-scoped and group-wide setup grants, CTRO / Group Rewards review seats (live, deleted, expired, future, under
 * notice, restored), inactive and expired grants, an archived login, View as, a plain employee and another tenant's
 * principal. For each, as the application role, the new function equals the old body's
 * `array_agg(c.id ORDER BY c.id) WHERE app.reward_config_editor(c.id)` over the tenant's companies, and both equal an
 * independently written expected set. The 8410 policy-timing limits are in reward-er-cases-8410-policy-timing.test.ts,
 * unchanged.
 * Board 6b85f06a (migration 8610): Security Center roles give no Rewards access, so every HR Admin persona above now
 * edits no company, and HR Admin (Rewards) holders (a whole-group grant; a company-scoped reward_scope_grant, current or
 * revoked) are added. The old-body comparison is against 8610's own app.reward_config_editor. Fictional data only. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {eq,sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';

const CASE_TIMEOUT=300_000;
type Persona={label:string;ctx:SessionContext;tenantId:string;expected:readonly string[]};
let b:Base,fixture:ScaleFixture;
const personas:Persona[]=[];
const sorted=(ids:readonly string[])=>[...new Set(ids)].sort();
const KL_TODAY=sql.raw(`timezone('Asia/Kuala_Lumpur',now())::date`);

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const C=fixture.companyIds,regions=C.slice(1,7),operating=fixture.operatingCompanyIds,group=fixture.personas.group;
 expect(C).toHaveLength(71);expect(operating).toHaveLength(64);
 // People of the fixture with an employment of their own (the whole-group role checks need a current person).
 const people=await owner.db.execute<{id:string}>(sql`select person_id::text as id from employment where tenant_id=${b.tenantId}::uuid
  and id=any(${`{${fixture.activeEmploymentIds.slice(0,24).join(',')}}`}::uuid[]) order by id`);
 expect(people.length).toBeGreaterThanOrEqual(20);
 let next=0;
 const user=async()=>{const personId=people[next++].id;return{userId:await createAppUser(b.tenantId,personId,'employee'),personId};};
 const employee=(u:{userId:string;personId:string}):SessionContext=>({...group,userId:u.userId,personId:u.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext);
 const hrAdmin=async(assigned:string,session:string)=>{
  const u=await user();
  await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:u.userId,companyId:assigned,role:'hr_admin'});
  return{...group,userId:u.userId,personId:u.personId,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:session}]} as SessionContext;
 };
 const replica=(work:(tx:Parameters<Parameters<typeof owner.db.transaction>[0]>[0])=>Promise<unknown>)=>owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);await work(tx);});
 const groupRole=(userId:string,role:'gr'|'ctro'|'hr_admin',active:boolean,validTo:ReturnType<typeof sql>|null)=>replica(tx=>tx.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision,valid_from,valid_to,reason,created_by)
  values(${b.tenantId}::uuid,${userId}::uuid,${role},${active},1,'2020-01-01',${validTo},'Fictional group role for the 8410 equivalence fixture',${group.userId!}::uuid)`));

 // Published organisation mappings (app.company_org_parent_for_tenant): operating[1] moves from region B to region A
 // (in effect); operating[2] moved to region A in an older run and back to region C in a newer one (the newer wins);
 // operating[0] moves to region B tomorrow (not yet in effect); operating[4] moves to region A in an unpublished run.
 const run=async(effective:ReturnType<typeof sql>,state:'published'|'prepared',moves:readonly [string,string][])=>{
  const [r]=await owner.db.execute<{id:string}>(sql`insert into company_organisation_run(tenant_id,kind,effective_on,state,company_ids,authority_company_ids,mapping,source_epoch,digest,requested_by,published_at)
   values(${b.tenantId}::uuid,'restructure',${effective},${state},${`{${moves.map(m=>m[0]).join(',')}}`}::uuid[],${`{${moves.map(m=>m[0]).join(',')}}`}::uuid[],'{}'::jsonb,0,
    ${'fictional-8410-equivalence-'+randomUUID().slice(0,8)},${b.adminUserId}::uuid,${state==='published'?sql`now()`:null}) returning id::text as id`);
  for(const [company,parent] of moves)
   await owner.db.execute(sql`insert into company_organisation_mapping(run_id,tenant_id,company_id,parent_company_id) values(${r.id}::uuid,${b.tenantId}::uuid,${company}::uuid,${parent}::uuid)`);
 };
 await run(sql`date '2001-01-01'`,'published',[[operating[2],regions[0]]]);
 await run(sql`date '2002-01-01'`,'published',[[operating[1],regions[0]],[operating[2],regions[2]]]);
 await run(sql`${KL_TODAY}+1`,'published',[[operating[0],regions[1]]]);
 await run(sql`date '2002-01-01'`,'prepared',[[operating[4],regions[0]]]);
 const regionA=[regions[0],operating[1],...operating.filter((_,i)=>i%6===0)];
 expect(sorted(regionA)).toHaveLength(13);

 // HR Admins: a region HR Admin; a session grant narrower than the assignment (the company inside the assigned region);
 // a session grant and an assignment that do not overlap.
 const single=fixture.singleCompanyId;expect(operating.indexOf(single)%6).toBe(3);
 const regionAdmin=await hrAdmin(regions[0],regions[0]);
 const narrowSession=await hrAdmin(regions[3],single);
 const disjoint=await hrAdmin(regions[0],single);

 // Whole-group roles: CTRO and Group Rewards; an inactive and an expired CTRO grant.
 const ctro=await user(),gr=await user(),inactive=await user(),expired=await user();
 await groupRole(ctro.userId,'ctro',true,null);await groupRole(gr.userId,'gr',true,null);
 await groupRole(inactive.userId,'ctro',false,null);await groupRole(expired.userId,'ctro',true,sql`${KL_TODAY}-1`);

 // 8610: HR Admin (Rewards) for the whole group; HR Admin (Rewards) for C[13] and C[23] (current) and a revoked grant
 // for C[33] on another login.
 const rewardsAdmin=await user(),companyRewardsAdmin=await user(),revokedRewardsAdmin=await user();
 await groupRole(rewardsAdmin.userId,'hr_admin',true,null);
 const hrScope=(userId:string,companies:readonly string[],status:'active'|'revoked')=>replica(tx=>tx.execute(sql`insert into reward_scope_grant(tenant_id,cycle_id,user_id,role,whole_group,company_ids,valid_from,status,reason,updated_by)
  values(${b.tenantId}::uuid,null,${userId}::uuid,'hr_admin',false,${`{${companies.join(',')}}`}::uuid[],'2020-01-01',${status},'Fictional HR Admin (Rewards) for the 8610 equivalence fixture',${group.userId!}::uuid)`));
 await hrScope(companyRewardsAdmin.userId,[C[13],C[23]],'active');await hrScope(revokedRewardsAdmin.userId,[C[33]],'revoked');

 // Setup grants: CTRO on C[10] and C[20], Group Rewards on C[30]; inactive on C[40], expired on C[50], future on C[60].
 // A group-wide Group Rewards setup grant on another user.
 const setup=await user(),groupSetup=await user();
 const setupGrant=(userId:string,company:string|null,role:'gr'|'ctro',active:boolean,from:ReturnType<typeof sql>,to:ReturnType<typeof sql>|null)=>sql`(${b.tenantId}::uuid,${userId}::uuid,${company}::uuid,${role},${from},${to},${active},${group.userId!}::uuid,'Fictional setup grant for the 8410 equivalence fixture')`;
 await replica(tx=>tx.execute(sql`insert into reward_setup_grant(tenant_id,user_id,company_id,role,valid_from,valid_to,active,created_by,reason) values
  ${setupGrant(setup.userId,C[10],'ctro',true,sql`date '2020-01-01'`,null)},${setupGrant(setup.userId,C[20],'ctro',true,sql`date '2020-01-01'`,null)},
  ${setupGrant(setup.userId,C[30],'gr',true,sql`date '2020-01-01'`,null)},${setupGrant(setup.userId,C[40],'ctro',false,sql`date '2020-01-01'`,null)},
  ${setupGrant(setup.userId,C[50],'gr',true,sql`date '2020-01-01'`,sql`${KL_TODAY}-1`)},${setupGrant(setup.userId,C[60],'ctro',true,sql`${KL_TODAY}+1`,null)},
  ${setupGrant(groupSetup.userId,null,'gr',true,sql`date '2020-01-01'`,null)}`));

 // Review seats on one annual review per company. Seat holder: CTRO on C[11], Group Rewards on C[21], BU CEO on C[31]
 // (not an editor seat), CTRO on a deleted review of C[41], an expired CTRO seat on C[51], a future one on C[61].
 // A seat holder under resignation notice: CTRO seats on C[12] (plain), C[22] (restored with the current People
 // fingerprint) and C[32] (restored with a stale fingerprint).
 const seats=await user(),notice=await user();
 const [bu]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'EQ-8410',name:'Fictional 8410 equivalence unit'}).returning({id:schema.businessUnit.id});
 const unitCompanies=[C[11],C[21],C[31],C[41],C[51],C[61],C[12],C[22],C[32]];
 const units=new Map<string,string>();
 await replica(async tx=>{
  const [cycle]=await tx.execute<{id:string}>(sql`insert into reward_cycle(tenant_id,name,year,created_by) values(${b.tenantId}::uuid,'Fictional 8410 equivalence cycle',2026,${group.userId!}::uuid) returning id::text as id`);
  for(const company of unitCompanies){
   const deleted=company===C[41];
   const [u]=await tx.execute<{id:string}>(sql`insert into reward_unit(tenant_id,cycle_id,company_id,business_unit_id,policy,snapshot_date,created_by,deleted_at,deleted_by)
    values(${b.tenantId}::uuid,${cycle.id}::uuid,${company}::uuid,${bu.id}::uuid,'{}'::jsonb,${KL_TODAY},${group.userId!}::uuid,${deleted?sql`now()`:null},${deleted?group.userId!:null}::uuid) returning id::text as id`);
   units.set(company,u.id);
  }
  const seat=(userId:string,company:string,role:string,from:ReturnType<typeof sql>,to:ReturnType<typeof sql>|null)=>tx.execute(sql`insert into reward_member(tenant_id,unit_id,user_id,role,valid_from,valid_to)
   values(${b.tenantId}::uuid,${units.get(company)!}::uuid,${userId}::uuid,${role},${from},${to})`);
  await seat(seats.userId,C[11],'ctro',KL_TODAY,null);await seat(seats.userId,C[21],'gr',KL_TODAY,null);await seat(seats.userId,C[31],'bu',KL_TODAY,null);
  await seat(seats.userId,C[41],'ctro',KL_TODAY,null);await seat(seats.userId,C[51],'ctro',sql`date '2020-01-01'`,sql`${KL_TODAY}-1`);
  await seat(seats.userId,C[61],'ctro',sql`${KL_TODAY}+1`,null);
  for(const company of [C[12],C[22],C[32]])await seat(notice.userId,company,'ctro',KL_TODAY,null);
  // Resignation tendered ten days ago, effective in a month: under notice, the login still open.
  await tx.execute(sql`update employment set tender_resignation_date=${KL_TODAY}-10,resignation_date=${KL_TODAY}+30 where tenant_id=${b.tenantId}::uuid and person_id=${notice.personId}::uuid`);
 });

 // An archived whole-group CTRO, a whole-group CTRO viewing as someone else, a plain employee.
 const archived=await user(),viewer=await user(),plain=await user();
 await groupRole(archived.userId,'ctro',true,null);await groupRole(viewer.userId,'ctro',true,null);
 await owner.db.update(schema.appUser).set({archivedAt:new Date()}).where(eq(schema.appUser.id,archived.userId));
 await replica(tx=>tx.execute(sql`insert into reward_access_view_session(tenant_id,viewer_id,target_id) values(${b.tenantId}::uuid,${viewer.userId}::uuid,${plain.userId}::uuid)`));

 // Another tenant with a whole-group CTRO of its own.
 const b2=await seedBase();await setModule(b2.tenantId,'rewards','active');
 const [p2]=await owner.db.insert(schema.person).values({tenantId:b2.tenantId,fullName:'Fictional Foreign CTRO',primaryEmail:`${randomUUID()}@fixture.test`}).returning({id:schema.person.id});
 await owner.db.insert(schema.employment).values({tenantId:b2.tenantId,personId:p2.id,companyId:b2.companyId,employeeCode:'FX-F8410',hiredOn:'2020-01-01'});
 const foreignUser=await createAppUser(b2.tenantId,p2.id,'employee');
 await replica(tx=>tx.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision,valid_from,valid_to,reason,created_by)
  values(${b2.tenantId}::uuid,${foreignUser}::uuid,'ctro',true,1,'2020-01-01',null,'Fictional foreign CTRO for the 8410 equivalence fixture',${b2.adminUserId}::uuid)`));
 const foreign={...await entitledCtx(b2,['employee']),userId:foreignUser,personId:p2.id,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext;

 // Last, after every other write: the restored seats' fingerprints (one current, one stale).
 await replica(async tx=>{
  await tx.execute(sql`select set_config('app.tenant_id',${b.tenantId},true)`);
  await tx.execute(sql`update reward_member set restored_reason='Fictional restored seat for the 8410 equivalence fixture',
   restored_fingerprint=case when unit_id=${units.get(C[22])!}::uuid then app.reward_member_people_fingerprint(user_id,unit_id) else repeat('0',64) end
   where tenant_id=${b.tenantId}::uuid and user_id=${notice.userId}::uuid and unit_id=any(${`{${units.get(C[22])},${units.get(C[32])}}`}::uuid[])`);
 });
 await owner.db.execute(sql`analyze public.company, public.reward_member, public.reward_unit, public.reward_setup_grant, public.reward_group_role_grant,
  public.role_assignment, public.company_organisation_mapping, public.company_organisation_run`);

 const all=C;
 personas.push(
  // 8610: a Security Center HR Admin role edits nothing in Rewards, whatever its reach.
  {label:'group-wide Security Center HR Admin (no Rewards grant)',ctx:group,tenantId:b.tenantId,expected:[]},
  {label:'Security Center HR Admin of every company, company by company',ctx:fixture.personas.multi,tenantId:b.tenantId,expected:[]},
  {label:'single-company Security Center HR Admin',ctx:fixture.personas.single,tenantId:b.tenantId,expected:[]},
  {label:'region Security Center HR Admin',ctx:regionAdmin,tenantId:b.tenantId,expected:[]},
  {label:'Security Center HR Admin whose session grant is narrower than the assignment',ctx:narrowSession,tenantId:b.tenantId,expected:[]},
  {label:'Security Center HR Admin whose session grant and assignment do not overlap',ctx:disjoint,tenantId:b.tenantId,expected:[]},
  {label:'whole-group HR Admin (Rewards)',ctx:employee(rewardsAdmin),tenantId:b.tenantId,expected:all},
  {label:'HR Admin (Rewards) for two companies',ctx:employee(companyRewardsAdmin),tenantId:b.tenantId,expected:[C[13],C[23]]},
  {label:'revoked HR Admin (Rewards) company grant',ctx:employee(revokedRewardsAdmin),tenantId:b.tenantId,expected:[]},
  {label:'whole-group CTRO',ctx:employee(ctro),tenantId:b.tenantId,expected:all},
  {label:'whole-group Group Rewards',ctx:employee(gr),tenantId:b.tenantId,expected:all},
  {label:'inactive whole-group CTRO grant',ctx:employee(inactive),tenantId:b.tenantId,expected:[]},
  {label:'expired whole-group CTRO grant',ctx:employee(expired),tenantId:b.tenantId,expected:[]},
  {label:'multi-company setup grants (current, inactive, expired, future)',ctx:employee(setup),tenantId:b.tenantId,expected:[C[10],C[20],C[30]]},
  {label:'group-wide Group Rewards setup grant',ctx:employee(groupSetup),tenantId:b.tenantId,expected:all},
  {label:'review seats (CTRO, Group Rewards, BU CEO, deleted, expired, future)',ctx:employee(seats),tenantId:b.tenantId,expected:[C[11],C[21]]},
  {label:'review seats under resignation notice (plain, restored current, restored stale)',ctx:employee(notice),tenantId:b.tenantId,expected:[C[22]]},
  {label:'archived whole-group CTRO',ctx:employee(archived),tenantId:b.tenantId,expected:[]},
  {label:'whole-group CTRO viewing as someone else',ctx:employee(viewer),tenantId:b.tenantId,expected:[]},
  {label:'plain employee (no editor grant)',ctx:employee(plain),tenantId:b.tenantId,expected:[]},
  {label:'another tenant\'s whole-group CTRO, in its own tenant',ctx:foreign,tenantId:b2.tenantId,expected:[b2.companyId]},
  {label:'another tenant\'s whole-group CTRO, in this tenant',ctx:{...foreign,tenantId:b.tenantId} as SessionContext,tenantId:b.tenantId,expected:[]},
 );
},900_000);
afterAll(closeAll);

describe('8410 app.reward_config_editor_companies(): one set-based statement, the same companies as app.reward_config_editor',()=>{
 it('returns exactly the old body\'s company set for every editor persona at group scale (71 companies)',async()=>{
  expect(personas.length).toBeGreaterThanOrEqual(22);
  const nonEmpty=personas.filter(p=>p.expected.length>0).length;
  expect(nonEmpty).toBeGreaterThanOrEqual(9);
  for(const persona of personas){
   // The tenant's companies, read as the owner: the old body iterated every company of the tenant as its definer.
   const companies=(await owner.db.execute<{id:string}>(sql`select id::text as id from company where tenant_id=${persona.tenantId}::uuid order by id`)).map(r=>r.id);
   const result=await withTenant(persona.ctx,async tx=>{
    const [profile]=await tx.execute<{role:string;rowSecurity:string}>(sql`select current_user::text as role,current_setting('row_security') as "rowSecurity"`);
    let started=performance.now();
    const [fast]=await tx.execute<{ids:string[]}>(sql`select app.reward_config_editor_companies()::text[] as ids`);
    const fastMs=performance.now()-started;started=performance.now();
    const [slow]=await tx.execute<{ids:string[]}>(sql`select coalesce(array_agg(c::text order by c),'{}'::text[]) as ids from unnest(${`{${companies.join(',')}}`}::uuid[]) c
     where app.current_user_id() is not null and app.reward_config_editor(c)`);
    return{profile,fast:fast.ids,slow:slow.ids,fastMs,slowMs:performance.now()-started};
   });
   console.log('EDITOR_COMPANIES_8410 '+JSON.stringify({persona:persona.label,companies:companies.length,admitted:result.fast.length,
    fastMs:Math.round(result.fastMs*100)/100,perCompanyMs:Math.round(result.slowMs*100)/100}));
   expect(result.profile,persona.label).toEqual({role:'ai_hr_app',rowSecurity:'on'});
   expect(result.fast,`${persona.label}: same set and order as app.reward_config_editor per company`).toEqual(result.slow);
   expect(result.fast,`${persona.label}: expected companies`).toEqual(sorted(persona.expected));
  }
 },CASE_TIMEOUT);

 it('keeps the grants: owner-defined, a fixed search path, EXECUTE for the application role only',async()=>{
  const [fn]=await owner.db.execute<{definer:boolean;config:string[];publicExec:boolean;appExec:boolean;src:string}>(sql`select p.prosecdef as definer,p.proconfig as config,
   has_function_privilege('public','app.reward_config_editor_companies()','execute') as "publicExec",
   has_function_privilege('ai_hr_app','app.reward_config_editor_companies()','execute') as "appExec",p.prosrc as src
   from pg_proc p where p.oid='app.reward_config_editor_companies()'::regprocedure`);
  expect(fn).toMatchObject({definer:true,publicExec:false,appExec:true});
  expect(fn.config).toHaveLength(1);expect(fn.config[0]).toMatch(/^search_path=pg_catalog,\s*public,\s*pg_temp$/);
  // No per-company authority function: app.reward_config_editor is not asked inside the set-based body.
  expect(fn.src).not.toMatch(/app\.reward_config_editor\s*\(/);
  expect(fn.src).not.toMatch(/app\.(has_role_for|is_company_descendant|reward_setup_allowed|reward_roles|reward_member_eligible_internal)\s*\(/);
 });
});
