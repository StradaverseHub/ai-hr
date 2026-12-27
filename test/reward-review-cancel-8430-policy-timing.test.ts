/** Migration 8430 (board 6ea6a6fc) access-rule timing at group scale (ADR 0181 rule 2, FUTURE-BUILD-CONTRACT).
 *
 * 8430 adds one policy, reward_config_creation_year_repoint: UPDATE on reward_company_year_review, `TO ai_hr_owner`, a
 * once-per-statement answer (`company_id = (SELECT app.reward_config_creation_company())`, 7710's INSERT form). It is
 * evaluated only inside the owner's review creator, when a new review takes over the company-year row of a cancelled
 * one. This case builds the 71-company / 1,000-employment scale fixture and, as the application role under row security
 * with JIT off, EXPLAIN ANALYZEs (1) the application's own read of reward_company_year_review, whose rule text 8430 does
 * not change, and (2) the new set-based reads 8430 adds over every company in scope (Approvals > Archived reviews with
 * the data check, and the plan removal preview), for the group and a company-scoped administrator. The restricted-owner
 * evaluation of the new policy is exercised in test/rewards-review-cancel-restore-db.test.ts (a review created after
 * the cancelled one). Fictional data only. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {measureAgainWhenSlow} from './helpers/timing-retake';

/** First ceilings (rule 15): generous until the CI runner's values are recorded from POLICY_TIMING_8430 lines. */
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

describe('8430 owner-only company-year takeover policy and the cancel / restore reads at group scale (71 companies, 1,000 employments)',()=>{
 it('leaves the application read of the company-year table bounded and times the new set-based reads',async()=>{
  expect(fixture.companyIds).toHaveLength(71);
  const companies=`array[${fixture.companyIds.map(id=>`'${id}'::uuid`).join(',')}]::uuid[]`;
  const statements=[
   ['reward_company_year_review','select count(*) from reward_company_year_review'],
   ['archived reviews and data check',`select app.reward_review_archive(${companies})`],
   ['plan removal preview',`select app.reward_config_item_reviews('plan','${randomUUID()}'::uuid)`],
  ] as const;
  for(const [persona,ctx] of [['group',fixture.personas.group],['single company',fixture.personas.single]] as const){
   for(const [label,statement] of statements){
    await measureAgainWhenSlow(`${persona} | ${label}`,async within=>{
     const explained=await explain(ctx,statement);
     expect(explained.profile,`${persona} | ${label}`).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on',jit:'off'});
     const loops=Math.max(0,...nodes(explained.plan).map(n=>n['Actual Loops']??0));
     console.log('POLICY_TIMING_8430 '+JSON.stringify({persona,label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,maxLoops:loops}));
     expect(loops,`${persona} | ${label}: no node loops per company`).toBeLessThanOrEqual(1);
     within(`${persona} | ${label}: execution ms`,explained.executionMs,LIMITS.executionMs);
     within(`${persona} | ${label}: planning ms`,explained.planningMs,LIMITS.planningMs);
    });
   }
  }
  // The new rule text is owner-only and UPDATE-only, bounded by the creation lease's company like 7710's INSERT rule.
  const [policy]=await owner.db.execute<{roles:string[];cmd:string;qual:string;check:string}>(sql`select array(select rolname::text from pg_roles where oid=any(polroles)) as roles,polcmd::text as cmd,
   pg_get_expr(polqual,polrelid) as qual,pg_get_expr(polwithcheck,polrelid) as check from pg_policy where polname='reward_config_creation_year_repoint'`);
  expect(policy).toMatchObject({roles:['ai_hr_owner'],cmd:'w'});
  expect(policy.qual).toContain('reward_config_creation_company()');expect(policy.check).toContain('reward_config_creation_company()');
 },CASE_TIMEOUT);
});
