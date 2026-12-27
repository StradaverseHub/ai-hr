/** Board 9f7e15ef, stage 2 — how long an application for 14 dates holds its locks, against the rule that no exclusive hold may
 * exceed about one second (docs/SCALE-AND-RELEASE-RULES.md, rule 1).
 *
 * The locks are taken once for the whole submission: the lock statements are the same ones for 2 and for 14 dates. A submission
 * shares the Access lock with every other writer. It is exclusive in one case only, a company with Replacement Leave switched
 * on that has no replacement leave type yet, and that case is measured too. The hold is timed from the moment the Access lock
 * is asked for until the submission has returned, commit included, with a file of 1 MB, at a company group of 1,000
 * employments. Every figure is printed as one `OVERTIME_APPLICATION_LOCK_HOLD {json}` line. All names are invented.
 *
 * b0cdd1da — every case runs behind 100 active OT Claimable Condition templates, the most there can be. Each asks for a shift, an
 * employee filter and a salary, and only the last one matches: Replacement Leave Only, for an employee whose pay is kept. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {eq,sql} from 'drizzle-orm';
import {client} from '../db/client';
import * as s from '../db/schema';
import {isModuleEnabled} from '../core/entitlements';
import {setOvertimeClaimTemplateActive,submitOvertimeApplication} from '../packs/attendance/service';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,setModule,type Base} from './harness';
import {seedAttendanceSubmissionBase} from './helpers/attendance-submission-fixture';
import {buildScaleFixture} from './helpers/ai-centre-scale-fixture';
import {REASON,actor,corrections,applications,day,shifts,ticked,worker,type Actor} from './helpers/overtime-application-fixture';
import {decisions,template} from './helpers/overtime-claim-fixture';

/** The rule says about one second, for an exclusive hold. The same bound is kept for the shared one. */
const HOLD_MS=1000,RUNS=5;
const FILE={fileName:'fictional.pdf',mimeType:'application/pdf',content:Buffer.concat([Buffer.from('%PDF-1.4 '),Buffer.alloc(1_000_000,1)])};
const LOCK=/advisory_xact_lock|lock_attendance_policy_import_context/i;

let b:Base,shiftId:string,hr:Actor,last:Awaited<ReturnType<typeof template>>,serial=0;
beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedAttendanceSubmissionBase();await setModule(b.tenantId,'attendance','active');
 await buildScaleFixture(b,{employments:1000,events:200});
 shiftId=(await shifts(b)).day.id;
 hr=await actor(b,'Fictional lock HR',{role:'hr_admin'});
 for(let i=0;i<99;i++)await template(adminCtx(b),{entitlement:'none',criteria:{departmentIds:[b.deptA],employmentTypes:['full_time']},shiftIds:[shiftId],salaryFrom:'1000'});
 last=await template(adminCtx(b),{entitlement:'leave'});
},300_000);
afterAll(closeAll);

const person=()=>worker(b,`Fictional lock employee ${++serial}`,shiftId);

/** One submission, with the time from its first Access lock statement to its return and the lock statements it sent. */
async function held(sender:Actor,who:Actor,dates:number){
 const from=day(20),to=day(19+dates),onBehalf=sender!==who;
 const sent=await ticked(sender.ctx,who.employmentId,from,to,Array.from({length:dates},(_,i)=>day(20+i)),undefined,onBehalf);
 const options=(client as unknown as {options:{debug?:unknown}}).options,previous=options.debug,locks:{sql:string;access:boolean}[]=[],texts:string[]=[];
 let first:number|null=null,statements=0;
 options.debug=(_connection:number,text:string,params:unknown[])=>{
  statements++;texts.push(text.replace(/\s+/g,' ').trim());
  if(!LOCK.test(text))return;
  const access=(params??[]).some(value=>typeof value==='string'&&value.startsWith('access-configuration:'));
  if(access)first??=performance.now();
  locks.push({sql:text.replace(/\s+/g,' ').trim(),access});
 };
 try{
  const result=await submitOvertimeApplication(sender.ctx,{employmentId:who.employmentId,onBehalf,from,to,dates:sent,reason:REASON,attachment:FILE});
  const ms=performance.now()-first!;
  if(result.state!=='submitted')throw new Error(`Refused: ${JSON.stringify(result.changed)}`);
  expect(result.correctionIds).toHaveLength(dates);
  return{ms,statements,texts,locks:locks.map(lock=>lock.sql),access:locks.filter(lock=>lock.access).map(lock=>/shared/i.test(lock.sql)?'shared':'exclusive')};
 }finally{options.debug=previous;}
}
async function series(label:string,run:()=>Promise<Awaited<ReturnType<typeof held>>>){
 const runs:Awaited<ReturnType<typeof held>>[]=[];
 for(let i=0;i<RUNS;i++)runs.push(await run());
 const ms=runs.map(r=>r.ms).sort((x,y)=>x-y),round=(n:number)=>Math.round(n*10)/10;
 console.log('OVERTIME_APPLICATION_LOCK_HOLD '+JSON.stringify({label,runs:RUNS,medianMs:round(ms[Math.floor(RUNS/2)]),maxMs:round(ms[RUNS-1]),statements:runs[0].statements,lockStatements:runs[0].locks.length,access:runs[0].access[0]}));
 return{runs,max:ms[RUNS-1]};
}

describe('an application for 14 dates against the lock-hold budget',()=>{
 it('takes each lock once whatever the number of dates, shares the Access lock, and lets go within the budget',async()=>{
  const warm=await person();await held(warm,warm,2);
  const two=await series('own, 2 dates',async()=>{const who=await person();return held(who,who,2);});
  const all=await series('own, 14 dates',async()=>{const who=await person();return held(who,who,14);});
  // Every lock a two-date application takes, and no other: the same statements, the policy import lock for all dates in one.
  expect(two.runs[0].locks.length).toBeGreaterThanOrEqual(4);
  for(const run of [...two.runs,...all.runs]){expect(run.locks).toEqual(two.runs[0].locks);expect(new Set(run.access)).toEqual(new Set(['shared']));}
  expect(all.max,'14 dates, shared').toBeLessThan(HOLD_MS);
  // What one more date adds, by statement: its own two rows, and the checks its insert owner makes for every request.
  const perDate=new Map<string,number>();
  for(const [run,sign] of [[all.runs[0],1],[two.runs[0],-1]] as const)for(const text of run.texts)perDate.set(text,(perDate.get(text)??0)+sign/12);
  const added=[...perDate].filter(([,n])=>n>0).map(([text,n])=>[Math.round(n*100)/100,text.slice(0,160)]);
  console.log('OVERTIME_APPLICATION_PER_DATE '+JSON.stringify(added));
 },240_000);

 it('HR on behalf of an employee, in the whole group',async()=>{
  const all=await series('on behalf, 14 dates',async()=>held(hr,await person(),14));
  for(const run of all.runs)expect(new Set(run.access)).toEqual(new Set(['shared']));
  expect(all.max,'14 dates on behalf').toBeLessThan(HOLD_MS);
 },240_000);

 it('stays within the budget in the one case that takes the Access lock alone: Replacement Leave on, its leave type not there yet',async()=>{
  await setModule(b.tenantId,'toil','active');
  await owner.db.delete(s.leaveType).where(eq(s.leaveType.role,'replacement'));
  expect(isModuleEnabled(adminCtx(b),'toil')).toBe(true);
  const all=await series('own, 14 dates, exclusive',async()=>{const who=await person();return held(who,who,14);});
  for(const run of all.runs)expect(new Set(run.access)).toEqual(new Set(['exclusive']));
  expect(all.max,'14 dates, exclusive').toBeLessThan(HOLD_MS);
 },240_000);

 it('b0cdd1da: what 100 templates add to a submission does not grow with its dates',async()=>{
  type Held=Awaited<ReturnType<typeof held>>;
  const median=(runs:readonly Held[])=>runs.map(run=>run.ms).sort((x,y)=>x-y)[Math.floor(RUNS/2)];
  const sent=(label:string,dates:number,answer:string|null)=>series(`${label}, ${dates} dates`,async()=>{
   const who=await person(),run=await held(who,who,dates);
   expect(new Set((await decisions(who.employmentId)).map(row=>`${row.versionId===null?'default':'template'} ${row.entitlement} ${row.result}`))).toEqual(new Set([answer]));
   return run;
  });
  const measure=async(label:string,answer:string)=>({two:await sent(label,2,answer),all:await sent(label,14,answer)});
  const leave=await measure('100 templates, the last one Replacement Leave Only','template leave pay_kept');
  await setOvertimeClaimTemplateActive(adminCtx(b),{...last,active:false});
  const none=await measure('99 templates, none matches','default both allowed');
  await owner.db.execute(sql`update overtime_claim_template set active=false where active`);
  const free=await measure('no template on','default both allowed');
  const added=(with_:typeof leave)=>({dates2:with_.two.runs[0].statements-free.two.runs[0].statements,dates14:with_.all.runs[0].statements-free.all.runs[0].statements,
   medianMs2:Math.round((median(with_.two.runs)-median(free.two.runs))*10)/10,medianMs14:Math.round((median(with_.all.runs)-median(free.all.runs))*10)/10});
  const cost={leave:added(leave),none:added(none)},texts=new Map<string,number>();
  for(const [run,sign] of [[leave.all.runs[0],1],[free.all.runs[0],-1]] as const)for(const text of run.texts)texts.set(text,(texts.get(text)??0)+sign);
  console.log('OVERTIME_CLAIM_ADDED '+JSON.stringify(cost));
  console.log('OVERTIME_CLAIM_ADDED_STATEMENTS '+JSON.stringify([...texts].filter(([,n])=>n!==0).map(([text,n])=>[n,text.slice(0,140)])));
  // The match is one statement for all dates. Replacement Leave Only also asks the overtime law: the country pack's four reads of
  // its rulesets and the one function that answers who keeps the pay.
  expect([cost.none.dates2,cost.none.dates14]).toEqual([1,1]);
  expect([cost.leave.dates2,cost.leave.dates14]).toEqual([6,6]);
  expect(Math.max(leave.all.max,none.all.max)).toBeLessThan(HOLD_MS);
 },240_000);

 it('a refused submission lets go of everything and leaves nothing',async()=>{
  const who=await person(),sent=await ticked(who.ctx,who.employmentId,day(20),day(33),Array.from({length:14},(_,i)=>day(20+i)));
  const result=await submitOvertimeApplication(who.ctx,{employmentId:who.employmentId,onBehalf:false,from:day(20),to:day(33),dates:sent.map((row,i)=>i===13?{...row,seen:'another day'}:row),reason:REASON,attachment:FILE});
  expect(result).toMatchObject({state:'refused',changed:[day(33)]});
  expect([await corrections(who.employmentId),await applications(who.employmentId)]).toEqual([[],[]]);
 },60_000);
});
