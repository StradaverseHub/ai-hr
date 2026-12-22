/** Board 0bf0b3f9 stage 2 — the leak sweep's case list is complete. Every Function Access screen every signed-in role
 * reaches (guard scopedSession) and every mobile v2 GET route has a sweep case, and the sweep probes exactly those cases
 * (test/employee-own-data-sweep.test.ts asserts its probes match this list). A new screen or phone endpoint therefore
 * fails the build until it is added to the own-versus-colleague sweep. */
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {join,relative,sep} from 'node:path';
import {describe,expect,it} from 'vitest';
import {SCREENS} from '../lib/permissions';
import {MOBILE_NO_EMPLOYEE_DATA,MOBILE_SWEEP_CASES,SCREEN_SWEEP_CASES} from './helpers/employee-own-data-sweep-cases';

const ROOT=join(__dirname,'..','app','api','mobile','v2');
function getRoutes(dir:string):string[]{
 return readdirSync(dir).flatMap(name=>{
  const path=join(dir,name);
  if(statSync(path).isDirectory())return getRoutes(path);
  return name==='route.ts'&&/export\s+const\s+GET\b|export\s+(async\s+)?function\s+GET\b/.test(readFileSync(path,'utf8'))?[relative(ROOT,dir).split(sep).join('/')]:[];
 });
}

describe('employee own-data sweep: case list completeness',()=>{
 it('has a case for every scopedSession screen in Function Access, and none for a screen that is gone',()=>{
  const screens=SCREENS.filter(screen=>screen.guard==='scopedSession').map(screen=>screen.screenKey).sort();
  expect(screens.length).toBeGreaterThan(40);
  expect(Object.keys(SCREEN_SWEEP_CASES).sort()).toEqual(screens);
  for(const [key,reader] of Object.entries(SCREEN_SWEEP_CASES))expect(reader.trim(),key).not.toBe('');
 });
 it('has a case or a no-employee-data reason for every mobile v2 GET route',()=>{
  const routes=getRoutes(ROOT).sort();
  expect(routes.length).toBeGreaterThan(30);
  expect([...Object.keys(MOBILE_SWEEP_CASES),...Object.keys(MOBILE_NO_EMPLOYEE_DATA)].sort()).toEqual(routes);
  expect(Object.keys(MOBILE_SWEEP_CASES).filter(key=>key in MOBILE_NO_EMPLOYEE_DATA)).toEqual([]);
 });
});
