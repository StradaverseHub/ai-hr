/** Migration 8510 access-rule timing at group scale (ADR 0181 rule 2, FUTURE-BUILD-CONTRACT; ratchet
 * test/read-cost-ratchets.test.ts, policy-rewrite-evidence.json).
 *
 * 8510 rewrites one policy, reward_upload_notice_employment (SELECT on employment, TO ai_hr_reward_upload_reader; 2208):
 *   OLD: tenant_id = app.current_tenant_id()
 *   NEW: tenant_id = app.current_tenant_id() AND voided_at IS NULL
 * It is evaluated only inside that role's definers (the uploaded-awards notices and source checks). Its 42 function-body
 * edits read through the owner, whose rules 8510 does not change. This case builds the 71-company / 1,000-employment
 * scale fixture, voids 100 employments the way an import revert does, and, as ai_hr_reward_upload_reader under row
 * security with JIT off, EXPLAIN ANALYZEs the employment read and the employment / compensation join (the role reads
 * compensation through its own tenant rule) under the old and the new rule text. Both are held to absolute ceilings with
 * one employment scan; the new text may not cost more than the old one, and it hides exactly the voided rows
 * (independent owner counts). Every measurement is printed as a POLICY_TIMING_8510 line. Fictional data only. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {compareRules,voidEmployments} from './helpers/voided-policy-timing';

/** First ceilings (rule 15): generous until the CI runner's values are recorded from POLICY_TIMING_8510 lines. Neither
 * text calls a function per row. */
const LIMITS={executionMs:500,planningMs:300,buffers:20000};
const CASE_TIMEOUT=300_000;
const POLICY='reward_upload_notice_employment',ROLE='ai_hr_reward_upload_reader';
const OLD_RULE='tenant_id=app.current_tenant_id()';
const NEW_RULE='tenant_id=app.current_tenant_id() AND voided_at IS NULL';
let b:Base,fixture:ScaleFixture;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 await voidEmployments(b,fixture.activeEmploymentIds.slice(0,100));
 await owner.client.unsafe('analyze public.employment, public.compensation');
},300_000);
afterAll(closeAll);

describe('8510 reward_upload_notice_employment old vs new rule text at group scale (71 companies, 1,000 employments, 100 voided)',()=>{
 it('the installed rule is the new text',async()=>{
  const [row]=await owner.client<{qual:string}[]>`select qual from pg_policies where schemaname='public' and tablename='employment' and policyname=${POLICY}`;
  expect(row.qual).toBe('((tenant_id = app.current_tenant_id()) AND (voided_at IS NULL))');
 });

 it('the employment read and the employment / compensation join stay bounded and hide exactly the voided rows',async()=>{
  expect(fixture.companyIds).toHaveLength(71);
  const counts=async(join:string)=>{
   const count=async(extra:string)=>((await owner.client.unsafe(`select count(distinct e.id)::int as n from employment e ${join} where e.tenant_id=$1::uuid${extra}`,[b.tenantId])) as unknown as {n:number}[])[0].n;
   return {expectedOld:await count(''),expectedNew:await count(' and e.voided_at is null')};
  };
  const cases=[
   ['employment','select count(*)::text as count from employment e',''],
   ['employment / compensation','select count(distinct e.id)::text as count from employment e join compensation c on c.employment_id=e.id',
    'join compensation c on c.employment_id=e.id'],
  ] as const;
  for(const [label,statement,join] of cases){
   await compareRules({tag:'8510',label,policy:POLICY,role:ROLE,ctx:fixture.personas.group,statement,oldRule:OLD_RULE,newRule:NEW_RULE,
    ...await counts(join),limits:LIMITS});
  }
 },CASE_TIMEOUT);
});
