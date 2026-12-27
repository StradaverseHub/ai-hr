/** Migration 8120 (board df0567ea) access-rule timing at group scale (ADR 0181 rule 2, FUTURE-BUILD-CONTRACT).
 *
 * 8120 adds one owner-only policy on reward_setup_grant (`TO ai_hr_owner`, UPDATE of an old company-scoped grant to
 * inactive, used only inside app.reward_setup_grant_retire; never evaluated for the application role) and redefines
 * app.reward_current_group_roles(), which the Rewards row-security rules reach through app.reward_full_config_admin(),
 * app.reward_setup_allowed(), app.reward_config_editor() and app.reward_actor_holds_role(): the grant now also has to be
 * within its dates on the HR date (one more pair of comparisons on the actor's own rows, keyed by tenant, user and role).
 * This case builds the 71-company / 1,000-employment scale fixture with libraries, PAT versions, page grants and old
 * company-scoped setup grants for every company, and, as the application role under row security with JIT off, EXPLAIN
 * ANALYZEs the application's reads of the tables whose rules reach the redefined function, for the group administrator, a
 * whole-group CTRO with a dated grant, a Rewards-only HR Admin (8120's new role) and a company-scoped administrator. Each
 * read stays within the recorded ceilings. The measurements are printed as POLICY_TIMING_8120 lines. Fictional data only. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import {closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {measureAgainWhenSlow} from './helpers/timing-retake';

/** Ceilings (rule 15, about 3x the worst CI value), the same as the 8070 timing case whose reads these are: the worst
 * read there is 502 ms (single-company administrator, reward_library through the existing per-row library policies). */
const LIMITS={executionMs:1500,planningMs:200};
const CASE_TIMEOUT=300_000;
let b:Base,fixture:ScaleFixture,ctro:SessionContext,hrAdmin:SessionContext;
beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const group=fixture.personas.group;
 const people=await owner.db.execute<{id:string}>(sql`select person_id::text as id from employment where tenant_id=${b.tenantId}::uuid
  and id=any(${`{${fixture.activeEmploymentIds.slice(0,2).join(',')}}`}::uuid[]) order by id`);
 const [ctroUser,hrUser]=[await createAppUser(b.tenantId,people[0].id,'employee'),await createAppUser(b.tenantId,people[1].id,'employee')];
 const employee=(userId:string,personId:string)=>({...group,userId,personId,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext);
 ctro=employee(ctroUser,people[0].id);hrAdmin=employee(hrUser,people[1].id);
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  await tx.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision,valid_from,valid_to,reason,created_by) values
   (${b.tenantId}::uuid,${ctroUser}::uuid,'ctro',true,1,'2026-01-01',null,'Fictional dated CTRO for the 8120 timing fixture',${group.userId!}::uuid),
   (${b.tenantId}::uuid,${hrUser}::uuid,'hr_admin',true,1,'2026-01-01','2099-12-31','Fictional Rewards-only HR Admin for the 8120 timing fixture',${group.userId!}::uuid)`);
  await tx.execute(sql`insert into reward_library(tenant_id,kind,name,year,created_by) select ${b.tenantId}::uuid,k,'Fictional '||k||' '||c,2026,${group.userId!}::uuid
   from unnest(array['salary','bonus']) k cross join generate_series(1,36) c`);
  await tx.execute(sql`insert into reward_pat_version(tenant_id,company_id,year,revision,inputs,state,created_by,created_by_person_id,reason)
   select ${b.tenantId}::uuid,c,2026,1,'{}'::jsonb,'pending',${group.userId!}::uuid,${people[0].id}::uuid,'Fictional PAT for the 8120 timing fixture' from unnest(${`{${fixture.companyIds.join(',')}}`}::uuid[]) c`);
  await tx.execute(sql`insert into reward_page_grant(tenant_id,user_id,company_id,capability,valid_from,created_by,reason)
   select ${b.tenantId}::uuid,${ctroUser}::uuid,c,'rules.view','2026-01-01',${group.userId!}::uuid,'Fictional page grant for the 8120 timing fixture' from unnest(${`{${fixture.companyIds.join(',')}}`}::uuid[]) c`);
  await tx.execute(sql`insert into reward_setup_grant(tenant_id,user_id,company_id,role,valid_from,created_by,reason)
   select ${b.tenantId}::uuid,${hrUser}::uuid,c,'gr','2026-01-01',${group.userId!}::uuid,'Fictional old company set-up grant for the 8120 timing fixture' from unnest(${`{${fixture.companyIds.join(',')}}`}::uuid[]) c`);
 });
 await owner.db.execute(sql`analyze public.reward_library, public.reward_pat_version, public.reward_page_grant, public.reward_group_role_grant, public.reward_setup_grant`);
},600_000);
afterAll(closeAll);

type Plan={'Node Type':string;'Relation Name'?:string;'Actual Loops'?:number;Plans?:Plan[]};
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

describe('8120 one grant store at group scale (71 companies, 1,000 employments)',()=>{
 it('keeps the application reads of the tables whose rules reach the dated whole-group roles bounded',async()=>{
  expect(fixture.companyIds).toHaveLength(71);
  const statements=[
   ['reward_setup_grant','select count(*) from reward_setup_grant'],
   ['reward_library','select count(*) from reward_library'],
   ['reward_library_version','select count(*) from reward_library_version'],
   ['reward_pat_version','select count(*) from reward_pat_version'],
   ['reward_page_grant','select count(*) from reward_page_grant'],
   ['reward_config_change','select count(*) from reward_config_change'],
   ['reward_unit','select count(*) from reward_unit'],
   ['reward_governance','select count(*) from reward_governance'],
  ] as const;
  for(const [persona,ctx] of [['group',fixture.personas.group],['dated whole-group CTRO',ctro],['Rewards-only HR Admin',hrAdmin],['single company',fixture.personas.single]] as const){
   for(const [label,statement] of statements){
    await measureAgainWhenSlow(`${persona} | ${label}`,async within=>{
     const explained=await explain(ctx,statement);
     expect(explained.profile,`${persona} | ${label}`).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on',jit:'off'});
     const loops=Math.max(0,...nodes(explained.plan).map(n=>n['Actual Loops']??0));
     console.log('POLICY_TIMING_8120 '+JSON.stringify({persona,label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,maxLoops:loops}));
     within(`${persona} | ${label}: execution ms`,explained.executionMs,LIMITS.executionMs);
     within(`${persona} | ${label}: planning ms`,explained.planningMs,LIMITS.planningMs);
    });
   }
  }
  // The visible populations: both dated whole-group grants hold full set-up rights over every company.
  const count=async(ctx:SessionContext,table:string)=>Number((await withTenant(ctx,tx=>tx.execute<{n:number}>(sql.raw(`select count(*)::int as n from ${table}`))))[0].n);
  for(const ctx of [ctro,hrAdmin])expect(await count(ctx,'reward_pat_version')).toBe(71);
  expect(await count(fixture.personas.single,'reward_page_grant')).toBeLessThanOrEqual(1);
  // The new rule text is owner-only: the application role never evaluates it.
  const policies=await owner.db.execute<{name:string;roles:string[];cmd:string}>(sql`select polname as name,array(select rolname::text from pg_roles where oid=any(polroles)) as roles,
   polcmd::text as cmd from pg_policy where polname='reward_setup_grant_retire_owner'`);
  expect(policies.map(p=>[p.name,p.roles,p.cmd])).toEqual([['reward_setup_grant_retire_owner',['ai_hr_owner'],'w']]);
 },CASE_TIMEOUT);
});
