/** AI-native S6b — read budget of setAiStrictDisclosureAction (app/control-tower/agents/disclosure-actions.ts), the AI
 * Centre's "Send no names to the AI" switch for one company (ADR 0181 read budgets; docs/SCALE-AND-RELEASE-RULES.md).
 *
 * Measured with the application pool's statement observer (test/helpers/statement-observer.ts):
 *  - a group administrator turns it on for a company (the definer and the audit event in one tenant transaction);
 *  - the same value again (the definer only: nothing moved, nothing recorded);
 *  - a company administrator (refused by the session check before any database work);
 *  - a session claiming a group grant its login does not hold (refused by the database's principal check).
 * The action answers <ActionNavigateForm> with the next address; it never redraws the frame. Every measurement is
 * printed as one `S6B_BUDGET {json}` line. Budgets only go down. Fictional data only. */
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/control-tower/agents'}),
 cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false}),
}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{
  const t=(key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(values):''}`;
  return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});
 };
 return {getLocale:async()=>'en',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace)};
});
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import {eq} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {setAiStrictDisclosureAction} from '../app/control-tower/agents/disclosure-actions';
import {readStrictDisclosureCompaniesTx} from '../core/ai-sensitivity';
import {ACTION_NAVIGATION_FIELD} from '../lib/action-navigation';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase} from './harness';
import {observeStatements} from './helpers/statement-observer';

type Key='setAiStrictDisclosureAction'|'setAiStrictDisclosureActionUnchanged'|'setAiStrictDisclosureActionRefused'|'setAiStrictDisclosureActionForged';
/** Budgets (transactions, statements): the identity statement, the definer, and the audit insert when the value moved.
 * Budgets only go down. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 setAiStrictDisclosureAction:{transactions:1,statements:3},
 setAiStrictDisclosureActionUnchanged:{transactions:1,statements:2},
 setAiStrictDisclosureActionRefused:{transactions:0,statements:0},
 setAiStrictDisclosureActionForged:{transactions:1,statements:2},
};
const measured:Record<string,unknown>={};
async function measure(key:Key,session:SessionContext,form:FormData){
 state.session=session;
 const {result,statements,transactions}=await observeStatements(()=>setAiStrictDisclosureAction(form).then(value=>({value,thrown:null as unknown}),(thrown:unknown)=>({value:null,thrown})));
 // The statement heads (SQL text only, never parameters) name what was counted.
 const row={key,transactions,statements:statements.length,heads:statements.map(s=>s.sql.trim().replace(/\s+/g,' ').slice(0,72))};
 console.log('S6B_BUDGET '+JSON.stringify(row));measured[key]=row;
 expect(transactions,key).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(statements.length,key).toBeLessThanOrEqual(BUDGETS[key].statements);
 return result;
}
const formOf=(companyId:string,strict:string)=>{const form=new FormData();form.set('companyId',companyId);form.set('strict',strict);form.set(ACTION_NAVIGATION_FIELD,'client');return form;};
const strictCompanies=async(ctx:SessionContext)=>[...await withTenant(ctx,tx=>readStrictDisclosureCompaniesTx(tx,null))];
const SAVED='/control-tower/agents?show=on&open=ai-strict-disclosure&saved=saved#ai-strict-disclosure';
const FAILED='/control-tower/agents?show=on&open=ai-strict-disclosure&refused='+encodeURIComponent('aiCentre.controls.saveFailed')+'#ai-strict-disclosure';

beforeAll(async()=>{await migrateTestDb();},600_000);
afterAll(async()=>{console.log('S6B_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

describe('S6b: setAiStrictDisclosureAction read budget',()=>{
 it('turns strict disclosure on for a company for a group administrator in one transaction and refuses everyone else without changing it',async()=>{
  await resetDb();const b=await seedBase();
  const groupAdmin:SessionContext={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]};
  const companyUser=await createAppUser(b.tenantId,null,'hr_admin');
  await owner.db.update(schema.roleAssignment).set({companyId:b.companyId}).where(eq(schema.roleAssignment.appUserId,companyUser));
  const companyAdmin:SessionContext={tenantId:b.tenantId,userId:companyUser,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:b.companyId}],entitlements:groupAdmin.entitlements};
  const forged:SessionContext={...companyAdmin,grants:[{role:'hr_admin',companyId:null}]};

  // Warm the application pool's connection (postgres.js reads the array types on a new connection) and the
  // per-tenant process caches once, unmeasured, as the other budget tests do. Nothing is written.
  expect(await strictCompanies(groupAdmin)).toEqual([]);
  const saved=await measure('setAiStrictDisclosureAction',groupAdmin,formOf(b.companyId,'true'));
  expect(saved).toEqual({value:{navigate:SAVED},thrown:null});
  expect(await strictCompanies(groupAdmin)).toEqual([b.companyId]);

  const unchanged=await measure('setAiStrictDisclosureActionUnchanged',groupAdmin,formOf(b.companyId,'true'));
  expect(unchanged).toEqual({value:{navigate:SAVED},thrown:null});

  const refused=await measure('setAiStrictDisclosureActionRefused',companyAdmin,formOf(b.companyId,'false'));
  expect(refused).toEqual({value:{navigate:FAILED},thrown:null});
  const forgedOut=await measure('setAiStrictDisclosureActionForged',forged,formOf(b.companyId,'false'));
  expect(forgedOut).toEqual({value:{navigate:FAILED},thrown:null});
  // A value that is not a plain on or off, or a company that is not an id, is refused before any database work.
  for(const form of [formOf(b.companyId,'yes'),formOf('not-a-company','false'),formOf('','false')]){
   const malformed=await observeStatements(()=>setAiStrictDisclosureAction(form));
   expect(malformed.result).toEqual({navigate:FAILED});expect(malformed.transactions).toBe(0);
  }
  expect(await strictCompanies(groupAdmin)).toEqual([b.companyId]);
  const events=await owner.db.select({aggregateId:schema.domainEvent.aggregateId,payload:schema.domainEvent.payload}).from(schema.domainEvent).where(eq(schema.domainEvent.eventType,'ai-disclosure.strict-changed'));
  expect(events).toEqual([{aggregateId:b.companyId,payload:{companyId:b.companyId,before:{strict:false},after:{strict:true}}}]);
 },300_000);
});
