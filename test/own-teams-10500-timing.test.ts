/** ADR 0181 access-rule timing for migration 10500 (db/migrations/10500_ai_own_teams.sql, AI-native rebuild P4-3), on the
 * fictional 71-company / 1,000-employment group fixture (buildScaleFixture) with a full house: twenty active teams of twenty
 * members each, and twenty archived teams beside them.
 *
 * 10500 creates one new table with new rules and changes no existing table or rule, so there is no old text to compare: the
 * new text is timed alone with EXPLAIN ANALYZE (explainStatements) on the service's real statements. Each rule asks its
 * functions once per statement (the tenant, app.is_group_admin(), app.current_user_id()), never once per row. Timed for the
 * group administrator (every team, with its people's names under the login and person rules), the administrator granted all
 * 71 companies one by one (a member of every team, so it reads them through the membership arm) and a one-company
 * administrator (on no team: reads none). Every plan is printed as one `POLICY_TIMING_10500 {json}` line. All names are
 * invented. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import {readOwnTeams} from '../core/teams/own-teams';
import {MAX_TEAM_MEMBERS} from '../core/teams/definitions';
import {MAX_OWN_TEAMS} from '../core/teams/own-team-rules';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements,type Captured} from './helpers/statement-observer';
import {measureAgainWhenSlow} from './helpers/timing-retake';

/** Ceilings for one statement (ms on the CI runner, EXPLAIN ANALYZE overhead included), as the 10270 evidence uses. */
const LIMITS={executionMs:400,planningMs:400};
let b:Base,fixture:ScaleFixture;
const before=process.env.AIHR_OWN_TEAMS_COMPANIES;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 process.env.AIHR_OWN_TEAMS_COMPANIES=fixture.companyIds[0];
 const group=fixture.personas.group.userId!,multi=fixture.personas.multi.userId!;
 // Nineteen people of the group with a login each, and the many-company administrator: twenty members of every team.
 const people=Array.from(await owner.db.execute<{id:string}>(sql`select p.id from person p where p.tenant_id=${b.tenantId}::uuid
  and exists(select 1 from employment e where e.person_id=p.id) and not exists(select 1 from app_user u where u.person_id=p.id) order by p.id limit ${MAX_TEAM_MEMBERS-1}`));
 expect(people).toHaveLength(MAX_TEAM_MEMBERS-1);
 const logins:string[]=[multi];
 for(const {id} of people){
  const [login]=await owner.db.execute<{id:string}>(sql`insert into app_user(tenant_id,workos_user_id,person_id) values(${b.tenantId}::uuid,${'user_'+randomUUID()},${id}::uuid) returning id::text as id`);
  logins.push(login.id);
 }
 const members=JSON.stringify(logins.map((appUserId,index)=>({appUserId,duty:index%2?'exceptions':'approves'})));
 for(let n=0;n<MAX_OWN_TEAMS*2;n++){
  const archived=n>=MAX_OWN_TEAMS;
  await owner.db.execute(sql`insert into ai_own_team(tenant_id,name,job,loops,members,dial,created_by_user_id,changed_by_user_id,archived_by_user_id,archived_at)
   values(${b.tenantId}::uuid,${'Fictional Team '+String(n).padStart(2,'0')},'A fictional team for timing',
    '{payroll.preSalary,payroll.salary,compliance.deadlines,joiners_leavers.onboarding}'::text[],${members}::jsonb,'suggest',${group}::uuid,${group}::uuid,
    ${archived?group:null}::uuid,${archived?sql`now()`:sql`null`})`);
 }
 await owner.db.execute(sql`analyze public.ai_own_team, public.app_user, public.person, public.employment, public.company`);
},300_000);
afterAll(async()=>{
 if(before===undefined)delete process.env.AIHR_OWN_TEAMS_COMPANIES;else process.env.AIHR_OWN_TEAMS_COMPANIES=before;
 await closeAll();
});

async function timed(label:string,statements:readonly Captured[]){
 await measureAgainWhenSlow(label,async within=>{
  const reads=(await explainStatements(statements)).filter(e=>/from public\.ai_own_team/.test(e.sql));
  expect(reads,label+': the statements timed').toHaveLength(1);
  for(const e of reads){
   console.log('POLICY_TIMING_10500 '+JSON.stringify({label,sql:e.sql.slice(0,120),executionMs:e.executionMs,planningMs:e.planningMs,hotspots:e.hotspots.slice(0,4)}));
   expect(e.error,label).toBeUndefined();
   expect(e.executionMs,label+': execution ms').not.toBeNull();
   within(label+': execution ms',e.executionMs!,LIMITS.executionMs);
   within(label+': planning ms',e.planningMs!,LIMITS.planningMs);
   expect(e.hotspots.filter(h=>h.relation==='ai_own_team'&&h.loops>1),label+': the team table is scanned once').toEqual([]);
  }
 });
}

describe('10500: the own-team rules at group scale',()=>{
 it('reads twenty teams of twenty people in bounded time for every kind of administrator',async()=>{
  expect(fixture.companyIds.length).toBeGreaterThanOrEqual(71);
  const expected={group:MAX_OWN_TEAMS,multi:MAX_OWN_TEAMS,single:0};
  for(const persona of ['group','multi','single'] as const){
   const ctx:SessionContext={...fixture.personas[persona]};
   const run=await observeStatements(()=>readOwnTeams(ctx,fixture.companyIds));
   if(!run.result.enabled)throw new Error('own teams are off');
   expect(run.result.teams,persona).toHaveLength(expected[persona]);
   if(persona==='group'){
    expect(run.result.teams.every(team=>team.members.length===MAX_TEAM_MEMBERS)).toBe(true);
    expect(run.result.teams.every(team=>team.members.every(member=>member.name!==null))).toBe(true);
    expect(run.result.teams.map(team=>team.name)).toEqual(Array.from({length:MAX_OWN_TEAMS},(_,n)=>'Fictional Team '+String(n).padStart(2,'0')));
   }
   expect(run.transactions,persona).toBe(1);
   await timed('own teams '+persona,run.statements);
  }
 },300_000);
});
