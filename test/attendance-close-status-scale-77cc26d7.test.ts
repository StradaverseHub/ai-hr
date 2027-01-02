/** Board 77cc26d7, step 2 — the closing status of 10,000 employees: the four numbers below the filters of Attendance Payroll Results, and the
 * filter on a status.
 *
 * Nearly 10,000 employees with attendance on the 31 days of May 2026. Half of the month is closed for everybody: 150,000 closed dates. Each has
 * two things that would wait: a request for overtime on an open date, and a missing clock out on a date that was closed with a remark, which no
 * longer waits. So every item has to be compared with the closed dates, and the answer is known by hand.
 *
 * With more than 10,000 employees the numbers and the filter are not given; the page says so, and the list itself opens as usual. The times are
 * printed as ATTENDANCE_CLOSE_STATUS, and the plans of the slowest statements as ATTENDANCE_CLOSE_STATUS_PLAN: both also when an answer is wrong or
 * too late, so nothing is checked before they are out. The page gives its answer up after 4 seconds; the plans are made without that limit, here
 * and nowhere else. All names are invented. */
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {and,asc,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,expect,it} from 'vitest';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {employment as everybody} from '../db/schema';
import {parseKeysetPageQuery} from '../lib/pagination';
import {closeStatesOfTx,manyRequestsTx,type CloseSpan} from '../packs/attendance/close-states';
import {coveredSpans,paidDaysFields,spanOf} from '../packs/attendance/pay-results';
import {attendancePayCloseCounts,attendancePayListIds,attendancePayListPage} from '../packs/attendance/service';
import {companyPaidDaysTx,employmentCutOffPeriodsTx,payrollPairKey} from '../packs/payroll/service';
import {closeAll,entitledCtx,migrateTestDb,owner} from './harness';
import {attendancePayScale} from './helpers/attendance-pay-scale-fixture';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {explainStatements,observeStatements,type Captured} from './helpers/statement-observer';
import {copies,madeId} from './helpers/table-copies';

const EMPLOYEES=9_990;
const hrDay=createPinnedHrDay();
beforeAll(migrateTestDb);afterAll(async()=>{hrDay.release();await closeAll();});

const FIRST=/attendance_visible_first/;
/** The same statements without the time limit of the page, and compiled as little as there. */
const unlimited=(statements:readonly Captured[])=>statements.filter(one=>!/statement_timeout/.test(one.sql)).map(one=>/^set local jit=off$/i.test(one.sql.trim())?{sql:"select set_config('jit','off',true)",params:[]}:one);
async function plansOf(name:string,statements:readonly Captured[],most=3):Promise<void>{
 const plans=await explainStatements(unlimited(statements),14);
 for(const {sql:text,...row} of [...plans].sort((a,b)=>(b.executionMs??0)+(b.planningMs??0)-(a.executionMs??0)-(a.planningMs??0)).slice(0,most))console.log('ATTENDANCE_CLOSE_STATUS_PLAN '+JSON.stringify({name,of:plans.length,sql:text.replace(/\s+/g,' ').slice(0,140),...row}));
}

it('the closing status of 10,000 employees with half a month closed, and the sentence for more than that',async()=>{
 hrDay.pin();const {f,modelId,buildMs}=await attendancePayScale({employees:EMPLOYEES,unsent:0,history:0,day:hrDay.day});
 const ctx:SessionContext={...await entitledCtx(f.b),grants:[{role:'hr_admin',companyId:null}]} as SessionContext,filter={companyIds:[f.b.companyId],payMonth:'2026-05'};
 const copied=`from employment e where e.employee_code like 'SCALE%'`;
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  await tx.unsafe(`insert into attendance_close(tenant_id,employment_id,attendance_date,company_id,state,revision,job_id,closed_by,closed_at)
   select e.tenant_id,e.id,'2026-05-01'::date+d,e.company_id,'closed',1,'${crypto.randomUUID()}'::uuid,'${f.ctx.userId}'::uuid,now() from employment e cross join generate_series(0,14) d where e.employee_code like 'SCALE%'`);
  await tx.unsafe(`insert into attendance_correction(tenant_id,employment_id,attendance_date,requested_ot_minutes,reason,status) select e.tenant_id,e.id,'2026-05-21'::date,60,'Fictional overtime','pending' ${copied}`);
  await tx.unsafe(`update attendance a set check_out_at=null where a.attendance_date='2026-05-03' and a.employment_id in (select e.id ${copied})`);
 });
 for(const table of ['attendance_close','attendance_correction','attendance'])await owner.client.unsafe('analyze '+table);

 const report:Record<string,unknown>={employees:EMPLOYEES,closedDates:EMPLOYEES*15,waitingItems:EMPLOYEES*2,buildMs};
 const page=(limit:number,more:Partial<Parameters<typeof attendancePayListPage>[1]>={})=>attendancePayListPage(ctx,{...filter,page:parseKeysetPageQuery({size:String(limit)}),...more});
 /** The middle of three, after one warm read. */
 const timed=async<T,>(name:string,work:()=>Promise<T>)=>{
  await work();const seen=[];for(let round=0;round<3;round++)seen.push(await observeStatements(work));
  const middle=seen.sort((a,b)=>a.ms-b.ms)[1];report[name]={ms:Math.round(middle.ms),statements:middle.statements.length};return middle;
 };
 const counted=await timed('the four numbers',()=>attendancePayCloseCounts(ctx,filter)),pending=await timed('page of 50, Pending Closing',()=>page(50,{status:'pending'})),open=await timed('page of 50, Open',()=>page(50,{status:'open'}));
 const short=await timed('page of 50',()=>page(50)),plain=await timed('page of 200',()=>page(200));
 const say=()=>{console.log('ATTENDANCE_CLOSE_STATUS '+JSON.stringify(report));if(process.env.AIHR_FOCUSED_EVIDENCE_DIR)writeFileSync(join(process.env.AIHR_FOCUSED_EVIDENCE_DIR,'77cc26d7-attendance-close-status.json'),JSON.stringify(report,null,2));};
 say();

 // Each read behind the numbers by itself, one after the other as the page asks them, and the closing status of a few and of everybody, with the
 // list of visible people asked first, and without.
 const MAY={from:'2026-05-01',to:'2026-05-31'},bare=async(tx:Tx)=>{await tx.execute(sql`set local jit=off`);await tx.execute(sql`set local statement_timeout=120000`);};
 const middleOf=async<T,>(name:string,work:()=>Promise<T>,rounds=3)=>{const seen=[];for(let round=0;round<rounds;round++)seen.push(await observeStatements(work));
  const middle=seen.sort((a,b)=>a.ms-b.ms)[Math.floor(rounds/2)];report[name]={ms:Math.round(middle.ms),statements:middle.statements.length};return middle.result;};
 const spans=await withTenant(ctx,async tx=>{
  await bare(tx);const companyIds=[f.b.companyId],payPeriod='2026-05';
  const employees=await middleOf('alone: the employees',()=>tx.select({employmentId:everybody.id,...paidDaysFields()}).from(everybody).where(and(eq(everybody.tenantId,ctx.tenantId),eq(everybody.companyId,f.b.companyId))).orderBy(asc(everybody.id)));
  const paid=[...(await middleOf('alone: companyPaidDaysTx',()=>companyPaidDaysTx(tx,{employees,companyIds,payPeriod,from:'2026-04-01',to:'2026-06-30'}))).values()];
  const periods=await middleOf('alone: employmentCutOffPeriodsTx',()=>employmentCutOffPeriodsTx(tx,{pairs:paid,payPeriod,types:['overtime','attendance']}));
  return paid.flatMap((days):CloseSpan[]=>{const own=coveredSpans(days,periods.get(payrollPairKey(days))!),span=spanOf([...own.overtime,...own.attendance]);return span?[{employmentId:days.employmentId,...span}]:[];});
 });
 report.spans={asked:spans.length,wholeMonth:spans.filter(span=>span.from===MAY.from&&span.to===MAY.to).length};
 const answers:Record<string,string>={};
 for(const size of [1,50,200,spans.length])for(const first of [true,false]){
  const name=`status of ${size}${first?', visible people first':''}`,rounds=size===spans.length&&!first?1:3;
  answers[name]=JSON.stringify(await withTenant(ctx,async tx=>{await bare(tx);if(first)await manyRequestsTx(tx);return middleOf(name,()=>closeStatesOfTx(tx,ctx,spans.slice(0,size)),rounds);}));
 }
 say();
 await plansOf('the four numbers',counted.statements,5);await plansOf('the four numbers, without the visible people first',counted.statements.filter(one=>!FIRST.test(one.sql)),1);

 // Asking the list of visible people first changes the time, and never the answer.
 for(const size of [1,50,200,spans.length])expect(answers[`status of ${size}, visible people first`],`${size} employees`).toBe(answers[`status of ${size}`]);
 // Everybody who was employed in May is counted once: the 9,990, and the model employee, who has open dates and nothing that waits. The fixture's
 // other employee was hired after May.
 const [staff]=await owner.client<{inMay:number;later:string[]}[]>`select (count(*) filter(where e.hired_on<='2026-05-31'))::int as "inMay",array_agg(p.full_name) filter(where e.hired_on>'2026-05-31') as later
  from employment e join person p on p.id=e.person_id where e.company_id=${f.b.companyId}::uuid`;
 expect(staff.inMay).toBe(EMPLOYEES+1);expect(staff.later).toContain('Fictional overtime model');expect(spans).toHaveLength(staff.inMay);
 expect(counted.result).toEqual({counts:{open:1,pending:EMPLOYEES,closed:0,unlocked:0}});
 expect(pending.result.rows).toHaveLength(50);expect(pending.result.rows[0].close[0]).toMatchObject({status:'pending',days:31,closed:15,unlocked:0,waiting:1,overtimeRequests:1,otherRequests:0,offline:0,missingClock:0});
 expect(open.result.rows.map(row=>row.employmentId)).toEqual([modelId]);
 expect(short.result.rows).toHaveLength(50);expect(plain.result.rows).toHaveLength(200);

 // One more employee than is answered for: no number, never a wrong one, and the list as usual.
 const more='generate_series(1,20) n',employment=madeId('more','n'),person=madeId('moreperson','n');
 await copies('person',`t.id=(select person_id from employment where id='${modelId}'::uuid)`,more,{id:person,full_name:`'Fictional more '||lpad(n::text,5,'0')`,primary_email:`'more'||n||'@fixture.invalid'`});
 await copies('employment',`t.id='${modelId}'::uuid`,more,{id:employment,person_id:person,employee_code:`'MORE'||lpad(n::text,5,'0')`});
 await copies('assignment',`t.employment_id='${modelId}'::uuid`,more,{id:madeId('moreassignment','n'),employment_id:employment});
 expect(await attendancePayCloseCounts(ctx,filter)).toEqual({unknown:'many'});
 const unknown=await page(50,{status:'pending'});expect(unknown).toMatchObject({rows:[],unknown:'status_many'});expect(unknown.departments).not.toEqual([]);
 const usual=await page(50);expect(usual.unknown).toBeUndefined();expect(usual.rows).toHaveLength(50);expect(usual.rows.every(row=>row.close.length===1&&row.close[0]!==null)).toBe(true);expect(usual.hasNext).toBe(true);
 // A name makes the question small enough again.
 expect(await attendancePayCloseCounts(ctx,{...filter,q:'Fictional more'})).toEqual({counts:{open:20,pending:0,closed:0,unlocked:0}});
 expect(await attendancePayListIds(ctx,{...filter,q:'Fictional more'})).toHaveLength(20);
 // More than one close takes from a narrowed list.
 expect(await attendancePayListIds(ctx,{...filter,q:'Fictional scale'})).toBeNull();

 const atMost=(name:string,limit:number)=>expect((report[name] as {ms:number}).ms,`${name}, in ms`).toBeLessThanOrEqual(limit);
 // Measured on the runner of GitHub Actions, 2 January 2027: 1,482 ms, 2,286 ms, 2,020 ms and 1,185 ms.
 atMost('the four numbers',2_000);atMost('page of 50, Pending Closing',4_000);atMost('page of 50, Open',4_000);atMost('page of 200',3_000);
},900_000);
