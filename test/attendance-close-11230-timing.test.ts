/** Migration 11230 access-rule timing at group scale (ADR 0181 rule 2; ratchet policy-rewrite-evidence.json), on the fictional 71-company group
 * fixture (buildScaleFixture, test/helpers/ai-centre-scale-fixture.ts) with 5,000 employments and a recorded overtime day on 24 dates each:
 * 120,000 rows of attendance_overtime_source.
 *
 * THE RULE: overtime_source_subject asked app.overtime_attendance_visible and app.can_admin_payroll_for for every row. It now takes the payroll
 * companies of the caller once for a statement (app.payroll_admin_company_ids, an InitPlan) and asks for the attendance row by its key only where
 * the company is not one of those. Who sees what is the same (test/attendance-close-row-rule-77cc26d7.test.ts).
 *
 * WHAT IS MEASURED, in the application role under explain (analyze, buffers), for the group administrator, an administrator given all 71 companies
 * one by one and an administrator of one company: every record of the month, and the records of 200 employees, one of whom has worked for another
 * company before, so that one person's records name that one; for an employee and a manager: their own. The question names the customer, as
 * every read of the product does: without it the key of an employee's date cannot be used, before 11230 as well as now.
 *
 * For the administrator of one company, every record of the month means one question for each record of another company, and the rule of
 * attendance itself asks a function for each of those. No page asks that; each names its companies or its employees. Ten employees are read under both rules: the old one
 * needed about 5 ms for a row, so more of them would say nothing new. Every figure is printed as POLICY_TIMING_11230, then json. All names are
 * invented. */
import {randomUUID} from 'node:crypto';
import {sql,type SQL} from 'drizzle-orm';
import {afterAll,beforeAll,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {isIdentityStatement,observeStatements} from './helpers/statement-observer';
import {explainSteady} from './helpers/steady-explain';

/** What run 53212953235 measured (ms with EXPLAIN ANALYZE on the CI runner, and shared buffers of the whole statement). The buffers hardly
 * change from run to run: three times as many is another plan. The time may be five times as long, or 25 ms where a statement takes one or two. */
const MEASURED={month:{group:[64,1_971],multi:[69,2_545],single:[6_862,1_698_904]},employees:{group:[2.5,757],multi:[7.5,1_331],single:[149,38_303]},
 own:[1.4,219],reports:[2.1,1_469],page:[13,2_870],ten:{group:[0.7,249],single:[13,1_786]}} as const;
const limitOf=([ms,buffers]:readonly [number,number])=>({executionMs:Math.max(25,ms*5),planningMs:25,buffers:buffers*3});
const DATES=24,FROM='2026-05-01',TO='2026-05-31',REPORTS=10;
const OLD="tenant_id=app.current_tenant_id() AND(app.overtime_attendance_visible(tenant_id,employment_id,attendance_date) OR app.can_admin_payroll_for(company_id))";
let b:Base,fixture:ScaleFixture,selfId:string,movedId:string,own:string[],employee:SessionContext,manager:SessionContext;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();fixture=await buildScaleFixture(b,{employments:5_000,events:200});
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  await tx`insert into attendance(tenant_id,employment_id,attendance_date,status,day_type,worked_minutes) select e.tenant_id,e.id,${FROM}::date+d,'present','workday',540 from employment e cross join generate_series(0,${DATES-1}::int) d where e.tenant_id=${b.tenantId}::uuid`;
  await tx`insert into attendance_overtime_source(tenant_id,company_id,employment_id,attendance_id,attendance_date) select a.tenant_id,e.company_id,a.employment_id,a.id,a.attendance_date from attendance a join employment e on e.id=a.employment_id where a.tenant_id=${b.tenantId}::uuid`;
 });
 // Somebody of the company that the third administrator has, whose records name the company they worked for before.
 [{id:movedId}]=await owner.client<{id:string}[]>`select id from employment where company_id=${fixture.singleCompanyId}::uuid order by id limit 1`;
 await owner.client.begin(async tx=>{await tx`set local session_replication_role = replica`;await tx`update attendance_overtime_source set company_id=${b.companyId}::uuid where employment_id=${movedId}::uuid`;});
 // An employee, and a manager of ten people in the same company.
 const inFirst=(await owner.client<{id:string;person:string}[]>`select id,person_id as person from employment where tenant_id=${b.tenantId}::uuid and company_id=${b.companyId}::uuid and terminated_on is null and employee_code like 'FX-0%' order by employee_code limit ${REPORTS+2}`).map(row=>({...row}));
 const [self,boss,...reports]=inFirst;expect(reports).toHaveLength(REPORTS);selfId=self.id;own=[boss.id,...reports.map(row=>row.id)];
 await owner.db.insert(s.reportingLine).values(reports.map(row=>({tenantId:b.tenantId,subordinateEmploymentId:row.id,managerEmploymentId:boss.id,lineType:'administrative' as const,validFrom:'2024-01-01',reason:'Fictional line'})));
 const login=async(role:'employee'|'manager',personId:string):Promise<SessionContext>=>{
  const [user]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:`user_${randomUUID()}`,personId}).returning({id:s.appUser.id});await owner.db.insert(s.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,role,companyId:null});
  return {...fixture.personas.group,userId:user.id,personId,roles:[role],grants:[{role,companyId:null}]};
 };
 employee=await login('employee',self.person);manager=await login('manager',boss.person);
 await owner.client.unsafe('analyze');
},600_000);
afterAll(closeAll);

type PlanNode={'Node Type':string;'Relation Name'?:string;'Index Name'?:string;'Index Cond'?:string;Filter?:string;'Subplan Name'?:string;'Actual Rows':number;'Actual Loops':number;'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number;Plans?:PlanNode[]};
/** The steps of a plan that were run, the one that read most first. */
function steps(plan:PlanNode):unknown[]{
 const out:{node:string;index?:string;cond?:string;filter?:string;subplan?:string;rows:number;loops:number;buffers:number}[]=[];
 const walk=(one:PlanNode)=>{if(one['Actual Loops']>0)out.push({node:`${one['Node Type']} ${one['Relation Name']??''}`.trim(),index:one['Index Name'],cond:one['Index Cond']?.slice(0,300),filter:one.Filter?.slice(0,300),subplan:one['Subplan Name'],rows:one['Actual Rows'],loops:one['Actual Loops'],buffers:(one['Shared Hit Blocks']??0)+(one['Shared Read Blocks']??0)});one.Plans?.forEach(walk);};
 walk(plan);return out.sort((x,y)=>y.buffers-x.buffers).slice(0,8);
}
/** Everything above its limit. Judged at the end, so that one run gives every figure. */
const over:string[]=[];
/** Runs the count as this person and explains that very statement. */
async function measure(label:string,ctx:SessionContext,statement:SQL,measured:readonly [number,number]|null){
 const observed=await observeStatements(()=>withTenant(ctx,async tx=>Number((await tx.execute<{n:number}>(statement))[0].n))),index=observed.statements.findIndex(one=>/from attendance_overtime_source/i.test(one.sql));
 expect(index,label).toBeGreaterThan(0);const identity=[...observed.statements.slice(0,index)].reverse().find(one=>isIdentityStatement(one.sql));expect(identity,`${label}: its identity statement`).toBeTruthy();
 const explained=await explainSteady<PlanNode>(identity!,observed.statements[index]);expect(explained.profile,label).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on',jit:'off'});
 const buffers=(explained.plan['Shared Hit Blocks']??0)+(explained.plan['Shared Read Blocks']??0),figures={label,rows:observed.result,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,buffers};
 console.log('POLICY_TIMING_11230 '+JSON.stringify(figures));
 console.log('POLICY_STEPS_11230 '+JSON.stringify({label,steps:steps(explained.plan)}));
 const limit=measured&&limitOf(measured);for(const key of ['executionMs','planningMs','buffers'] as const)if(limit&&figures[key]>limit[key])over.push(`${label}: ${key} ${figures[key]}, limit ${limit[key]}`);
 return figures;
}
const month=sql`select count(*)::int as n from attendance_overtime_source where tenant_id=app.current_tenant_id() and attendance_date between ${FROM}::date and ${TO}::date`;
const of=(ids:readonly string[])=>sql`select count(*)::int as n from attendance_overtime_source where tenant_id=app.current_tenant_id() and employment_id=any(${`{${ids.join(',')}}`}::uuid[]) and attendance_date between ${FROM}::date and ${TO}::date`;

it('the row rule is asked once for a statement, at 120,000 records, for every kind of reader',async()=>{
 const everyone=Number((await owner.client`select count(*)::int as n from attendance_overtime_source`)[0].n),inSingle=Number((await owner.client`select count(*)::int as n from attendance_overtime_source o join employment e on e.id=o.employment_id where o.company_id=${fixture.singleCompanyId}::uuid or e.company_id=${fixture.singleCompanyId}::uuid or e.person_id=${fixture.personas.single.personId!}::uuid`)[0].n);
 // The administrator of one company also sees their own records, and those of the one who moved there.
 expect(everyone).toBeGreaterThanOrEqual(5_000*DATES);expect(inSingle).toBeGreaterThan(0);
 // 150 of the first company and 50 of the one that the third administrator has.
 const there=(await owner.client<{id:string}[]>`select id from employment where company_id=${fixture.singleCompanyId}::uuid order by id limit 50`).map(row=>row.id),two=[...fixture.employmentIds.slice(0,150),...there];expect(two).toHaveLength(200);expect(there).toContain(movedId);expect(new Set(two).size).toBe(200);
 const inTwo=Number((await owner.client`select count(*)::int as n from attendance_overtime_source where company_id=${fixture.singleCompanyId}::uuid and employment_id=any(${`{${two.join(',')}}`}::uuid[])`)[0].n);expect(inTwo).toBe(49*DATES);
 for(const persona of ['group','multi','single'] as const){
  const ctx=fixture.personas[persona];
  expect((await measure(`every record of the month | ${persona}`,ctx,month,MEASURED.month[persona])).rows,persona).toBe(persona==='single'?inSingle:everyone);
  expect((await measure(`200 employees | ${persona}`,ctx,of(two),MEASURED.employees[persona])).rows,persona).toBe(persona==='single'?inTwo+DATES:200*DATES);
 }
 expect((await measure('own records | employee',employee,of([selfId]),MEASURED.own)).rows).toBe(DATES);
 expect((await measure('own and ten reports | manager',manager,of(own),MEASURED.reports)).rows).toBe((REPORTS+1)*DATES);

 // A page of the one company: fifty employees, and only the one who moved is asked for by the key of their dates.
 expect((await measure('50 employees, one who moved | single',fixture.personas.single,of(there),MEASURED.page)).rows).toBe(50*DATES);

 // Ten employees under this rule, and under the rule as it was.
 const ten=there.filter(id=>id!==movedId).slice(0,9).concat(movedId),asked=[['group',fixture.personas.group,10*DATES],['single',fixture.personas.single,10*DATES]] as const;
 for(const [name,ctx,rows] of asked)expect((await measure(`10 employees | ${name}`,ctx,of(ten),MEASURED.ten[name])).rows,name).toBe(rows);
 const [now]=await owner.client<{qual:string;check:string}[]>`select qual,with_check as check from pg_policies where tablename='attendance_overtime_source' and policyname='overtime_source_subject'`;
 await owner.client.unsafe(`alter policy overtime_source_subject on attendance_overtime_source using(${OLD}) with check(${OLD})`);
 try{
  for(const [name,ctx,rows] of asked)expect((await measure(`10 employees, rule before 11230 | ${name}`,ctx,of(ten),null)).rows,name).toBe(rows);
  expect((await measure('own and ten reports, rule before 11230 | manager',manager,of(own),null)).rows).toBe((REPORTS+1)*DATES);
 }finally{await owner.client.unsafe(`alter policy overtime_source_subject on attendance_overtime_source using(${now.qual}) with check(${now.check})`);}
 expect(over).toEqual([]);
},600_000);
