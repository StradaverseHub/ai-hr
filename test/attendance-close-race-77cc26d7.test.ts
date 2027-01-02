/** Board 77cc26d7, step 2 — a close and a change of the same attendance at the same moment.
 *
 * Real connections, real waiting. What has to hold: nobody who clocks waits for a close, a close waits for who was already writing, no two of
 * them wait for each other in a circle, and a date is never closed with a result of other attendance than it has. All names are invented. */
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import * as s from '../db/schema';
import {lockLeaveDependenciesTx} from '../core/leave-dependency-lock';
import {formatDmy} from '../lib/date-display';
import {pgErrorDetail,pgSqlState} from '../lib/db-error';
import {todayInKualaLumpur} from '../lib/hr-date';
import {CLOSE_WAIT_SECONDS} from '../packs/attendance/close-job';
import {attendanceCloseHistory,checkIn,checkOut,isAttendanceClosedRefusal,startAttendanceClose,unlockAttendance} from '../packs/attendance/service';
import type {CloseAttendanceResult} from '../lib/attendance-close';
import {closeAll,migrateTestDb,owner} from './harness';
import {checkClose,closeCheck,closeNow,closeWaiting,closeWatchingLocks,jobToEnd,personWith,statesOf,storedRows,tickOnce} from './helpers/attendance-close-fixture';
import {approvedLeave,clocked,deductionBase,group,may,minutesItem,savedSetting,worker,type Deductions} from './helpers/attendance-deduction-fixture';

const WEEK={from:may(4),to:may(9)},DATE=may(4),SATURDAY=may(9);
let f:Deductions,ruleId:string;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async()=>{f=await deductionBase();ruleId=await group(f,'Fictional race');await savedSetting(f,{ruleId,from:may(1),minutes:await minutesItem(f)});},120_000);

const closedOn=(date:string)=>`Attendance is closed for ${formatDmy(date)}`;
const person=async(name:string)=>{const id=(await worker(f,{ruleId,name})).employmentId;await clocked(f,id,DATE,'09:10','18:00');return id;};
const selection=(employmentIds:string[])=>({companyIds:[f.b.companyId],employmentIds,...WEEK});
/** The promise, or an error after `ms`: what must not wait, must not. */
const within=async<T,>(ms:number,name:string,work:Promise<T>):Promise<T>=>{
 let timer:NodeJS.Timeout|undefined;
 try{return await Promise.race([work,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error(`${name} waited longer than ${ms} ms`)),ms);})]);}finally{clearTimeout(timer);}
};
/** A transaction that has done `work` and stays open until it is let go. `as`: who works, in the application role; null: the owner connection. */
async function unfinished(as:SessionContext|null,work:(tx:Tx)=>Promise<unknown>){
 let begun!:()=>void,release!:()=>void;const started=new Promise<void>(resolve=>{begun=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
 const body=async(tx:Tx)=>{await work(tx);begun();await gate;},done:Promise<unknown>=as?withTenant(as,body):owner.db.transaction(tx=>body(tx as unknown as Tx));await Promise.race([started,done]);
 return {end:async()=>{release();await done;}};
}
const untilMarked=async(dates:number)=>{for(let tick=0;tick<200&&(await statesOf(f.b.tenantId)).closing!==dates;tick++)await tickOnce();expect(await statesOf(f.b.tenantId)).toMatchObject({closing:dates});};
const jobState=async(id:string)=>(await owner.client<{state:string;waiting:boolean}[]>`select j.state,exists(select 1 from bulk_job_step x where x.job_id=j.id and x.kind='barrier' and x.state='applied') and not exists(select 1 from bulk_job_step x where x.job_id=j.id and x.kind='wait' and x.state<>'pending') as waiting from bulk_job j where j.id=${id}::uuid`)[0];
/** Every closed date whose attendance is not what its result was worked out from. There must never be one. */
const wronglyClosed=()=>withTenant(f.ctx,async tx=>Array.from(await tx.execute<{employmentId:string;date:string}>(sql`with closed as materialized (select c.employment_id as e,c.attendance_date as d,r.source_digest as digest from attendance_close c
  join attendance_close_result r on r.tenant_id=c.tenant_id and r.employment_id=c.employment_id and r.attendance_date=c.attendance_date and r.revision=c.revision where c.state='closed')
 select closed.e::text as "employmentId",closed.d::text as date from closed left join app.attendance_source_digests((select array_agg(e order by e,d) from closed),(select array_agg(d order by e,d) from closed)) now on now.employment_id=closed.e and now.attendance_date=closed.d
 where now.digest is distinct from closed.digest`)));

describe('77cc26d7 · a close and a clocking at the same moment',()=>{
 it('a clocking that was being saved when the close began: the close waits for it, sees it, and leaves that employee open',async()=>{
  const [slow,calm]=[await person('Fictional slow'),await person('Fictional calm')],check=await checkClose(f.ctx,selection([slow,calm]));
  const writing=await unfinished(f.ctx,tx=>tx.update(s.attendance).set({checkOutAt:'17:30:00',earlyOutMinutes:30}).where(eq(s.attendance.employmentId,slow)));
  const {jobId}=await startAttendanceClose(f.ctx,{checkId:check.checkId});
  // Marking waits for nobody, although the row of one of these dates is locked by the writer.
  await within(20_000,'marking',untilMarked(12));
  for(let tick=0;tick<40&&!(await jobState(jobId)).waiting;tick++)await tickOnce();
  for(let tick=0;tick<5;tick++){await tickOnce();await new Promise(resolve=>setTimeout(resolve,250));}
  expect(await jobState(jobId)).toEqual({state:'running',waiting:true});expect(await statesOf(f.b.tenantId)).toEqual({closing:12});
  // Whoever clocks now is refused at once, in words, and does not stand in the queue behind the two of them.
  const refused=within(10_000,'a clocking on a date that is being closed',checkOut(f.ctx,{employmentId:calm,date:DATE,time:'19:00'}));await expect(refused).rejects.toThrow(closedOn(DATE));
  await writing.end();
  const end=await jobToEnd(jobId),result=end.result as CloseAttendanceResult;expect(end.state).toBe('completed');
  expect(result).toMatchObject({employees:1,days:6,changed:[{employmentId:slow,reason:'attendance',dates:[DATE]}],failed:0});
  expect(await statesOf(f.b.tenantId)).toEqual({open:6,closed:6});expect(await wronglyClosed()).toEqual([]);
  // The next check takes the new time, and the close stores it.
  expect(await closeNow(f.ctx,selection([slow]))).toMatchObject({employees:1,days:6});expect(await wronglyClosed()).toEqual([]);
 },240_000);

 it('a clocking that is given up, and leave that is being approved, are waited for in the same way',async()=>{
  const [undone,away]=[await person('Fictional undone'),await person('Fictional away')],check=await checkClose(f.ctx,selection([undone,away]));
  const broken=withTenant(f.ctx,async tx=>{await tx.update(s.attendance).set({lateMinutes:99}).where(eq(s.attendance.employmentId,undone));await new Promise(resolve=>setTimeout(resolve,1_500));throw Error('Fictional failure');}).catch((error:Error)=>error.message);
  // The approved leave of a colleague, given to this employee as well in a transaction that is still open.
  const model=await approvedLeave(f,await person('Fictional colleague'),{from:may(5),type:'full_day'});
  const approving=await unfinished(null,tx=>tx.execute(sql`insert into leave_request(tenant_id,employment_id,leave_type_id,start_date,end_date,days,duration_type,status) select tenant_id,${away}::uuid,leave_type_id,start_date,end_date,days,duration_type,status from leave_request where id=${model}::uuid`));
  const {jobId}=await startAttendanceClose(f.ctx,{checkId:check.checkId}),letGo=setTimeout(()=>void approving.end(),3_000);
  const end=await jobToEnd(jobId);clearTimeout(letGo);await approving.end();expect(await broken).toBe('Fictional failure');
  expect(end).toMatchObject({state:'completed',result:{employees:1,days:6,changed:[{employmentId:away,reason:'attendance',dates:[may(5)]}]}});expect(await wronglyClosed()).toEqual([]);
 },240_000);

 it('a writer that does not end: the close gives up in words, stores nothing and gives every date back, and the same check can be closed afterwards',async()=>{
  const [stuck,calm,later]=[await person('Fictional stuck'),await person('Fictional patient'),await person('Fictional later')],check=await checkClose(f.ctx,selection([stuck,calm,later]));expect(CLOSE_WAIT_SECONDS).toBe(900);
  const writing=await unfinished(f.ctx,tx=>tx.update(s.attendance).set({checkOutAt:'17:30:00',earlyOutMinutes:30}).where(eq(s.attendance.employmentId,stuck)));
  try{
   const {jobId}=await startAttendanceClose(f.ctx,{checkId:check.checkId}),began=performance.now(),end=await within(60_000,'giving up',jobToEnd(jobId,undefined,closeWaiting(4)));
   expect(performance.now()-began).toBeGreaterThan(4_000);expect(end).toMatchObject({state:'failed',codes:['wait_ended']});
   expect(end.error).toMatch(/^Other attendance was still being saved after \d+ minutes, so closing stopped\. Nobody was closed, and all dates are open again\. You can close again from the same check\.$/);
   expect(await statesOf(f.b.tenantId)).toEqual({open:18});const {attendance_close:_dates,...results}=await storedRows(f.b.tenantId);expect(Object.values(results)).toEqual([[],[],[],[]]);
   // The writer is still there, and everybody else can change the dates again.
   await within(10_000,'a clocking after the close gave up',checkIn(f.ctx,{employmentId:later,date:SATURDAY,time:'09:00'}));
  }finally{await writing.end();}
  const again=await closeCheck(f.ctx,check.checkId);expect(again).toMatchObject({employees:1,days:6,failed:0});expect(again.changed).toHaveLength(2);
  expect(again.changed).toEqual(expect.arrayContaining([{employmentId:stuck,reason:'attendance',dates:[DATE]},{employmentId:later,reason:'attendance',dates:[SATURDAY]}]));
  expect(await statesOf(f.b.tenantId)).toEqual({open:12,closed:6});expect(await wronglyClosed()).toEqual([]);
 },240_000);

 it('a transaction that holds an employment record for update: marking waits for it and goes on, and gives up when it does not end',async()=>{
  const [held,free]=[await person('Fictional held'),await person('Fictional free')],check=await checkClose(f.ctx,selection([held,free]));
  // Marking needs a key share lock on the employment rows, which only this kind of lock refuses.
  const hold=()=>unfinished(null,tx=>tx.execute(sql`select 1 from employment where id=${held}::uuid for update`));
  const stays=await hold();
  try{
   const {jobId}=await startAttendanceClose(f.ctx,{checkId:check.checkId}),end=await within(90_000,'giving up',jobToEnd(jobId,undefined,closeWaiting(8)));
   expect(end).toMatchObject({state:'failed',error:expect.stringMatching(/so closing stopped\. Nobody was closed/)});expect(await statesOf(f.b.tenantId)).toEqual({});
  }finally{await stays.end();}
  const passes=await hold(),{jobId}=await startAttendanceClose(f.ctx,{checkId:check.checkId}),letGo=setTimeout(()=>void passes.end(),5_000);
  // The employee who is not held clocks on while the close stands in the queue.
  const end=jobToEnd(jobId);await within(10_000,'a clock-in of today',checkIn(f.ctx,{employmentId:free,date:todayInKualaLumpur(),time:'00:01'}));
  expect(await end).toMatchObject({state:'completed',result:{employees:2,days:12,changed:[],failed:0}});clearTimeout(letGo);await passes.end();expect(await wronglyClosed()).toEqual([]);
 },300_000);

 it('the employee clocks in today while the close holds every one of their closed dates, and the close never takes the lock of an employee',async()=>{
  const id=await person('Fictional today'),check=await checkClose(f.ctx,selection([id])),today=todayInKualaLumpur();
  // Everything that writes attendance takes this lock first. The close is made while somebody holds it.
  const busy=await unfinished(f.ctx,tx=>lockLeaveDependenciesTx(tx,f.b.tenantId,[id]));
  const watching=closeWatchingLocks();
  try{expect(await within(60_000,'the close',closeCheck(f.ctx,check.checkId,[],watching.handlers))).toMatchObject({employees:1,days:6});}finally{await busy.end();}
  // No advisory lock in any step (the Access lock is one too, and the lock of an employee), and no table that a writer would wait for.
  expect(watching.steps).toEqual(['mark','barrier','wait','store'].map(step=>({step,locks:[]})));
  // As an unlock and a store hold the rows.
  const holder=await unfinished(null,tx=>tx.execute(sql`select 1 from attendance_close where employment_id=${id}::uuid order by attendance_date for update`));
  try{
   await within(10_000,'a clock-in of today',checkIn(f.ctx,{employmentId:id,date:today,time:'00:01'}));
   await within(10_000,'the refusal of a closed date',expect(checkIn(f.ctx,{employmentId:id,date:SATURDAY,time:'09:00'})).rejects.toThrow(closedOn(SATURDAY)));
  }finally{await holder.end();}
  expect(await owner.db.select({date:s.attendance.attendanceDate}).from(s.attendance).where(eq(s.attendance.employmentId,id))).toEqual(expect.arrayContaining([{date:today}]));
 },240_000);

 it('closing, clocking and unlocking all at once, three times over: no deadlock, no half closed date, and no result of other attendance',async()=>{
  const ids:string[]=[];for(let at=1;at<=12;at++)ids.push(await person(`Fictional storm ${String(at).padStart(2,'0')}`));
  const top=await personWith(f,'super_admin'),today=todayInKualaLumpur(),seen:Record<string,number>={};
  /** A call that may be refused because its date is closed, and for no other reason. */
  const attempt=async(name:string,work:()=>Promise<unknown>,allowed:(error:unknown)=>boolean=()=>false)=>{
   const began=performance.now();
   try{await work();seen[`${name} done`]=(seen[`${name} done`]??0)+1;}
   catch(error){if(!isAttendanceClosedRefusal(error)&&!allowed(error))throw Error(`${name}: ${String(error)} ${pgSqlState(error)??''} ${pgErrorDetail(error).constraint??''}`,{cause:error});seen[`${name} refused`]=(seen[`${name} refused`]??0)+1;}
   seen[`${name} slowest ms`]=Math.max(seen[`${name} slowest ms`]??0,Math.round(performance.now()-began));
  };
  const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
  for(let round=0;round<3;round++){
   const check=await checkClose(f.ctx,selection(ids)),{jobId}=await startAttendanceClose(f.ctx,{checkId:check.checkId});
   const [end]=await Promise.all([jobToEnd(jobId),
    // Saturday has no record: a clock-in that is saved in time changes the date under the close. Each round is later in the day than the one before.
    ...ids.map(async(employmentId,index)=>{
     await pause(index*(20+round*35));
     await attempt('closed date, in',()=>checkIn(f.ctx,{employmentId,date:SATURDAY,time:`${String(9+round*3).padStart(2,'0')}:00`}));
     await attempt('closed date, out',()=>checkOut(f.ctx,{employmentId,date:SATURDAY,time:`${String(10+round*3)}:00`}));
    }),
    ...ids.slice(0,4).map(async(employmentId,index)=>{await pause(120+index*90);if(round===0)await attempt('today, in',()=>checkIn(f.ctx,{employmentId,date:today,time:'00:01'}));}),
    ...[0,1,2].map(async index=>{await pause(200+index*250);await attempt('unlock',()=>unlockAttendance(top,{employmentIds:ids.slice(index*4,index*4+4),...WEEK,reason:'Fictional reason'}),error=>(error as {reason?:string}).reason==='nothing');}),
   ]);
   expect(end.state,end.error??'').toBe('completed');expect((end.result as CloseAttendanceResult).failed).toBe(0);
   expect(await statesOf(f.b.tenantId)).not.toHaveProperty('closing');expect(await wronglyClosed(),`round ${round}`).toEqual([]);
   await attempt('unlock',()=>unlockAttendance(top,{employmentIds:ids,...WEEK,reason:'Fictional next round'}),error=>(error as {reason?:string}).reason==='nothing');
  }
  console.log('ATTENDANCE_CLOSE_STORM '+JSON.stringify(seen));
  expect(seen['today, in done']).toBe(4);expect(seen['today, in refused']).toBeUndefined();
  // And after all of it one quiet close takes everybody who has no open item.
  const last=await checkClose(f.ctx,selection(ids)),ready=last.rows.filter(row=>!row.openItems.length).map(row=>row.employmentId);expect(ready.length).toBeGreaterThan(0);
  expect(await closeCheck(f.ctx,last.checkId)).toMatchObject({employees:ready.length,failed:0,changed:[]});expect(await wronglyClosed()).toEqual([]);
  expect((await attendanceCloseHistory(f.ctx,{employmentId:ready[0],date:DATE})).filter(entry=>entry.kind==='closed').length).toBeGreaterThan(0);
 },600_000);
});
