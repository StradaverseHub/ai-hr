/** Migration 10680 access-rule timing at group scale (ADR 0181 rule 2; ratchet policy-rewrite-evidence.json).
 *
 * 10680 widens the insert rule of app.movement_history_pay_evidence: beside the two history event types of 7000 it accepts an
 * employment.movement.recorded event that is record-only and names its import. The read rule is unchanged. The rule reads one
 * event by its primary key and asks the same three questions as before, so the added test is on columns already in hand.
 *
 * On the 71-company fixture (buildScaleFixture), as ai_hr_app under row security with JIT off, this EXPLAIN ANALYZEs the insert
 * under the old (7000) and the new (installed) rule text, for the group administrator, the administrator granted all 71 companies
 * one by one and a one-company administrator: one row (what a save writes for one record) and 20 rows (the most one employee can
 * have in one file). The same statement with historical records is timed under the new rule, and is refused by the old one. Every
 * insert is rolled back. Each measurement is printed as one POLICY_TIMING_10680 line. Fictional data only. */
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {measureAgainWhenSlow} from './helpers/timing-retake';

const LIMITS={executionMs:1000,planningMs:400},CASE_TIMEOUT=600_000,MOST=20;
const TABLE='app.movement_history_pay_evidence';
/** The replaced rule, from the migration that made it. */
const OLD=readFileSync('db/migrations/7000_movement_history_pay_evidence.sql','utf8').match(/create policy movement_history_pay_insert on app\.movement_history_pay_evidence for insert to ai_hr_app\s+(with check \([\s\S]*?\n \);)/)![1];
const EVENTS={
 history:{eventType:'employment.history.recorded',payload:{hasPayEvidence:true}},
 historical:{eventType:'employment.movement.recorded',payload:{type:'promotion',effectiveDate:'2025-01-01',recordOnly:true,historicalImport:{attemptId:randomUUID(),row:2},hasPayEvidence:true}},
} as const;
type Kind=keyof typeof EVENTS;type Persona='group'|'multi'|'single';
let b:Base,fixture:ScaleFixture;const events=new Map<string,string[]>();let subject:string;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:30_000});
 [{id:subject}]=await owner.client<{id:string}[]>`select id::text from employment where company_id=${fixture.singleCompanyId}::uuid and terminated_on is null order by id limit 1`;
 for(const persona of ['group','multi','single'] as const)for(const kind of ['history','historical'] as const){
  const rows=await owner.db.insert(schema.domainEvent).values(Array.from({length:MOST},()=>({tenantId:b.tenantId,aggregateType:'employment',aggregateId:subject,eventType:EVENTS[kind].eventType,
   actorType:'user' as const,actorId:fixture.personas[persona].userId!,subjectEmploymentId:subject,payload:EVENTS[kind].payload}))).returning({id:schema.domainEvent.id});
  events.set(persona+kind,rows.map(row=>row.id));
 }
 await owner.client.unsafe('analyze public.employment, public.company, public.domain_event');
},CASE_TIMEOUT);
afterAll(closeAll);

type Timed={rows:number;executionMs:number;planningMs:number};
const ROLLBACK=new Error('rollback the rule swap');
/** One insert under the old or the installed rule, as ai_hr_app with the persona's claims, in a transaction rolled back after. */
async function timed(persona:Persona,kind:Kind,rule:'old'|'new',rows:number):Promise<Timed>{
 const who:SessionContext=fixture.personas[persona],ids=events.get(persona+kind)!.slice(0,rows);let out:Timed|undefined;
 // The statement of core/movement-history-pay.ts storeMovementHistoryPayTx, for one or several events.
 const statement=`insert into ${TABLE}(event_id,tenant_id,employment_id,company_ids,facts)
  select id::uuid,app.current_tenant_id(),'${subject}'::uuid,array['${fixture.singleCompanyId}']::uuid[],'{"basicSalary":{"given":"1000"}}'::jsonb from unnest(array['${ids.join("','")}']) as e(id)`;
 try{
  await owner.client.begin(async tx=>{
   await tx.unsafe(`set local statement_timeout = '60s'`);
   if(rule==='old')await tx.unsafe(`alter policy movement_history_pay_insert on ${TABLE} ${OLD}`);
   await tx.unsafe(`select set_config('app.tenant_id',$1,true),set_config('app.user_id',$2,true),set_config('app.roles',$3,true),
    set_config('app.grants',$4,true),set_config('jit','off',true)`,[who.tenantId,who.userId??'',(who.roles??[]).join(','),JSON.stringify(who.grants??[])]);
   await tx.unsafe('set local role ai_hr_app');
   // Once unmeasured, so the measured run is not charged for a cold cache.
   await tx.savepoint(async warm=>{await warm.unsafe(statement);throw ROLLBACK;}).catch(error=>{if(error!==ROLLBACK)throw error;});
   const [row]=await tx.unsafe(`explain (analyze, buffers, format json) ${statement}`);
   const plan=((row as Record<string,unknown>)['QUERY PLAN'] as [{'Execution Time':number;'Planning Time':number}])[0];
   const [stored]=await tx.unsafe(`select count(*)::int as n from ${TABLE}`) as unknown as {n:number}[];
   out={rows:stored.n,executionMs:plan['Execution Time'],planningMs:plan['Planning Time']};
   throw ROLLBACK;
  });
 }catch(error){if(error!==ROLLBACK)throw error;}
 return out!;
}

describe('10680_movement_historical_records.sql: old vs new insert rule at group scale (71 companies)',()=>{
 it('stays bounded for every persona and costs no more than the old rule; only the new rule takes a historical record',async()=>{
  expect(fixture.companyIds).toHaveLength(71);
  const round=(n:number)=>Math.round(n*100)/100;
  const report=(persona:Persona,kind:Kind,rule:string,rows:number,t:Timed)=>console.log('POLICY_TIMING_10680 '+JSON.stringify({persona,kind,rule,rows,executionMs:round(t.executionMs),planningMs:round(t.planningMs)}));
  for(const persona of ['group','multi','single'] as const)for(const rows of [1,MOST]){
   await measureAgainWhenSlow(`${persona} ${rows}`,async within=>{
    const before=await timed(persona,'history','old',rows),after=await timed(persona,'history','new',rows),added=await timed(persona,'historical','new',rows);
    report(persona,'history','old',rows,before);report(persona,'history','new',rows,after);report(persona,'historical','new',rows,added);
    expect([before.rows,after.rows,added.rows],`${persona} ${rows}: rows stored`).toEqual([rows,rows,rows]);
    for(const [name,t] of [['history',after],['historical',added]] as const){
     within(`${persona} ${rows} ${name}: execution ms`,t.executionMs,LIMITS.executionMs);
     within(`${persona} ${rows} ${name}: planning ms`,t.planningMs,LIMITS.planningMs);
     within(`${persona} ${rows} ${name}: the new rule costs no more than the old`,t.executionMs,before.executionMs*1.5+25);
    }
   });
   await expect(timed(persona,'historical','old',rows),`${persona} ${rows}: the old rule refuses it`).rejects.toMatchObject({code:'42501'});
  }
  expect((await owner.client.unsafe(`select count(*)::int as n from ${TABLE}`))[0].n).toBe(0);
 },CASE_TIMEOUT);
});
