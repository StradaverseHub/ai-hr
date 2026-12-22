/** AI-native rebuild P4-3 — a customer's own team, its rules with no database (core/teams/own-team-rules.ts) and the
 * switch that shows it (AIHR_OWN_TEAMS_COMPANIES, core/teams/own-teams.ts).
 *
 *  1. The loops a customer may choose are exactly ours, keyed `<team>.<loop>`, each with its own stages: nothing new.
 *  2. A good input comes back cleaned: one-line words, loops in the Teams page's order, people lower-cased.
 *  3. Each wrong field is named: name, job, loops, members, dial. "Do and tell me" is not a choice.
 *  4. The switch is off unless set; any malformed entry turns it off for everyone; it is on for a context holding a
 *     listed company. All names are invented. */
import {afterEach,describe,expect,it} from 'vitest';
import {COMPLIANCE_TEAM,EMPLOYEE_SERVICE_TEAM,JOINERS_LEAVERS_TEAM,MAX_TEAM_MEMBERS,PAYROLL_TEAM} from '../core/teams/definitions';
import {MAX_OWN_TEAMS,MAX_OWN_TEAM_JOB,MAX_OWN_TEAM_NAME,OWN_TEAM_LOOPS,TEAM_WORDS,ownTeamLoop,ownTeamText,parseOwnTeamInput} from '../core/teams/own-team-rules';
import {ownTeamsCompanies,ownTeamsOn} from '../core/teams/own-teams';

const A='00000000-0000-4000-8000-00000000000a',B='00000000-0000-4000-8000-00000000000b';
const GOOD={name:'Month-end HR checks',job:'Catch missing claims and leave before payroll',loops:['joiners_leavers.onboarding','payroll.preSalary'],
 members:[{appUserId:A,duty:'approves'}],dial:'ask_first'};
const problem=(patch:Record<string,unknown>)=>{const r=parseOwnTeamInput({...GOOD,...patch});return r.ok?null:r.problem;};

describe('the loops a customer may build from',()=>{
 it('are exactly our loops, in the Teams page\'s order, with their own stages',()=>{
  const ours=[PAYROLL_TEAM,EMPLOYEE_SERVICE_TEAM,COMPLIANCE_TEAM,JOINERS_LEAVERS_TEAM].flatMap(team=>team.loops.map(loop=>({key:`${team.id}.${loop.key}`,stages:loop.stages.map(stage=>stage.key)})));
  expect(OWN_TEAM_LOOPS.map(loop=>({key:loop.key,stages:loop.stages.map(stage=>stage.key)}))).toEqual(ours);
  expect(OWN_TEAM_LOOPS.map(loop=>loop.key)).toEqual(['payroll.preSalary','payroll.salary','payroll.audit','employee_service.questions','employee_service.requests',
   'compliance.deadlines','joiners_leavers.onboarding','joiners_leavers.offboarding']);
  expect(ownTeamLoop('payroll.salary')?.stages.filter(stage=>stage.by==='person').map(stage=>stage.key)).toEqual(['approval','files','close']);
  expect(ownTeamLoop('payroll.unknown')).toBeUndefined();
  expect(Object.keys(TEAM_WORDS).sort()).toEqual(['compliance','employee_service','joiners_leavers','payroll']);
  expect({MAX_OWN_TEAMS,MAX_OWN_TEAM_NAME,MAX_OWN_TEAM_JOB,MAX_TEAM_MEMBERS}).toEqual({MAX_OWN_TEAMS:20,MAX_OWN_TEAM_NAME:80,MAX_OWN_TEAM_JOB:200,MAX_TEAM_MEMBERS:20});
 });
});

describe('a team as written',()=>{
 it('comes back cleaned, with its loops in the page\'s order',()=>{
  expect(parseOwnTeamInput({...GOOD,name:'  Month-end\tHR   checks ',members:[{appUserId:A.toUpperCase(),duty:'approves'},{appUserId:A,duty:'exceptions'}],extra:'ignored'}))
   .toEqual({ok:true,value:{name:'Month-end HR checks',job:'Catch missing claims and leave before payroll',loops:['payroll.preSalary','joiners_leavers.onboarding'],
    members:[{appUserId:A,duty:'approves'},{appUserId:A,duty:'exceptions'}],dial:'ask_first'}});
  expect(parseOwnTeamInput({...GOOD,members:[]})).toMatchObject({ok:true,value:{members:[]}});
  for(const dial of ['off','suggest','ask_first'])expect(parseOwnTeamInput({...GOOD,dial})).toMatchObject({ok:true,value:{dial}});
  expect(parseOwnTeamInput({...GOOD,loops:OWN_TEAM_LOOPS.map(loop=>loop.key).reverse()})).toMatchObject({ok:true,value:{loops:OWN_TEAM_LOOPS.map(loop=>loop.key)}});
 });
 it('names the field that is wrong',()=>{
  expect(problem({name:''})).toBe('name');expect(problem({name:'   '})).toBe('name');expect(problem({name:7})).toBe('name');
  expect(problem({name:'x'.repeat(MAX_OWN_TEAM_NAME+1)})).toBe('name');expect(problem({name:'x'.repeat(MAX_OWN_TEAM_NAME)})).toBeNull();
  // Characters, not UTF-16 units: eighty Thai or emoji characters fit.
  expect(problem({name:'ท'.repeat(MAX_OWN_TEAM_NAME)})).toBeNull();expect(problem({name:'🙂'.repeat(MAX_OWN_TEAM_NAME)})).toBeNull();
  expect(problem({name:'Team\u0007'})).toBe('name');expect(problem({name:'Team \u202eskcehc'})).toBe('name');
  expect(problem({job:''})).toBe('job');expect(problem({job:'x'.repeat(MAX_OWN_TEAM_JOB+1)})).toBe('job');expect(problem({job:undefined})).toBe('job');
  expect(problem({loops:[]})).toBe('loops');expect(problem({loops:'payroll.preSalary'})).toBe('loops');
  expect(problem({loops:['payroll.preSalary','payroll.preSalary']})).toBe('loops');
  expect(problem({loops:['payroll.payslips']})).toBe('loops');expect(problem({loops:['preSalary']})).toBe('loops');expect(problem({loops:[null]})).toBe('loops');
  expect(problem({members:[{appUserId:'someone',duty:'approves'}]})).toBe('members');
  expect(problem({members:[{appUserId:A,duty:'owner'}]})).toBe('members');
  expect(problem({members:[{appUserId:A,duty:'approves'},{appUserId:A.toUpperCase(),duty:'approves'}]})).toBe('members');
  expect(problem({members:Array.from({length:MAX_TEAM_MEMBERS+1},(_,i)=>({appUserId:`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`,duty:'approves'}))})).toBe('members');
  expect(problem({members:Array.from({length:MAX_TEAM_MEMBERS},(_,i)=>({appUserId:`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`,duty:'approves'}))})).toBeNull();
  expect(problem({members:null})).toBe('members');
  expect(problem({dial:'do_and_tell'})).toBe('dial');expect(problem({dial:undefined})).toBe('dial');
  expect(parseOwnTeamInput(null)).toEqual({ok:false,problem:'name'});
 });
 it('keeps one line of words',()=>{
  expect(ownTeamText(' a \n b ',10)).toBe('a b');expect(ownTeamText('',10)).toBeNull();expect(ownTeamText('abc',2)).toBeNull();
 });
});

describe('the switch AIHR_OWN_TEAMS_COMPANIES',()=>{
 const before=process.env.AIHR_OWN_TEAMS_COMPANIES;
 afterEach(()=>{if(before===undefined)delete process.env.AIHR_OWN_TEAMS_COMPANIES;else process.env.AIHR_OWN_TEAMS_COMPANIES=before;});
 it('is off unless set, off for everyone when any entry is malformed, and on for a context holding a listed company',()=>{
  delete process.env.AIHR_OWN_TEAMS_COMPANIES;
  expect(ownTeamsCompanies().size).toBe(0);expect(ownTeamsOn([A])).toBe(false);
  process.env.AIHR_OWN_TEAMS_COMPANIES=` ${A.toUpperCase()} , ${B}`;
  expect([...ownTeamsCompanies()]).toEqual([A,B]);
  expect(ownTeamsOn([A])).toBe(true);expect(ownTeamsOn(['00000000-0000-4000-8000-00000000000c',B])).toBe(true);
  expect(ownTeamsOn(['00000000-0000-4000-8000-00000000000c'])).toBe(false);expect(ownTeamsOn([])).toBe(false);
  for(const bad of [`${A},not-a-company`,`${A},,${B}`,'all','*']){process.env.AIHR_OWN_TEAMS_COMPANIES=bad;expect(ownTeamsCompanies().size,bad).toBe(0);expect(ownTeamsOn([A]),bad).toBe(false);}
  process.env.AIHR_OWN_TEAMS_COMPANIES='';expect(ownTeamsOn([A])).toBe(false);
 });
});
