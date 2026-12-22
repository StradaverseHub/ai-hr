/** Board 94b2edd0 — Schedule Group › Overtime › Switch over: its four server actions at group scale (ADR 0181 read budgets;
 * docs/SCALE-AND-RELEASE-RULES.md), and the section's own save.
 *
 * startOvertimeRulesCheckAction, acceptOvertimeRulesDifferencesAction, acceptOvertimeRulesGroupsAction and switchOvertimeRulesAction
 * (app/admin/attendance/schedule/overtime-switch-actions.ts) are measured on the fictional 71-company group fixture for the
 * group administrator, an administrator granted all 71 companies one by one, and a one-company administrator. Each acts on
 * its own company, which has 12 Schedule Groups with their own rules and, for the accept, a finished check in which 200
 * employees differ (the most one screen offers) and no day of its groups was compared:
 *  - transactions and statements stay within BUDGETS and are the same for every persona, so they grow neither with the
 *    companies a person administers nor with the groups or employees of the one that is switched;
 *  - start queues exactly one job and compares nothing in the request; accept writes one row per chosen employee or group; the switch
 *    writes one switch row and one version-2 revision per group.
 * The save of the section covers 71 companies in the same number of statements as one company, on Manual and on Auto (which also asks,
 * once, which companies have a pattern that can work the overtime out). Two of its reads are also held to the rows they examine, which
 * does not depend on the runner: only the employees of the person's own companies, and each pattern once however many companies it
 * covers.
 * cd72cebb: once the switch or a save has committed, a transaction of its own asks whether an auto pre-planned overtime plan waits to be
 * filed again (one transaction and three statements when none does, as here), whatever the number of companies.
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
import {saveOvertimePatternAssignment,saveScheduleGroupOvertimeSetting,scheduleGroupOvertimeSetting} from '../packs/attendance/service';
import {acceptOvertimeRulesDifferencesAction,acceptOvertimeRulesGroupsAction,startOvertimeRulesCheckAction,switchOvertimeRulesAction} from '../app/admin/attendance/schedule/overtime-switch-actions';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements,type ExplainedStatement} from './helpers/statement-observer';
import {PLAIN_RULES,overtimeEarning,planGroup,rulesPattern,scheduleGroup,versionOne} from './helpers/overtime-rules-fixture';

type Key='startOvertimeRulesCheckAction'|'acceptOvertimeRulesDifferencesAction'|'acceptOvertimeRulesGroupsAction'|'switchOvertimeRulesAction'|'saveScheduleGroupOvertimeSetting'|'saveScheduleGroupOvertimeSetting (Auto)';
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 startOvertimeRulesCheckAction:{transactions:1,statements:10},
 acceptOvertimeRulesDifferencesAction:{transactions:1,statements:7},
 acceptOvertimeRulesGroupsAction:{transactions:1,statements:7},
 switchOvertimeRulesAction:{transactions:2,statements:18},
 saveScheduleGroupOvertimeSetting:{transactions:2,statements:13},
 'saveScheduleGroupOvertimeSetting (Auto)':{transactions:2,statements:14},
};
type Persona='group'|'multi'|'single';
const PERSONAS=['group','multi','single'] as const,GROUPS=12,DIFFERING=200;
let b:Base,fixture:ScaleFixture,day:(offset:number)=>string;
const target={} as Record<Persona,string>,measured:Record<string,unknown>={},rules:string[]=[];

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'attendance','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const today=todayInKualaLumpur();day=offset=>addCalendarDays(today,offset);
 const [first,second]=fixture.operatingCompanyIds.filter(id=>id!==fixture.singleCompanyId);
 Object.assign(target,{group:first,multi:second,single:fixture.singleCompanyId});
 for(let i=1;i<=GROUPS;i++)rules.push(await newGroup(`Fictional schedule ${String(i).padStart(2,'0')}`));
 for(const persona of PERSONAS)await withTenant(session(persona),tx=>tx.insert(s.attendanceGroupPolicyRevision).values(rules.map(ruleId=>({tenantId:b.tenantId,companyId:target[persona],ruleId,
  ordinal:1,effectiveFrom:day(1),policy:versionOne(null,{enabled:false,approval:'manual'}),reason:'Fictional setting',createdByUserId:session(persona).userId!}))));
},600_000);
afterAll(async()=>{console.log('OVERTIME_SWITCH_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});
const session=(persona:Persona)=>({...fixture.personas[persona]}) as SessionContext;
const newGroup=(name:string)=>scheduleGroup({b,ctx:session('group'),day},name);

async function measure<T>(key:Key,persona:Persona,work:()=>Promise<T>){
 state.session=session(persona);
 const observed=await observeStatements(work);
 let dbMs=0;
 const plans=await explainStatements(observed.statements,Infinity);
 for(const e of plans)if(e.executionMs!==null)dbMs+=e.executionMs+(e.planningMs??0);
 const row={key,persona,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms),dbMs:Math.round(dbMs*100)/100};
 console.log('OVERTIME_SWITCH_BUDGET '+JSON.stringify(row));measured[`${key}|${persona}`]=row;
 expect(row.transactions,`${key} ${persona} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {result:observed.result,row,plans};
}
/** What the one captured statement that starts with `text` read from `relation`: rows looked at, and how many times it was asked. */
function examined(plans:readonly ExplainedStatement[],text:string,relation:string){
 const found=plans.filter(plan=>plan.sql.startsWith(text));expect(found,`one statement starts with: ${text}`).toHaveLength(1);
 const nodes=found[0]!.hotspots.filter(node=>node.relation===relation);expect(nodes.length,`${text} reads ${relation}`).toBeGreaterThan(0);
 return {rows:nodes.reduce((sum,node)=>sum+(node.rows+node.removed)*node.loops,0),loops:nodes.reduce((sum,node)=>sum+node.loops,0)};
}
/** The driver's one-time type lookups, and the pool's first connection, belong to no persona. */
async function warm(){state.session=session('single');await startOvertimeRulesCheckAction(target.single,day(40));await owner.client`delete from bulk_job`;}
/** A finished check of the persona's company for `effectiveFrom`, as the worker leaves it, in which DIFFERING employees differ and the
 * patterns of every group have other rules, with no compared day of any group. */
async function finishedCheck(persona:Persona,effectiveFrom:string){
 const ctx=session(persona),companyId=target[persona],id=randomUUID(),month=day(-40).slice(0,7)+'-01';
 await withTenant(ctx,async tx=>{
  const {digest,groups}=await overtimeRulesSettingsTx(tx,ctx,{companyId,effectiveFrom});
  await tx.insert(s.overtimeRulesComparison).values({id,tenantId:b.tenantId,companyId,bulkJobId:randomUUID(),effectiveFrom,months:[],settingsDigest:digest,plan:{version:1,groups:groups.map(row=>planGroup(row.ruleId,row.revisionId,['different']))},createdByUserId:ctx.userId!});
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
 it('accepts 200 employees and 12 groups, then switches the 12 groups, in a fixed number of statements',async()=>{
  const accepts=[],groupAccepts=[],switches=[];
  for(const persona of PERSONAS){
   const id=await finishedCheck(persona,day(40)),employmentIds=fixture.employmentIds.slice(0,DIFFERING);
   const accept=await measure('acceptOvertimeRulesDifferencesAction',persona,()=>acceptOvertimeRulesDifferencesAction(target[persona],id,[...employmentIds],'Fictional agreed change'));
   expect(accept.result).toEqual({ok:true});accepts.push(accept.row);
   expect(await owner.db.$count(s.overtimeRulesComparisonAcceptance,eq(s.overtimeRulesComparisonAcceptance.comparisonId,id))).toBe(DIFFERING);
   const groups=await measure('acceptOvertimeRulesGroupsAction',persona,()=>acceptOvertimeRulesGroupsAction(target[persona],id,[...rules],'Fictional agreed rules'));
   expect(groups.result).toEqual({ok:true});groupAccepts.push(groups.row);
   expect(await owner.db.$count(s.overtimeRulesComparisonGroupAcceptance,eq(s.overtimeRulesComparisonGroupAcceptance.comparisonId,id))).toBe(GROUPS);
   const change=await measure('switchOvertimeRulesAction',persona,()=>switchOvertimeRulesAction(target[persona],id));
   expect(change.result).toEqual({ok:true});switches.push(change.row);
   const saved=await owner.db.select().from(s.attendanceGroupPolicyRevision).where(eq(s.attendanceGroupPolicyRevision.companyId,target[persona]));
   expect(saved.filter(row=>row.policy.version===2).map(row=>[row.ordinal,row.effectiveFrom])).toEqual(Array.from({length:GROUPS},()=>[2,day(40)]));
  }
  sameForAll(accepts);sameForAll(groupAccepts);sameForAll(switches);
 },600_000);
 it('saves the Overtime Setting of a new group for 71 companies in as many statements as for one',async()=>{
  // One pattern with Calculation Rules for every company, for everyone in them.
  const f={b,ctx:session('group'),day},versionId=await rulesPattern(f,{earningId:await overtimeEarning(f),name:'Fictional group pattern',rules:PLAIN_RULES,companyIds:[...fixture.companyIds]});
  await saveOvertimePatternAssignment(f.ctx,{versionId,target:{type:'group',condition:{id:'everyone',type:'constant',value:true}},priority:100,from:day(1),to:null});
  for(const [approval,key] of [['manual','saveScheduleGroupOvertimeSetting'],['auto','saveScheduleGroupOvertimeSetting (Auto)']] as const){
   const rows=[];
   for(const persona of PERSONAS){
    const ruleId=await newGroup(`Fictional new ${approval} group ${persona}`),ctx=session(persona),view=await scheduleGroupOvertimeSetting(ctx,{ruleId});
    const {result,row,plans}=await measure(key,persona,()=>saveScheduleGroupOvertimeSetting(ctx,{ruleId,setting:defaultScheduleOvertimeSetting(approval),expectedToken:view.token,reason:'Fictional setting'}));
    expect(result).toMatchObject({notCovered:[]});expect(result.revisions).toHaveLength(persona==='single'?1:fixture.companyIds.length);rows.push(row);
    const companies=persona==='single'?[fixture.singleCompanyId]:[...fixture.companyIds];
    const [staff]=await owner.client<{n:number}[]>`select count(*)::int as n from employment where company_id=any(${companies}::uuid[])`;
    const employees=examined(plans,'select distinct e.company_id::text as id from employment e','employment');
    expect(employees.rows,`${key} ${persona} employees examined`).toBeLessThanOrEqual(staff!.n);
    if(approval==='auto'){
     const [named]=await owner.client<{n:number}[]>`select count(*)::int as n from overtime_pattern_version`;
     for(const relation of ['overtime_pattern_version','overtime_pattern'])
      expect(examined(plans,'with co as materialized',relation).loops,`${key} ${persona} reads of ${relation}`).toBeLessThanOrEqual(named!.n);
    }
   }
   sameForAll(rows);
  }
 },600_000);
});
