/** Board 77cc26d7, step 2 — closing attendance for 5,000 employees and 31 days (155,000 dates), and what the lock costs everybody else.
 *
 * The company is the one of test/helpers/attendance-pay-scale-fixture.ts. Measured with the real services and the real worker. Every figure is
 * printed as soon as it is known, as ATTENDANCE_CLOSE_SCALE and json, so that a run that ends early still says how far it came:
 *  - one question of the check for 25, 50, 100 and 200 employees, which the close asks again before it stores, with its slowest statements;
 *  - the check, the close, a close that is stopped half way and started again from the same check, and the status of 200 employees;
 *  - a clock-in and a clock-out of today, and an import of 200 clockings for 100 employees: with the triggers switched off, with them on
 *    while nobody has ever closed, with 155,000 closed dates, and (the clockings) while the close is storing;
 *    A single clocking above 0.6 s also prints the statements that it waited for longest;
 *  - the time that the triggers themselves take, as the database counts it, for one row and for 5,000 rows in one statement.
 *
 * The limits are set from the runs 53205046538 and 53219369559 (2 January 2027), and the measured value stands beside each. None is ten times
 * what was measured.
 * All names are invented. */
import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,expect,it} from 'vitest';
import {client,withTenant,type SessionContext} from '../db/client';
import {addImportedPunchesBatchTx,withClockingImportWrite} from '../core/attendance';
import type {CloseAttendanceResult} from '../lib/attendance-close';
import {checkAttendanceCloseTx} from '../packs/attendance/close-check';
import {attendanceCloseStates,checkIn,checkOut,startAttendanceClose,startAttendanceCloseCheck,stopAttendanceClose,storedCloseDays,unlockAttendance} from '../packs/attendance/service';
import {closeAll,entitledCtx,migrateTestDb,owner} from './harness';
import {jobToEnd,personWith,statesOf} from './helpers/attendance-close-fixture';
import {may} from './helpers/attendance-deduction-fixture';
import {attendancePayScale} from './helpers/attendance-pay-scale-fixture';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {explainStatements,observeStatements} from './helpers/statement-observer';

const EMPLOYEES=5_000,DATES=31,STOP_AT=1_500,CLOCKINGS=15,IMPORTED=100,MAY={from:may(1),to:may(31)};
const WATCHED=['attendance','attendance_punch','attendance_correction','attendance_day_adjustment','attendance_overtime_source','roster_assignment','employment_shift_arrangement','toil_accrual'];
const hrDay=createPinnedHrDay();
beforeAll(migrateTestDb);afterAll(async()=>{hrDay.release();await closeAll();});

const median=(values:number[])=>{const sorted=[...values].sort((a,b)=>a-b);return Math.round(sorted[Math.floor(sorted.length/2)]*10)/10;};
const triggers=async(state:'enable'|'disable')=>{for(const table of WATCHED)for(const event of ['insert','update','delete'])await owner.client.unsafe(`alter table ${table} ${state} trigger zz_attendance_closed_${event}`);};
const counted=async()=>(await owner.client<{results:number;revision:number;late:number;early:number;absent:number;overtime:number;lines:number}[]>`select count(*)::int as results,max(revision) as revision,sum(late_in)::int as late,sum(early_out)::int as early,count(*) filter(where absent)::int as absent,
  (select sum(l.quantity::numeric)::int from attendance_close_line l join employment le on le.id=l.employment_id where le.employee_code like 'SCALE%' and l.category='overtime') as overtime,(select count(*)::int from attendance_close_line) as lines from attendance_close_result r join employment e on e.id=r.employment_id where e.employee_code like 'SCALE%'`)[0];

it('5,000 employees and 31 days are closed by short steps, once, and a clocking or an import costs what it did',async()=>{
 hrDay.pin();const {f,modelId,buildMs}=await attendancePayScale({employees:EMPLOYEES,unsent:1_000,history:4,day:hrDay.day});
 const ctx:SessionContext={...await entitledCtx(f.b),grants:[{role:'hr_admin',companyId:null}]} as SessionContext,today=hrDay.day(0),report:Record<string,unknown>={};
 const note=(name:string,figure:unknown)=>{report[name]=figure;console.log('ATTENDANCE_CLOSE_SCALE '+JSON.stringify({[name]:figure}));
  if(process.env.AIHR_FOCUSED_EVIDENCE_DIR)writeFileSync(join(process.env.AIHR_FOCUSED_EVIDENCE_DIR,'77cc26d7-attendance-close-scale.json'),JSON.stringify(report,null,2));};
 note('company',{employees:EMPLOYEES,dates:EMPLOYEES*DATES,buildMs});
 /** How far a job is, every half minute. */
 const watched=(name:string)=>{let last=performance.now();const began=last;return async(tick:number)=>{if(performance.now()-last<30_000)return;last=performance.now();
  const [row]=await owner.client<{counters:unknown;applied:number}[]>`select j.counters,(select count(*)::int from bulk_job_step s where s.job_id=j.id and s.state='applied') as applied from bulk_job j order by j.created_at desc limit 1`;
  console.log('ATTENDANCE_CLOSE_SCALE_PROGRESS '+JSON.stringify({name,seconds:Math.round((last-began)/1000),tick,...row}));};};
 const ids=(await owner.client<{id:string}[]>`select id from employment where employee_code like 'SCALE%' order by employee_code`).map(row=>row.id);expect(ids).toHaveLength(EMPLOYEES);

 // ── What the lock costs others. Each measure takes employees and dates of its own. ──
 /** How long a clocking took. One that took long also says for which statements it waited: from when each was sent until the next one was. */
 const SLOW_MS=600;
 const timed=async(what:string,work:()=>Promise<unknown>)=>{
  const options=(client as unknown as {options:{debug?:unknown}}).options,previous=options.debug,sent:{connection:number;sql:string;at:number}[]=[];
  options.debug=(connection:number,text:string)=>{sent.push({connection,sql:text.replace(/\s+/g,' ').trim().slice(0,200),at:performance.now()});};
  const began=performance.now();try{await work();}finally{options.debug=previous;}const ended=performance.now(),ms=ended-began;
  if(ms>SLOW_MS){const waits=sent.map((one,at)=>({...one,ms:Math.round((sent.slice(at+1).find(later=>later.connection===one.connection)?.at??ended)-one.at),afterMs:Math.round(one.at-began)}));
   console.log('ATTENDANCE_CLOSE_SCALE_SLOW '+JSON.stringify({what,ms:Math.round(ms),statements:sent.length,longest:waits.sort((a,b)=>b.ms-a.ms).slice(0,4).map(({connection,sql,ms,afterMs})=>({connection,ms,afterMs,sql}))}));}
  return ms;
 };
 let next=0;
 const clockings=async(name:string)=>{
  const inMs:number[]=[],outMs:number[]=[];
  for(const employmentId of ids.slice(next,next+=CLOCKINGS)){
   inMs.push(await timed(`clock-in, ${name}`,()=>checkIn(ctx,{employmentId,date:today,time:'08:55'})));
   outMs.push(await timed(`clock-out, ${name}`,()=>checkOut(ctx,{employmentId,date:today,time:'11:30'})));
  }
  const figures={clockInMs:median(inMs),clockOutMs:median(outMs),slowestMs:Math.round(Math.max(...inMs,...outMs))};note(`clockings, ${name}`,figures);return figures;
 };
 let back=0;const fastest=new Map<string,number>();
 const imported=async(name:string)=>{
  const day=hrDay.day(-(++back)),days=ids.slice(-IMPORTED).map(employmentId=>({employmentId,day,punches:[{time:'09:00',direction:'in' as const},{time:'18:00',direction:'out' as const}]}));
  const began=performance.now();await withClockingImportWrite(ctx,tx=>addImportedPunchesBatchTx(tx,ctx,{runId:randomUUID(),days}));const ms=Math.round(performance.now()-began);
  fastest.set(name,Math.min(ms,fastest.get(name)??Infinity));note(`import of ${IMPORTED*2} clockings, ${name}`,fastest.get(name));
 };
 /** The database's own count of the time in the lock's triggers, for a statement in the application role that is then taken back. */
 const TAKEN_BACK=new Error('taken back on purpose');
 const triggerMs=async(name:string,statement:ReturnType<typeof sql>)=>{
  const seen:number[]=[];let rows=0;
  for(let round=0;round<4;round++)await withTenant(ctx,async tx=>{
   const [plan]=await tx.execute<Record<string,[{Plan:{Plans?:{'Parent Relationship':string;'Actual Rows':number}[]};Triggers?:{'Trigger Name':string;Time:number}[]}]>>(sql`explain (analyze,format json) ${statement}`),root=plan['QUERY PLAN'][0];
   const own=(root.Triggers??[]).filter(row=>row['Trigger Name'].startsWith('zz_attendance_closed'));expect(own,name).toHaveLength(1);rows=root.Plan.Plans?.find(plan=>plan['Parent Relationship']==='Outer')?.['Actual Rows']??0;
   if(round)seen.push(own[0].Time);throw TAKEN_BACK;
  }).catch(error=>{if(error!==TAKEN_BACK)throw error;});
  const ms=Math.round([...seen].sort((a,b)=>a-b)[1]*1000)/1000;note(`triggers, ${name}`,{rows,ms});return {rows,ms};
 };
 const oneRow=sql`insert into attendance(tenant_id,employment_id,attendance_date,status,day_type) values(${ctx.tenantId}::uuid,${ids[EMPLOYEES-IMPORTED-1]}::uuid,${hrDay.day(-40)}::date,'present','workday')`;
 const manyRows=sql`insert into attendance(tenant_id,employment_id,attendance_date,status,day_type) select tenant_id,id,${hrDay.day(-40)}::date,'present','workday' from employment where employee_code like 'SCALE%' and tenant_id=${ctx.tenantId}::uuid`;
 const manyChanged=sql`update attendance set late_minutes=coalesce(late_minutes,0)+1 where tenant_id=${ctx.tenantId}::uuid and attendance_date=${hrDay.day(-1)}::date`;

 // One question of the check, for more and more employees: what a step costs, and how much of it is there for any number of them.
 const question=(size:number)=>withTenant(ctx,tx=>checkAttendanceCloseTx(tx,ctx,{employmentIds:ids.slice(1_000,1_000+size),companyIds:[f.b.companyId],...MAY}));
 await question(25);const questions=new Map<number,{ms:number;statements:number}>();
 for(const size of [25,50,100,200]){
  const seen=[];for(let round=0;round<3;round++)seen.push(await observeStatements(()=>question(size)));
  const middle=seen.sort((a,b)=>a.ms-b.ms)[1];questions.set(size,{ms:middle.ms,statements:middle.statements.length});expect(middle.result).toHaveLength(size);expect(middle.result.every(row=>row.days.length===DATES&&!row.openItems.length)).toBe(true);
  note(`check of ${size} employees`,{ms:Math.round(middle.ms),statements:middle.statements.length});
  if(size===25||size===200)note(`slowest statements of ${size} employees`,(await explainStatements(middle.statements,3)).sort((a,b)=>(b.executionMs??0)-(a.executionMs??0)).slice(0,6).map(row=>({sql:row.sql.replace(/\s+/g,' ').slice(0,140),ms:row.executionMs,planningMs:row.planningMs,hotspots:row.hotspots,...(row.error?{error:row.error}:{})})));
 }

 await clockings('warming up');await imported('warming up');
 await triggers('disable');const without=await clockings('no lock');await imported('no lock');await triggers('enable');
 const unused=await clockings('lock, nobody closed');await imported('lock, nobody closed');
 await triggers('disable');await imported('no lock');await triggers('enable');await imported('lock, nobody closed');
 const before={one:await triggerMs('one new day, nobody closed',oneRow),many:await triggerMs('5,000 new days, nobody closed',manyRows)};expect(before.many.rows).toBe(EMPLOYEES);

 // ── The check. ──
 const metricsOf=async(id:string)=>(await owner.client<{metrics:Record<string,number>}[]>`select metrics from bulk_job where id=${id}::uuid`)[0].metrics;
 const all={companyIds:[f.b.companyId],...MAY};let began=performance.now();
 const {jobId:checkId}=await startAttendanceCloseCheck(ctx,all),checked=await jobToEnd(checkId,watched('check'));
 const checkMs=Math.round(performance.now()-began),checkMetrics=await metricsOf(checkId);expect(checked.state,checked.error??'').toBe('completed');note('check',{ms:checkMs,steps:checked.steps,counters:checked.counters,metrics:checkMetrics});
 // Everybody of the copies, and the one clocked model employee. Nobody has an open item.
 expect(checked.counters).toMatchObject({employees:EMPLOYEES+1,days:(EMPLOYEES+1)*DATES,ready:EMPLOYEES+1,missingClock:0,open:0,closed:0});

 // ── The close, stopped half way, while people clock in and out. ──
 began=performance.now();const first=await startAttendanceClose(ctx,{checkId}),seen=watched('close, stopped');let stopped=false,during:Promise<unknown>|null=null;
 const progress=async()=>Number((await owner.client<{closed:number}[]>`select coalesce((counters->>'closed')::int,0) as closed from bulk_job where id=${first.jobId}::uuid`)[0].closed);
 const half=await jobToEnd(first.jobId,async tick=>{
  await seen(tick);if(tick%5)return;const closed=await progress();
  if(closed&&!during)during=clockings('while the close is storing');
  if(closed>=STOP_AT&&!stopped){stopped=true;await stopAttendanceClose(ctx,first.jobId);}
 });
 await during;expect(during).not.toBeNull();expect(half.state).toBe('cancelled');const kept=await statesOf(ctx.tenantId),done=(kept.closed??0)/DATES;
 expect(done).toBeGreaterThanOrEqual(STOP_AT);expect(done).toBeLessThanOrEqual(EMPLOYEES);expect(kept).toEqual({closed:done*DATES,open:(EMPLOYEES+1-done)*DATES});
 const stoppedMs=Math.round(performance.now()-began),stoppedMetrics=await metricsOf(first.jobId);note('close, stopped',{ms:stoppedMs,employees:done,metrics:stoppedMetrics});

 // ── Started again from the same check: the rest, and nobody twice. ──
 began=performance.now();const second=await startAttendanceClose(ctx,{checkId}),ended=await jobToEnd(second.jobId,watched('close, the rest'));expect(ended.state,ended.error??'').toBe('completed');
 const restMs=Math.round(performance.now()-began),metrics=await metricsOf(second.jobId);
 note('close, the rest',{ms:restMs,steps:ended.steps,employees:(ended.result as CloseAttendanceResult).employees,metrics});
 expect(ended.result).toMatchObject({employees:EMPLOYEES+1-done,days:(EMPLOYEES+1-done)*DATES,open:0,changed:[],failed:0});expect(await statesOf(ctx.tenantId)).toEqual({closed:(EMPLOYEES+1)*DATES});
 // Counted by hand from the fixture, for the copied employees: 60 minutes late, 90 early, one absence and 6 hours of overtime each.
 expect(await counted()).toMatchObject({results:EMPLOYEES*DATES,revision:1,late:EMPLOYEES*60,early:EMPLOYEES*90,absent:EMPLOYEES,overtime:EMPLOYEES*6});
 expect(new Set((await storedCloseDays(ctx,{employmentIds:[modelId,ids[0]],...MAY})).map(day=>day.employmentId)).size).toBe(2);

 // The size of a step, without a clock: 150 employees are marked and 25 are stored in one (packs/attendance/close-job.ts), and between the two
 // the writers are named and waited for. With 50 stored in a step these would be 137 and fewer, not 237.
 const stepsFor=(employees:number)=>Math.ceil(employees/150)+2+Math.ceil(employees/25);
 expect({stopped:half.steps,rest:ended.steps}).toEqual({stopped:stepsFor(EMPLOYEES+1),rest:stepsFor(EMPLOYEES+1-done)});expect(stepsFor(EMPLOYEES+1)).toBe(237);

 // ── With everything closed: the same measures again, and the status of a page. ──
 await owner.client.unsafe('analyze attendance_close, attendance_close_result, attendance_close_line');
 const closed=await clockings('155,000 dates closed');await imported('155,000 dates closed');await imported('155,000 dates closed');
 const after={one:await triggerMs('one new day, 155,000 dates closed',oneRow),many:await triggerMs('5,000 new days, 155,000 dates closed',manyRows),changed:await triggerMs('100 changed days, 155,000 dates closed',manyChanged)};
 const page=ids.slice(0,200);await attendanceCloseStates(ctx,{employmentIds:page,...MAY});const states=await observeStatements(()=>attendanceCloseStates(ctx,{employmentIds:page,...MAY}));
 note('status of 200 employees',{ms:Math.round(states.ms),statements:states.statements.length});expect([...states.result!.values()].every(row=>row.status==='closed'&&row.closed===DATES)).toBe(true);
 const top=await personWith(f,'super_admin');began=performance.now();const unlocked=await unlockAttendance(top,{employmentIds:page,...MAY,reason:'Fictional reason'});const unlockMs=Math.round(performance.now()-began);note('unlock of 200 employees',{ms:unlockMs,days:unlocked.days});expect(unlocked.days).toBe(200*DATES);

 // The lock itself is counted by the database, so a slow runner cannot hide it. The clockings have room for the noise of a runner.
 const atMost=(what:string,ms:number,limit:number)=>expect(ms,`${what}, in ms`).toBeLessThanOrEqual(limit);
 atMost('triggers, one row, nobody closed',before.one.ms,0.12); // 0.02
 atMost('triggers, one row, 155,000 dates closed',after.one.ms,0.18); // 0.02 and 0.04
 atMost('triggers, 5,000 rows, nobody closed',before.many.ms,15); // 2.1
 atMost('triggers, 5,000 rows, 155,000 dates closed',after.many.ms,60); // 9.5
 atMost('triggers, 100 changed rows, 155,000 dates closed',after.changed.ms,2.5); // 0.35
 // Without the lock 379 and 321 ms; with it 373 and 319, and with 155,000 dates closed 377 and 323.
 for(const figures of [unused,closed]){atMost('clock-in',figures.clockInMs,without.clockInMs*1.5+30);atMost('clock-out',figures.clockOutMs,without.clockOutMs*1.5+30);}
 // Without the lock 15.6 s; with it 15.3, and with 155,000 dates closed 15.6.
 for(const name of ['lock, nobody closed','155,000 dates closed'])atMost(`import, ${name}`,fastest.get(name)!,fastest.get('no lock')!*1.5);
 // The question has the same statements for any number of employees.
 expect(new Set([...questions.values()].map(one=>one.statements)).size).toBe(1);atMost('the question for 200 employees',questions.get(200)!.ms,5_000); // 1,087
 atMost('status of 200 employees',states.ms,200); // 25
 atMost('unlock of 200 employees',unlockMs,5_000); // 863
 // The check 39 to 41 s; both closes together 149 to 171 s. The longest step 0.9 s, and 1.2 s on a slower runner. Its limit is wide and is there
 // for something that is really broken: it does not hold the size of a step (50 employees in one took 1.57 s), the count of the steps above does.
 atMost('the check',checkMs,120_000);atMost('the close',stoppedMs+restMs,400_000);for(const one of [checkMetrics,stoppedMetrics,metrics])atMost('the longest step',one.maxChunkMs,2_400);
 // Two thirds of the 25 minutes of a run: building the company, every measure and both closes.
},1_000_000);
