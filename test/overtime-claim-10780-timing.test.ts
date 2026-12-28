/** ADR 0181 access-rule timing for migration 10780 (db/migrations/10780_overtime_claim_condition.sql, board b0cdd1da), on the
 * fictional 71-company / 1,000-employment group fixture with 100 active templates and 20 decided requests for EVERY employment.
 *
 * 10780 creates four new tables with new rules and changes no existing table or rule, so there is no old text to compare: the new
 * text is timed alone with EXPLAIN ANALYZE, for the group administrator, the administrator granted all 71 companies one by one and
 * an administrator of one company:
 *   list          the page's own list of templates;
 *   applications  the page's own list of decided requests, first page of the newest, and the page after it;
 *   decisions     every decision the session may read, which no screen asks for: the rule itself.
 * Each finds exactly the rows an independent owner count expects, and the helpers behind the rules run once per statement, never
 * once per row. Then the readers of a submission: the whole answer for 14 dates of one employee, every one of them past 100
 * templates, by the employee and by the group administrator. Every measurement is one `POLICY_TIMING_10780 {json}` line. */
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import {listOvertimeClaimApplications,listOvertimeClaimTemplates} from '../packs/attendance/service';
import {closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {day} from './helpers/overtime-application-fixture';
import {claimsOf,template} from './helpers/overtime-claim-fixture';
import {explainStatements,isIdentityStatement,observeStatements} from './helpers/statement-observer';
import {measureAgainWhenSlow} from './helpers/timing-retake';

const LIMITS={readMs:400,planningMs:400,answerMs:250};
const PERSONAS=['group','multi','single'] as const;
const print=(value:Record<string,unknown>)=>console.log('POLICY_TIMING_10780 '+JSON.stringify(value));
let b:Base,fixture:ScaleFixture,employee:SessionContext,employmentId:string;
const templates={} as Record<(typeof PERSONAS)[number],number>,decided={} as typeof templates;
const count=async(query:ReturnType<typeof sql>)=>Number(Array.from(await owner.db.execute<{n:number}>(query))[0].n);

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'attendance','active');fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const {group,single}=fixture.personas;
 for(let i=0;i<100;i++)await template(group,{code:`T${i}`,name:`Fictional template ${i}`,entitlement:(['none','leave','pay','both'] as const)[i%4],allCompanies:i%2===0,
  companyIds:i%2===0?[]:fixture.companyIds.slice(i%60,i%60+5),criteria:{employmentTypes:['part_time']},salaryFrom:i%2===0?'3000':''});
 // An assignment for everybody, as an installation has, and 20 requests each with the record of what decided it.
 await owner.db.execute(sql`insert into department(tenant_id,company_id,name) select c.tenant_id,c.id,'Fictional department' from company c where c.tenant_id=${b.tenantId}::uuid and not exists(select 1 from department d where d.company_id=c.id)`);
 await owner.db.execute(sql`insert into assignment(tenant_id,employment_id,company_id,department_id,employment_type,valid_from)
  select e.tenant_id,e.id,e.company_id,(select d.id from department d where d.company_id=e.company_id order by d.id limit 1),'full_time',e.hired_on from employment e
  where e.tenant_id=${b.tenantId}::uuid and not exists(select 1 from assignment a where a.employment_id=e.id)`);
 await owner.db.execute(sql`alter table overtime_claim_decision disable trigger overtime_claim_decision_guard`);
 await owner.db.execute(sql`with filed as (insert into attendance_correction(tenant_id,employment_id,attendance_date,requested_ot_minutes,planned_start_time,planned_end_time,reason)
   select e.tenant_id,e.id,${day(0)}::date-d,60,'18:00','19:00','Fictional stock count' from employment e cross join generate_series(1,20) d where e.tenant_id=${b.tenantId}::uuid returning id,tenant_id,employment_id,attendance_date)
  insert into overtime_claim_decision(tenant_id,employment_id,attendance_correction_id,worked_date,version_id,entitlement,result)
   select f.tenant_id,f.employment_id,f.id,f.attendance_date,v.id,'both','allowed' from filed f cross join (select x.id from overtime_claim_template_version x where x.entitlement='both' limit 1) v`);
 await owner.db.execute(sql`alter table overtime_claim_decision enable trigger overtime_claim_decision_guard`);
 await owner.db.execute(sql`analyze public.overtime_claim_template, public.overtime_claim_template_version, public.overtime_claim_version_salary, public.overtime_claim_decision, public.attendance_correction, public.employment, public.assignment, public.compensation`);
 const own=sql`d.tenant_id=${b.tenantId}::uuid`;
 templates.group=templates.multi=100;templates.single=await count(sql`select count(*)::int as n from overtime_claim_template t where t.all_companies or ${fixture.singleCompanyId}::uuid=any(t.company_ids)`);
 decided.group=decided.multi=await count(sql`select count(*)::int as n from overtime_claim_decision d where ${own}`);
 decided.single=await count(sql`select count(*)::int as n from overtime_claim_decision d join employment e on e.id=d.employment_id where ${own} and e.company_id=${fixture.singleCompanyId}::uuid`);
 expect(decided.group).toBeGreaterThanOrEqual(20_000);expect(decided.single).toBeGreaterThan(0);expect(single.userId).toBeTruthy();
 const [who]=await owner.db.execute<{id:string;person_id:string}>(sql`select e.id::text,e.person_id::text from employment e where e.id=${fixture.activeEmploymentIds[3]}::uuid`);
 employmentId=who.id;
 employee={...group,userId:await createAppUser(b.tenantId,who.person_id,'employee'),personId:who.person_id,roles:['employee'],grants:[{role:'employee',companyId:null}]};
},600_000);
afterAll(closeAll);

/** The statements of `work` that name the new tables or readers, timed one by one. */
async function timed(label:string,work:()=>Promise<unknown>,about:RegExp){
 const seen=await observeStatements(work);
 await measureAgainWhenSlow(label,async within=>{
  const reads=await explainStatements(seen.statements.filter(one=>isIdentityStatement(one.sql)||about.test(one.sql)),40);
  expect(reads.length,`${label}: the statements timed`).toBeGreaterThan(0);
  for(const read of reads){
   print({label,executionMs:read.executionMs,planningMs:read.planningMs,hotspots:read.hotspots.slice(0,read.executionMs!>LIMITS.readMs?40:4)});
   expect(read.error,label).toBeUndefined();
   expect(read.hotspots.filter(spot=>spot.subplan?.startsWith('InitPlan')&&spot.loops>1),`${label}: the access answers are asked once`).toEqual([]);
   within(`${label}: execution ms`,read.executionMs!,LIMITS.readMs);within(`${label}: planning ms`,read.planningMs!,LIMITS.planningMs);
  }
 });
 return seen;
}

describe('10780: the rules of OT Claimable Condition at group scale',()=>{
 it('the list of templates',async()=>{
  for(const persona of PERSONAS){
   const seen=await timed(`list ${persona}`,()=>listOvertimeClaimTemplates(fixture.personas[persona]),/overtime_claim_template/);
   const {rows}=seen.result as Awaited<ReturnType<typeof listOvertimeClaimTemplates>>;
   expect(rows,persona).toHaveLength(Math.min(50,templates[persona]));
  }
 },300_000);
 it('the decided requests of the page',async()=>{
  for(const persona of PERSONAS){
   const seen=await timed(`applications ${persona}`,()=>listOvertimeClaimApplications(fixture.personas[persona],{kind:'overtime',companyIds:[...fixture.companyIds],from:day(-30)}),/overtime_claim_decision/);
   const {rows}=seen.result as Awaited<ReturnType<typeof listOvertimeClaimApplications>>;
   expect(rows,persona).toHaveLength(50);expect(rows.every(row=>row.decision?.matched),persona).toBe(true);
   const {next}=seen.result as Awaited<ReturnType<typeof listOvertimeClaimApplications>>;
   const later=(await timed(`applications ${persona}, second page`,()=>listOvertimeClaimApplications(fixture.personas[persona],{kind:'overtime',companyIds:[...fixture.companyIds],from:day(-30),after:next}),/overtime_claim_decision/)).result as typeof seen.result as Awaited<ReturnType<typeof listOvertimeClaimApplications>>;
   expect(later.rows,persona).toHaveLength(50);expect(new Set([...rows,...later.rows].map(row=>row.id)).size,persona).toBe(100);
   expect([...rows,...later.rows].map(row=>row.workedDate),persona).toEqual([...rows,...later.rows].map(row=>row.workedDate).sort().reverse());
  }
 },300_000);
 it('every decision the session may read',async()=>{
  for(const persona of PERSONAS){
   const seen=await timed(`decisions ${persona}`,()=>withTenant({...fixture.personas[persona]},async tx=>Array.from(await tx.execute<{n:number}>(sql`select count(*)::int as n from overtime_claim_decision`))[0].n),/overtime_claim_decision/);
   expect(seen.result,persona).toBe(decided[persona]);
  }
 },300_000);
 it('the answer for 14 dates behind 100 templates',async()=>{
  const dates=Array.from({length:14},(_,i)=>day(i+1));
  for(const [name,ctx] of [['employee',employee],['group',fixture.personas.group]] as const)await measureAgainWhenSlow(`answer ${name}`,async within=>{
   const seen=await observeStatements(()=>claimsOf(ctx,employmentId,...dates));
   print({label:`answer ${name}`,ms:Math.round(seen.ms),statements:seen.statements.length});
   expect([...seen.result.keys()]).toEqual(dates);
   within(`answer ${name}: ms`,seen.ms,LIMITS.answerMs);
  });
 },300_000);
});
