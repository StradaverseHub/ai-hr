/** ADR 0181 access-rule timing for migration 10640 (db/migrations/10640_overtime_application.sql, board 9f7e15ef stage 2), on the
 * fictional 71-company / 1,000-employment group fixture (buildScaleFixture) with 3 applications of 4 dates for every
 * employment (3,000 applications, 12,000 dates), one file for every application, and one ordinary request with a file for every
 * employment. Every employment has a payslip in four closed months.
 *
 * 10640 creates a table with its own rules, one new read rule on the file table and one reader function; it changes no existing
 * rule, so there is no old text to compare: the new text is timed alone with EXPLAIN ANALYZE on the statements the product
 * sends. The rules ask the tenant and the visible employments once per statement and the file rule asks the dates of that
 * one application, never a function with a column of the row. Every plan is printed as one `POLICY_TIMING_10640 {json}` line.
 * All names are invented. */
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {getAttendanceCorrectionAttachment,listAttendanceCorrections} from '../core/attendance';
import {closedOvertimeDatesTx} from '../packs/payroll/service';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,isIdentityStatement,observeStatements,type Captured} from './helpers/statement-observer';
import {measureAgainWhenSlow} from './helpers/timing-retake';

const LIMITS={executionMs:400,planningMs:400},APPLICATIONS=3,DATES=4,CLOSED=['2027-02','2027-03','2027-04','2027-05'];
let b:Base,other:Base,fixture:ScaleFixture,sample:{application:string;correction:string;employment:string},ordinary:string;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();other=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 // Rows only: the submission triggers and routes are not what is timed here.
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  await tx`insert into overtime_application(tenant_id,employment_id,from_date,to_date,reason,submitted_by_user_id)
   select ${b.tenantId}::uuid,e.id,'2026-03-01'::date+n*30,'2026-03-01'::date+n*30+${DATES-1}::int,'Fictional month end',${b.adminUserId}::uuid
   from employment e cross join generate_series(0,${APPLICATIONS-1}::int) n where e.tenant_id=${b.tenantId}::uuid`;
  await tx`insert into attendance_correction(tenant_id,employment_id,attendance_date,requested_ot_minutes,planned_start_time,planned_end_time,reason,status,request_kind,overtime_application_id)
   select a.tenant_id,a.employment_id,a.from_date+d,120,'17:30','19:30',a.reason,case when d=0 then 'pending' else 'approved' end::attendance_correction_status,'self_overtime',a.id
   from overtime_application a cross join generate_series(0,${DATES-1}::int) d`;
  await tx`insert into attendance_correction_attachment(tenant_id,attendance_correction_id,overtime_application_id,employment_id,content,file_name,mime_type,size_bytes)
   select c.tenant_id,c.id,c.overtime_application_id,c.employment_id,convert_to('fictional','UTF8'),'fictional.pdf','application/pdf',9
   from attendance_correction c join overtime_application a on a.id=c.overtime_application_id and a.from_date=c.attendance_date`;
  // And one ordinary request with a file for every employment, as they are filed today.
  await tx`insert into attendance_correction(tenant_id,employment_id,attendance_date,requested_ot_minutes,planned_start_time,planned_end_time,reason,status,request_kind)
   select ${b.tenantId}::uuid,e.id,'2026-02-01',120,'17:30','19:30','Fictional ordinary request','approved','self_overtime' from employment e where e.tenant_id=${b.tenantId}::uuid`;
  await tx`insert into attendance_correction_attachment(tenant_id,attendance_correction_id,employment_id,content,file_name,mime_type,size_bytes)
   select c.tenant_id,c.id,c.employment_id,convert_to('fictional','UTF8'),'ordinary.pdf','application/pdf',9
   from attendance_correction c where c.tenant_id=${b.tenantId}::uuid and c.overtime_application_id is null and c.attendance_date='2026-02-01'`;
  // Everybody was paid in four closed months around the dates the closed months are asked for.
  await tx`insert into pay_period(tenant_id,company_id,period,status)
   select ${b.tenantId}::uuid,c.id,m,'closed' from company c cross join unnest(${CLOSED}::text[]) m where c.tenant_id=${b.tenantId}::uuid`;
  await tx`insert into payroll_batch(tenant_id,company_id,pay_period_id,pay_period,batch_date,status)
   select p.tenant_id,p.company_id,p.id,p.period,(p.period||'-25')::date,'closed' from pay_period p where p.tenant_id=${b.tenantId}::uuid and p.period=any(${CLOSED}::text[])`;
  await tx`insert into payslip(tenant_id,batch_id,employment_id,basic_salary,gross_pay,statutory,total_deductions,net_pay,employer_cost)
   select r.tenant_id,r.id,e.id,6000,6400,'{}'::jsonb,900,5500,7100 from payroll_batch r join employment e on e.company_id=r.company_id and e.tenant_id=r.tenant_id
   where r.tenant_id=${b.tenantId}::uuid and r.pay_period=any(${CLOSED}::text[])`;
 });
 await owner.db.execute(sql`analyze public.overtime_application, public.attendance_correction, public.attendance_correction_attachment,
  public.pay_period, public.payroll_batch, public.payslip`);
 const [row]=await owner.db.execute<{application:string;correction:string;employment:string}>(sql`select a.id application,c.id correction,a.employment_id employment
  from overtime_application a join attendance_correction c on c.overtime_application_id=a.id and c.attendance_date=a.to_date
  join employment e on e.id=a.employment_id where e.company_id=${fixture.singleCompanyId}::uuid order by a.id limit 1`);
 sample=row;
 const [one]=await owner.db.execute<{id:string}>(sql`select id from attendance_correction where employment_id=${sample.employment}::uuid and attendance_date='2026-02-01'`);
 ordinary=one.id;
},300_000);
afterAll(closeAll);

async function timed(label:string,statements:readonly Captured[],read:RegExp,count=1){
 await measureAgainWhenSlow(label,async within=>{
  // The whole statement is matched; the explained row carries only its first characters.
  const reads=(await explainStatements(statements)).filter(row=>read.test(statements[row.ordinal-1].sql));
  expect(reads.length,label+': the statements timed').toBe(count);
  for(const row of reads){
   console.log('POLICY_TIMING_10640 '+JSON.stringify({label,executionMs:row.executionMs,planningMs:row.planningMs,hotspots:row.hotspots.slice(0,4)}));
   expect(row.error,label).toBeUndefined();
   within(label+': execution ms',row.executionMs!,LIMITS.executionMs);
   within(label+': planning ms',row.planningMs!,LIMITS.planningMs);
  }
 });
}

/** Execution times of the same captured reads with and without the new rule on the file table, in one transaction that is
 * rolled back; each read runs `RUNS` times, the two ways in turn, and the median counts. */
const RUNS=7;
async function withAndWithout(statements:readonly Captured[],read:RegExp){
 const ms={with:[] as number[],without:[] as number[]},median=(all:number[])=>[...all].sort((x,y)=>x-y)[Math.floor(all.length/2)];
 const undo=new Error('undo');
 await owner.client.begin(async tx=>{
  const replay=async(into:number[])=>{
   let total=0;
   for(const {sql:text,params} of statements){
    if(isIdentityStatement(text)){await tx.unsafe(text,params as never[]);continue;}
    if(!read.test(text))continue;
    const [row]=await tx.unsafe(`explain (analyze, format json) ${text}`,params as never[]);
    total+=(row as unknown as {'QUERY PLAN':[{'Execution Time':number}]})['QUERY PLAN'][0]['Execution Time'];
   }
   into.push(total);
  };
  for(let i=0;i<RUNS;i++){
   await tx`set local role ai_hr_app`;await replay(ms.with);await tx`reset role`;
   await tx.savepoint(async sp=>{
    await sp`drop policy overtime_application_attachment_read on public.attendance_correction_attachment`;
    await sp`set local role ai_hr_app`;await replay(ms.without);
    throw undo;
   }).catch(error=>{if(error!==undo)throw error;});
   await tx`reset role`;
  }
  throw undo;
 }).catch(error=>{if(error!==undo)throw error;});
 return{with:median(ms.with),without:median(ms.without)};
}

describe('10640: the overtime application rules at group scale',()=>{
 it('the application rows of everybody a reader sees',async()=>{
  for(const persona of ['group','multi','single'] as const){
   const ctx:SessionContext={...fixture.personas[persona]};
   const run=await observeStatements(()=>withTenant(ctx,tx=>tx.select({id:s.overtimeApplication.id}).from(s.overtimeApplication)));
   if(persona==='single')expect(run.result.length).toBeLessThan(500);else expect(run.result.length).toBeGreaterThanOrEqual(1000*APPLICATIONS);
   await timed('applications '+persona,run.statements,/from "overtime_application"/);
  }
 },300_000);
 it('one file, opened from another date of its application',async()=>{
  for(const persona of ['group','multi','single'] as const){
   const ctx:SessionContext={...fixture.personas[persona]},run=await observeStatements(()=>getAttendanceCorrectionAttachment(ctx,sample.correction));
   expect(run.result?.fileName,persona).toBe('fictional.pdf');
   // The date's own file is asked for first, and then the application's.
   await timed('file '+persona,run.statements,/attendance_correction_attachment/,2);
  }
 },300_000);
 it('an ordinary file opens as fast as without the new rule, for every kind of reader',async()=>{
  for(const persona of ['group','multi','single'] as const){
   const ctx:SessionContext={...fixture.personas[persona]},run=await observeStatements(()=>getAttendanceCorrectionAttachment(ctx,ordinary));
   expect(run.result?.fileName,persona).toBe('ordinary.pdf');
   const files=run.statements.filter(statement=>/attendance_correction_attachment/.test(statement.sql));
   expect(files,'one read, by the request itself').toHaveLength(1);
   const ms=await withAndWithout(run.statements,/attendance_correction_attachment/);
   console.log('POLICY_TIMING_10640_ORDINARY '+JSON.stringify({persona,...ms}));
   // Both are a few milliseconds; the allowance is for the clock, not for another way of reading.
   expect(ms.with,persona+': with the new rule').toBeLessThanOrEqual(ms.without*1.5+2);
   await timed('ordinary file '+persona,run.statements,/attendance_correction_attachment/,1);
  }
 },300_000);
 it('whether each request of the approvals list has a file: asked for the rows shown, by application',async()=>{
  const ctx:SessionContext={...fixture.personas.single},mine=await withTenant(ctx,tx=>tx.select({id:s.attendanceCorrection.id}).from(s.attendanceCorrection).where(sql`status='pending'`).limit(25));
  const run=await observeStatements(()=>listAttendanceCorrections(ctx,{requestIds:mine.map(row=>row.id)}));
  expect(run.result.length).toBe(mine.length);expect(run.result.every(row=>row.hasAttachment)).toBe(true);
  await timed('files of 25 requests',run.statements,/attendance_correction_attachment/);
 },300_000);
 it('the closed pay months of one employment, and none for an employment the reader cannot see',async()=>{
  const dates=Array.from({length:14},(_,i)=>`2027-03-${String(i+1).padStart(2,'0')}`);
  for(const [label,ctx,employment] of [['single',fixture.personas.single,sample.employment],['group',fixture.personas.group,sample.employment],['stranger',adminCtx(other),sample.employment]] as const){
   const run=await observeStatements(()=>withTenant({...ctx},tx=>closedOvertimeDatesTx(tx,employment,dates)));
   // Every date lies in a closed month of that employment, so the readers who see it get them all.
   expect([...run.result].sort(),label).toEqual(label==='stranger'?[]:dates);
   await timed('closed months '+label,run.statements,/overtime_closed_pay_months/);
  }
 },300_000);
 it('another customer\'s administrator reads no application and no file',async()=>{
  const run=await observeStatements(()=>withTenant(adminCtx(other),async tx=>[...await tx.select({id:s.overtimeApplication.id}).from(s.overtimeApplication),...await tx.select({id:s.attendanceCorrectionAttachment.id}).from(s.attendanceCorrectionAttachment)]));
  expect(run.result).toEqual([]);
  await timed('stranger',run.statements,/from "overtime_application"|from "attendance_correction_attachment"/,2);
 },300_000);
});
