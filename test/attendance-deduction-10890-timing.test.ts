/** ADR 0181 access-rule timing for migration 10890 (db/migrations/10890_attendance_payroll_deduction.sql, board 9f9e4adb), on the
 * fictional 71-company / 1,000-employment group fixture with 300 Schedule Groups that have saved settings and 20 charged dates for
 * EVERY employment, in a processed run of each company.
 *
 * 10890 creates two new tables with new rules and changes no existing table or rule, so there is no old text to compare: the new
 * text is timed alone with EXPLAIN ANALYZE, for the group administrator, the administrator granted all 71 companies one by one and
 * an administrator of one company:
 *   settings  the settings of one Schedule Group, and those of every group, as a payroll run reads them;
 *   lines     the dates behind 50 opened lines, as the transaction screen reads them;
 *   dates     every charged date the session may read, which no screen asks for: the rule itself.
 * Each finds exactly the rows an independent owner count expects, and the helpers behind the rules run once per statement, never once
 * per row. Then app.leave_attendance_deduction_days for 100 leave requests of 100 employees against every run, by the manager's and
 * HR's route. Which requests it answers for is compared by name with the rights read from the plain tables, never by a number alone.
 * Every measurement is one `POLICY_TIMING_10890 {json}` line. */
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {attendanceDeductionRevisionsTx,attendanceDeductionSettings} from '../packs/attendance/service';
import {attendanceDeductionLines} from '../packs/payroll/service';
import {createAttendanceRule} from '../core/attendance-rule';
import {createPayComponent} from '../packs/payroll/service';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,isIdentityStatement,observeStatements} from './helpers/statement-observer';
import {measureAgainWhenSlow} from './helpers/timing-retake';

const LIMITS={readMs:400,planningMs:400},GROUPS=300,PERSONAS=['group','multi','single'] as const;
const print=(value:Record<string,unknown>)=>console.log('POLICY_TIMING_10890 '+JSON.stringify(value));
let b:Base,fixture:ScaleFixture,ruleId:string,txnIds:string[];
const visible={} as Record<(typeof PERSONAS)[number],number>;
const count=async(query:ReturnType<typeof sql>)=>Number(Array.from(await owner.db.execute<{n:number}>(query))[0].n);

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();for(const code of ['attendance','payroll','typed_pay_components'])await setModule(b.tenantId,code,'active');fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const {group}=fixture.personas;
 ruleId=(await createAttendanceRule(group,{name:'Fictional group 0',description:null,status:'active',lateGracePeriodMinutes:0,lateAfterMinutes:0,lateDeductMinutes:0,includeGraceInLateness:false,earlyGracePeriodMinutes:0,earlyAfterMinutes:0,earlyDeductMinutes:0,
  includeGraceInEarlyOut:false,applyToEarlyOt:false,applyDeductions:false,otRows:[]})).id;
 const item=(await createPayComponent(group,{code:'LATE',name:'Fictional Late',label:'Fictional Late',kind:'deduction',includedInEpf:false,includedInSocsoEis:false,includedInPcb:false,includedInHrdfBase:false,isNonPayable:false,prorates:false,roundingMethod:'none',rule:{kind:'per_day',rate:100}})).id;
 await owner.client.begin(async raw=>{
  await raw`set local session_replication_role = replica`;
  await raw`insert into attendance_rule(tenant_id,name,status) select ${b.tenantId}::uuid,'Fictional group '||n,'active' from generate_series(1,${GROUPS-1}) n`;
  await raw`insert into attendance_deduction_revision(tenant_id,rule_id,ordinal,effective_from,saved_on,minutes_component_id,minutes_method,absent_component_id,created_by)
   select r.tenant_id,r.id,n,date '2025-01-01'+n*30,date '2025-01-01'+n*30,${item}::uuid,'late_in',${item}::uuid,${b.adminUserId}::uuid from attendance_rule r cross join generate_series(1,4) n where r.tenant_id=${b.tenantId}::uuid`;
  // A processed run of August for every staffed company, a line and a payslip for every employment, 20 charged dates each.
  await raw`insert into pay_period(tenant_id,company_id,period) select distinct e.tenant_id,e.company_id,'2026-08' from employment e where e.tenant_id=${b.tenantId}::uuid on conflict do nothing`;
  await raw`insert into payroll_batch(tenant_id,company_id,pay_period_id,pay_period,batch_date,status,employee_count) select p.tenant_id,p.company_id,p.id,p.period,date '2026-08-31','processed',10 from pay_period p where p.tenant_id=${b.tenantId}::uuid and p.period='2026-08'
   and not exists(select 1 from payroll_batch x where x.company_id=p.company_id and x.pay_period=p.period)`;
  await raw`insert into payslip(tenant_id,batch_id,employment_id,basic_salary,gross_pay,statutory,total_deductions,net_pay,employer_cost)
   select e.tenant_id,b.id,e.id,5000,5000,'{}'::jsonb,0,5000,5000 from employment e join payroll_batch b on b.company_id=e.company_id and b.pay_period='2026-08' where e.tenant_id=${b.tenantId}::uuid`;
  await raw`insert into payroll_individual_txn(tenant_id,batch_id,company_id,pay_period,employment_id,kind,component_id,txn_date,amount,quantity,unit,source,source_ref)
   select e.tenant_id,b.id,e.company_id,'2026-08',e.id,'deduction',${item}::uuid,date '2026-08-28',10,20,'minutes','attendance','deduction:late_early' from employment e join payroll_batch b on b.company_id=e.company_id and b.pay_period='2026-08' where e.tenant_id=${b.tenantId}::uuid`;
  await raw`insert into payroll_attendance_deduction_day(tenant_id,company_id,employment_id,txn_id,kind,attendance_date,late_in_minutes,early_out_minutes,counted,setting_revision_id)
   select t.tenant_id,t.company_id,t.employment_id,t.id,'late_early',date '2026-08-01'+n,1,0,1,(select id from attendance_deduction_revision where rule_id=${ruleId}::uuid and ordinal=1) from payroll_individual_txn t cross join generate_series(1,20) n where t.source='attendance'`;
  await raw`insert into leave_request(tenant_id,employment_id,leave_type_id,start_date,end_date,days,status) select e.tenant_id,e.id,${b.annualLeaveTypeId}::uuid,date '2026-08-05',date '2026-08-06',2,'pending' from employment e where e.tenant_id=${b.tenantId}::uuid`;
 });
 await owner.client.unsafe('analyze public.attendance_deduction_revision, public.payroll_attendance_deduction_day, public.payroll_individual_txn, public.payroll_batch, public.payslip, public.leave_request, public.employment');
 visible.group=visible.multi=await count(sql`select count(*)::int as n from payroll_attendance_deduction_day`);
 visible.single=await count(sql`select count(*)::int as n from payroll_attendance_deduction_day d where d.company_id=${fixture.singleCompanyId}::uuid`);
 expect(visible.group).toBeGreaterThanOrEqual(20_000);expect(visible.single).toBeGreaterThan(0);
 txnIds=(await owner.db.select({id:s.payrollIndividualTxn.id}).from(s.payrollIndividualTxn).where(eq(s.payrollIndividualTxn.companyId,fixture.singleCompanyId)).limit(50)).map(row=>row.id);
},600_000);
afterAll(closeAll);

/** The statements of `work` that name the new tables or the new function, timed one by one. */
async function timed<T>(label:string,work:()=>Promise<T>,about:RegExp):Promise<T>{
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
 return seen.result;
}

/** Every waiting leave request, by employee code, and by which right the administrator of one company may read it. Worked out from
 * the plain tables, without the function under test and without the access helpers behind it. */
type Asked={id:string;who:string;right:'administers the company'|'own employment'|null};
async function waitingRequests():Promise<Asked[]>{
 const parents=Array.from(await owner.db.execute<{id:string;parent:string|null}>(sql`select id,parent_company_id as parent from company where tenant_id=${b.tenantId}::uuid`));
 const below=new Set([fixture.singleCompanyId]);for(let size=0;size<below.size;){size=below.size;for(const one of parents)if(one.parent&&below.has(one.parent))below.add(one.id);}
 const [me]=await owner.db.select({person:s.appUser.personId}).from(s.appUser).where(eq(s.appUser.id,fixture.personas.single.userId!));
 // Nobody in this group reports to anybody, stands in for anybody or belongs to a department, so there is no right by those ways.
 expect([await count(sql`select count(*)::int as n from reporting_line`),await count(sql`select count(*)::int as n from assignment`)]).toEqual([0,0]);
 return Array.from(await owner.db.execute<{id:string;code:string;company:string;name:string;person:string}>(sql`select r.id,e.employee_code as code,e.company_id as company,c.legal_name as name,e.person_id as person
  from leave_request r join employment e on e.id=r.employment_id join company c on c.id=e.company_id where r.tenant_id=${b.tenantId}::uuid and r.status='pending' order by e.employee_code`))
  .map((row):Asked=>({id:row.id,who:`${row.code} · ${row.name}`,right:below.has(row.company)?'administers the company':row.person===me.person?'own employment':null}));
}
/** The requests the function answers for, one row for each answer, and the dates it says were counted. */
async function answersFor(as:SessionContext,requests:readonly Asked[]){
 const runs=(await owner.db.select({id:s.payrollBatch.id}).from(s.payrollBatch).where(eq(s.payrollBatch.payPeriod,'2026-08'))).map(row=>row.id),list=(ids:readonly string[])=>sql`ARRAY(select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))::uuid[]`;
 return withTenant({...as},async tx=>Array.from(await tx.execute<{request_id:string;counted_dates:string[]}>(sql`select request_id,counted_dates from app.leave_attendance_deduction_days(${list(requests.map(row=>row.id))},${list(runs)})`)));
}
/** Named and sorted, not counted and not a set: a request that is missing, comes twice or comes without a right is a difference. */
const named=(requests:readonly Asked[],ids:readonly string[])=>{const byId=new Map(requests.map(row=>[row.id,row]));return ids.map(id=>{const row=byId.get(id);return row?`${row.who} · ${row.right??'NO RIGHT'}`:id;}).sort();};

describe('10890: the rules of the attendance deductions at group scale',()=>{
 it('the settings of one group, and of every group',async()=>{
  for(const persona of PERSONAS){
   const one=await timed(`settings ${persona}`,()=>attendanceDeductionSettings(fixture.personas[persona],ruleId),/attendance_deduction_revision/);expect(one.history,persona).toHaveLength(4);
   const all=await timed(`every setting ${persona}`,()=>withTenant({...fixture.personas[persona]},tx=>attendanceDeductionRevisionsTx(tx,{tenantId:b.tenantId})),/attendance_deduction_revision/);expect(all.length,persona).toBeGreaterThanOrEqual(4*GROUPS);
  }
 },300_000);
 it('the dates behind 50 opened lines',async()=>{
  for(const persona of PERSONAS){const lines=await timed(`lines ${persona}`,()=>attendanceDeductionLines(fixture.personas[persona],txnIds),/payroll_attendance_deduction_day/);expect(Object.keys(lines).sort(),persona).toEqual([...txnIds].sort());expect(Object.values(lines).every(line=>line.days.length===20)).toBe(true);}
 },300_000);
 it('every charged date the session may read',async()=>{
  for(const persona of PERSONAS)expect(await timed(`dates ${persona}`,()=>withTenant({...fixture.personas[persona]},async tx=>Array.from(await tx.execute<{n:number}>(sql`select count(*)::int as n from payroll_attendance_deduction_day`))[0].n),/payroll_attendance_deduction_day/),persona).toBe(visible[persona]);
 },300_000);
 it('a leave decision is answered for exactly the requests the session may read: every request of the group, each by its right',async()=>{
  const requests=await waitingRequests(),allowed=requests.filter(row=>row.right),answers=(await answersFor(fixture.personas.single,requests)).map(row=>row.request_id);
  const got=named(requests,answers);print({label:'every request single',asked:requests.length,answered:answers.length,twice:answers.length-new Set(answers).size,outside:got.filter(row=>!row.endsWith('administers the company'))});
  expect(got).toEqual(named(requests,allowed.map(row=>row.id)));
  // The administrator is employed by the group company, which they do not administer: they read their own request there, and no colleague's.
  expect(allowed.filter(row=>row.right==='own employment').map(row=>row.who)).toEqual(['FX-SGL1 · Acme Sdn Bhd']);
 },300_000);
 it('what a leave decision asks, for 100 requests at once',async()=>{
  // Always the same people: the administrator's own request, every request of their company, and others by employee code. Ids are random.
  const all=await waitingRequests(),of=(right:Asked['right'])=>all.filter(row=>row.right===right),requests=[...of('own employment'),...of('administers the company'),...of(null)].slice(0,100);
  expect(requests).toHaveLength(100);expect(new Set(requests.map(row=>row.right))).toEqual(new Set(['own employment','administers the company',null]));
  for(const persona of PERSONAS){
   const rows=await timed(`leave ${persona}`,()=>answersFor(fixture.personas[persona],requests),/leave_attendance_deduction_days/);
   expect(named(requests,rows.map(row=>row.request_id)),persona).toEqual(named(requests,requests.filter(row=>persona!=='single'||row.right).map(row=>row.id)));
   expect(rows.every(row=>JSON.stringify(row.counted_dates)===JSON.stringify(['2026-08-05','2026-08-06'])),persona).toBe(true);
  }
 },300_000);
});
