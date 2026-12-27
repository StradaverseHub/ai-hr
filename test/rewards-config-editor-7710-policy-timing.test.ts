/** Migration 7710 (board 9f987772) access-rule timing at group scale (ADR 0181 rule 2, FUTURE-BUILD-CONTRACT).
 *
 * 7710 adds five policies, all `TO ai_hr_owner` and each a once-per-statement answer (`= (SELECT app.<answer>())` or
 * `= ANY((SELECT app.<answer>()))`): reward_setup_cycle read/insert, reward_company_year_review insert,
 * reward_governance and reward_governance_history read. They are evaluated only inside owner-owned definers. This case
 * builds the 71-company / 1,000-employment scale fixture and, as the application role under row security with JIT off,
 * EXPLAIN ANALYZEs (1) the application's own reads of the four tables, whose rule text 7710 does not change, and (2) the
 * owner readers the new policies serve (the creator's Review Set-up projection), for the group and a company-scoped
 * administrator. The restricted-owner evaluation of the new policies is exercised in
 * test/rewards-config-editor-review-creation-db.test.ts. Fictional data only. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {measureAgainWhenSlow} from './helpers/timing-retake';

/** First ceilings (rule 15): generous until the CI runner's values are recorded from POLICY_TIMING_7710 lines. */
const LIMITS={executionMs:250,planningMs:150};
const CASE_TIMEOUT=240_000;
let b:Base,fixture:ScaleFixture;
beforeAll(async()=>{await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');fixture=await buildScaleFixture(b,{employments:1000,events:2000});},300_000);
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

describe('7710 owner-only creation policies at group scale (71 companies, 1,000 employments)',()=>{
 it('leaves the application reads of the four tables bounded and times the creator readers they serve',async()=>{
  expect(fixture.companyIds).toHaveLength(71);
  const statements=[
   ['reward_setup_cycle','select count(*) from reward_setup_cycle'],
   ['reward_company_year_review','select count(*) from reward_company_year_review'],
   ['reward_governance','select count(*) from reward_governance'],
   ['reward_governance_history','select count(*) from reward_governance_history'],
   ['creator units','select cardinality(app.reward_config_creator_unit_ids())'],
   ['creator set-up rows','select count(*) from app.reward_config_creator_setup_rows()'],
  ] as const;
  for(const [persona,ctx] of [['group',fixture.personas.group],['single company',fixture.personas.single]] as const){
   for(const [label,statement] of statements){
    await measureAgainWhenSlow(`${persona} | ${label}`,async within=>{
     const explained=await explain(ctx,statement);
     expect(explained.profile,`${persona} | ${label}`).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on',jit:'off'});
     const loops=Math.max(0,...nodes(explained.plan).map(n=>n['Actual Loops']??0));
     console.log('POLICY_TIMING_7710 '+JSON.stringify({persona,label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,maxLoops:loops}));
     expect(loops,`${persona} | ${label}: no node loops per company`).toBeLessThanOrEqual(1);
     within(`${persona} | ${label}: execution ms`,explained.executionMs,LIMITS.executionMs);
     within(`${persona} | ${label}: planning ms`,explained.planningMs,LIMITS.planningMs);
    });
   }
  }
  // The new rule text is owner-only: no application or purpose role is a target of any 7710 policy.
  const roles=await owner.db.execute<{roles:string[]}>(sql`select array(select rolname::text from pg_roles where oid=any(polroles)) as roles from pg_policy where polname like 'reward\\_config\\_creat%'`);
  // 8430 (6ea6a6fc) adds the seventh, reward_config_creation_year_repoint (UPDATE, also owner-only).
  expect(roles.length).toBe(7);expect(roles.every(r=>r.roles.length===1&&r.roles[0]==='ai_hr_owner')).toBe(true);
 },CASE_TIMEOUT);
});
