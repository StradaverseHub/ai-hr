/** ADR 0181 access-rule timing for migration 10330 (db/migrations/10330_benefit_period_snapshot.sql, board 7ee0135e Stage 2),
 * on the fictional 71-company / 1,000-employment group fixture (buildScaleFixture), with three recorded leave types for every
 * employment (3,000 live rows) and a replaced set beside them.
 *
 * 10330 creates one new table with new rules and changes no existing table or rule, so there is no old text to compare: the
 * new text is timed alone with EXPLAIN ANALYZE (explainStatements) on the card's real statement (recordedBenefitPeriodsTx,
 * with its leave_type join under that table's own rule). The read rule asks the tenant, app.is_admin() and the stored
 * employment visibility answer (app.visible_employment_ids()) once per statement, never once per row. Timed for the group
 * administrator, the administrator granted all 71 companies one by one and a one-company administrator, each reading one
 * employee of the one-company administrator's company; the one-company administrator reading an employee of another
 * company gets nothing. Every plan is printed as one `POLICY_TIMING_10330 {json}` line. All names are invented. */
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import {recordedBenefitPeriodsTx} from '../core/benefit-effective';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements,type Captured} from './helpers/statement-observer';
import {measureAgainWhenSlow} from './helpers/timing-retake';

const LIMITS={executionMs:400,planningMs:400};
const SNAPSHOT_TABLE=/^benefit_period_snapshot$/;
let b:Base,fixture:ScaleFixture,inSingle:string,outside:string;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const [mine]=Array.from(await owner.db.execute<{id:string}>(sql`select id from employment where tenant_id=${b.tenantId}::uuid and company_id=${fixture.singleCompanyId}::uuid order by id limit 1`));
 const [other]=Array.from(await owner.db.execute<{id:string}>(sql`select id from employment where tenant_id=${b.tenantId}::uuid and company_id<>${fixture.singleCompanyId}::uuid order by id limit 1`));
 inSingle=mine.id;outside=other.id;
 const types=Array.from(await owner.db.execute<{id:string}>(sql`select id from leave_type where tenant_id=${b.tenantId}::uuid order by id limit 3`));
 expect(types.length).toBeGreaterThan(0);
 // Live rows: every employment, every leave type, one ended period. Replaced rows: the same again, retired.
 for(const replaced of [false,true])await owner.db.execute(sql`insert into benefit_period_snapshot
   (tenant_id,employment_id,period_start,period_end,grade_id,leave_type_id,template_lineage_id,template_name,via_default,movement_id,replaced_at)
   select e.tenant_id,e.id,'2024-01-01'::date,'2025-12-30'::date,null,t.id,gen_random_uuid(),'Fictional Table',false,gen_random_uuid(),
     case when ${replaced}::boolean then now() else null end
   from employment e cross join (select id from leave_type where tenant_id=${b.tenantId}::uuid order by id limit 3) t
   where e.tenant_id=${b.tenantId}::uuid`);
 await owner.db.execute(sql`analyze public.benefit_period_snapshot, public.leave_type, public.employment`);
},300_000);
afterAll(closeAll);

async function timed(label:string,statements:readonly Captured[]){
 await measureAgainWhenSlow(label,async within=>{
  const reads=(await explainStatements(statements)).filter(e=>/from "benefit_period_snapshot"/.test(e.sql));
  expect(reads,label+': the statements timed').toHaveLength(1);
  for(const e of reads){
   console.log('POLICY_TIMING_10330 '+JSON.stringify({label,sql:e.sql.slice(0,120),executionMs:e.executionMs,planningMs:e.planningMs,hotspots:e.hotspots.slice(0,4)}));
   expect(e.error,label).toBeUndefined();
   expect(e.executionMs,label+': execution ms').not.toBeNull();
   within(label+': execution ms',e.executionMs!,LIMITS.executionMs);
   within(label+': planning ms',e.planningMs!,LIMITS.planningMs);
   expect(e.hotspots.filter(h=>h.relation!==null&&SNAPSHOT_TABLE.test(h.relation)&&h.loops>1),label+': the snapshot table is scanned once').toEqual([]);
  }
 });
}

describe('10330: the recorded benefit period rule at group scale',()=>{
 it('reads one employee\'s recorded periods in bounded time for every kind of administrator',async()=>{
  expect(fixture.companyIds.length).toBeGreaterThanOrEqual(71);
  for(const persona of ['group','multi','single'] as const){
   const ctx:SessionContext={...fixture.personas[persona]};
   const run=await observeStatements(()=>withTenant(ctx,tx=>recordedBenefitPeriodsTx(tx,ctx.tenantId,inSingle)));
   expect(run.result.length,persona).toBeGreaterThan(0);
   expect(run.result.every(row=>row.periodEnd==='2025-12-30'),persona).toBe(true);
   await timed('recorded '+persona,run.statements);
  }
 },300_000);
 it('a one-company administrator reads nothing for another company\'s employee',async()=>{
  const ctx:SessionContext={...fixture.personas.single};
  const run=await observeStatements(()=>withTenant(ctx,tx=>recordedBenefitPeriodsTx(tx,ctx.tenantId,outside)));
  expect(run.result).toEqual([]);
  await timed('recorded single outside',run.statements);
 },300_000);
});
