/** ADR 0181 access-rule timing for migration 10270 (db/migrations/10270_ai_team_settings.sql, AI-native rebuild P1-6), on the
 * fictional 71-company / 1,000-employment group fixture (buildScaleFixture) with a full team: the stored autonomy choice and
 * 20 members.
 *
 * 10270 creates two new tables with new rules and changes no existing table or rule, so there is no old text to compare: the
 * new text is timed alone with EXPLAIN ANALYZE (explainStatements) on the service's real statements. Each rule asks its
 * functions once per statement (the tenant, app.payroll_admin_company_ids()), never once per row. Timed for the group
 * administrator, the administrator granted all 71 companies one by one and a one-company administrator: the settings read,
 * with its login and person joins under those tables' own rules; and, for the group administrator, the member picker over
 * every person and Employee ID. Every plan is printed as one `POLICY_TIMING_10270 {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import {readTeam,searchTeamLogins} from '../core/teams/settings';
import {MAX_TEAM_MEMBERS} from '../core/teams/definitions';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements,type Captured} from './helpers/statement-observer';
import {measureAgainWhenSlow} from './helpers/timing-retake';

/** Ceilings for one statement (ms on the CI runner, EXPLAIN ANALYZE overhead included), as the 10180 evidence uses. */
const LIMITS={executionMs:400,planningMs:400};
const TEAM_TABLE=/^ai_team_(setting|member)$/;
let b:Base,fixture:ScaleFixture;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const group=fixture.personas.group.userId!;
 // Twenty people of the group with a login each, every one a member.
 const people=Array.from(await owner.db.execute<{id:string}>(sql`select p.id from person p where p.tenant_id=${b.tenantId}::uuid
  and exists(select 1 from employment e where e.person_id=p.id) and not exists(select 1 from app_user u where u.person_id=p.id) order by p.id limit ${MAX_TEAM_MEMBERS}`));
 expect(people).toHaveLength(MAX_TEAM_MEMBERS);
 for(const {id} of people){
  await owner.db.execute(sql`with login as (insert into app_user(tenant_id,workos_user_id,person_id) values(${b.tenantId}::uuid,${'user_'+randomUUID()},${id}::uuid) returning id)
   insert into ai_team_member(tenant_id,team_key,app_user_id,duty,added_by_user_id) select ${b.tenantId}::uuid,'payroll',login.id,'approves',${group}::uuid from login`);
 }
 await owner.db.execute(sql`insert into ai_team_setting(tenant_id,team_key,dial,changed_by_user_id) values(${b.tenantId}::uuid,'payroll','suggest',${group}::uuid)`);
 await owner.db.execute(sql`analyze public.ai_team_setting, public.ai_team_member, public.app_user, public.person, public.employment, public.company`);
},300_000);
afterAll(closeAll);

async function timed(label:string,statements:readonly Captured[],match:RegExp,expected:number){
 await measureAgainWhenSlow(label,async within=>{
  const reads=(await explainStatements(statements)).filter(e=>match.test(e.sql));
  expect(reads,label+': the statements timed').toHaveLength(expected);
  for(const e of reads){
   console.log('POLICY_TIMING_10270 '+JSON.stringify({label,sql:e.sql.slice(0,120),executionMs:e.executionMs,planningMs:e.planningMs,hotspots:e.hotspots.slice(0,4)}));
   expect(e.error,label).toBeUndefined();
   expect(e.executionMs,label+': execution ms').not.toBeNull();
   within(label+': execution ms',e.executionMs!,LIMITS.executionMs);
   within(label+': planning ms',e.planningMs!,LIMITS.planningMs);
   expect(e.hotspots.filter(h=>h.relation!==null&&TEAM_TABLE.test(h.relation)&&h.loops>1),label+': a team table is scanned once').toEqual([]);
  }
 });
}

describe('10270: the team settings rules at group scale',()=>{
 it('reads the autonomy choice and twenty members in bounded time for every kind of administrator',async()=>{
  expect(fixture.companyIds.length).toBeGreaterThanOrEqual(71);
  for(const persona of ['group','multi','single'] as const){
   const ctx:SessionContext={...fixture.personas[persona]};
   const run=await observeStatements(()=>readTeam(ctx,'payroll'));
   expect(run.result.dial,persona).toBe('suggest');
   expect(run.result.members,persona).toHaveLength(MAX_TEAM_MEMBERS);
   if(persona==='group')expect(run.result.members.every(member=>member.name!==null)).toBe(true);
   await timed('settings '+persona,run.statements,/from public\.ai_team_(setting|member)/,2);
  }
 },300_000);
 it('finds people for the picker in bounded time, at most twenty',async()=>{
  const run=await observeStatements(()=>searchTeamLogins({...fixture.personas.group},'fictional'));
  expect(run.result.length).toBeGreaterThan(0);expect(run.result.length).toBeLessThanOrEqual(20);
  await timed('picker',run.statements,/^\s*with found as/,1);
 },300_000);
});
