/** Board 94b2edd0 — Schedule Group › Overtime › Switch over: its three server actions at group scale (ADR 0181 read budgets;
 * docs/SCALE-AND-RELEASE-RULES.md), and the section's own save.
 *
 * startOvertimeRulesCheckAction, acceptOvertimeRulesDifferencesAction and switchOvertimeRulesAction
 * (app/admin/attendance/schedule/overtime-switch-actions.ts) are measured on the fictional 71-company group fixture for the
 * group administrator, an administrator granted all 71 companies one by one, and a one-company administrator. Each acts on
 * its own company, which has 12 Schedule Groups with their own rules and, for the accept, a finished check in which 200
 * employees differ (the most one screen offers):
 *  - transactions and statements stay within BUDGETS and are the same for every persona, so they grow neither with the
 *    companies a person administers nor with the groups or employees of the one that is switched;
 *  - start queues exactly one job and compares nothing in the request; accept writes one row per chosen employee; the switch
 *    writes one switch row and one version-2 revision per group.
 * The save of the section covers 71 companies in the same number of statements as one company.
 * Measurements are printed as `OVERTIME_SWITCH_BUDGET {json}` lines. Budgets only go down. All names are invented. */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/admin/attendance/schedule'}),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false})}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {overtimeRulesSettingsTx} from '../core/overtime-rules-switch';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addCalendarDays} from '../lib/hr-date-calendar';
import {defaultScheduleOvertimeSetting} from '../lib/schedule-overtime-setting';
import {saveScheduleGroupOvertimeSetting,scheduleGroupOvertimeSetting} from '../packs/attendance/service';
import {acceptOvertimeRulesDifferencesAction,startOvertimeRulesCheckAction,switchOvertimeRulesAction} from '../app/admin/attendance/schedule/overtime-switch-actions';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements} from './helpers/statement-observer';
import {versionOne} from './helpers/overtime-rules-fixture';

type Key='startOvertimeRulesCheckAction'|'acceptOvertimeRulesDifferencesAction'|'switchOvertimeRulesAction'|'saveScheduleGroupOvertimeSetting';
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 startOvertimeRulesCheckAction:{transactions:1,statements:30},
 acceptOvertimeRulesDifferencesAction:{transactions:1,statements:30},
 switchOvertimeRulesAction:{transactions:1,statements:30},
 saveScheduleGroupOvertimeSetting:{transactions:1,statements:30},
};
type Persona='group'|'multi'|'single';
const PERSONAS=['group','multi','single'] as const,GROUPS=12,DIFFERING=200;
let b:Base,fixture:ScaleFixture,day:(offset:number)=>string;
const target={} as Record<Persona,string>,measured:Record<string,unknown>={};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'attendance','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const today=todayInKualaLumpur();day=offset=>addCalendarDays(today,offset);
 const [first,second]=fixture.operatingCompanyIds.filter(id=>id!==fixture.singleCompanyId);
 Object.assign(target,{group:first,multi:second,single:fixture.singleCompanyId});
 const rules=await owner.db.insert(s.attendanceRule).values(Array.from({length:GROUPS},(_,i)=>({tenantId:b.tenantId,name:`Fictional schedule ${String(i+1).padStart(2,'0')}`}))).returning({id:s.attendanceRule.id});
 for(const persona of PERSONAS)await withTenant(session(persona),tx=>tx.insert(s.attendanceGroupPolicyRevision).values(rules.map(rule=>({tenantId:b.tenantId,companyId:target[persona],ruleId:rule.id,
  ordinal:1,effectiveFrom:day(1),policy:versionOne(null,{enabled:false,approval:'manual'}),reason:'Fictional setting',createdByUserId:session(persona).userId!}))));
},600_000);
afterAll(async()=>{console.log('OVERTIME_SWITCH_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});
const session=(persona:Persona)=>({...fixture.personas[persona]}) as SessionContext;

async function measure<T>(key:Key,persona:Persona,work:()=>Promise<T>){
 state.session=session(persona);
 const observed=await observeStatements(work);
 let dbMs=0;
 for(const e of await explainStatements(observed.statements))if(e.executionMs!==null)dbMs+=e.executionMs+(e.planningMs??0);
 const row={key,persona,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms),dbMs:Math.round(dbMs*100)/100};
 console.log('OVERTIME_SWITCH_BUDGET '+JSON.stringify(row));measured[`${key}|${persona}`]=row;
 expect(row.transactions,`${key} ${persona} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {result:observed.result,row};
}
/** The driver's one-time type lookups, and the pool's first connection, belong to no persona. */
async function warm(){state.session=session('single');await startOvertimeRulesCheckAction(target.single,day(40));await owner.client`delete from bulk_job`;}
/** A finished check of the persona's company for `effectiveFrom`, as the worker leaves it, in which DIFFERING employees differ. */
async function finishedCheck(persona:Persona,effectiveFrom:string){
 const ctx=session(persona),companyId=target[persona],id=randomUUID(),month=day(-40).slice(0,7)+'-01';
 await withTenant(ctx,async tx=>{
  const {digest}=await overtimeRulesSettingsTx(tx,ctx,{companyId,effectiveFrom});
  await tx.insert(s.overtimeRulesComparison).values({id,tenantId:b.tenantId,companyId,bulkJobId:randomUUID(),effectiveFrom,months:[],settingsDigest:digest,plan:{version:1,groups:[],daysOutside:0},createdByUserId:ctx.userId!});
  await tx.insert(s.overtimeRulesComparisonLine).values(fixture.employmentIds.slice(0,DIFFERING).map(employmentId=>({comparisonId:id,employmentId,month,tenantId:b.tenantId,companyId,
   paidMinutes:60,proposedMinutes:45,daysCompared:1,daysDiffering:1,daysUnavailable:0,amountState:'different' as const,days:[]})));
  await tx.update(s.overtimeRulesComparison).set({completedAt:sql`now()`}).where(eq(s.overtimeRulesComparison.id,id));
 });
 return id;
}
const sameForAll=(rows:{persona:Persona;statements:number}[])=>expect(new Set(rows.map(row=>row.statements)).size,'the count does not depend on the person\'s companies: '+JSON.stringify(rows)).toBe(1);

describe('94b2edd0: the switch-over at group scale',()=>{
 it('queues one check and compares nothing in the request',async()=>{
  await warm();const rows=[];
  for(const persona of PERSONAS){
   const {result,row}=await measure('startOvertimeRulesCheckAction',persona,()=>startOvertimeRulesCheckAction(target[persona],day(40)));
   expect(result).toEqual({ok:true});rows.push(row);
   const jobs=await owner.client<{kind:string;state:string;company_ids:string[]}[]>`select kind,state,company_ids from bulk_job`;
   expect(jobs.map(job=>({...job}))).toEqual([{kind:'overtime_rules_comparison',state:'queued',company_ids:[target[persona]]}]);
   expect(await owner.db.$count(s.overtimeRulesComparison)).toBe(0);
   await owner.client`delete from bulk_job`;
  }
  sameForAll(rows);
 },600_000);
 it('accepts 200 employees, then switches 12 groups, in a fixed number of statements',async()=>{
  const accepts=[],switches=[];
  for(const persona of PERSONAS){
   const id=await finishedCheck(persona,day(40)),employmentIds=fixture.employmentIds.slice(0,DIFFERING);
   const accept=await measure('acceptOvertimeRulesDifferencesAction',persona,()=>acceptOvertimeRulesDifferencesAction(target[persona],id,[...employmentIds],'Fictional agreed change'));
   expect(accept.result).toEqual({ok:true});accepts.push(accept.row);
   expect(await owner.db.$count(s.overtimeRulesComparisonAcceptance,eq(s.overtimeRulesComparisonAcceptance.comparisonId,id))).toBe(DIFFERING);
   const change=await measure('switchOvertimeRulesAction',persona,()=>switchOvertimeRulesAction(target[persona],id));
   expect(change.result).toEqual({ok:true});switches.push(change.row);
   const saved=await owner.db.select().from(s.attendanceGroupPolicyRevision).where(eq(s.attendanceGroupPolicyRevision.companyId,target[persona]));
   expect(saved.filter(row=>row.policy.version===2).map(row=>[row.ordinal,row.effectiveFrom])).toEqual(Array.from({length:GROUPS},()=>[2,day(40)]));
  }
  sameForAll(accepts);sameForAll(switches);
 },600_000);
 it('saves the Overtime Setting of a new group for 71 companies in as many statements as for one',async()=>{
  const rows=[];
  for(const persona of PERSONAS){
   const [rule]=await owner.db.insert(s.attendanceRule).values({tenantId:b.tenantId,name:'Fictional new group '+persona}).returning({id:s.attendanceRule.id});
   const ctx=session(persona),view=await scheduleGroupOvertimeSetting(ctx,{ruleId:rule.id});
   const {result,row}=await measure('saveScheduleGroupOvertimeSetting',persona,()=>saveScheduleGroupOvertimeSetting(ctx,{ruleId:rule.id,setting:defaultScheduleOvertimeSetting('manual'),expectedToken:view.token,reason:'Fictional setting'}));
   expect(result.revisions).toHaveLength(persona==='single'?1:fixture.companyIds.length);rows.push(row);
  }
  sameForAll(rows);
 },600_000);
});
