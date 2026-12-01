/** Board 179689a3 — the pure First-time login rules shared by the panel and its owner (lib/first-login-password.ts). */
import {randomInt} from 'node:crypto';
import {describe,expect,it} from 'vitest';
import {FIRST_LOGIN_DEFAULT_HOURS,FIRST_LOGIN_HOURS,FIRST_LOGIN_ROLES,browserRandomInt,defaultFirstLoginUsername,grantsRank,isFirstLoginHours,
 legacyPasswordAcceptable,passwordAcceptable,passwordCandidate,roleRank,usernameAllowed} from '../lib/first-login-password';
import {validatePassword} from '../lib/internal-auth/crypto';
import {temporaryPasswordForPolicy} from '../lib/internal-auth/password-policy';
import {NEW_PASSWORD_REQUIREMENTS,passwordMeetsRequirements} from '../lib/password-policy';

describe('first-time login rules',()=>{
 it('defaults the username to the Employee ID in lower case only when it is a valid username',()=>{
  expect(defaultFirstLoginUsername('EMP-1042')).toBe('emp-1042');
  expect(defaultFirstLoginUsername(' E0012 ')).toBe('e0012');
  for(const code of ['E 1042','E/1042','E1, E2','AB','service-account-1','-E1042',null,undefined,''])expect(defaultFirstLoginUsername(code),String(code)).toBeNull();
  expect(usernameAllowed('nur.example')).toBe(true);expect(usernameAllowed('Nur')).toBe(false);
 });
 it('offers 24 hours, 72 hours (default) and 7 days only',()=>{
  expect([...FIRST_LOGIN_HOURS]).toEqual([24,72,168]);expect(FIRST_LOGIN_DEFAULT_HOURS).toBe(72);
  for(const value of [1,12,48,1440,'72',null])expect(isFirstLoginHours(value)).toBe(false);
 });
 it('ranks roles as the database admissions do and offers only manual-setup roles',()=>{
  expect([roleRank('super_admin',null),roleRank('hr_admin',null),roleRank('hr_admin','c'),roleRank('employee',null),roleRank('payroll_partner','c')]).toEqual([3,2,1,0,0]);
  expect(grantsRank([{role:'employee',companyId:null},{role:'hr_admin',companyId:'c'}])).toBe(1);expect(grantsRank([])).toBe(0);
  expect([...FIRST_LOGIN_ROLES]).toEqual(['employee','manager','hr_admin','super_admin','payroll_partner','performance_comp_partner','performance_partner','recruiting_partner']);
 });
 it('applies the legacy rule exactly as the server does when no policy is saved',()=>{
  const samples=['Thirteen chars','Fourteen chars','x'.repeat(128),'x'.repeat(129),'Has the user nur.example inside','Contains nur@example.test here','中文密码中文密码中文密码中文密码'];
  for(const sample of samples){
   let server=true;try{validatePassword(sample,'nur.example','nur@example.test');}catch{server=false;}
   expect(legacyPasswordAcceptable(sample,'nur.example','nur@example.test'),sample).toBe(server);
   expect(passwordAcceptable(sample,null,'nur.example','nur@example.test')).toBe(server);
  }
 });
 it('generates candidates that meet the saved policy in the browser and on the server, and refuses impossible policies',()=>{
  const requirements={...NEW_PASSWORD_REQUIREMENTS,minLength:10,maxLength:16,uppercase:true,lowercase:true,numbers:true,special:true};
  for(let i=0;i<50;i++){
   const browser=passwordCandidate(requirements,'nur.example','nur@example.test',browserRandomInt)!;
   expect(passwordMeetsRequirements(browser,requirements,'nur.example','nur@example.test')).toBe(true);
   const server=temporaryPasswordForPolicy({enabled:false,interval:90,unit:'days',requirements},'nur.example','nur@example.test');
   expect(passwordMeetsRequirements(server,requirements,'nur.example','nur@example.test')).toBe(true);
  }
  const legacy=passwordCandidate(null,'nur.example','nur@example.test',randomInt)!;expect(legacyPasswordAcceptable(legacy,'nur.example','nur@example.test')).toBe(true);
  expect(passwordCandidate({...requirements,minLength:2,maxLength:3},'u','e',randomInt)).toBeNull();
  expect(()=>temporaryPasswordForPolicy({enabled:false,interval:90,unit:'days',requirements:{...requirements,minLength:2,maxLength:3}},'u','e')).toThrow();
 });
 it('draws browser randomness without bias outside the range',()=>{
  for(const max of [1,2,7,62,0x100000000]){for(let i=0;i<200;i++){const value=browserRandomInt(max);expect(value).toBeGreaterThanOrEqual(0);expect(value).toBeLessThan(max);}}
  expect(()=>browserRandomInt(0)).toThrow();expect(()=>browserRandomInt(1.5)).toThrow();
 });
});
