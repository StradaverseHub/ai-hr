/** Migration 9010 (board 6b85f06a) access-rule timing at group scale (ADR 0181 rule 2, FUTURE-BUILD-CONTRACT).
 *
 * 9010 redefines the Rewards predicates the row-security rules reach (app.reward_admin, app.reward_full_config_admin,
 * app.reward_config_editor, app.reward_config_editor_anywhere, app.reward_config_editor_companies,
 * app.reward_actor_holds_role, app.reward_er_case_allowed): the Security Center branches (app.is_group_admin,
 * app.is_admin, app.has_role_for) are removed and HR Admin (Rewards) is read from the Rewards grants (a whole-group
 * reward_group_role_grant or a company-scoped reward_scope_grant, through app.reward_hr_admin_company_ids()). This case
 * builds the 71-company / 1,000-employment scale fixture with libraries, PAT versions, page grants and old company-scoped
 * set-up grants for every company and, as the application role under row security with JIT off, EXPLAIN ANALYZEs the
 * application's reads of the tables whose rules reach the redefined functions, for the Security Center group
 * administrator (no Rewards access since 9010), a whole-group HR Admin (Rewards), an HR Admin (Rewards) for 36 companies,
 * a whole-group Group Rewards holder and a company-scoped Security Center administrator. Each read stays within the
 * recorded ceilings (the 8120 ceilings, unchanged). The measurements are printed as POLICY_TIMING_9010 lines. Fictional
 * data only. The two 2250 stage rules 9010 re-creates (reward_entry_group_stage_update,
 * reward_decision_group_stage_insert) add only a role filter over the actor's own group roles; the entry and decision
 * reads and a no-row entry update are timed with the rest. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import {closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {measureAgainWhenSlow} from './helpers/timing-retake';

const LIMITS={executionMs:1500,planningMs:200};
const CASE_TIMEOUT=300_000;
let b:Base,fixture:ScaleFixture,hrWhole:SessionContext,hrCompanies:SessionContext,gr:SessionContext,scoped:string[];
beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const group=fixture.personas.group;
 const people=await owner.db.execute<{id:string}>(sql`select person_id::text as id from employment where tenant_id=${b.tenantId}::uuid
  and id=any(${`{${fixture.activeEmploymentIds.slice(0,3).join(',')}}`}::uuid[]) order by id`);
 const users=[await createAppUser(b.tenantId,people[0].id,'employee'),await createAppUser(b.tenantId,people[1].id,'employee'),await createAppUser(b.tenantId,people[2].id,'employee')];
 const employee=(i:number)=>({...group,userId:users[i],personId:people[i].id,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext);
 hrWhole=employee(0);hrCompanies=employee(1);gr=employee(2);
 scoped=fixture.companyIds.filter((_,i)=>i%2===0).slice(0,36);
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  await tx.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision,valid_from,valid_to,reason,created_by) values
   (${b.tenantId}::uuid,${users[0]}::uuid,'hr_admin',true,1,'2026-01-01',null,'Fictional whole-group HR Admin (Rewards) for the 9010 timing fixture',${group.userId!}::uuid),
   (${b.tenantId}::uuid,${users[2]}::uuid,'gr',true,1,'2026-01-01',null,'Fictional Group Rewards for the 9010 timing fixture',${group.userId!}::uuid)`);
  await tx.execute(sql`insert into reward_scope_grant(tenant_id,cycle_id,user_id,role,whole_group,company_ids,valid_from,status,reason,updated_by)
   values(${b.tenantId}::uuid,null,${users[1]}::uuid,'hr_admin',false,${`{${scoped.join(',')}}`}::uuid[],'2026-01-01','active','Fictional HR Admin (Rewards) for 36 companies (9010 timing)',${group.userId!}::uuid)`);
  await tx.execute(sql`insert into reward_library(tenant_id,kind,name,year,created_by) select ${b.tenantId}::uuid,k,'Fictional '||k||' '||c,2026,${group.userId!}::uuid
   from unnest(array['salary','bonus']) k cross join generate_series(1,36) c`);
  await tx.execute(sql`insert into reward_pat_version(tenant_id,company_id,year,revision,inputs,state,created_by,created_by_person_id,reason)
   select ${b.tenantId}::uuid,c,2026,1,'{}'::jsonb,'pending',${group.userId!}::uuid,${people[0].id}::uuid,'Fictional PAT for the 9010 timing fixture' from unnest(${`{${fixture.companyIds.join(',')}}`}::uuid[]) c`);
  await tx.execute(sql`insert into reward_page_grant(tenant_id,user_id,company_id,capability,valid_from,created_by,reason)
   select ${b.tenantId}::uuid,${users[1]}::uuid,c,'rules.view','2026-01-01',${group.userId!}::uuid,'Fictional page grant for the 9010 timing fixture' from unnest(${`{${fixture.companyIds.join(',')}}`}::uuid[]) c`);
  await tx.execute(sql`insert into reward_setup_grant(tenant_id,user_id,company_id,role,valid_from,created_by,reason)
   select ${b.tenantId}::uuid,${users[0]}::uuid,c,'gr','2026-01-01',${group.userId!}::uuid,'Fictional old company set-up grant for the 9010 timing fixture' from unnest(${`{${fixture.companyIds.join(',')}}`}::uuid[]) c`);
 });
 await owner.db.execute(sql`analyze public.reward_library, public.reward_pat_version, public.reward_page_grant, public.reward_group_role_grant, public.reward_setup_grant, public.reward_scope_grant`);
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

describe('9010 Rewards access has one owner, at group scale (71 companies, 1,000 employments)',()=>{
 it('keeps the application reads of the tables whose rules reach the Rewards predicates bounded',async()=>{
  expect(fixture.companyIds).toHaveLength(71);expect(scoped).toHaveLength(36);
  const statements=[
   ['reward_setup_grant','select count(*) from reward_setup_grant'],
   ['reward_library','select count(*) from reward_library'],
   ['reward_library_version','select count(*) from reward_library_version'],
   ['reward_pat_version','select count(*) from reward_pat_version'],
   ['reward_page_grant','select count(*) from reward_page_grant'],
   ['reward_config_change','select count(*) from reward_config_change'],
   ['reward_unit','select count(*) from reward_unit'],
   ['reward_governance','select count(*) from reward_governance'],
   ['reward_entry','select count(*) from reward_entry'],
   ['reward_decision','select count(*) from reward_decision'],
   // The re-created stage rules: an entry update and a decision insert reach app.reward_current_group_roles() (one
   // actor's own grants), now filtered to GR, CTRO and EC; neither statement writes a row.
   ['reward_entry stage update','update reward_entry set updated_at=updated_at where id=\'00000000-0000-0000-0000-000000000000\'::uuid'],
  ] as const;
  for(const [persona,ctx] of [['Security Center group administrator',fixture.personas.group],['whole-group HR Admin (Rewards)',hrWhole],['HR Admin (Rewards) for 36 companies',hrCompanies],
   ['whole-group Group Rewards',gr],['Security Center single-company administrator',fixture.personas.single]] as const){
   for(const [label,statement] of statements){
    await measureAgainWhenSlow(`${persona} | ${label}`,async within=>{
     const explained=await explain(ctx,statement);
     expect(explained.profile,`${persona} | ${label}`).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on',jit:'off'});
     const loops=Math.max(0,...nodes(explained.plan).map(n=>n['Actual Loops']??0));
     console.log('POLICY_TIMING_9010 '+JSON.stringify({persona,label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,maxLoops:loops}));
     within(`${persona} | ${label}: execution ms`,explained.executionMs,LIMITS.executionMs);
     within(`${persona} | ${label}: planning ms`,explained.planningMs,LIMITS.planningMs);
    });
   }
  }
  // The visible populations: whole-group Rewards grants reach every company's PAT; the company-scoped HR Admin (Rewards)
  // at most its 36; a Security Center company administrator none (9010).
  const count=async(ctx:SessionContext,table:string)=>Number((await withTenant(ctx,tx=>tx.execute<{n:number}>(sql.raw(`select count(*)::int as n from ${table}`))))[0].n);
  for(const ctx of [hrWhole,gr])expect(await count(ctx,'reward_pat_version')).toBe(71);
  const companyCount=await count(hrCompanies,'reward_pat_version');
  expect(companyCount).toBeGreaterThan(0);expect(companyCount).toBeLessThanOrEqual(36);
  expect(await count(fixture.personas.single,'reward_pat_version')).toBe(0);
 },CASE_TIMEOUT);
});
