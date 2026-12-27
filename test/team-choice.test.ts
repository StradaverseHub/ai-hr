/** AI Centre › Teams: what an address opens, whose each loop is, and the address of a choice (owner, 27 December 2026: one
 * team at a time, and every loop in its team). Pure; no database. */
import {describe,expect,it} from 'vitest';
import {LOOP_IDS} from '../core/loops/types';
import {AUDIT_LOOP,OUR_TEAMS,TEAM_CHECKS,ourTeamAsked,ourTeamsFor,teamHref,teamOfCheck} from '../app/control-tower/teams/team-choice';

const OWN='00000000-0000-4000-8000-00000000a001';

describe('the team an address opens',()=>{
 it('opens the first team when the address names none, or a word that is no team',()=>{
  for(const asked of [undefined,null,'','payrol',['payroll','compliance'],42])expect(ourTeamAsked(asked),String(asked)).toBe('payroll');
  for(const team of OUR_TEAMS)expect(ourTeamAsked(team.slug)).toBe(team.slug);
 });
 it('leaves an own team and the New team form to the page, which checks what this person may see',()=>{
  expect(ourTeamAsked(OWN)).toBeNull();expect(ourTeamAsked('new')).toBeNull();
 });
 it('without payroll there is no Payroll team, and its address opens the next one',()=>{
  expect(ourTeamsFor(true).map(team=>team.slug)).toEqual(['payroll','employee-service','compliance','joiners-leavers']);
  expect(ourTeamsFor(false).map(team=>team.slug)).toEqual(['employee-service','compliance','joiners-leavers']);
  expect(ourTeamAsked('payroll',false)).toBe('employee-service');
 });
});

describe('whose each loop is',()=>{
 it('gives every loop that runs, and the Payroll audit, to exactly one team',()=>{
  const all=Object.values(TEAM_CHECKS).flat();
  expect([...all].sort()).toEqual([...LOOP_IDS,AUDIT_LOOP].sort());
  expect(new Set(all).size).toBe(all.length);
  for(const [slug,loops] of Object.entries(TEAM_CHECKS))for(const loop of loops)expect(teamOfCheck(loop).slug,loop).toBe(slug);
 });
 it('sends a loop no team names back to the first team',()=>{expect(teamOfCheck('loop_not_known').slug).toBe('payroll');});
});

describe('the address of a choice',()=>{
 it('keeps the month and the company, and drops what is neither',()=>{
  expect(teamHref('compliance')).toBe('/control-tower/teams?team=compliance');
  expect(teamHref('payroll','2026-10',OWN)).toBe(`/control-tower/teams?team=payroll&period=2026-10&company=${OWN}`);
  expect(teamHref('payroll','2026-13','//elsewhere')).toBe('/control-tower/teams?team=payroll');
  expect(teamHref('payroll',['2026-10'],undefined)).toBe('/control-tower/teams?team=payroll');
 });
});
