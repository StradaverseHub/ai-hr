/** Migrations 8050, 8070 and 8080 (board 44c00a5d) access-rule timing at group scale (ADR 0181 rule 2, FUTURE-BUILD-CONTRACT).
 *
 * 8050 creates app.reward_full_config_admin(), which 8070's reward_page_grant policy calls once per statement.
 * 8070 redefines functions the Rewards row-security policies call (app.reward_config_editor, app.reward_actor_page_level,
 * app.reward_history_upload_authorized, app.reward_role_permission_immediate and the grid catalogue) by ORing in the
 * once-per-statement app.reward_full_config_admin(), and adds one permissive policy on reward_page_grant in the
 * once-per-statement form `(SELECT app.reward_full_config_admin())`. 8080 adds the owner-only reward_config_item_state
 * policy (`TO ai_hr_owner`, evaluated only inside owner definers) and, for data operations without a review seat, once-per-
 * statement delegated-review policies on reward_unit, reward_entry, the governance and Senior tables, restating 3701's
 * withholding rule and 5520's Senior level rules with one more `OR unit_id = (SELECT …)` term.
 * This case builds the 71-company / 1,000-employment scale fixture with one salary and one bonus library, one PAT
 * version and one page grant per company, and, as the application role under row security with JIT off, EXPLAIN
 * ANALYZEs the application's own reads of every table whose rules call a redefined function, for the group
 * administrator (the full set-up authority), a whole-group CTRO (the same authority by grant) and a company-scoped
 * administrator (bounded). Each read stays within the recorded execution and planning ceilings; node loops are printed (the
 policy texts of these tables are unchanged, so their plan shapes are the existing ones). The measurements are printed as
 * POLICY_TIMING_8070 lines. Fictional data only. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import {closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {measureAgainWhenSlow} from './helpers/timing-retake';

/** Ceilings (rule 15, about 3x the worst CI value). Run 46845505122: worst execution 502 ms (single-company
 * administrator, reward_library: 72 libraries, each row through the existing 5580/5520 per-row library policies),
 * worst planning under 1 ms; every other read under 200 ms. */
const LIMITS={executionMs:1500,planningMs:200};
const CASE_TIMEOUT=300_000;
let b:Base,fixture:ScaleFixture,ctro:SessionContext;
beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const group=fixture.personas.group;
 const [p]=await owner.db.execute<{id:string}>(sql`select person_id::text as id from employment where tenant_id=${b.tenantId}::uuid and id=${fixture.activeEmploymentIds[0]}::uuid`);
 const ctroUser=await createAppUser(b.tenantId,p.id,'employee');
 ctro={...group,userId:ctroUser,personId:p.id,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext;
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  await tx.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${b.tenantId}::uuid,${ctroUser}::uuid,'ctro',true,1)`);
  await tx.execute(sql`insert into reward_library(tenant_id,kind,name,year,created_by) select ${b.tenantId}::uuid,k,'Fictional '||k||' '||c,2026,${group.userId!}::uuid
   from unnest(array['salary','bonus']) k cross join generate_series(1,36) c`);
  await tx.execute(sql`insert into reward_pat_version(tenant_id,company_id,year,revision,inputs,state,created_by,created_by_person_id,reason)
   select ${b.tenantId}::uuid,c,2026,1,'{}'::jsonb,'pending',${group.userId!}::uuid,${p.id}::uuid,'Fictional PAT for the timing fixture' from unnest(${`{${fixture.companyIds.join(',')}}`}::uuid[]) c`);
  await tx.execute(sql`insert into reward_page_grant(tenant_id,user_id,company_id,capability,valid_from,created_by,reason)
   select ${b.tenantId}::uuid,${ctroUser}::uuid,c,'rules.view','2026-01-01',${group.userId!}::uuid,'Fictional page grant for the timing fixture' from unnest(${`{${fixture.companyIds.join(',')}}`}::uuid[]) c`);
 });
 await owner.db.execute(sql`analyze public.reward_library, public.reward_pat_version, public.reward_page_grant, public.reward_group_role_grant`);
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

describe('8070/8080 full set-up rights at group scale (71 companies, 1,000 employments)',()=>{
 it('keeps the application reads of every table whose rules call a redefined function bounded',async()=>{
  expect(fixture.companyIds).toHaveLength(71);
  const statements=[
   ['reward_library','select count(*) from reward_library'],
   ['reward_library_version','select count(*) from reward_library_version'],
   ['reward_pat_version','select count(*) from reward_pat_version'],
   ['reward_page_grant','select count(*) from reward_page_grant'],
   ['reward_person_history','select count(*) from reward_person_history'],
   ['reward_role_permission_version','select count(*) from reward_role_permission_version'],
   ['reward_config_change','select count(*) from reward_config_change'],
   ['reward_governance','select count(*) from reward_governance'],
   // 8080 section 8: the delegated-review policies (and the restated withholding and Senior level rules).
   ['reward_unit','select count(*) from reward_unit'],
   ['reward_entry','select count(*) from reward_entry'],
   ['reward_senior_award','select count(*) from reward_senior_award'],
   ['reward_governance_public','select count(*) from reward_governance_public'],
  ] as const;
  for(const [persona,ctx] of [['group',fixture.personas.group],['whole-group CTRO',ctro],['single company',fixture.personas.single]] as const){
   for(const [label,statement] of statements){
    await measureAgainWhenSlow(`${persona} | ${label}`,async within=>{
     const explained=await explain(ctx,statement);
     expect(explained.profile,`${persona} | ${label}`).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on',jit:'off'});
     const loops=Math.max(0,...nodes(explained.plan).map(n=>n['Actual Loops']??0));
     console.log('POLICY_TIMING_8070 '+JSON.stringify({persona,label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,maxLoops:loops}));
     within(`${persona} | ${label}: execution ms`,explained.executionMs,LIMITS.executionMs);
     within(`${persona} | ${label}: planning ms`,explained.planningMs,LIMITS.planningMs);
    });
   }
  }
  // The visible populations: the full set-up authority reads every company's rows, the company administrator its own.
  const count=async(ctx:SessionContext,table:string)=>Number((await withTenant(ctx,tx=>tx.execute<{n:number}>(sql.raw(`select count(*)::int as n from ${table}`))))[0].n);
  expect(await count(ctro,'reward_pat_version')).toBe(71);expect(await count(ctro,'reward_page_grant')).toBe(71);expect(await count(ctro,'reward_library')).toBe(72);
  expect(await count(fixture.personas.single,'reward_page_grant')).toBeLessThanOrEqual(1);
  // The new rule texts: the reward_page_grant policy is once per statement; the 8080 table policy is owner-only.
  const policies=await owner.db.execute<{name:string;roles:string[];qual:string}>(sql`select polname as name,array(select rolname::text from pg_roles where oid=any(polroles)) as roles,
   pg_get_expr(polqual,polrelid) as qual from pg_policy where polname in('reward_page_grant_full_config','reward_config_item_state_owner') order by polname`);
  expect(policies.map(p=>[p.name,p.roles])).toEqual([['reward_config_item_state_owner',['ai_hr_owner']],['reward_page_grant_full_config',['ai_hr_app']]]);
  expect(policies[1].qual).toMatch(/\(\s*SELECT app\.reward_full_config_admin\(\)/i);
 },CASE_TIMEOUT);
});
