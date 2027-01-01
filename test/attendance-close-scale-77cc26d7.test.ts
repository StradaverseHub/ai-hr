/** Board 77cc26d7, step 2 — closing attendance for 5,000 employees and 31 days (155,000 dates), and what the lock costs everybody else.
 *
 * The company is the one of test/helpers/attendance-pay-scale-fixture.ts. Measured with the real services and the real worker, and printed as
 * ATTENDANCE_CLOSE_SCALE, then json:
 *  - the check, the close, a close that is stopped half way and started again from the same check, and the status of 200 employees;
 *  - a clock-in and a clock-out of today, and an import of 2,000 clockings for 1,000 employees: with the triggers switched off, with them on
 *    while nobody has ever closed, with 155,000 closed dates, and (the clockings) while the close is storing;
 *  - the time that the triggers themselves take, as the database counts it, for one row and for 5,000 rows in one statement.
 * All names are invented. */
import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import {addImportedPunchesBatchTx,withClockingImportWrite} from '../core/attendance';
import type {CloseAttendanceResult} from '../lib/attendance-close';
import {attendanceCloseStates,checkIn,checkOut,startAttendanceClose,startAttendanceCloseCheck,stopAttendanceClose,storedCloseDays,unlockAttendance} from '../packs/attendance/service';
import {closeAll,entitledCtx,migrateTestDb,owner} from './harness';
import {jobToEnd,personWith,statesOf} from './helpers/attendance-close-fixture';
import {may} from './helpers/attendance-deduction-fixture';
import {attendancePayScale} from './helpers/attendance-pay-scale-fixture';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {observeStatements} from './helpers/statement-observer';

const EMPLOYEES=5_000,DATES=31,STOP_AT=1_500,CLOCKINGS=25,IMPORTED=1_000,MAY={from:may(1),to:may(31)};
const WATCHED=['attendance','attendance_punch','attendance_correction','attendance_day_adjustment','attendance_overtime_source','roster_assignment','employment_shift_arrangement','toil_accrual'];
const hrDay=createPinnedHrDay();
beforeAll(migrateTestDb);afterAll(async()=>{hrDay.release();await closeAll();});

const median=(values:number[])=>{const sorted=[...values].sort((a,b)=>a-b);return Math.round(sorted[Math.floor(sorted.length/2)]*10)/10;};
const triggers=async(state:'enable'|'disable')=>{for(const table of WATCHED)for(const event of ['insert','update','delete'])await owner.client.unsafe(`alter table ${table} ${state} trigger zz_attendance_closed_${event}`);};
const counted=async()=>(await owner.client<{results:number;revision:number;late:number;early:number;absent:number;overtime:number;lines:number}[]>`select count(*)::int as results,max(revision) as revision,sum(late_in)::int as late,sum(early_out)::int as early,count(*) filter(where absent)::int as absent,
  (select sum(l.quantity::numeric)::int from attendance_close_line l join employment le on le.id=l.employment_id where le.employee_code like 'SCALE%' and l.category='overtime') as overtime,(select count(*)::int from attendance_close_line) as lines from attendance_close_result r join employment e on e.id=r.employment_id where e.employee_code like 'SCALE%'`)[0];

it('5,000 employees and 31 days are closed by short steps, once, and a clocking or an import costs what it did',async()=>{
 hrDay.pin();const {f,modelId,buildMs}=await attendancePayScale({employees:EMPLOYEES,unsent:1_000,history:4,day:hrDay.day});
 const ctx:SessionContext={...await entitledCtx(f.b),grants:[{role:'hr_admin',companyId:null}]} as SessionContext,today=hrDay.day(0),report:Record<string,unknown>={employees:EMPLOYEES,dates:EMPLOYEES*DATES,buildMs};
 const ids=(await owner.client<{id:string}[]>`select id from employment where employee_code like 'SCALE%' order by employee_code`).map(row=>row.id);expect(ids).toHaveLength(EMPLOYEES);

 // ── What the lock costs others. Each measure takes employees and dates of its own. ──
 let next=0;
 const clockings=async(name:string)=>{
  const inMs:number[]=[],outMs:number[]=[];
  for(const employmentId of ids.slice(next,next+=CLOCKINGS)){
   let began=performance.now();await checkIn(ctx,{employmentId,date:today,time:'08:55'});inMs.push(performance.now()-began);
   began=performance.now();await checkOut(ctx,{employmentId,date:today,time:'11:30'});outMs.push(performance.now()-began);
  }
  const figures={clockInMs:median(inMs),clockOutMs:median(outMs),slowestMs:Math.round(Math.max(...inMs,...outMs))};report[`clockings, ${name}`]=figures;return figures;
 };
 let back=0;
 const imported=async(name:string)=>{
  const day=hrDay.day(-(++back)),days=ids.slice(-IMPORTED).map(employmentId=>({employmentId,day,punches:[{time:'09:00',direction:'in' as const},{time:'18:00',direction:'out' as const}]}));
  const began=performance.now();await withClockingImportWrite(ctx,tx=>addImportedPunchesBatchTx(tx,ctx,{runId:randomUUID(),days}));const ms=Math.round(performance.now()-began);
  report[`import of ${IMPORTED*2} clockings, ${name}`]=Math.min(ms,(report[`import of ${IMPORTED*2} clockings, ${name}`] as number|undefined)??Infinity);return ms;
 };
 /** The database's own count of the time in the lock's triggers, for a statement in the application role that is then taken back. */
 const TAKEN_BACK=new Error('taken back on purpose');
 const triggerMs=async(name:string,statement:ReturnType<typeof sql>)=>{
  const seen:number[]=[];let rows=0;
  for(let round=0;round<4;round++)await withTenant(ctx,async tx=>{
   const [plan]=await tx.execute<Record<string,[{Plan:{Plans?:{'Actual Rows':number}[]};Triggers?:{'Trigger Name':string;Time:number}[]}]>>(sql`explain (analyze,format json) ${statement}`),root=plan['QUERY PLAN'][0];
   const own=(root.Triggers??[]).filter(row=>row['Trigger Name'].startsWith('zz_attendance_closed'));expect(own,name).toHaveLength(1);rows=root.Plan.Plans?.[0]['Actual Rows']??0;
   if(round)seen.push(own[0].Time);throw TAKEN_BACK;
  }).catch(error=>{if(error!==TAKEN_BACK)throw error;});
  const ms=Math.round([...seen].sort((a,b)=>a-b)[1]*1000)/1000;report[`triggers, ${name}`]={rows,ms};return {rows,ms};
 };
 const oneRow=sql`insert into attendance(tenant_id,employment_id,attendance_date,status,day_type) values(${ctx.tenantId}::uuid,${ids[EMPLOYEES-IMPORTED-1]}::uuid,${hrDay.day(-40)}::date,'present','workday')`;
 const manyRows=sql`insert into attendance(tenant_id,employment_id,attendance_date,status,day_type) select tenant_id,id,${hrDay.day(-40)}::date,'present','workday' from employment where employee_code like 'SCALE%' and tenant_id=${ctx.tenantId}::uuid`;
 const manyChanged=sql`update attendance set late_minutes=late_minutes+1 where tenant_id=${ctx.tenantId}::uuid and attendance_date=${hrDay.day(-1)}::date`;

 await clockings('warming up');await imported('warming up');
 await triggers('disable');const without=await clockings('no lock');await imported('no lock');await triggers('enable');
 const unused=await clockings('lock, nobody closed');await imported('lock, nobody closed');
 await triggers('disable');await imported('no lock');await triggers('enable');await imported('lock, nobody closed');
 const before={one:await triggerMs('one new day, nobody closed',oneRow),many:await triggerMs('5,000 new days, nobody closed',manyRows)};expect(before.many.rows).toBe(EMPLOYEES);

 // ── The check. ──
 const all={companyIds:[f.b.companyId],...MAY};let began=performance.now();
 const {jobId:checkId}=await startAttendanceCloseCheck(ctx,all),checked=await jobToEnd(checkId);
 expect(checked.state,checked.error??'').toBe('completed');report.check={ms:Math.round(performance.now()-began),steps:checked.steps,counters:checked.counters};
 // Everybody of the copies, and the one clocked model employee. Nobody has an open item.
 expect(checked.counters).toMatchObject({employees:EMPLOYEES+1,days:(EMPLOYEES+1)*DATES,ready:EMPLOYEES+1,missingClock:0,open:0,closed:0});

 // ── The close, stopped half way, while people clock in and out. ──
 began=performance.now();const first=await startAttendanceClose(ctx,{checkId});let stopped=false,during:Promise<unknown>|null=null;
 const progress=async()=>Number((await owner.client<{closed:number}[]>`select coalesce((counters->>'closed')::int,0) as closed from bulk_job where id=${first.jobId}::uuid`)[0].closed);
 const half=await jobToEnd(first.jobId,async tick=>{
  if(tick%5)return;const closed=await progress();
  if(closed&&!during)during=clockings('while the close is storing');
  if(closed>=STOP_AT&&!stopped){stopped=true;await stopAttendanceClose(ctx,first.jobId);}
 });
 await during;expect(during).not.toBeNull();expect(half.state).toBe('cancelled');const kept=await statesOf(ctx.tenantId),done=(kept.closed??0)/DATES;
 expect(done).toBeGreaterThanOrEqual(STOP_AT);expect(done).toBeLessThanOrEqual(EMPLOYEES);expect(kept).toEqual({closed:done*DATES,open:(EMPLOYEES+1-done)*DATES});
 report['close, stopped']={ms:Math.round(performance.now()-began),employees:done};

 // ── Started again from the same check: the rest, and nobody twice. ──
 began=performance.now();const second=await startAttendanceClose(ctx,{checkId}),ended=await jobToEnd(second.jobId);expect(ended.state,ended.error??'').toBe('completed');
 const [{metrics}]=await owner.client<{metrics:Record<string,unknown>}[]>`select metrics from bulk_job where id=${second.jobId}::uuid`;
 report['close, the rest']={ms:Math.round(performance.now()-began),steps:ended.steps,employees:(ended.result as CloseAttendanceResult).employees,metrics};
 expect(ended.result).toMatchObject({employees:EMPLOYEES+1-done,days:(EMPLOYEES+1-done)*DATES,open:0,changed:[],failed:0});expect(await statesOf(ctx.tenantId)).toEqual({closed:(EMPLOYEES+1)*DATES});
 // Counted by hand from the fixture, for the copied employees: 60 minutes late, 90 early, one absence and 6 hours of overtime each.
 expect(await counted()).toMatchObject({results:EMPLOYEES*DATES,revision:1,late:EMPLOYEES*60,early:EMPLOYEES*90,absent:EMPLOYEES,overtime:EMPLOYEES*6});
 expect(new Set((await storedCloseDays(ctx,{employmentIds:[modelId,ids[0]],...MAY})).map(day=>day.employmentId)).size).toBe(2);

 // ── With everything closed: the same measures again, and the status of a page. ──
 await owner.client.unsafe('analyze attendance_close, attendance_close_result, attendance_close_line');
 const closed=await clockings('155,000 dates closed');await imported('155,000 dates closed');await imported('155,000 dates closed');
 const after={one:await triggerMs('one new day, 155,000 dates closed',oneRow),many:await triggerMs('5,000 new days, 155,000 dates closed',manyRows),changed:await triggerMs('1,000 changed days, 155,000 dates closed',manyChanged)};
 const page=ids.slice(0,200);await attendanceCloseStates(ctx,{employmentIds:page,...MAY});const states=await observeStatements(()=>attendanceCloseStates(ctx,{employmentIds:page,...MAY}));
 report['status of 200 employees']={ms:Math.round(states.ms),statements:states.statements.length};expect([...states.result!.values()].every(row=>row.status==='closed'&&row.closed===DATES)).toBe(true);
 const top=await personWith(f,'super_admin');began=performance.now();const unlocked=await unlockAttendance(top,{employmentIds:page,...MAY,reason:'Fictional reason'});report['unlock of 200 employees']={ms:Math.round(performance.now()-began),days:unlocked.days};expect(unlocked.days).toBe(200*DATES);

 console.log('ATTENDANCE_CLOSE_SCALE '+JSON.stringify(report));
 if(process.env.AIHR_FOCUSED_EVIDENCE_DIR)writeFileSync(join(process.env.AIHR_FOCUSED_EVIDENCE_DIR,'77cc26d7-attendance-close-scale.json'),JSON.stringify(report,null,2));
 // The lock itself is counted by the database, so a slow runner cannot hide it. The clockings have room for the noise of a runner.
 for(const one of [before.one,after.one])expect(one.ms).toBeLessThan(5);for(const many of [before.many,after.many,after.changed])expect(many.ms).toBeLessThan(500);
 for(const figures of [unused,closed]){expect(figures.clockInMs).toBeLessThan(without.clockInMs*1.5+30);expect(figures.clockOutMs).toBeLessThan(without.clockOutMs*1.5+30);}
 expect(states.ms).toBeLessThan(2_000);
 // Two thirds of the 25 minutes of a run: building the company, every measure and both closes.
},1_000_000);
