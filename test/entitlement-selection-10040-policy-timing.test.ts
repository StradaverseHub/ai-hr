/** ADR 0181 access-rule timing evidence for migration 10040 (db/migrations/10040_entitlement_selection_members.sql,
 * board 16282297 phase A): the rules of the new table entitlement_eligibility_member, timed with explain (analyze,
 * buffers) on the fictional 71-company group fixture at 5,000 employments (buildScaleFixture,
 * test/helpers/ai-centre-scale-fixture.ts), the size the plan names for the overlap check.
 *
 * THE RULES (the table is new, so there is no old text):
 *  - read:   `tenant_id = (SELECT app.current_tenant_id())`;
 *  - insert, update, delete: the same AND `(SELECT app.is_admin())`.
 * Both answers take no column of the row, so each runs once per statement as an InitPlan, never once per row.
 *
 * THE CONFIGURATION: one leave type with four tables. "First thirty" selects by criteria the employees of the first 30
 * companies; "Named third" lists every third active fixture employee by name (about 1,600); "The rest" selects by
 * criteria the other 41 companies; "Everyone else" is the leave type's default table, selecting everyone. Written as the
 * owner, as a configuration made before 10040 could be, so every named employee is in two tables: the overlap check
 * must find exactly them, and never the default table.
 *
 * The statements timed are the ones the service runs, captured with observeStatements under each persona's own
 * identity statement and re-run in the application role in a rolled-back transaction:
 *  1. the entitlement resolver's member read (namedRuleMembersIn) for every active employment;
 *  2. the overlap check (checkEntitlementTableOverlap), one statement over the whole leave type;
 *  3. the selection panel's page (searchEntitlementSelection), the saved ticks read from the member table;
 *  4. Save Selection's member insert (saveEntitlementTableSelection), re-run after deleting the rule's members in the
 *     same rolled-back transaction.
 * For the group administrator, the administrator granted all 71 companies one by one, and a company-scoped administrator.
 * Every plan asserts the answers are exact where they are independent of the persona (non-vacuous; compared with values
 * built from the fixture's own lists or an owner count), no node over the member table filters by a call to an `app.`
 * function, every InitPlan runs once, and execution, planning and shared buffers stay within PLAN_LIMITS. Every plan is
 * printed as one `POLICY_TIMING_10040 {json}` line. Also: the backfill (every existing rule reads 'criteria'), the
 * grants, RLS enabled and not forced, and tenant isolation. All names are invented. */
import {randomUUID} from 'node:crypto';
import {and,eq,isNull,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {client,withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {buildTemplateEntitlementResolver,createEntitlementTemplate} from '../core/entitlement-template';
import {checkEntitlementTableOverlap,saveEntitlementTableSelection,searchEntitlementSelection} from '../core/entitlement-selection';
import {todayInKualaLumpur} from '../lib/hr-date';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {isIdentityStatement,observeStatements,type Captured} from './helpers/statement-observer';

/** Ceilings per statement (ms on the CI runner, EXPLAIN ANALYZE overhead included; shared buffers of the whole
 * statement). Set generously for the first CI measurement; to be lowered to the measured values with room for variance. */
const PLAN_LIMITS:Record<'members'|'overlap'|'search'|'insert',{executionMs:number;planningMs:number;buffers:number}>={
 members:{executionMs:200,planningMs:300,buffers:20_000},
 overlap:{executionMs:2_000,planningMs:500,buffers:150_000},
 search:{executionMs:1_500,planningMs:500,buffers:150_000},
 insert:{executionMs:1_000,planningMs:300,buffers:60_000},
};
const TODAY=todayInKualaLumpur();
const MEMBER='entitlement_eligibility_member';

let b:Base,fixture:ScaleFixture,leaveTypeId:string,saveTypeId:string;
const lineage:Record<'first'|'named'|'rest'|'fallback'|'save',string>={first:'',named:'',rest:'',fallback:'',save:''};
let namedRuleId:string,namedMembers:string[]=[];

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 { const t=await owner.client.unsafe(`select schemaname||'.'||relname as rel,n_live_tup::int as live,pg_total_relation_size(relid)::bigint as bytes from pg_stat_user_tables where n_live_tup>0 order by n_live_tup desc limit 40`);
   const big=await owner.client.unsafe(`select schemaname||'.'||relname as rel,pg_total_relation_size(relid)::bigint as bytes from pg_stat_user_tables order by pg_total_relation_size(relid) desc limit 25`);
   console.log('PROBE4_10040 '+JSON.stringify({pool:process.env.VITEST_POOL_ID??null,afterReset:t,largest:big})); }
 { const modes=await owner.client.unsafe(`select step,mode from public.payroll_read_access_control order by step`);
   const tenants=await owner.client.unsafe(`select step,trusted,count(*)::int as n from public.payroll_read_access_tenant group by 1,2 order by 1,2`);
   const caps=await owner.client.unsafe(`select id,supported from public.access_capability where supported order by id`);
   console.log('PROBE5_10040 '+JSON.stringify({pool:process.env.VITEST_POOL_ID??null,modes,tenants,caps})); }
 fixture=await buildScaleFixture(b,{employments:5000,events:200});
 const [lt]=await owner.db.insert(schema.leaveType).values({tenantId:b.tenantId,code:`T10040${randomUUID().slice(0,4).toUpperCase()}`,name:'Fictional Timing Leave',paid:true,counting:'calendar_days'})
  .returning({id:schema.leaveType.id});
 leaveTypeId=lt.id;
 const [lt2]=await owner.db.insert(schema.leaveType).values({tenantId:b.tenantId,code:`S10040${randomUUID().slice(0,4).toUpperCase()}`,name:'Fictional Saving Leave',paid:true,counting:'calendar_days'})
  .returning({id:schema.leaveType.id});
 saveTypeId=lt2.id;
 const bands=[{fromYears:0,toYears:null,days:14}];
 const tableOf=async(typeId:string,name:string)=>(await createEntitlementTemplate(adminCtx(b),{leaveTypeId:typeId,name,serviceBands:bands,validFrom:'2026-01-01'})).lineageId;
 lineage.first=await tableOf(leaveTypeId,'First thirty');
 lineage.named=await tableOf(leaveTypeId,'Named third');
 lineage.rest=await tableOf(leaveTypeId,'The rest');
 lineage.fallback=await tableOf(leaveTypeId,'Everyone else');
 lineage.save=await tableOf(saveTypeId,'Saved by name');
 await owner.db.update(schema.leaveType).set({defaultEntitlementTemplateLineageId:lineage.fallback}).where(eq(schema.leaveType.id,leaveTypeId));
 const rule=async(templateLineageId:string,name:string,criteria:Record<string,unknown>,selectionMode:'criteria'|'named'='criteria')=>{
  const id=randomUUID();
  await owner.db.insert(schema.entitlementEligibilityRule).values({id,tenantId:b.tenantId,lineageId:id,name,templateLineageId,criteria,selectionMode,validFrom:'2026-01-01'});
  return id;
 };
 await rule(lineage.first,'First thirty',{companyIds:fixture.companyIds.slice(0,30)});
 await rule(lineage.rest,'The rest',{companyIds:fixture.companyIds.slice(30)});
 await rule(lineage.fallback,'Everyone else',{});
 namedMembers=fixture.activeEmploymentIds.filter((_,i)=>i%3===0);
 const companiesOf=await owner.db.execute<{company_id:string}>(sql`select distinct company_id from employment where id = any(${`{${namedMembers.join(',')}}`}::uuid[])`);
 namedRuleId=await rule(lineage.named,'Named third',{companyIds:Array.from(companiesOf).map(r=>r.company_id).sort()},'named');
 for(let i=0;i<namedMembers.length;i+=1000)
  await owner.db.insert(schema.entitlementEligibilityMember).values(namedMembers.slice(i,i+1000).map(employmentId=>({tenantId:b.tenantId,ruleId:namedRuleId,employmentId})));
 await owner.client.unsafe('analyze public.entitlement_eligibility_member, public.entitlement_eligibility_rule, public.entitlement_template, public.employment, public.person, public.company');
},600_000);
afterAll(closeAll);

type PlanNode={'Node Type':string;'Relation Name'?:string;'Index Name'?:string;'Subplan Name'?:string;
 'Actual Rows'?:number;'Actual Loops'?:number;'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number;Filter?:string;'Index Cond'?:string;Plans?:PlanNode[]};
type Explained={plan:PlanNode;executionMs:number;planningMs:number;profile:{role:string;bypass:boolean;rowSecurity:string;jit:string}};
/** The SQLSTATE anywhere in an error's cause chain (drizzle wraps the driver's error). */
function sqlState(error:unknown):string|null{
 for(let depth=0,value=error;depth<8&&value&&typeof value==='object';depth++){const e=value as {code?:unknown;cause?:unknown};if(typeof e.code==='string')return e.code;value=e.cause;}
 return null;
}
const nodes=(n:PlanNode):PlanNode[]=>[n,...(n.Plans??[]).flatMap(nodes)];
const ROLLBACK=new Error('rolled back on purpose');

async function explainRolledBack(identity:Captured,statement:Captured,before?:Captured):Promise<Explained>{
 let out:Explained|undefined;
 await client.begin(async tx=>{
  await tx.unsafe(identity.sql,identity.params as never[]);
  if(before)await tx.unsafe(before.sql,before.params as never[]);
  const [profile]=await tx.unsafe(`select current_user as role,(select rolbypassrls from pg_roles where rolname=current_user) as bypass,
   current_setting('row_security') as "rowSecurity",current_setting('jit') as jit`) as unknown as Explained['profile'][];
  const rows=await tx.unsafe(`explain (analyze, buffers, format json) ${statement.sql}`,statement.params as never[]);
  const plan=(rows[0] as Record<string,unknown>)['QUERY PLAN'] as [{Plan:PlanNode;'Execution Time':number;'Planning Time':number}];
  out={plan:plan[0].Plan,executionMs:plan[0]['Execution Time'],planningMs:plan[0]['Planning Time'],profile};
  // PROBE: session-sourced settings left on this pooled connection, then the same statement on a cleaned session.
  const session=await tx.unsafe(`select name,setting from pg_settings where source='session' order by name`);
  const pid=await tx.unsafe(`select pg_backend_pid() as pid,(now()-backend_start)::text as age from pg_stat_activity where pid=pg_backend_pid()`);
  await tx.unsafe('reset all');await tx.unsafe('discard plans');
  await tx.unsafe(identity.sql,identity.params as never[]);
  if(before)await tx.unsafe(before.sql,before.params as never[]);
  const clean=await tx.unsafe(`explain (analyze, buffers, format json) ${statement.sql}`,statement.params as never[]);
  const cp=(clean[0] as Record<string,unknown>)['QUERY PLAN'] as [{Plan:PlanNode}];
  const cb=(cp[0].Plan['Shared Hit Blocks']??0)+(cp[0].Plan['Shared Read Blocks']??0);
  const scope=await tx.unsafe(`explain (analyze, buffers, format json) select app.admin_company_ids()`);
  const sp=(scope[0] as Record<string,unknown>)['QUERY PLAN'] as [{Plan:PlanNode}];
  const scopeBuffers=(sp[0].Plan['Shared Hit Blocks']??0)+(sp[0].Plan['Shared Read Blocks']??0);
  const grants=await tx.unsafe(`select length(coalesce(current_setting('app.grants',true),'')) as len,app.current_tenant_id() as tenant`);
  console.log('PROBE3_10040 '+JSON.stringify({scopeBuffers,grants}));
  console.log('PROBE_10040 '+JSON.stringify({pool:process.env.VITEST_POOL_ID??null,pid,session,cleanBuffers:cb,firstBuffers:(plan[0].Plan['Shared Hit Blocks']??0)+(plan[0].Plan['Shared Read Blocks']??0)}));
  throw ROLLBACK;
 }).catch(error=>{if(error!==ROLLBACK)throw error;});
 return out!;
}
async function explainWarm(identity:Captured,statement:Captured,before?:Captured){await explainRolledBack(identity,statement,before);return explainRolledBack(identity,statement,before);}
function statementOf(observed:{statements:Captured[]},match:RegExp):{identity:Captured;statement:Captured}{
 const index=observed.statements.findIndex(s=>match.test(s.sql));
 expect(index,`a statement matching ${match}`).toBeGreaterThan(0);
 const identity=[...observed.statements.slice(0,index)].reverse().find(s=>isIdentityStatement(s.sql));
 expect(identity,'its identity statement').toBeTruthy();
 return {identity:identity!,statement:observed.statements[index]};
}
function expectBounded(label:string,kind:keyof typeof PLAN_LIMITS,explained:Explained,minInitPlans:number){
 expect(explained.profile,`${label} runs as the application role under row security`).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on',jit:'off'});
 const all=nodes(explained.plan);
 const memberNodes=all.filter(n=>n['Relation Name']===MEMBER||(n['Index Name']??'').startsWith(MEMBER));
 const initPlans=all.filter(n=>/^InitPlan/.test(n['Subplan Name']??''));
 const buffers=(explained.plan['Shared Hit Blocks']??0)+(explained.plan['Shared Read Blocks']??0);
 console.log('POLICY_TIMING_10040 '+JSON.stringify({label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,buffers,
  nodes:all.map(n=>({node:n['Node Type'],relation:n['Relation Name']??n['Index Name']??null,subplan:n['Subplan Name']??null,rows:n['Actual Rows']??0,loops:n['Actual Loops']??0,filter:n.Filter?n.Filter.slice(0,240):null,hit:n['Shared Hit Blocks']??null,read:n['Shared Read Blocks']??null,pool:process.env.VITEST_POOL_ID??null}))}));
 expect(memberNodes.length,`${label}: the plan reads ${MEMBER}`).toBeGreaterThan(0);
 for(const n of memberNodes)expect(`${n.Filter??''} ${n['Index Cond']??''}`,`${label}: no per-row authority call on ${MEMBER}`).not.toMatch(/\bapp\.\w+\(/);
 expect(initPlans.length,`${label}: the rule's answers are InitPlans`).toBeGreaterThanOrEqual(minInitPlans);
 if(initPlans.length)expect(Math.max(...initPlans.map(n=>n['Actual Loops']??0)),`${label}: every InitPlan runs once`).toBeLessThanOrEqual(1);
 expect(explained.executionMs,`${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].executionMs);
 expect(explained.planningMs,`${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].planningMs);
 expect(buffers,`${label}: shared buffers`).toBeLessThanOrEqual(PLAN_LIMITS[kind].buffers);
}
const personas=():[string,SessionContext][]=>[
 ['group administrator, all 71 companies',fixture.personas.group],
 ['administrator granted all 71 companies',fixture.personas.multi],
 ['company-scoped administrator, one company',fixture.personas.single],
];
const wholeGroup=(label:string)=>!label.startsWith('company-scoped');
async function activeIn(companyIds:readonly string[]|null):Promise<number>{
 const [{n}]=Array.from(await owner.db.execute<{n:number}>(sql`select count(*)::int as n from employment where tenant_id = ${b.tenantId}::uuid
  and hired_on <= ${TODAY}::date and (terminated_on is null or terminated_on >= ${TODAY}::date)
  ${companyIds?sql`and company_id = any(${`{${companyIds.join(',')}}`}::uuid[])`:sql``}`));
 return n;
}

describe('10040 entitlement_eligibility_member rules at group scale (71 companies, 5,000 employments)',()=>{
 it('the migration: every existing rule reads criteria, grants are given, row security is on and not forced',async()=>{
  const [shape]=Array.from(await owner.db.execute<{rls:boolean;forced:boolean;sel:boolean;ins:boolean;upd:boolean;del:boolean;dflt:string|null;policies:number}>(sql`select
   c.relrowsecurity as rls,c.relforcerowsecurity as forced,
   has_table_privilege('ai_hr_app','public.entitlement_eligibility_member','select') as sel,has_table_privilege('ai_hr_app','public.entitlement_eligibility_member','insert') as ins,
   has_table_privilege('ai_hr_app','public.entitlement_eligibility_member','update') as upd,has_table_privilege('ai_hr_app','public.entitlement_eligibility_member','delete') as del,
   (select column_default from information_schema.columns where table_schema='public' and table_name='entitlement_eligibility_rule' and column_name='selection_mode') as dflt,
   (select count(*)::int from pg_policies where schemaname='public' and tablename='entitlement_eligibility_member') as policies
   from pg_class c where c.oid='public.entitlement_eligibility_member'::regclass`));
  expect(shape).toMatchObject({rls:true,forced:false,sel:true,ins:true,upd:true,del:true,policies:4});
  expect(shape.dflt).toMatch(/'criteria'/);
  const [{named,other}]=Array.from(await owner.db.execute<{named:number;other:number}>(sql`select
   count(*) filter (where selection_mode = 'named')::int as named,count(*) filter (where selection_mode not in ('criteria','named'))::int as other
   from entitlement_eligibility_rule where tenant_id = ${b.tenantId}::uuid`));
  expect(named,'only the rule this test named').toBe(1);
  expect(other).toBe(0);
  const refused=await owner.db.execute(sql`update entitlement_eligibility_rule set selection_mode = 'everyone' where id = ${namedRuleId}::uuid`).then(()=>null,(e:unknown)=>e);
  expect(sqlState(refused),'the mode is one of two values').toBe('23514');
 },120_000);

 it('the resolver reads the named members of every active employment in one bounded statement',async()=>{
  const READ=new RegExp(`from "${MEMBER}"`,'i');
  const members=new Set(namedMembers);
  for(const [label,ctx] of personas()){
   const ids=[...fixture.activeEmploymentIds];
   const observed=await observeStatements(()=>withTenant(ctx,async tx=>{
    const resolver=await buildTemplateEntitlementResolver(tx,{employmentIds:ids,leaveTypeIds:[leaveTypeId],asOf:TODAY});
    return ids.filter(id=>resolver.winnerFor(id,leaveTypeId)?.templateLineageId===lineage.named);
   }));
   const expected=ids.filter(id=>members.has(id));
   expect(expected.length,`${label}: non-vacuous`).toBeGreaterThan(100);
   if(wholeGroup(label))expect(observed.result.sort(),`${label}: the named table wins for exactly its members`).toEqual(expected.sort());
   const {identity,statement}=statementOf(observed,READ);
   const explained=await explainWarm(identity,statement);
   expectBounded(`member read | ${label}`,'members',explained,1);
  }
 },600_000);

 it('the overlap check finds exactly the named employees, never the default table, in one statement',async()=>{
  const OVERLAP=/sel\(employment_id, lineage_id, leave_type_id\) as \(/i;
  let groupCount=0;
  for(const [label,ctx] of personas()){
   const observed=await observeStatements(()=>checkEntitlementTableOverlap(ctx,{leaveTypeIds:[leaveTypeId],asOf:TODAY}));
   const report=observed.result;
   if(wholeGroup(label)){
    expect(report.conflictCount,`${label}: every named employee is in two tables`).toBe(namedMembers.length);
    expect(report.conflictCountByType.get(leaveTypeId)).toBe(namedMembers.length);
    expect([...report.conflictTables].sort()).toEqual([lineage.first,lineage.named,lineage.rest].sort());
    expect(report.membersByTable.get(lineage.named)).toBe(namedMembers.length);
    expect(report.membersByTable.get(lineage.first)).toBe(await activeIn(fixture.companyIds.slice(0,30)));
    expect(report.membersByTable.get(lineage.rest)).toBe(await activeIn(fixture.companyIds.slice(30)));
    expect(report.membersByTable.has(lineage.fallback),'the default table is never a selection').toBe(false);
    expect(report.uncoveredByType.get(leaveTypeId)).toBe(0);
    expect(report.conflicts.length).toBe(50);
    groupCount=report.conflictCount;
   }else{
    expect(report.conflictCount,`${label}: non-vacuous`).toBeGreaterThan(0);
    expect(report.conflictCount).toBeLessThanOrEqual(groupCount);
   }
   for(const c of report.conflicts)expect(c.tables.map(t=>t.lineageId)).toContain(lineage.named);
   expect(observed.statements.filter(s=>OVERLAP.test(s.sql)),`${label}: one overlap statement`).toHaveLength(1);
   const {identity,statement}=statementOf(observed,OVERLAP);
   const explained=await explainWarm(identity,statement);
   expectBounded(`overlap | ${label}`,'overlap',explained,1);
  }
 },600_000);

 it('the selection panel reads a page with its ticks from the member table, bounded, for every administrator',async()=>{
  const PAGE=/order by rp\.full_name/i;
  const [{single}]=Array.from(await owner.db.execute<{single:number}>(sql`select count(*)::int as single from employment
   where id = any(${`{${namedMembers.join(',')}}`}::uuid[]) and company_id = ${fixture.singleCompanyId}::uuid
     and hired_on <= ${TODAY}::date and (terminated_on is null or terminated_on >= ${TODAY}::date)`));
  for(const [label,ctx] of personas()){
   const observed=await observeStatements(()=>searchEntitlementSelection(ctx,{templateLineageId:lineage.named,filter:{},ops:[],today:TODAY}));
   const page=observed.result;
   const expectedMatching=wholeGroup(label)?await activeIn(null):await activeIn([fixture.singleCompanyId]);
   expect(expectedMatching,`${label}: non-vacuous`).toBeGreaterThan(0);
   expect(page.matching,`${label}: matching`).toBe(expectedMatching);
   expect(page.selected,`${label}: the saved ticks the administrator may see`).toBe(wholeGroup(label)?namedMembers.length:single);
   expect(page.rows.length).toBe(Math.min(50,expectedMatching));
   const {identity,statement}=statementOf(observed,PAGE);
   const explained=await explainWarm(identity,statement);
   expectBounded(`search page | ${label}`,'search',explained,1);
  }
 },600_000);

 it('Save Selection writes the named members in one insert, the write rule answered once',async()=>{
  const INSERT=new RegExp(`insert into ${MEMBER}`,'i');
  const expected=await activeIn([fixture.singleCompanyId]);
  expect(expected,'non-vacuous').toBeGreaterThan(0);
  for(const [label,ctx] of personas()){
   const observed=await observeStatements(()=>saveEntitlementTableSelection(ctx,{templateLineageId:lineage.save,today:TODAY,
    selection:{mode:'named',ops:[{kind:'clear'},{kind:'addFiltered',filter:{criteria:{companyIds:[fixture.singleCompanyId]}}}]}}));
   expect(observed.result.memberCount,`${label}: every active employee of the one company`).toBe(expected);
   const {identity,statement}=statementOf(observed,INSERT);
   const ruleId=(statement.params as unknown[]).find(v=>typeof v==='string'&&v!==b.tenantId&&/^[0-9a-f-]{36}$/.test(v)) as string;
   const [open]=await owner.db.select({id:schema.entitlementEligibilityRule.id}).from(schema.entitlementEligibilityRule)
    .where(and(eq(schema.entitlementEligibilityRule.templateLineageId,lineage.save),isNull(schema.entitlementEligibilityRule.validTo)));
   expect(ruleId).toBe(open.id);
   const clearFirst:Captured={sql:`delete from ${MEMBER} where rule_id = $1::uuid`,params:[ruleId]};
   const explained=await explainWarm(identity,statement,clearFirst);
   expectBounded(`member insert | ${label}`,'insert',explained,1);
  }
  const [{n}]=Array.from(await owner.db.execute<{n:number}>(sql`select count(*)::int as n from ${sql.raw(MEMBER)} m
   join entitlement_eligibility_rule r on r.id = m.rule_id where r.template_lineage_id = ${lineage.save}::uuid and r.valid_to is null`));
  expect(n,'every explain was rolled back; the last save stands').toBe(expected);
 },600_000);

 it('one tenant never reads or writes another tenant\'s members',async()=>{
  const other=await seedBase();
  const seen=await withTenant(adminCtx(other),tx=>tx.select({id:schema.entitlementEligibilityMember.id}).from(schema.entitlementEligibilityMember));
  expect(seen,'no member of the first tenant is visible').toEqual([]);
  const [mine]=Array.from(await owner.db.execute<{n:number}>(sql`select count(*)::int as n from ${sql.raw(MEMBER)} where tenant_id = ${b.tenantId}::uuid`));
  expect(mine.n,'non-vacuous: the first tenant has members').toBeGreaterThan(1000);
  const refused=await withTenant(adminCtx(other),tx=>tx.insert(schema.entitlementEligibilityMember)
   .values({tenantId:b.tenantId,ruleId:namedRuleId,employmentId:namedMembers[0]})).then(()=>null,(e:unknown)=>e);
  expect(sqlState(refused),'row security refuses the other tenant').toBe('42501');
  const removed=await withTenant(adminCtx(other),tx=>tx.delete(schema.entitlementEligibilityMember).returning({id:schema.entitlementEligibilityMember.id}));
  expect(removed).toEqual([]);
 },120_000);
});
