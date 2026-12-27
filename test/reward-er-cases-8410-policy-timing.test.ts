/** Migration 8410 (boards 5932fc04 + 8144aa3b) access-rule timing at group scale (ADR 0181 rule 2, FUTURE-BUILD-CONTRACT).
 *
 * 8410 restates one policy: the 5400 read rule on reward_config_change asks app.reward_er_case_allowed() once per statement
 * (an InitPlan) for 'er_case' rows and, for every other area, asks app.reward_config_change_visible()'s questions once per
 * statement too (the group editor, the library viewer and app.reward_config_editor_companies(); gate fix after focused run
 * 47515754748, where the per-row function cost a Group ER contact 1,553 ms over 200 rows). The library viewer is asked
 * through the owner-defined app.reward_config_change_library_reader(), so the rule never calls
 * app.reward_config_library_viewer() (an application call only: 5620, test/rewards-config-grants-lock.test.ts; full gate
 * 47560311541). The last case checks that helper's grants against every role the rule reaches. It redefines four
 * functions the Rewards row-security rules call:
 *  - app.reward_current_group_roles() (8120 body) skips the new 'er_contact' grant, so a Group ER contact reaches no review;
 *  - app.reward_actor_holds_role() (5400 body) answers 'er_contact' through app.reward_er_contact_current();
 *  - app.reward_config_change_visible() (5580 body) shows change-log rows of the new area 'er_case' only to
 *    app.reward_er_case_allowed() (Group Rewards, HR Admin, the Group ER contact);
 *  - app.reward_actor_page_level() (8070 body) reads the Group ER contact's grant for the 'ercases.manage' row.
 * This case builds the 71-company / 1,000-employment scale fixture with 200 IR / ER cases, 200 'er_case' change-log rows
 * and 200 rows of other areas, and, as the application role under row security with JIT off, EXPLAIN ANALYZEs the
 * application's reads of the tables whose rules reach the redefined functions for the group administrator, a Group ER
 * contact, a whole-group CTRO and a single-company administrator. Each read stays within the recorded ceilings, and the
 * visible populations are right: the 'er_case' rows are seen by the group administrator and the ER contact only. The
 * measurements are printed as POLICY_TIMING_8410 lines. Fictional data only. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import {closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {keepCarriedRewardsAdmin} from './helpers/rewards-owner';
import {measureAgainWhenSlow} from './helpers/timing-retake';

/** Ceilings (rule 15, about 3x the worst CI value), the same as the 8120 timing case whose reads these are. */
const LIMITS={executionMs:1500,planningMs:200};
const CASE_TIMEOUT=300_000;
let b:Base,fixture:ScaleFixture,erContact:SessionContext,ctro:SessionContext;
beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const group=fixture.personas.group;
 // Board 6b85f06a (9010): the group administrator reaches IR / ER cases as the whole-group HR Admin (Rewards) the carry-over
 // keeps (app.reward_er_case_allowed has no Security Center branch any more). The company persona stays unkept.
 await keepCarriedRewardsAdmin(group);
 const people=await owner.db.execute<{id:string}>(sql`select person_id::text as id from employment where tenant_id=${b.tenantId}::uuid
  and id=any(${`{${fixture.activeEmploymentIds.slice(0,2).join(',')}}`}::uuid[]) order by id`);
 const [ercUser,ctroUser]=[await createAppUser(b.tenantId,people[0].id,'employee'),await createAppUser(b.tenantId,people[1].id,'employee')];
 const employee=(userId:string,personId:string)=>({...group,userId,personId,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext);
 erContact=employee(ercUser,people[0].id);ctro=employee(ctroUser,people[1].id);
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  await tx.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision,valid_from,valid_to,reason,created_by) values
   (${b.tenantId}::uuid,${ercUser}::uuid,'er_contact',true,1,'2026-01-01',null,'Fictional Group ER contact for the 8410 timing fixture',${group.userId!}::uuid),
   (${b.tenantId}::uuid,${ctroUser}::uuid,'ctro',true,1,'2026-01-01',null,'Fictional whole-group CTRO for the 8410 timing fixture',${group.userId!}::uuid)`);
  await tx.execute(sql`insert into reward_er_case(tenant_id,employment_id,company_id,reward_year,case_ref,recorded_on,created_by,updated_by)
   select e.tenant_id,e.id,e.company_id,2026,'IR-TIMING-'||n,date '2026-06-01',${ercUser}::uuid,${ercUser}::uuid
   from (select e.*,row_number() over (order by e.id) as n from employment e where e.tenant_id=${b.tenantId}::uuid and e.id=any(${`{${fixture.activeEmploymentIds.join(',')}}`}::uuid[])) e where e.n<=200`);
  // reward_config_change is FORCE row security: the owner writes the fixture rows with it relaxed for this transaction.
  await tx.execute(sql`alter table reward_config_change no force row level security`);
  await tx.execute(sql`insert into reward_config_change(tenant_id,area,action,item_label,company_ids,actor_kind,actor_id,reason,high_impact,changed_count,summary,subject_entry_ids)
   select ${b.tenantId}::uuid,a,'saved','Fictional timing row '||n,array[${fixture.companyIds[1]}::uuid],'user',${group.userId!}::uuid,'Fictional reason for the 8410 timing fixture',false,1,
    jsonb_build_object('area',a,'itemLabel','Fictional timing row','changedCount',1,'affected','[]'::jsonb,'highImpact','[]'::jsonb,'lines','[]'::jsonb),'{}'
   from unnest(array['er_case','salary']) a cross join generate_series(1,200) n`);
  await tx.execute(sql`alter table reward_config_change force row level security`);
 });
 await owner.db.execute(sql`analyze public.reward_er_case, public.reward_config_change, public.reward_group_role_grant, public.reward_setup_grant, public.reward_page_grant`);
},600_000);
afterAll(closeAll);

type Plan={'Node Type':string;'Relation Name'?:string;'Actual Loops'?:number;'Parent Relationship'?:string;Plans?:Plan[]};
async function explain(ctx:SessionContext,statement:string){
 return withTenant(ctx,async tx=>{
  const[profile]=await tx.execute<{role:string;bypass:boolean;rowSecurity:string;jit:string}>(sql`select current_user::text as role,(select rolbypassrls from pg_roles where rolname=current_user) as bypass,
   current_setting('row_security') as "rowSecurity",current_setting('jit') as jit`);
  const rows=await tx.execute<Record<string,unknown>>(sql.raw(`explain (analyze, buffers, format json) ${statement}`));
  const[result]=rows[0]['QUERY PLAN'] as [{Plan:Plan;'Execution Time':number;'Planning Time':number}];
  return{profile,plan:result.Plan,executionMs:result['Execution Time'],planningMs:result['Planning Time']};
 });
}
const nodes=(n:Plan):Plan[]=>[n,...(n.Plans??[]).flatMap(nodes)];

describe('8410 IR / ER case access rules at group scale (71 companies, 1,000 employments)',()=>{
 it('keeps the application reads of the tables whose rules reach the redefined functions bounded',async()=>{
  expect(fixture.companyIds).toHaveLength(71);
  const statements=[
   ['reward_config_change','select count(*) from reward_config_change'],
   ['reward_config_change er_case','select count(*) from reward_config_change where area=\'er_case\''],
   ['reward_setup_grant','select count(*) from reward_setup_grant'],
   ['reward_page_grant','select count(*) from reward_page_grant'],
   ['reward_library','select count(*) from reward_library'],
   ['reward_pat_version','select count(*) from reward_pat_version'],
   ['reward_unit','select count(*) from reward_unit'],
   ['reward_governance','select count(*) from reward_governance'],
  ] as const;
  for(const [persona,ctx] of [['group',fixture.personas.group],['Group ER contact',erContact],['whole-group CTRO',ctro],['single company',fixture.personas.single]] as const){
   for(const [label,statement] of statements){
    await measureAgainWhenSlow(`${persona} | ${label}`,async within=>{
     const explained=await explain(ctx,statement);
     expect(explained.profile,`${persona} | ${label}`).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on',jit:'off'});
     const loops=Math.max(0,...nodes(explained.plan).map(n=>n['Actual Loops']??0));
     console.log('POLICY_TIMING_8410 '+JSON.stringify({persona,label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,maxLoops:loops}));
     within(`${persona} | ${label}: execution ms`,explained.executionMs,LIMITS.executionMs);
     within(`${persona} | ${label}: planning ms`,explained.planningMs,LIMITS.planningMs);
     // The 'er_case' rows ask the case-list question once per statement: the rule's answer is an InitPlan.
     if(label==='reward_config_change er_case')expect(nodes(explained.plan).some(n=>n['Parent Relationship']==='InitPlan'),`${persona} | ${label}: InitPlan`).toBe(true);
    });
   }
  }
  // The visible populations: 'er_case' rows only for the case-list roles; the CTRO and a company administrator see none.
  const erRows=async(ctx:SessionContext)=>Number((await withTenant(ctx,tx=>tx.execute<{n:number}>(sql`select count(*)::int as n from reward_config_change where area='er_case'`)))[0].n);
  expect(await erRows(fixture.personas.group)).toBe(200);
  expect(await erRows(erContact)).toBe(200);
  expect(await erRows(ctro)).toBe(0);
  expect(await erRows(fixture.personas.single)).toBe(0);
  // The Group ER contact holds no review role and reads no other area.
  const otherRows=await withTenant(erContact,tx=>tx.execute<{n:number}>(sql`select count(*)::int as n from reward_config_change where area<>'er_case'`));
  expect(Number(otherRows[0].n)).toBe(0);
  const held=await withTenant(erContact,tx=>tx.execute<{roles:string[];er:boolean}>(sql`select array(select app.reward_current_group_roles()) as roles,app.reward_actor_holds_role('er_contact') as er`));
  expect(held[0]).toEqual({roles:[],er:true});
  // The case table itself is reached only through the definer functions: no grant to the application role.
  const denied=await withTenant(erContact,tx=>tx.execute(sql`select count(*) from reward_er_case`)).then(()=>'read',(e:unknown)=>String((e as {cause?:{message?:string}}).cause?.message??(e as Error).message));
  expect(denied).toMatch(/permission denied/);
 },CASE_TIMEOUT);

 it('asks the library viewer through its own helper, executable by every role the rule reaches and never by PUBLIC',async()=>{
  const helper='app.reward_config_change_library_reader()';
  const depends=async(fn:string)=>(await owner.client<{n:number}[]>`select count(*)::int as n from pg_policy p join pg_depend d on d.classid='pg_policy'::regclass and d.objid=p.oid
   and d.refclassid='pg_proc'::regclass and d.refobjid=to_regprocedure(${fn}) where p.polname='reward_config_change_read' and p.polrelid='public.reward_config_change'::regclass`)[0].n;
  expect(await depends(helper)).toBe(1);
  expect(await depends('app.reward_config_library_viewer()')).toBe(0);
  const [acl]=await owner.client<{definer:boolean;publicExecute:boolean;app:boolean;upload:boolean}[]>`select p.prosecdef as definer,
   exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') as "publicExecute",
   has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app,has_function_privilege('ai_hr_reward_upload_reader',p.oid,'EXECUTE') as upload
   from pg_proc p where p.oid=to_regprocedure(${helper})`;
  expect(acl).toEqual({definer:true,publicExecute:false,app:true,upload:false});
  // Every role subject to row security that reaches the read rule (same derivation as test/policy-helper-function-grants).
  const needs=await owner.client<{role:string;execute:boolean}[]>`select r.rolname::text as role,has_function_privilege(r.oid,to_regprocedure(${helper}),'EXECUTE') as execute
   from pg_policy p join pg_class c on c.oid=p.polrelid cross join pg_roles r
   where p.polname='reward_config_change_read' and c.oid='public.reward_config_change'::regclass
    and not r.rolsuper and not r.rolbypassrls and r.rolname not like 'pg\\_%' and (not pg_has_role(r.oid,c.relowner,'USAGE') or c.relforcerowsecurity)
    and (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE') or has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE'))
    and (0=any(p.polroles) or exists(select 1 from unnest(p.polroles) x where pg_has_role(r.oid,x,'MEMBER'))) order by 1`;
  expect(needs.map(n=>n.role)).toContain('ai_hr_app');
  expect(needs.filter(n=>!n.execute)).toEqual([]);
  // The helper answers exactly the library-viewer predicate, for a library viewer and for a principal who is not one.
  for(const ctx of [fixture.personas.group,fixture.personas.single,erContact,ctro]){
   const [answer]=await withTenant(ctx,tx=>tx.execute<{helper:boolean;viewer:boolean}>(sql`select app.reward_config_change_library_reader() as helper,coalesce(app.reward_config_library_viewer(),false) as viewer`));
   expect(answer.helper).toBe(answer.viewer);
  }
  const [groupAnswer]=await withTenant(fixture.personas.group,tx=>tx.execute<{helper:boolean}>(sql`select app.reward_config_change_library_reader() as helper`));
  expect(groupAnswer.helper).toBe(true);
  const [erAnswer]=await withTenant(erContact,tx=>tx.execute<{helper:boolean}>(sql`select app.reward_config_change_library_reader() as helper`));
  expect(erAnswer.helper).toBe(false);
 });
});
