/** Migration 8670 — Rewards notice recipients use one blocked-login and still-employed rule, and the current-source
 * grade join is bound to the employment's tenant, on a real database with fictional people.
 *
 * Three group HR Admins, each with an app login, a whole-group HR Admin (Rewards) grant (8890: Security Center roles give
 * no Rewards access) and one employment hired two years ago:
 *  - "current": no end dates, so addressed by both the configuration-change and the data-sync notices;
 *  - "serving notice": termination and last working day recorded 30 days ahead, so still employed and still able to log
 *    in, and still addressed (before 8670 a recorded future termination dropped them);
 *  - "left": last working day yesterday with no termination recorded yet, so their login is blocked and they are no
 *    longer addressed (before 8670 these two functions never asked app.login_blocked).
 * The data-sync run and the change are written and read inside one owner transaction that is rolled back, so the
 * deferred bulk-job reference is never checked. The installed definitions of all six functions carry the new rules
 * (8670 for five; 8690 for app.reward_upload_checker_recipients, which stays owned by the confined upload reader).
 * All names are invented; no pay value is asserted or printed. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {eq} from 'drizzle-orm';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addHrDays} from '../lib/today/audience';
import {closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {grantRewardsWholeGroup} from './helpers/rewards-owner';

const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
let b:Base,admin:SessionContext;
const people:Record<'current'|'notice'|'left',{userId:string;employmentId:string}>={} as never;

class Rollback extends Error{constructor(readonly found:{change:string[];syncHr:string[];syncGr:string[]}){super('rollback');}}

async function recipients(){
 try{
  await owner.client.begin(async tx=>{
   await tx`select set_config('app.tenant_id',${b.tenantId},true),set_config('app.user_id','',true),set_config('app.roles','hr_admin',true),
    set_config('app.grants',${JSON.stringify([{role:'hr_admin',companyId:null}])},true)`;
   const change=randomUUID(),run=randomUUID();
   await tx`insert into reward_config_change(id,tenant_id,area,action,item_label,company_ids,actor_kind,actor_id,reason)
    values(${change}::uuid,${b.tenantId}::uuid,'shared','updated','Fictional shared setting',${[b.companyId]}::uuid[],'user',${b.adminUserId}::uuid,'Fictional recipient rule check')`;
   await tx`insert into reward_data_sync_run(id,tenant_id,year,cycle_id,mode,as_of,kl_day,attempt,job_id,actor_kind)
    values(${run}::uuid,${b.tenantId}::uuid,${year},${randomUUID()}::uuid,'nightly',${today}::date,${today}::date,1,${randomUUID()}::uuid,'system')`;
   const ids=async(q:Promise<{id:string}[]>)=>(await q).map(r=>r.id).sort();
   throw new Rollback({
    change:await ids(tx<{id:string}[]>`select r::text as id from app.reward_config_change_recipients(${change}::uuid) r`),
    syncHr:await ids(tx<{id:string}[]>`select r::text as id from app.reward_data_sync_recipients(${run}::uuid,true) r`),
    syncGr:await ids(tx<{id:string}[]>`select r::text as id from app.reward_data_sync_recipients(${run}::uuid,false) r`),
   });
  });
 }catch(error){if(error instanceof Rollback)return error.found;throw error;}
 throw new Error('The recipient transaction was expected to roll back');
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');admin=await entitledCtx(b);
 for(const key of ['current','notice','left'] as const){
  const h=await hireEmployee(admin,{person:{fullName:`Fictional recipient HR Admin ${key}`,primaryEmail:`${randomUUID()}@reward-recipients.test`},
   companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:`${year-2}-01-01`});
  const [e]=await owner.db.select({personId:schema.employment.personId}).from(schema.employment).where(eq(schema.employment.id,h.employmentId));
  people[key]={userId:await createAppUser(b.tenantId,e.personId,'hr_admin'),employmentId:h.employmentId};
  // 6b85f06a (8890): Security Center roles give no Rewards access, so each HR Admin holds a whole-group HR Admin (Rewards)
  // grant, as Access › Users records it (given while the employment is current, before the end dates below are set).
  await grantRewardsWholeGroup(b,['hr_admin'],people[key].userId);
 }
 const ahead=addHrDays(today,30),yesterday=addHrDays(today,-1);
 await owner.db.update(schema.employment).set({terminatedOn:ahead,lastWorkingDate:ahead}).where(eq(schema.employment.id,people.notice.employmentId));
 await owner.db.update(schema.employment).set({lastWorkingDate:yesterday}).where(eq(schema.employment.id,people.left.employmentId));
},240_000);
afterAll(closeAll);

describe('8670 Rewards recipient rules',()=>{
 it('the login and employment facts are as the fixture says',async()=>{
  const blocked=async(user:string)=>(await owner.client<{v:boolean}[]>`select app.login_blocked(${user}::uuid) as v`)[0].v;
  expect(await blocked(people.current.userId)).toBe(false);
  expect(await blocked(people.notice.userId)).toBe(false);
  expect(await blocked(people.left.userId)).toBe(true);
 });

 it('a blocked login is not addressed; a person serving notice still is',async()=>{
  const found=await recipients();
  const want=[people.current.employmentId,people.notice.employmentId].sort();
  for(const list of [found.change,found.syncHr]){
   expect(list).toEqual(expect.arrayContaining(want));
   expect(list).not.toContain(people.left.employmentId);
  }
  // Without the HR Admin route the data-sync notice reaches only Group Rewards, none of whom exist here.
  expect(found.syncGr).not.toContain(people.current.employmentId);
 });

 it('the installed definitions carry the new rules',async()=>{
  const def=async(fn:string)=>(await owner.client<{d:string}[]>`select pg_get_functiondef(to_regprocedure(${fn})) as d`)[0].d;
  const still=/terminated_on IS NULL OR e\.terminated_on>/;
  for(const fn of ['app.reward_config_change_recipients(uuid)','app.reward_data_sync_recipients(uuid,boolean)','app.reward_notification_recipients(uuid,text)',
   'app.reward_pool_notification_recipients(uuid)','app.reward_upload_checker_recipients(uuid)']){
   const d=await def(fn);
   expect(d.length).toBeGreaterThan(200);
   expect(d,fn).toMatch(still);
   expect(d,fn).not.toMatch(/e\.terminated_on IS NULL(?! OR)/);
  }
  for(const fn of ['app.reward_config_change_recipients(uuid)','app.reward_data_sync_recipients(uuid,boolean)'])expect(await def(fn),fn).toContain('NOT app.login_blocked(a.id)');
  expect((await owner.client<{o:string}[]>`select pg_get_userbyid(proowner)::text as o from pg_proc where oid='app.reward_upload_checker_recipients(uuid)'::regprocedure`)[0].o).toBe('ai_hr_reward_upload_reader');
  expect(await def('app.reward_current_source(uuid,uuid)')).toContain('LEFT JOIN job_grade g ON g.id=e.grade_id AND g.tenant_id=e.tenant_id');
 });
});
