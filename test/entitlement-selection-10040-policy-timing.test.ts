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
 * grants, RLS enabled and not forced, and tenant isolation. All names are invented.
 *
 * THE ACCESS CONFIGURATION MEASURED: the one staging runs, pinned in beforeAll and restored in afterAll. The member
 * read, overlap and search statements also read employment, whose row rule's cost depends on installation-wide state
 * the harness's resetDb leaves alone: the Workforce capabilities (access_capability) and the ADR 0181 read steps
 * (payroll_read_access_control). Left to chance, the measurement depended on which earlier file ran in the same
 * worker (about 40 files publish the capabilities; several flip read steps): the administrator granted all 71
 * companies measured ~69k/~89k overlap/search buffers with the capabilities off and ~173k/~193k with them left on, all
 * steps 'legacy' in both. Neither is production. So this file pins what staging runs:
 *  - workforce.view, workforce.maintain and profile.review published (deploy/access/publish-workforce-capabilities.ts,
 *    the installer staging ran; uninstalled first so it publishes afresh whatever an earlier file left);
 *  - every read step 'precomputed' except 'admin_scope_memo', which staging runs at 'shadow' (STAGING_STEPS);
 *  - 7210 'precomputed', the tenant's stored company access verified clean, and 'workforce_company_access' compared
 *    clean for the tenant now, which that step needs before it serves (migration 9170's serving condition);
 *    the generic steps serve a tenant with no untrusted row, as staging's clean nightly comparisons leave it.
 * Every timing test first asserts this configuration is in force (expectStagingAccess), so a leak fails loudly instead
 * of silently changing the measurement. afterAll puts back the capability rows, step modes, 7210 mode and this
 * tenant's trust rows exactly as they were. */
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
import {publishWorkforceCapabilities,WORKFORCE_CAPABILITY_BINDINGS} from '../deploy/access/publish-workforce-capabilities';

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
 await pinStagingAccess();
 await owner.client.unsafe('analyze public.entitlement_eligibility_member, public.entitlement_eligibility_rule, public.entitlement_template, public.employment, public.person, public.company');
 await expectStagingAccess();
},600_000);
afterAll(async()=>{try{await restoreAccess();}finally{await closeAll();}});

/** The read steps' modes as staging runs them (every step 'precomputed'; 'admin_scope_memo' at 'shadow'). A step this
 * map does not name fails expectStagingAccess: decide its staging mode before measuring. */
const STAGING_STEPS:Record<string,'legacy'|'shadow'|'precomputed'>={
 p1_tax_reader_guards:'precomputed',p2_admin_companies:'precomputed',p3_own_payslips:'precomputed',p4_history_filter:'precomputed',
 f_history_summary:'precomputed',employment_admin_companies:'precomputed',person_admin_companies:'precomputed',
 audit_filter_anchors:'precomputed',workforce_company_access:'precomputed',admin_scope_memo:'shadow',
};
const CAPABILITIES=['workforce.view','workforce.maintain','profile.review'];
type CapabilityRow={id:string;supported:boolean;bindings:unknown};
type TrustRow={tenant_id:string;step:string;trusted:boolean;last_compared_at:Date|null;last_users:number;last_difference_count:string};
let prior:{capabilities:CapabilityRow[];steps:{step:string;mode:string}[];precompute:string;trust:TrustRow[]}|undefined;

async function pinStagingAccess(){
 prior={
  capabilities:await owner.client<CapabilityRow[]>`select id,supported,bindings from access_capability where id=any(${CAPABILITIES}::text[]) order by id`,
  steps:await owner.client<{step:string;mode:string}[]>`select step,mode from payroll_read_access_control order by step`,
  precompute:(await owner.client<{mode:string}[]>`select mode from access_precompute_control where singleton`)[0].mode,
  trust:await owner.client<TrustRow[]>`select tenant_id::text,step,trusted,last_compared_at,last_users,last_difference_count from payroll_read_access_tenant where tenant_id=${b.tenantId}::uuid`,
 };
 expect(prior.capabilities.map(c=>c.id)).toEqual([...CAPABILITIES].sort());
 // The installer refuses a partial catalogue (an earlier file's draft bindings); uninstall it so it publishes afresh.
 await owner.client`update access_capability set supported=false,bindings='[]'::jsonb where id=any(${CAPABILITIES}::text[])`;
 await publishWorkforceCapabilities(owner.client);
 await owner.client`select app.access_precompute_set_mode('precomputed')`;
 const verified=await owner.client<Record<string,unknown>[]>`select * from app.access_effective_company_verify(${b.tenantId}::uuid)`;
 expect(verified[0],'the stored company access is clean').toMatchObject({closure_missing:0,closure_extra:0,rows_missing:0,rows_extra:0,trusted:true});
 for(const [step,mode] of Object.entries(STAGING_STEPS))await owner.client`select app.payroll_read_access_set_mode(${step},${mode})`;
 const [compared]=await owner.client<{r:{valuesDiffer:number;raisesDiffer:number;storedDiffer:number;trusted:boolean}}[]>`select app.payroll_read_access_compare('workforce_company_access',${b.tenantId}::uuid) as r`;
 expect(compared.r,'workforce_company_access compares clean, so it serves the tenant').toMatchObject({valuesDiffer:0,raisesDiffer:0,storedDiffer:0,trusted:true});
}
/** The configuration staging runs is the one in force (see the header); run before every measurement. */
async function expectStagingAccess(){
 const capabilities=await owner.client<CapabilityRow[]>`select id,supported,bindings from access_capability where id=any(${CAPABILITIES}::text[]) order by id`;
 expect(capabilities,'the Workforce capabilities are published exactly').toEqual([...WORKFORCE_CAPABILITY_BINDINGS].sort((x,y)=>x.id.localeCompare(y.id))
  .map(c=>({id:c.id,supported:true,bindings:c.bindings.map(x=>({owner:x.owner,operation:x.operation}))})));
 const steps=await owner.client<{step:string;mode:string}[]>`select step,mode from payroll_read_access_control order by step`;
 expect(Object.fromEntries(steps.map(r=>[r.step,r.mode])),'every read step in its staging mode').toEqual(STAGING_STEPS);
 const [state]=await owner.client<{precompute:string;stored:string|null;untrusted:number;workforce:boolean}[]>`select
  (select mode from access_precompute_control where singleton) as precompute,
  (select case when not s.trusted then 'untrusted' when s.computed_for is null or s.computed_for>(now() at time zone 'Asia/Kuala_Lumpur')::date
    or (s.valid_until is not null and (now() at time zone 'Asia/Kuala_Lumpur')::date>=s.valid_until) then 'outside_window' end
   from access_company_state s where s.tenant_id=${b.tenantId}::uuid) as stored,
  (select count(*)::int from payroll_read_access_tenant t where t.tenant_id=${b.tenantId}::uuid and not t.trusted) as untrusted,
  exists(select 1 from payroll_read_access_tenant t where t.tenant_id=${b.tenantId}::uuid and t.step='workforce_company_access'
   and t.trusted and t.last_compared_at>now()-interval '2 days') as workforce`;
 expect(state,'7210 precomputed and usable, no step untrusted, workforce_company_access compared clean').toEqual({precompute:'precomputed',stored:null,untrusted:0,workforce:true});
}
/** Exactly the state before pinStagingAccess, so later files in this worker are unaffected. */
async function restoreAccess(){
 if(!prior)return;
 const p=prior;prior=undefined;
 for(const c of p.capabilities)await owner.client`update access_capability set supported=${c.supported},bindings=${JSON.stringify(c.bindings)}::text::jsonb where id=${c.id}`;
 for(const s of p.steps)await owner.client`select app.payroll_read_access_set_mode(${s.step},${s.mode})`;
 await owner.client`select app.access_precompute_set_mode(${p.precompute})`;
 await owner.client`delete from payroll_read_access_tenant where tenant_id=${b.tenantId}::uuid`;
 for(const t of p.trust)await owner.client`insert into payroll_read_access_tenant(tenant_id,step,trusted,last_compared_at,last_users,last_difference_count)
  values(${t.tenant_id}::uuid,${t.step},${t.trusted},${t.last_compared_at},${t.last_users},${t.last_difference_count})`;
}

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
 // The rule's own answers. An employee's one member row, looked up by its key, is no such answer (4a310717: the panel asks it per employee).
 const initPlans=all.filter(n=>/^InitPlan/.test(n['Subplan Name']??'')&&!(n['Relation Name']===MEMBER&&/rule_id/.test(`${n['Index Cond']??''} ${n.Filter??''}`)));
 const buffers=(explained.plan['Shared Hit Blocks']??0)+(explained.plan['Shared Read Blocks']??0);
 console.log('POLICY_TIMING_10040 '+JSON.stringify({label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,buffers,
  nodes:all.map(n=>({node:n['Node Type'],relation:n['Relation Name']??n['Index Name']??null,subplan:n['Subplan Name']??null,rows:n['Actual Rows']??0,loops:n['Actual Loops']??0,filter:n.Filter?n.Filter.slice(0,240):null}))}));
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
  await expectStagingAccess();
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
  await expectStagingAccess();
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
  const PAGE=/^with emp as materialized/i;
  await expectStagingAccess();
  const [{single}]=Array.from(await owner.db.execute<{single:number}>(sql`select count(*)::int as single from employment
   where id = any(${`{${namedMembers.join(',')}}`}::uuid[]) and company_id = ${fixture.singleCompanyId}::uuid
     and hired_on <= ${TODAY}::date and (terminated_on is null or terminated_on >= ${TODAY}::date)`));
  for(const [label,ctx] of personas()){
   const observed=await observeStatements(()=>searchEntitlementSelection(ctx,{templateLineageId:lineage.named,selection:{mode:'named',ops:[]},today:TODAY}));
   const page=observed.result;
   const expectedMatching=wholeGroup(label)?await activeIn(null):await activeIn([fixture.singleCompanyId]);
   expect(expectedMatching,`${label}: non-vacuous`).toBeGreaterThan(0);
   expect(page.matching,`${label}: matching`).toBe(expectedMatching);
   expect(page.check?.chosen,`${label}: the saved ticks the administrator may see`).toBe(wholeGroup(label)?namedMembers.length:single);
   expect(page.rows.length).toBe(Math.min(50,expectedMatching));
   const {identity,statement}=statementOf(observed,PAGE);
   const explained=await explainWarm(identity,statement);
   expectBounded(`search page | ${label}`,'search',explained,1);
  }
 },600_000);

 it('Save Selection writes the named members in one insert, the write rule answered once',async()=>{
  const INSERT=new RegExp(`insert into ${MEMBER}`,'i');
  await expectStagingAccess();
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
