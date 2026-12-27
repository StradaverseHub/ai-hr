/** ADR 0181 access-rule timing for migration 10460 (db/migrations/10460_shift_auto_overtime.sql, board cd72cebb Stage 2), on the
 * fictional 71-company / 1,000-employment group fixture (buildScaleFixture) with 300 shifts of 20 saved settings each
 * (6,000 rows), and ten years of nightly runs (3,650 rows).
 *
 * 10460 creates two new tables with new rules and changes no existing rule, so there is no old text to compare: the new text is
 * timed alone with EXPLAIN ANALYZE on the job's real statement (liveAutoOvertimeRevisionsTx) for every shift and on the shift
 * page's for one, and on the page's read of the last run (shiftAutoOvertimeView). The rules ask the tenant and the administrator role once per statement, never once per row. Another customer's
 * administrator and an employee read nothing. Every plan is printed as one `POLICY_TIMING_10460 {json}` line. All names are
 * invented. */
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import {liveAutoOvertimeRevisionsTx,shiftAutoOvertimeView} from '../core/attendance-auto-overtime';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements,type Captured} from './helpers/statement-observer';
import {measureAgainWhenSlow} from './helpers/timing-retake';

const LIMITS={executionMs:400,planningMs:400},SHIFTS=300,REVISIONS=20,TODAY='2027-02-01';
let b:Base,other:Base,fixture:ScaleFixture,shiftId:string;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();other=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 await owner.db.execute(sql`insert into shift(tenant_id,name,code,start_time,end_time) select ${b.tenantId}::uuid,'Fictional shift '||n,'T'||n,'08:00','16:00' from generate_series(1,${SHIFTS}::int) n`);
 // One save a month from January 2026; every fourth one switches the setting off.
 await owner.db.execute(sql`insert into shift_auto_overtime(tenant_id,shift_id,revision,effective_from,enabled,start_time,end_time,saved_by_user_id)
   select s.tenant_id,s.id,n,('2026-01-01'::date+((n-1)||' months')::interval)::date,n%4<>0,case when n%4<>0 then '16:00'::time end,case when n%4<>0 then '19:00'::time end,${b.adminUserId}::uuid
   from shift s cross join generate_series(1,${REVISIONS}::int) n where s.tenant_id=${b.tenantId}::uuid and s.code like 'T%'`);
 // One finished run a night, each with 20 listed problems.
 await owner.db.execute(sql`insert into shift_auto_overtime_run(job_id,tenant_id,trigger,completed,result,finished_at)
   select gen_random_uuid(),${b.tenantId}::uuid,'nightly',true,jsonb_build_object('from','2026-01-01','created',n,'refusals',(select jsonb_agg(jsonb_build_object('code','FIC-'||k,'date','2026-01-01','message','Fictional reason')) from generate_series(1,20) k)),
     '2026-01-01'::timestamptz-((n||' days')::interval) from generate_series(1,3650) n`);
 await owner.db.execute(sql`analyze public.shift_auto_overtime, public.shift_auto_overtime_run, public.shift`);
 const [one]=Array.from(await owner.db.execute<{id:string}>(sql`select id from shift where tenant_id=${b.tenantId}::uuid and code='T1'`));
 shiftId=one.id;
},300_000);
afterAll(closeAll);

async function timed(label:string,statements:readonly Captured[],read=/from public\.shift_auto_overtime\b/){
 await measureAgainWhenSlow(label,async within=>{
  const reads=(await explainStatements(statements)).filter(row=>read.test(row.sql));
  expect(reads,label+': the statement timed').toHaveLength(1);
  for(const row of reads){
   console.log('POLICY_TIMING_10460 '+JSON.stringify({label,executionMs:row.executionMs,planningMs:row.planningMs,hotspots:row.hotspots.slice(0,4)}));
   expect(row.error,label).toBeUndefined();
   within(label+': execution ms',row.executionMs!,LIMITS.executionMs);
   within(label+': planning ms',row.planningMs!,LIMITS.planningMs);
  }
 });
}

describe('10460: the Auto Pre-Planned Overtime rules at group scale',()=>{
 it('reads the settings that still count for every shift, and for one, in bounded time for every kind of administrator',async()=>{
  for(const persona of ['group','multi','single'] as const){
   const ctx:SessionContext={...fixture.personas[persona]};
   const all=await observeStatements(()=>withTenant(ctx,tx=>liveAutoOvertimeRevisionsTx(tx,ctx,TODAY)));
   // February 2027 is revision 14; revisions 15 to 20 start later. Seven rows a shift.
   expect(all.result,persona).toHaveLength(SHIFTS*7);
   expect(new Set(all.result.map(row=>row.revision)),persona).toEqual(new Set([14,15,16,17,18,19,20]));
   await timed('all '+persona,all.statements);
   const one=await observeStatements(()=>withTenant(ctx,tx=>liveAutoOvertimeRevisionsTx(tx,ctx,TODAY,shiftId)));
   expect(one.result.map(row=>row.revision),persona).toEqual([14,15,16,17,18,19,20]);
   await timed('one '+persona,one.statements);
  }
 },300_000);
 it('reads the last run in bounded time, for a group-wide administrator only',async()=>{
  for(const persona of ['group','multi','single'] as const){
   const ctx:SessionContext={...fixture.personas[persona]},run=await observeStatements(()=>shiftAutoOvertimeView(ctx,shiftId));
   expect(run.result?.lastRun?.result?.created??null,persona).toBe(persona==='group'?1:null);
   await timed('last run '+persona,run.statements,/from public\.shift_auto_overtime_run\b/);
  }
 },300_000);
 it('another customer\'s administrator and an employee read nothing',async()=>{
  const stranger=adminCtx(other),employee:SessionContext={...fixture.personas.single,roles:['employee'],grants:[{role:'employee',companyId:null}]};
  for(const [label,ctx] of [['stranger',stranger],['employee',employee]] as const){
   const run=await observeStatements(()=>withTenant(ctx,tx=>liveAutoOvertimeRevisionsTx(tx,ctx,TODAY)));
   expect(run.result,label).toEqual([]);
   await timed(label,run.statements);
  }
 },300_000);
});
