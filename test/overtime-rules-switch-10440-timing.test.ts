/** ADR 0181 access-rule timing for migration 10440 (db/migrations/10440_overtime_rules_switch.sql, board 94b2edd0), on the
 * fictional 71-company / 1,000-employment group fixture (buildScaleFixture): one finished switch-over check of three months
 * for every employment (3,000 lines with their money), beside the same again for a second company's check.
 *
 * 10440 creates six new tables with new rules and changes no existing rule text, so there is no old text to compare: the
 * new text is timed alone with EXPLAIN ANALYZE (explainStatements) on the report's statements. Each rule asks its functions
 * (app.admin_company_ids(), app.payroll_admin_company_ids(), the current principal) once per statement, never once per
 * row. Timed for the group administrator, the administrator granted all 71 companies one by one and a one-company
 * administrator reading their own company's report; that administrator reading another company's gets nothing. Every plan
 * is printed as one `POLICY_TIMING_10440 {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {and,asc,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {overtimeRulesComparison as report,overtimeRulesComparisonAcceptance as acceptance,overtimeRulesComparisonAmount as amount,overtimeRulesComparisonLine as line,overtimeRulesSwitch as switched} from '../db/schema';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements,type Captured} from './helpers/statement-observer';
import {measureAgainWhenSlow} from './helpers/timing-retake';

const LIMITS={executionMs:400,planningMs:400};
const OWN_TABLE=/^overtime_rules_(comparison|switch)/;
let b:Base,fixture:ScaleFixture,mine:string,other:string,otherCompany:string;

async function seedReport(companyId:string){
 const id=randomUUID(),user=fixture.personas.group.userId!;
 await owner.db.execute(sql`insert into overtime_rules_comparison(id,tenant_id,company_id,bulk_job_id,effective_from,months,settings_digest,plan,created_by_user_id)
  values(${id}::uuid,${b.tenantId}::uuid,${companyId}::uuid,gen_random_uuid(),'2099-01-01','{2026-01-01,2026-02-01,2026-03-01}'::date[],${'a'.repeat(64)},'{"version":1,"groups":[]}'::jsonb,${user}::uuid)`);
 // Every employment of the tenant under this one report: the widest a single company's check could be here. The rows' guard
 // asks who is signed in, so they are written with it held off, in one statement, as the owner.
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  await tx.execute(sql`insert into overtime_rules_comparison_line(comparison_id,employment_id,month,tenant_id,company_id,paid_minutes,proposed_minutes,days_compared,days_differing,days_unavailable,amount_state,days)
   select ${id}::uuid,e.id,m.month::date,e.tenant_id,${companyId}::uuid,120,case when right(e.id::text,1)='a' then 105 else 120 end,4,case when right(e.id::text,1)='a' then 1 else 0 end,0,'same','[]'::jsonb
   from employment e cross join (values('2026-01-01'),('2026-02-01'),('2026-03-01')) m(month) where e.tenant_id=${b.tenantId}::uuid`);
  await tx.execute(sql`insert into overtime_rules_comparison_amount(comparison_id,employment_id,month,tenant_id,company_id,currency,paid_minor_units,proposed_minor_units)
   select l.comparison_id,l.employment_id,l.month,l.tenant_id,l.company_id,'MYR',3600,3600 from overtime_rules_comparison_line l where l.comparison_id=${id}::uuid`);
 });
 await owner.db.execute(sql`update overtime_rules_comparison set completed_at=now() where id=${id}::uuid`);
 return id;
}
beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 otherCompany=fixture.companyIds.find(id=>id!==fixture.singleCompanyId)!;
 mine=await seedReport(fixture.singleCompanyId);other=await seedReport(otherCompany);
 await owner.db.execute(sql`analyze public.overtime_rules_comparison, public.overtime_rules_comparison_line, public.overtime_rules_comparison_amount, public.overtime_rules_comparison_acceptance, public.overtime_rules_switch`);
},300_000);
afterAll(closeAll);

/** The report as its page reads it: the company's switch, the latest check, then its lines with money and reasons. */
async function readReport(tx:Tx,ctx:SessionContext,companyId:string,comparisonId:string){
 const switches=await tx.select().from(switched).where(and(eq(switched.tenantId,ctx.tenantId),eq(switched.companyId,companyId)));
 const header=await tx.select().from(report).where(and(eq(report.tenantId,ctx.tenantId),eq(report.companyId,companyId))).orderBy(sql`${report.createdAt} desc`).limit(1);
 const lines=await tx.select({employmentId:line.employmentId,month:line.month,differs:line.differs,paid:amount.paidMinorUnits,reason:acceptance.reason}).from(line)
  .leftJoin(amount,and(eq(amount.comparisonId,line.comparisonId),eq(amount.employmentId,line.employmentId),eq(amount.month,line.month)))
  .leftJoin(acceptance,and(eq(acceptance.comparisonId,line.comparisonId),eq(acceptance.employmentId,line.employmentId)))
  .where(eq(line.comparisonId,comparisonId)).orderBy(asc(line.employmentId),asc(line.month)).limit(5000);
 return {switches,header,lines};
}
async function timed(label:string,statements:readonly Captured[]){
 await measureAgainWhenSlow(label,async within=>{
  const reads=(await explainStatements(statements)).filter(e=>/from "overtime_rules_/.test(e.sql));
  expect(reads,label+': the statements timed').toHaveLength(3);
  for(const e of reads){
   console.log('POLICY_TIMING_10440 '+JSON.stringify({label,sql:e.sql.slice(0,120),executionMs:e.executionMs,planningMs:e.planningMs,hotspots:e.hotspots.slice(0,4)}));
   expect(e.error,label).toBeUndefined();
   expect(e.executionMs,label+': execution ms').not.toBeNull();
   within(label+': execution ms',e.executionMs!,LIMITS.executionMs);
   within(label+': planning ms',e.planningMs!,LIMITS.planningMs);
   expect(e.hotspots.filter(h=>h.relation!==null&&OWN_TABLE.test(h.relation)&&h.loops>3000),label+': no table is read more than once per line').toEqual([]);
  }
 });
}

describe('10440: the switch-over check rules at group scale',()=>{
 it('reads a whole report in bounded time for every kind of administrator',async()=>{
  expect(fixture.companyIds.length).toBeGreaterThanOrEqual(71);
  for(const persona of ['group','multi','single'] as const){
   const ctx:SessionContext={...fixture.personas[persona]};
   const run=await observeStatements(()=>withTenant(ctx,tx=>readReport(tx,ctx,fixture.singleCompanyId,mine)));
   expect(run.result.header.map(row=>row.id),persona).toEqual([mine]);
   expect(run.result.lines.length,persona).toBeGreaterThanOrEqual(3000);
   expect(run.result.lines.some(row=>row.differs),persona).toBe(true);expect(run.result.lines.some(row=>!row.differs),persona).toBe(true);
   await timed('report '+persona,run.statements);
  }
 },300_000);
 it('a one-company administrator reads nothing of another company\'s check',async()=>{
  const ctx:SessionContext={...fixture.personas.single};
  const run=await observeStatements(()=>withTenant(ctx,tx=>readReport(tx,ctx,otherCompany,other)));
  expect(run.result).toEqual({switches:[],header:[],lines:[]});
  await timed('report single outside',run.statements);
 },300_000);
});
