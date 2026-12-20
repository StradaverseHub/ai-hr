/** AI-native rebuild P1-5 — the Payroll team's card to open a draft run (app/control-tower/teams/actions.ts over
 * core/change-cards/start-run.ts), as real fixture logins on fictional data. Cookies and the cache are framework seams;
 * the checkpoint's record, row security and the payroll service are real.
 *
 *  1. Preparing opens no run; confirming opens one draft, with no payslip; the same card again opens nothing more.
 *  2. Another administrator's card, a changed token and an expired one are refused, the run unopened.
 *  3. A card whose month was opened elsewhere is refused as changed. A discarded card cannot be confirmed.
 *  4. The owner's refusals come back by name; a person who is not an administrator is refused.
 *  5. Read budget: the statements of each of the three actions stay under a ceiling. */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
const browser=vi.hoisted(()=>({selected:undefined as string|undefined}));
vi.mock('next/headers',()=>({cookies:async()=>({get:(name:string)=>name==='dev_user'&&browser.selected?{value:browser.selected}:undefined}),headers:async()=>new Headers()}));
vi.mock('next/cache',()=>({revalidatePath:()=>undefined,revalidateTag:()=>undefined}));
vi.mock('../lib/workos',()=>({currentWorkosSession:async()=>null}));
import * as schema from '../db/schema';
import {getBrowserCommandSession} from '../lib/session';
import {grantAssistant} from '../core/assistant-grant';
import {hireEmployee} from '../core/org';
import {setTeamDial} from '../core/teams/settings';
import {confirmStartRun} from '../core/change-cards/start-run';
import {createBatch,seedPayrollCycleCatalog} from '../packs/payroll/service';
import {confirmStartRunAction,discardStartRunAction,prepareStartRunAction} from '../app/control-tower/teams/actions';
import {observeStatements} from './helpers/statement-observer';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

const MONTH='2026-05';
/** Ceilings this card was built to, identity statements included; each only goes down. */
const MAX={prepare:29,confirm:59,discard:40};
let b:Base,hr:string,other:string,worker:string;
const group=()=>({...adminCtx(b),grants:[{role:'hr_admin' as const,companyId:null}]});
async function login(name:string,role:'hr_admin'|'employee'){
 const hired=await hireEmployee(group(),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,role);
 await grantAssistant(group(),{appUserId:userId});
 return userId;
}
const runs=()=>owner.db.select({status:schema.payrollBatch.status,payPeriod:schema.payrollBatch.payPeriod}).from(schema.payrollBatch).where(eq(schema.payrollBatch.tenantId,b.tenantId));
const prepare=(who:string,input:Record<string,unknown>={})=>{browser.selected=who;return prepareStartRunAction({companyId:b.companyId,payPeriod:MONTH,...input});};
const confirm=(who:string,token:unknown)=>{browser.selected=who;return confirmStartRunAction({token});};
const tokenOf=async(who:string)=>{const card=await prepare(who);if(card.kind!=='card')throw Error('expected a card, got '+JSON.stringify(card));return card.token;};

beforeAll(async()=>{
 vi.stubEnv('AI_CONFIG_SECRET','fictional-start-run-storage-passphrase-0123456789');
 vi.stubEnv('TERAS_PROPOSAL_SECRET','fictional-start-run-proposal-secret-0123456789abcdef');
 await migrateTestDb();
},120_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});
beforeEach(async()=>{
 await resetDb();b=await seedBase();
 for(const code of ['assistant','payroll'])await setModule(b.tenantId,code,'active');
 hr=await login('Fictional Payroll Administrator','hr_admin');other=await login('Fictional Second Administrator','hr_admin');worker=await login('Fictional Payroll Worker','employee');
},120_000);

describe('with a payroll cycle',()=>{
 beforeEach(async()=>{await seedPayrollCycleCatalog(group(),b.companyId);});

 it('opens one draft at confirm and nothing before, within its read budget, and never twice from one card',async()=>{
  browser.selected=hr;
  const prepared=await observeStatements(()=>prepare(hr));
  expect(prepared.result).toMatchObject({kind:'card',view:{payPeriod:MONTH}});
  if(prepared.result.kind!=='card')return;
  const {token}=prepared.result;
  expect(await runs()).toEqual([]);
  for(const hidden of [b.companyId,hr,b.tenantId])expect(token).not.toContain(hidden);
  const confirmed=await observeStatements(()=>confirm(hr,token));
  expect(confirmed.result).toEqual({kind:'done'});
  expect(await runs()).toEqual([{status:'draft',payPeriod:MONTH}]);
  expect(await owner.db.select({id:schema.payslip.id}).from(schema.payslip)).toEqual([]);
  expect(await confirm(hr,token)).toEqual({kind:'done'});
  expect(await runs()).toHaveLength(1);
  console.log('START_RUN_CARD_BUDGET '+JSON.stringify({prepare:prepared.statements.length,confirm:confirmed.statements.length}));
  expect(prepared.statements.length).toBeLessThanOrEqual(MAX.prepare);
  expect(confirmed.statements.length).toBeLessThanOrEqual(MAX.confirm);
 });

 it('refuses another administrator\'s card, a changed token and an expired one',async()=>{
  const token=await tokenOf(hr),changed=token.slice(0,-2)+(token.endsWith('AA')?'BB':'AA');
  expect(await confirm(other,token)).toEqual({kind:'refused',reason:'unavailable'});
  for(const bad of [changed,'',null,'sr1.a.b.c'])expect(await confirm(hr,bad)).toEqual({kind:'refused',reason:'unavailable'});
  browser.selected=hr;
  expect(await confirmStartRun(await getBrowserCommandSession(),token,Date.now()+400*86_400_000)).toEqual({kind:'refused',reason:'expired'});
  expect(await runs()).toEqual([]);
 });

 it('refuses a card whose month was opened elsewhere, and one that was discarded',async()=>{
  const first=await tokenOf(hr);
  browser.selected=hr;
  const discarded=await observeStatements(()=>discardStartRunAction({token:first}));
  expect(discarded.result).toEqual({kind:'discarded'});
  expect(discarded.statements.length).toBeLessThanOrEqual(MAX.discard);
  expect(await confirm(hr,first)).toEqual({kind:'refused',reason:'changed'});
  expect(await runs()).toEqual([]);
  const second=await tokenOf(hr);
  browser.selected=hr;
  await createBatch(await getBrowserCommandSession(),{companyId:b.companyId,payPeriod:MONTH});
  expect(await confirm(hr,second)).toEqual({kind:'refused',reason:'changed'});
  expect(await runs()).toHaveLength(1);
  expect(await prepare(hr)).toEqual({kind:'refused',reason:'alreadyHasRun'});
 });

 it('opens nothing while the team is Off or on Suggest, a card prepared before included',async()=>{
  const token=await tokenOf(hr);
  for(const [dial,reason] of [['suggest','suggestOnly'],['off','teamOff']] as const){
   browser.selected=hr;await setTeamDial(await getBrowserCommandSession(),{team:'payroll',dial});
   expect(await prepare(hr)).toEqual({kind:'refused',reason});
   expect(await confirm(hr,token)).toEqual({kind:'refused',reason});
  }
  expect(await runs()).toEqual([]);
  browser.selected=hr;await setTeamDial(await getBrowserCommandSession(),{team:'payroll',dial:'ask_first'});
  expect(await confirm(hr,token)).toEqual({kind:'done'});
 });

 it('refuses a closed month, a company it cannot see, a month that is not one, and a person who is not an administrator',async()=>{
  expect(await prepare(hr,{companyId:randomUUID()})).toEqual({kind:'refused',reason:'access'});
  expect(await prepare(hr,{payPeriod:'2026-13'})).toEqual({kind:'refused',reason:'unavailable'});
  expect(await prepare(worker)).toEqual({kind:'refused',reason:'access'});
  await owner.db.insert(schema.payPeriod).values({tenantId:b.tenantId,companyId:b.companyId,period:MONTH,status:'closed'});
  expect(await prepare(hr)).toEqual({kind:'refused',reason:'monthClosed'});
  expect(await runs()).toEqual([]);
 });
});

it('says so when the company has no payroll cycle',async()=>{
 expect(await prepare(hr)).toEqual({kind:'refused',reason:'noCycle'});
});
