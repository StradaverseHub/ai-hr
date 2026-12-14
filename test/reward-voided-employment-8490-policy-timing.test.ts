/** Migration 8490 access-rule timing at group scale (ADR 0181 rule 2, FUTURE-BUILD-CONTRACT; ratchet
 * test/read-cost-ratchets.test.ts, policy-rewrite-evidence.json).
 *
 * 8490 rewrites one policy, reward_setup_employment_source (SELECT on employment, TO ai_hr_reward_setup_reader; 2205):
 *   OLD: tenant_id = app.current_tenant_id() AND app.reward_source_employment_scope(id, company_id)
 *   NEW: tenant_id = app.current_tenant_id() AND voided_at IS NULL AND app.reward_source_employment_scope(id, company_id)
 * It is evaluated only inside that role's two definers (the uploaded-awards roster and the bound review creator). This
 * case builds the 71-company / 1,000-employment scale fixture, voids 100 employments the way an import revert does, gives
 * the group administrator a whole-group Group Rewards set-up grant, and, as ai_hr_reward_setup_reader under row
 * security with JIT off, EXPLAIN ANALYZEs the employment read and the employment / person / compensation join under the
 * old and the new rule text. Both are held to absolute ceilings with one employment scan; the new text may not cost more
 * than the old one, and it hides exactly the voided rows (independent owner counts). Every measurement is printed as a
 * POLICY_TIMING_8490 line. Fictional data only. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {compareRules,voidEmployments} from './helpers/voided-policy-timing';

/** First ceilings (rule 15): generous until the CI runner's values are recorded from POLICY_TIMING_8490 lines. The old
 * text already calls the scope function once per row; 8490 adds a plain column filter in front of it. */
const LIMITS={executionMs:4000,planningMs:300,buffers:100000};
/** The join also passes 2205's unchanged person and compensation rules, which re-check employment once per joined row
 * (first CI run 47978265639: old 1,074 ms / 138,088 buffers / 724 loops, new 963 ms / 124,947 / 656). */
const JOIN_LIMITS={executionMs:5000,planningMs:300,buffers:400000};
const CASE_TIMEOUT=300_000;
const POLICY='reward_setup_employment_source',ROLE='ai_hr_reward_setup_reader';
const OLD_RULE='tenant_id=app.current_tenant_id() AND app.reward_source_employment_scope(id,company_id)';
const NEW_RULE='tenant_id=app.current_tenant_id() AND voided_at IS NULL AND app.reward_source_employment_scope(id,company_id)';
let b:Base,fixture:ScaleFixture;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 await voidEmployments(b,fixture.activeEmploymentIds.slice(0,100));
 await owner.client`insert into reward_setup_grant(tenant_id,user_id,company_id,role,valid_from,created_by,reason)
  values(${b.tenantId}::uuid,${fixture.personas.group.userId!}::uuid,null,'gr','2000-01-01',${b.adminUserId}::uuid,'Fictional whole-group set-up grant for the 8490 timing fixture')`;
 await owner.client.unsafe('analyze public.employment, public.person, public.compensation, public.reward_setup_grant');
},300_000);
afterAll(closeAll);

describe('8490 reward_setup_employment_source old vs new rule text at group scale (71 companies, 1,000 employments, 100 voided)',()=>{
 it('the installed rule is the new text',async()=>{
  const [row]=await owner.client<{qual:string}[]>`select qual from pg_policies where schemaname='public' and tablename='employment' and policyname=${POLICY}`;
  expect(row.qual).toContain('voided_at IS NULL');expect(row.qual).toContain('reward_source_employment_scope(id, company_id)');
 });

 it('the employment read and the employment / person / compensation join stay bounded and hide exactly the voided rows',async()=>{
  expect(fixture.companyIds).toHaveLength(71);
  const counts=async(join:string)=>{
   const count=async(extra:string)=>((await owner.client.unsafe(`select count(distinct e.id)::int as n from employment e ${join} where e.tenant_id=$1::uuid${extra}`,[b.tenantId])) as unknown as {n:number}[])[0].n;
   return {expectedOld:await count(''),expectedNew:await count(' and e.voided_at is null')};
  };
  const cases=[
   ['employment','select count(*)::text as count from employment e','',LIMITS,false],
   ['employment / person / compensation','select count(distinct e.id)::text as count from employment e join person p on p.id=e.person_id join compensation c on c.employment_id=e.id',
    'join person p on p.id=e.person_id join compensation c on c.employment_id=e.id',JOIN_LIMITS,true],
  ] as const;
  for(const [label,statement,join,limits,joinedRulesRecheck] of cases){
   await compareRules({tag:'8490',label,policy:POLICY,role:ROLE,ctx:fixture.personas.group,statement,oldRule:OLD_RULE,newRule:NEW_RULE,
    ...await counts(join),limits,joinedRulesRecheck});
  }
 },CASE_TIMEOUT);
});
