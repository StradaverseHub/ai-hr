/** ADR 0181 access-rule timing for migration 10470 (db/migrations/10470_shift_ot_window_retirement.sql, board cd72cebb Stage 1), on
 * the fictional 71-company / 1,000-employment group fixture (buildScaleFixture): one finished check of three months for every
 * employment (3,000 lines, a third of them with a difference) on a shift with two windows, beside the same again for a second
 * shift and for another customer.
 *
 * 10470 creates five new tables with new rules and changes no existing rule, so there is no old text to compare: the new text
 * is timed alone with EXPLAIN ANALYZE on the statements the page really sends (shiftWindowRetirementView). The rules ask the
 * tenant and the group-wide administrator once per statement, never once per row. Everyone else reads no report. Every plan is
 * printed as one `POLICY_TIMING_10470 {json}` line.
 *
 * The check itself opens with one statement that finds the employees who worked on the shift in the closed months of their own
 * company. It is timed on 300 working days of every employment over 30 months, where every company but one compares its last three
 * months and that one the oldest three: it reads no attendance outside each company's own dates. All names are invented. */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {client,withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import type {BulkJobRow} from '../core/bulk-job';
import {shiftWindowComparisonJobHandler} from '../core/shift-ot-window-comparison-job';
import {shiftWindowRetirementView} from '../core/shift-ot-window-retirement';
import {closedMonthsRange} from '../lib/shift-ot-window-retirement';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {seedShiftOtWindows} from './helpers/shift-ot-windows';
import {closeMonth,monthBefore} from './helpers/shift-window-fixture';
import {explainStatements,isIdentityStatement,observeStatements,type Captured} from './helpers/statement-observer';
import {todayInKualaLumpur} from '../lib/hr-date';
import {measureAgainWhenSlow} from './helpers/timing-retake';

const LIMITS={executionMs:400,planningMs:400},OWN_TABLE=/^shift_ot_window_comparison/;
let b:Base,other:Base,fixture:ScaleFixture,shiftId:string;

async function seedReport(tenantId:string,userId:string){
 const id=randomUUID(),[shift]=await owner.db.insert(schema.shift).values({tenantId,name:`Fictional ${id}`,code:id.slice(0,8),startTime:'09:00',endTime:'18:00'}).returning({id:schema.shift.id});
 await seedShiftOtWindows(tenantId,shift.id,[{startTime:'07:00',endTime:'09:00'},{startTime:'18:00',endTime:'19:00'}]);
 await owner.db.execute(sql`insert into shift_ot_window_comparison(id,tenant_id,shift_id,bulk_job_id,created_by_user_id)
  values(${id}::uuid,${tenantId}::uuid,${shift.id}::uuid,gen_random_uuid(),${userId}::uuid)`);
 // The row guard asks who is signed in, so the rows are written with it held off, in one statement, as the owner.
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  await tx.execute(sql`insert into shift_ot_window_comparison_company(comparison_id,company_id,tenant_id,months,people)
   select ${id}::uuid,company_id,${tenantId}::uuid,'["2026-03","2026-02","2026-01"]'::jsonb,count(*) from employment where tenant_id=${tenantId}::uuid group by company_id`);
  await tx.execute(sql`insert into shift_ot_window_comparison_line(comparison_id,employment_id,company_id,month,tenant_id,recorded_minutes,proposed_minutes,days_compared,days_differing,days_not_compared,days)
   select ${id}::uuid,e.id,e.company_id,m.month::date,e.tenant_id,120,case when n%3=0 then 180 else 120 end,4,case when n%3=0 then 1 else 0 end,0,
    case when n%3=0 then jsonb_build_array(jsonb_build_object('date',m.month,'recorded',30,'without',90)) else '[]'::jsonb end
   from (select id,company_id,tenant_id,row_number() over (order by id) as n from employment where tenant_id=${tenantId}::uuid) e cross join (values('2026-01-01'),('2026-02-01'),('2026-03-01')) m(month)`);
 });
 await owner.db.execute(sql`update shift_ot_window_comparison set completed_at=now(),settings_digest=${'a'.repeat(64)} where id=${id}::uuid`);
 return {id,shiftId:shift.id};
}
beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();other=await seedBase();await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'payroll','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 ({shiftId}=await seedReport(b.tenantId,fixture.personas.group.userId!));
 await seedReport(b.tenantId,fixture.personas.group.userId!);await seedReport(other.tenantId,other.adminUserId);
 await owner.db.execute(sql`analyze public.shift, public.shift_ot_window, public.shift_ot_window_comparison, public.shift_ot_window_comparison_company, public.shift_ot_window_comparison_line,
  public.shift_ot_window_comparison_acceptance, public.shift_ot_window_comparison_company_acceptance`);
},300_000);
afterAll(closeAll);

async function timed(label:string,statements:readonly Captured[],expected:number){
 await measureAgainWhenSlow(label,async within=>{
  const reads=(await explainStatements(statements)).filter(row=>/shift_ot_window_comparison/.test(row.sql));
  expect(reads,label+': the statements timed').toHaveLength(expected);
  for(const row of reads){
   console.log('POLICY_TIMING_10470 '+JSON.stringify({label,sql:row.sql.replace(/\s+/g,' ').slice(0,100),executionMs:row.executionMs,planningMs:row.planningMs,hotspots:row.hotspots.slice(0,4)}));
   expect(row.error,label).toBeUndefined();
   within(label+': execution ms',row.executionMs!,LIMITS.executionMs);
   within(label+': planning ms',row.planningMs!,LIMITS.planningMs);
   expect(row.hotspots.filter(at=>at.relation!==null&&OWN_TABLE.test(at.relation)&&at.loops>3000),label+': no table is read more than once per line').toEqual([]);
  }
 });
}

describe('10470: the overtime window check at group scale',()=>{
 it('reads a whole report in bounded time for the group-wide administrator',async()=>{
  const ctx:SessionContext={...fixture.personas.group},run=await observeStatements(()=>shiftWindowRetirementView(ctx,shiftId));
  const report=run.result!.check!.report!,employees=await owner.db.$count(schema.employment,eq(schema.employment.tenantId,b.tenantId));
  expect(employees).toBeGreaterThanOrEqual(1000);
  expect(report).toMatchObject({employees,days:employees*12,differing:Math.floor(employees/3),open:Math.floor(employees/3)});
  expect(report.rows).toHaveLength(200);
  expect(report.rows.every(row=>row.differs&&row.recordedMinutes===360&&row.proposedMinutes===540&&row.days.length===3)).toBe(true);
  expect(report.companies.reduce((sum,row)=>sum+row.compared,0)).toBe(employees);expect(report.openCompanies).toBe(0);
  // The latest checks, the companies, and the figures.
  await timed('page group',run.statements,3);
 },300_000);
 it('gives nobody else a report',async()=>{
  const employee:SessionContext={...fixture.personas.single,roles:['employee'],grants:[{role:'employee',companyId:null}]};
  for(const [label,ctx] of [['multi',{...fixture.personas.multi}],['single',{...fixture.personas.single}],['employee',employee]] as const){
   const run=await observeStatements(()=>withTenant(ctx,async tx=>({header:await tx.select().from(schema.shiftOtWindowComparison),companies:await tx.select().from(schema.shiftOtWindowComparisonCompany),lines:await tx.select().from(schema.shiftOtWindowComparisonLine),
    accepted:await tx.select().from(schema.shiftOtWindowComparisonAcceptance),acceptedCompanies:await tx.select().from(schema.shiftOtWindowComparisonCompanyAcceptance)})));
   expect(run.result,label).toEqual({header:[],companies:[],lines:[],accepted:[],acceptedCompanies:[]});
   await timed(label,run.statements,5);
  }
  const stranger=await withTenant(adminCtx(other),tx=>tx.select({tenantId:schema.shiftOtWindowComparison.tenantId}).from(schema.shiftOtWindowComparison));
  expect(stranger,'a customer reads its own').toEqual([{tenantId:other.tenantId}]);
 },300_000);
});

type Plan={'Relation Name'?:string;'Actual Rows'?:number;'Actual Loops'?:number;'Rows Removed by Filter'?:number;'Rows Removed by Index Recheck'?:number;Plans?:Plan[]};
/** The attendance rows a statement touches, and its time, by replaying it as it was sent. */
async function attendanceRowsRead(statements:readonly Captured[],wanted:RegExp){
 const out:{rows:number;executionMs:number;planningMs:number}[]=[];
 await client.begin(async tx=>{
  for(const statement of statements){
   if(isIdentityStatement(statement.sql))await tx.unsafe(statement.sql,statement.params as never[]);
   else if(wanted.test(statement.sql)){
    const [row]=await tx.unsafe('explain (analyze, buffers, format json) '+statement.sql,statement.params as never[]);
    const plan=((row as Record<string,unknown>)['QUERY PLAN'] as [{Plan:Plan;'Execution Time':number;'Planning Time':number}])[0];let rows=0;
    const walk=(node:Plan)=>{if(node['Relation Name']==='attendance')rows+=((node['Actual Rows']??0)+(node['Rows Removed by Filter']??0)+(node['Rows Removed by Index Recheck']??0))*(node['Actual Loops']??0);for(const child of node.Plans??[])walk(child);};
    walk(plan.Plan);out.push({rows,executionMs:Math.round(plan['Execution Time']),planningMs:Math.round(plan['Planning Time'])});
   }
  }
 });
 return out;
}
describe('cd72cebb: finding who worked on the shift at group scale',()=>{
 it('reads each company\'s attendance over its own closed months only',async()=>{
  const ctx:SessionContext={...fixture.personas.group},today=todayInKualaLumpur(),recent=[1,2,3].map(back=>monthBefore(today,back)),oldest=[28,29,30].map(back=>monthBefore(today,back));
  // The operating companies with people; the first six companies of the fixture have runs of their own.
  const staffed=(await owner.client<{id:string}[]>`select id from company where id=any(${fixture.operatingCompanyIds.slice(10)}::uuid[]) and exists(select 1 from employment e where e.company_id=company.id) order by legal_name`).map(row=>row.id);
  expect(staffed.length).toBeGreaterThan(30);
  const dormant=staffed[0];
  for(const companyId of staffed)for(const period of companyId===dormant?oldest:recent)await closeMonth(b,period,[],companyId);
  // Every third day of thirty months for every employment; one in ten of them on the shift, the others on another one.
  await owner.client.begin(async tx=>{
   await tx`set local session_replication_role=replica`;
   await tx`insert into attendance(tenant_id,employment_id,attendance_date,day_type,check_in_at,check_out_at,calc_trace)
    select e.tenant_id,e.id,d.day::date,'workday','09:00'::time,'18:00'::time,jsonb_build_object('schedule',jsonb_build_object('shiftId',case when e.n%10=0 then ${shiftId} else ${randomUUID()}::text end))
    from (select id,tenant_id,row_number() over (order by id) as n from employment where tenant_id=${b.tenantId}::uuid) e
     cross join generate_series(${oldest[2]+'-01'}::timestamp,${today}::timestamp-interval '1 day',interval '3 days') d(day)`;
  });
  await owner.client`analyze attendance`;await owner.client`analyze assignment`;await owner.client`analyze employment`;await owner.client`analyze payroll_batch`;
  const job={id:randomUUID(),tenant_id:b.tenantId,kind:'shift_ot_window_comparison',input:{shiftId,comparisonId:randomUUID()},plan:null} as unknown as BulkJobRow;
  const run=await observeStatements(()=>shiftWindowComparisonJobHandler.prepare(ctx,job)),prepared=run.result;
  if('refused' in prepared)throw new Error(String(prepared.refused));
  const [read]=await attendanceRowsRead(run.statements,/recorded\(id\) as/);
  // By hand: whose own company compares months in which they worked on the shift, and the most days that can be read for it.
  const span=(months:string[])=>closedMonthsRange({[dormant]:months})!,[own]=await owner.client<{people:number;days:number;all:number}[]>`with range(company_id,first,last) as (
     select id,case when id=${dormant}::uuid then ${span(oldest).from}::date else ${span(recent).from}::date end,case when id=${dormant}::uuid then ${span(oldest).to}::date else ${span(recent).to}::date end from company where id=any(${staffed}::uuid[]))
    select count(distinct a.employment_id) filter (where a.calc_trace->'schedule'->>'shiftId'=${shiftId})::int as people,count(*)::int as days,(select count(*)::int from attendance) as all
    from range r join employment e on e.company_id=r.company_id join attendance a on a.employment_id=e.id and a.attendance_date between r.first and r.last`;
  console.log('POLICY_TIMING_10470 '+JSON.stringify({label:'who worked on the shift',employments:fixture.employmentIds.length,companies:staffed.length,...own,...read}));
  expect(own.people).toBeGreaterThan(10);expect(prepared.steps).toHaveLength(own.people);
  expect(read.rows,'no day outside the company\'s own dates').toBeLessThanOrEqual(own.days);
  expect(own.days,'and those are a small part of what there is').toBeLessThan(own.all/8);
  expect(read.executionMs).toBeLessThanOrEqual(2_000);
 },300_000);
});
