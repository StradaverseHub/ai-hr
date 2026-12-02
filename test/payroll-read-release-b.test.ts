/**
 * Release B fixes A and B (provisional migrations 7740 and 7750; owner "Yes, build them", 1 December 2026), on the
 * 70-company / 1,000-employment payroll scale fixture (test/helpers/payroll-read-access.ts, buildPayrollReadFixture),
 * fictional people only, with these extra personas and rows:
 *  - an administrator of three companies, a performance-and-compensation partner, a manager and a department head (each
 *    with an employment of their own), and an agent principal;
 *  - an imported-history run (a run with a history import attempt), and a run of an administered company hidden from
 *    every session by another session's staged history import;
 *  - the fixture's own group / super administrators, one-company administrator and Payroll partner, an employee
 *    reading as themself, a stale session claim, an employee who moved company after being paid, a voided employment.
 *
 * A (7740): app.payroll_original_employer_set() asks the tax-basis view permission only for companies the caller
 *   administers (the permission requires it), then maps those companies' runs. For every persona and every run of the
 *   tenant, the arm on the new map answers what app.payroll_tax_basis_original_employer_read answers; with P2 switched
 *   the readers see the same rows; the permission is asked once per administered company (track_functions), and the
 *   map costs a fraction of asking it for every company (buffers).
 * B (7750): P3's restated piece is a membership test against the caller's own visible employments, read once per
 *   statement. For every persona, with P2/P4 legacy and with P2/P4 switched, P3 switched reads the same rows as P3
 *   legacy; a company administrator's payslip read uses fewer buffers than with the per-payslip EXISTS; the plans of
 *   the hot reads are printed for both (PAYROLL_READ_RELEASE_B_PLAN), with timing only as a loose ceiling.
 */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {ceilingBreach,measureWithTimingRetake} from './helpers/timing-retake';
import {withTenant,type SessionContext} from '../db/client';
import {closeAll,owner} from './harness';
import {listBatches} from '../core/payroll';
import {listProcessedPayslipsAcross} from '../core/payroll-view';
import {actors,asApp,buildPayrollReadFixture,calls,must,plain,setStepMode,uuidArray,type PayrollReadFixture} from './helpers/payroll-read-access';

const STEPS=['p1_tax_reader_guards','p2_admin_companies','p3_own_payslips','p4_history_filter','f_history_summary'] as const;
let f:PayrollReadFixture;const who:Record<string,()=>SessionContext>={};let runs:string[]=[];
beforeAll(async()=>{
 f=await buildPayrollReadFixture();
 Object.assign(who,actors(f));
 const T=f.b.tenantId,base=who.all();
 const extra:Record<string,{person:string|null;grants:[string|null,string][];head?:boolean}>={
  multi:{person:null,grants:[[f.companies[0],'hr_admin'],[f.companies[1],'hr_admin'],[f.companies[2],'hr_admin']]},
  perfcomp:{person:null,grants:[[f.companies[2],'performance_comp_partner']]},
  manager:{person:null,grants:[[null,'manager']]},
  head:{person:null,grants:[[null,'employee']],head:true},
 };
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  // The manager and the department head work for companies 2 and 3 (employments 3 and 4).
  const people=await tx<{n:number;person:string;emp:string;company:string}[]>`select right(e.employee_code,4)::int as n,e.person_id::text as person,e.id::text as emp,e.company_id::text as company
   from employment e where e.tenant_id=${T}::uuid and e.employee_code in ('PRA-0003','PRA-0004') order by 1`;
  extra.manager.person=people[0].person;extra.head.person=people[1].person;
  const [dept]=await tx<{id:string}[]>`insert into department(tenant_id,company_id,name,head_employment_id) values(${T}::uuid,${people[1].company}::uuid,'Fictional Release B Department',${people[1].emp}::uuid) returning id::text`;
  void dept;
  for(const [name,u] of Object.entries(extra)){
   const id=randomUUID();
   await tx`insert into app_user(id,tenant_id,workos_user_id,person_id) values(${id},${T},${'user_'+randomUUID()},${u.person})`;
   for(const [company,role] of u.grants)await tx`insert into role_assignment(tenant_id,app_user_id,company_id,role) values(${T},${id},${company},${role})`;
   const roles=[...new Set(u.grants.map(g=>g[1]))];
   who[name]=()=>({...base,userId:id,personId:u.person??undefined,roles,grants:u.grants.map(([companyId,role])=>({role,companyId}))});
  }
  // An imported-history run of company 5 (its attempt row is not needed for row security).
  const [pp]=await tx<{id:string}[]>`insert into pay_period(tenant_id,company_id,period,status) values(${T}::uuid,${f.companies[5]}::uuid,'2026-06','closed') returning id::text`;
  const [imported]=await tx<{id:string}[]>`insert into payroll_batch(tenant_id,company_id,pay_period_id,pay_period,batch_date,status,released_at,run_type,run_seq,employee_count,totals,history_import_attempt_id)
   values(${T}::uuid,${f.companies[5]}::uuid,${pp.id}::uuid,'2026-06','2026-06-25','closed',now(),'regular',1,0,'{}'::jsonb,${randomUUID()}::uuid) returning id::text`;
  await tx`insert into payslip(tenant_id,batch_id,employment_id,basic_salary,gross_pay,statutory,total_deductions,net_pay,employer_cost)
   select ${T}::uuid,${imported.id}::uuid,e.id,'2800.00','2800.00','{}'::jsonb,'0.00','2800.00','2800.00' from employment e where e.tenant_id=${T}::uuid and e.company_id=${f.companies[5]}::uuid and e.voided_at is null`;
  // A run of company 0 (the one-company administrator's) hidden by another session's staged history import.
  const [pp2]=await tx<{id:string}[]>`insert into pay_period(tenant_id,company_id,period,status) values(${T}::uuid,${f.companies[0]}::uuid,'2026-05','closed') returning id::text`;
  const [hidden]=await tx<{id:string}[]>`insert into payroll_batch(tenant_id,company_id,pay_period_id,pay_period,batch_date,status,released_at,run_type,run_seq,employee_count,totals)
   values(${T}::uuid,${f.companies[0]}::uuid,${pp2.id}::uuid,'2026-05','2026-05-25','closed',now(),'regular',1,0,'{}'::jsonb) returning id::text`;
  const stage=randomUUID();
  await tx`insert into app.payroll_history_stage(stage_id,tenant_id,job_id,attempt_id,operation,state,created_by) values(${stage}::uuid,${T}::uuid,${stage}::uuid,${randomUUID()}::uuid,'confirm','staged',${f.b.adminUserId}::uuid)`;
  await tx`insert into app.payroll_history_staged_row(stage_id,relation,row_id) values(${stage}::uuid,'payroll_batch',${hidden.id}::uuid)`;
 });
 who.agent=()=>({tenantId:f.b.tenantId,agent:{principalId:'fixture'}} as SessionContext);
 runs=(await owner.client<{id:string}[]>`select id::text from payroll_batch where tenant_id=${f.b.tenantId} order by id`).map(r=>r.id);
 await owner.client`analyze company,person,employment,department,pay_period,payroll_batch,payslip,app_user,role_assignment`;
},600_000);
afterAll(async()=>{try{for(const s of [...STEPS].reverse())await setStepMode(s,'legacy');await owner.client`delete from payroll_read_access_tenant`;}finally{await closeAll();}});

const modes=async(m:Partial<Record<typeof STEPS[number],'legacy'|'precomputed'>>)=>{for(const s of STEPS)await setStepMode(s,m[s]??'legacy');};
/** What the payroll readers show, or the error they raise. */
async function shown(ctx:SessionContext){
 const run=async<T>(read:()=>Promise<T>)=>{try{return{value:plain(await read())};}catch(error){const e=error as {code?:string;message:string;cause?:{code?:string;message?:string}};return{error:`${e.code??e.cause?.code??''} ${e.cause?.message??e.message}`};}};
 return{
  slips:await run(()=>withTenant(ctx,async tx=>(await tx.execute<{id:string}>(sql`select id::text from payslip order by id`)).map(r=>r.id))),
  runs:await run(()=>withTenant(ctx,async tx=>(await tx.execute<{id:string}>(sql`select id::text from payroll_batch order by id`)).map(r=>r.id))),
  list:await run(async()=>(await listBatches(ctx,f.companies)).map(r=>r.id).sort()),
  history:await run(async()=>(await listProcessedPayslipsAcross(ctx,{companyIds:f.companies,year:2026,month:11})).map(r=>r.id)),
 };
}
async function everyone(){const out:Record<string,unknown>={};for(const [name,ctx] of Object.entries(who))out[name]=await shown(ctx());return out;}

/** Buffers (hit + read) of one analysed statement as the application role under the persona's identity. */
async function buffers(ctx:SessionContext,query:ReturnType<typeof sql>){
 return must(await asApp(ctx,'1',async tx=>{
  const [row]=await tx.execute<{'QUERY PLAN':{Plan:Record<string,number>;'Execution Time':number;'Planning Time':number}[]}>(sql`explain (analyze, buffers, format json) ${query}`);
  const p=row['QUERY PLAN'][0];
  return{buffers:(p.Plan['Shared Hit Blocks']??0)+(p.Plan['Shared Read Blocks']??0),executionMs:p['Execution Time'],planningMs:p['Planning Time'],rows:p.Plan['Actual Rows']};
 }));
}
const HOT={
 payslips:sql`select count(*) from payslip`,
 history:sql`select p.id from payslip p join payroll_batch pb on pb.id=p.batch_id join company c on c.id=pb.company_id join employment e on e.id=p.employment_id join person pe on pe.id=e.person_id
  where pb.pay_period='2026-11' order by pb.pay_period desc,pb.run_seq,pe.full_name`,
 runs:sql`select pb.id from payroll_batch pb join company c on c.id=pb.company_id order by pb.pay_period desc,c.legal_name,pb.run_seq`,
 employments:sql`select e.id from employment e join person pe on pe.id=e.person_id order by pe.full_name`,
};
async function plansFor(ctx:SessionContext){
 const out:Record<string,string>={};
 for(const [label,query] of Object.entries(HOT))out[label]=must(await asApp(ctx,'1',async tx=>(await tx.execute<{'QUERY PLAN':string}>(sql`explain (costs off) ${query}`)).map(r=>r['QUERY PLAN']).join('\n')));
 return out;
}

type PlanNode={'Node Type':string;'Relation Name'?:string;'Index Name'?:string;Alias?:string;'Join Type'?:string;'Parent Relationship'?:string;
 'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number;Plans?:PlanNode[]};
const planNodes=(n:PlanNode):PlanNode[]=>[n,...(n.Plans??[]).flatMap(planNodes)];
/** The main join tree: node types, join types, relations, aliases and indexes, without InitPlan or SubPlan subtrees. */
const joinTreeOf=(n:PlanNode):string=>`${n['Node Type']}${n['Join Type']?` ${n['Join Type']}`:''}${n['Relation Name']?` ${n['Relation Name']} ${n.Alias??''}`:''}`
 +`${n['Index Name']?` using ${n['Index Name']}`:''}`
 +(n.Plans??[]).filter(c=>c['Parent Relationship']!=='InitPlan'&&c['Parent Relationship']!=='SubPlan').map(c=>`(${joinTreeOf(c)})`).join('');
/** Blocks this transaction has fetched so far from each relation (pg_stat_get_xact_blocks_fetched), by qualified name. */
const BLOCKS_FETCHED=sql`select c.oid::regclass::text as rel,c.relnamespace='pg_catalog'::regnamespace as catalog,pg_stat_get_xact_blocks_fetched(c.oid)::int as blocks
 from pg_class c where pg_stat_get_xact_blocks_fetched(c.oid)>0`;
const MAX_ATTEMPTS=5;
type Measure={buffers:number;catalog:Record<string,number>};
type Attempt={unwarmed:number;first:Measure;second:Measure};
/** EXPLAIN (ANALYZE, BUFFERS) of the History read as the persona, measured so that its buffers are the plan's own.
 *
 * Shared buffers count every page the backend touches while executing, catalog pages included (the 7450 timing test's
 * finding, PR 408). In a full-gate database unit the count also moves with the rest of the unit:
 *  - the first execution in a transaction after a mode switch rebuilds payslip's relation cache (ALTER POLICY
 *    invalidates it), may run on a pooled connection that has never compiled the arm functions, and absorbs pending
 *    invalidations; so the read runs once unmeasured in the same transaction first (its count is printed as unwarmed,
 *    which is what this test measured before);
 *  - autovacuum/analyze and other databases' TRUNCATE storms can still invalidate this backend's caches during a
 *    measured statement (the invalidation queue is cluster-wide). The read is then measured twice more; a statement's
 *    own catalog reads repeat exactly, so the two must fetch the same blocks from every pg_catalog relation. Where they
 *    differ the cache was refilled inside one of them and the measurement is retaken, at most MAX_ATTEMPTS times, never
 *    because of its buffer count; every attempt is printed.
 * Per-relation blocks of the accepted statement are returned too, so a difference can be placed on a relation. */
async function historyRead(ctx:SessionContext){
 const attempts:Attempt[]=[];
 for(let attempt=1;attempt<=MAX_ATTEMPTS;attempt++){
  const run=must(await asApp(ctx,'1',async tx=>{
   const fetched=async()=>new Map((await tx.execute<{rel:string;catalog:boolean;blocks:number}>(BLOCKS_FETCHED)).map(r=>[r.rel,{catalog:r.catalog,blocks:Number(r.blocks)}] as const));
   const explain=async()=>(await tx.execute<{'QUERY PLAN':{Plan:PlanNode}[]}>(sql`explain (analyze, buffers, costs off, timing off, summary off, format json) ${HOT.history}`))[0]['QUERY PLAN'][0].Plan;
   const total=(plan:PlanNode)=>(plan['Shared Hit Blocks']??0)+(plan['Shared Read Blocks']??0);
   const measure=async()=>{
    const before=await fetched();const plan=await explain();const after=await fetched();
    const blocks=[...after].map(([rel,v])=>({rel,catalog:v.catalog,blocks:v.blocks-(before.get(rel)?.blocks??0)})).filter(r=>r.blocks>0&&r.rel!=='pg_class'&&!r.rel.startsWith('pg_class_'));
    return{plan,buffers:total(plan),catalog:Object.fromEntries(blocks.filter(r=>r.catalog).sort((x,y)=>x.rel.localeCompare(y.rel)).map(r=>[r.rel,r.blocks])),
     relations:Object.fromEntries(blocks.filter(r=>!r.catalog).sort((x,y)=>y.blocks-x.blocks).map(r=>[r.rel,r.blocks]))};
   };
   const unwarmed=total(await explain());
   const first=await measure(),second=await measure();
   return{unwarmed,first,second};
  }));
  attempts.push({unwarmed:run.unwarmed,first:{buffers:run.first.buffers,catalog:run.first.catalog},second:{buffers:run.second.buffers,catalog:run.second.catalog}});
  if(JSON.stringify(run.first.catalog)===JSON.stringify(run.second.catalog))return{buffers:run.first.buffers,attempts,relations:run.first.relations,joinTree:joinTreeOf(run.first.plan),
   seqScansPayslip:planNodes(run.first.plan).some(n=>n['Node Type']==='Seq Scan'&&n['Relation Name']==='payslip'&&n.Alias==='p')};
 }
 throw new Error(`the relation cache was refilled during every one of ${MAX_ATTEMPTS} History measurements: ${JSON.stringify(attempts)}`);
}

describe('Release B: payroll original-employer map by company (7740) and own payslips as a set (7750)',()=>{
 it('the fixture holds the extra personas and runs',async()=>{
  expect(Object.keys(who).sort()).toEqual(['agent','all','group','head','manager','multi','narrow','partner','perfcomp','self','stale','super']);
  expect(runs.length).toBe(70*4+2);
  const [hidden]=await owner.client<{n:number}[]>`select count(*)::int as n from app.payroll_history_staged_row where relation='payroll_batch'`;
  expect(hidden.n).toBeGreaterThanOrEqual(1);
 });

 it('A: for every persona and every run, the arm on the new map answers what the legacy function answers',async()=>{
  await modes({});
  for(const [name,ctx] of Object.entries(who)){
   if(name==='agent')continue; // no user: the map short-cuts to {"none":true} and the function to false; covered by the row reads.
   const differ=must(await asApp(ctx(),'1',async tx=>Number((await tx.execute<{n:number}>(sql`select count(*) filter (where
     app.payroll_original_employer_arm(r, (select app.payroll_original_employer_set())) is distinct from app.payroll_tax_basis_original_employer_read(r))::int as n
     from unnest(${uuidArray(runs)}) r`))[0].n)));
   expect(differ,name).toBe(0);
  }
  // Non-vacuous: the map runs as the owner of payroll_batch (row security does not filter it, as for the legacy
  // reader), so it holds every run of the administered companies, the staged one included.
  const keys=async(ctx:SessionContext)=>must(await asApp(ctx,'1',async tx=>Object.keys((await tx.execute<{m:Record<string,boolean>}>(sql`select app.payroll_original_employer_set() as m`))[0].m).sort()));
  const runsOf=async(companies:string[])=>(await owner.client<{id:string}[]>`select id::text from payroll_batch where tenant_id=${f.b.tenantId} and company_id=any(${companies}::uuid[]) order by id`).map(r=>r.id);
  expect(await keys(who.narrow())).toEqual(await runsOf([f.companies[0]]));
  expect(await keys(who.multi())).toEqual(await runsOf(f.companies.slice(0,3)));
  expect(await keys(who.group())).toEqual(runs);
 },600_000);

 it('A: the map asks the tax-basis permission only for administered companies, not for every company',async()=>{
  // 7470 asked app.payroll_tax_basis_permission once per company of the tenant's runs (on staging about 700 buffers a
  // company for a company-scoped administrator). The permission requires can_admin_payroll_for, so it is now asked only
  // where that holds. Counted with track_functions (deterministic); buffers printed and compared with asking it for every
  // company, the 7470 cost.
  const measure=async(ctx:SessionContext)=>must(await asApp(ctx,'1',async tx=>{
   const before=await calls(tx,['payroll_tax_basis_permission']);
   await tx.execute(sql`select app.payroll_original_employer_set()`);
   return(await calls(tx,['payroll_tax_basis_permission']))-before;
  }));
  const asked={narrow:await measure(who.narrow()),multi:await measure(who.multi()),partner:await measure(who.partner()),group:await measure(who.group())};
  const cost={map:await buffers(who.multi(),sql`select app.payroll_original_employer_set()`),
   everyCompany:await buffers(who.multi(),sql`select count(*) from company where tenant_id=app.current_tenant_id() and app.payroll_tax_basis_permission(id,'payroll.tax-basis.view')`)};
  console.info('PAYROLL_READ_RELEASE_B_A',JSON.stringify({permissionCalls:asked,companies:f.companies.length,multiAdminBuffers:cost}));
  const [{companies}]=await owner.client<{companies:number}[]>`select count(*)::int as companies from company where tenant_id=${f.b.tenantId}`;
  expect(asked).toEqual({narrow:1,multi:3,partner:1,group:companies});
  // On this fixture the permission is cheap (~30 buffers a company); on staging it cost ~700 a company, where the saving
  // is the calls the count above removes.
  expect(cost.map.buffers).toBeLessThan(cost.everyCompany.buffers);
 },300_000);

 it('A: with P2 switched, every persona reads the same rows as legacy',async()=>{
  await modes({});const legacy=await everyone();
  await modes({p2_admin_companies:'precomputed'});const switched=await everyone();
  await modes({});
  for(const name of Object.keys(legacy))expect(switched[name],name).toEqual(legacy[name]);
  expect((legacy.group as {slips:{value:string[]}}).slips.value.length).toBeGreaterThan(4000);
 },1_800_000);

 it('B: P3 switched reads the same rows as legacy for every persona, with P2/P4 legacy and with them switched',async()=>{
  for(const others of [{},{p2_admin_companies:'precomputed',p4_history_filter:'precomputed'}] as const){
   await modes(others);const legacy=await everyone();
   await modes({...others,p3_own_payslips:'precomputed'});const switched=await everyone();
   for(const name of Object.keys(legacy))expect(switched[name],`${JSON.stringify(others)} ${name}`).toEqual(legacy[name]);
  }
  await modes({});
  // Non-vacuous: the employee reads their own four payslips; the manager and the department head theirs.
  const own=(await shown(who.self())).slips as {value:string[]};
  expect(own.value).toHaveLength(4);
 },1_800_000);

 it('B: the switched text is installed by the mode setter and removed again; a company administrator\'s payslip read costs fewer buffers',async()=>{
  const qual=async()=>(await owner.client<{q:string}[]>`select pg_get_expr(polqual,polrelid) as q from pg_policy where polrelid='public.payslip'::regclass and polname='payslip_rls'`)[0].q;
  await modes({p2_admin_companies:'precomputed',p4_history_filter:'precomputed'});
  const legacyPlans:Record<string,Record<string,string>>={},cost:Record<string,unknown>={};
  for(const name of ['narrow','multi','partner','self','group'])legacyPlans[name]=await plansFor(who[name]());
  const before={narrow:await buffers(who.narrow(),HOT.payslips),multi:await buffers(who.multi(),HOT.payslips)};
  await setStepMode('p3_own_payslips','precomputed');
  expect(await qual()).toContain('payroll_self_employment_arm');
  const after={narrow:await buffers(who.narrow(),HOT.payslips),multi:await buffers(who.multi(),HOT.payslips)};
  for(const name of ['narrow','multi','partner','self','group']){
   const now=await plansFor(who[name]());
   for(const label of Object.keys(HOT))if(now[label]!==legacyPlans[name][label])
    console.info('PAYROLL_READ_RELEASE_B_PLAN',JSON.stringify({persona:name,statement:label,legacy:legacyPlans[name][label],switched:now[label]}));
  }
  // Loose ceilings only: the hot reads for the company administrators, P3 switched vs legacy.
  // Rows are deterministic and fail at once; the 1.5x + 50 ms time ceiling alone is measured again (helpers/timing-retake.ts).
  for(const name of ['narrow','multi','partner','self'] as const)for(const [label,query] of Object.entries(HOT)){
   const {result:{old,now},judgement}=await measureWithTimingRetake(`Release B ${name} ${label}`,async()=>{
    await setStepMode('p3_own_payslips','legacy');await buffers(who[name](),query);const old=await buffers(who[name](),query);
    await setStepMode('p3_own_payslips','precomputed');await buffers(who[name](),query);const now=await buffers(who[name](),query);
    return{old,now};
   },({old,now})=>({deterministic:now.rows!==old.rows?`rows ${now.rows} against ${old.rows}`:null,
    timing:ceilingBreach(`${name} ${label} time`,old.executionMs,now.executionMs,1.5,50)}));
   cost[`${name}/${label}`]={old,now};
   expect(now.rows,`${name} ${label} rows`).toBe(old.rows);
   expect(judgement.timing,`${name} ${label} time`).toBeNull();
  }
  console.info('PAYROLL_READ_RELEASE_B_B',JSON.stringify({payslipBuffers:{before,after},cost}));
  expect(after.narrow.buffers).toBeLessThan(before.narrow.buffers);
  expect(after.multi.buffers).toBeLessThan(before.multi.buffers);
  await setStepMode('p3_own_payslips','legacy');
  expect(await qual()).not.toContain('payroll_self_employment_arm');
  await modes({});
 },1_800_000);

 it('B: with P4 still legacy, P3 switched does not move a company administrator\'s History read to a payslip scan (deterministic)',async()=>{
  // The regression 7480's first draft and 7750's first build both caused: with P4's per-row history chain still live, a
  // cheap own-payslip arm made the planner scan every payslip first. Held here without wall time: the switched plan may
  // not seq-scan payslip where the legacy plan does not, and its buffers stay within 10% (+100) of the legacy read.
  // Measured as historyRead does (warm-up, catalog-refill retakes); the join trees of both are printed.
  await modes({});
  for(const name of ['narrow','multi','partner'] as const){
   await setStepMode('p3_own_payslips','legacy');const legacy=await historyRead(who[name]());
   await setStepMode('p3_own_payslips','precomputed');const switched=await historyRead(who[name]());
   await setStepMode('p3_own_payslips','legacy');
   console.info('PAYROLL_READ_RELEASE_B_HISTORY_P4_LEGACY',JSON.stringify({persona:name,legacyBuffers:legacy.buffers,switchedBuffers:switched.buffers,
    sameJoinTree:legacy.joinTree===switched.joinTree,legacy:{attempts:legacy.attempts,relations:legacy.relations},switched:{attempts:switched.attempts,relations:switched.relations},
    ...(legacy.joinTree===switched.joinTree?{joinTree:legacy.joinTree}:{legacyJoinTree:legacy.joinTree,switchedJoinTree:switched.joinTree})}));
   if(!legacy.seqScansPayslip)expect(switched.seqScansPayslip,`${name}: switched plan seq-scans payslip\n${switched.joinTree}`).toBe(false);
   expect(Number.isFinite(legacy.buffers)&&Number.isFinite(switched.buffers),name).toBe(true);
   expect(switched.buffers,`${name} buffers`).toBeLessThanOrEqual(legacy.buffers*1.1+100);
  }
 },600_000);

 it('B: the every-user comparison of the new piece is clean',async()=>{
  const [c]=await owner.client<{r:Record<string,unknown>}[]>`select app.payroll_read_access_compare('p3_own_payslips',${f.b.tenantId}::uuid) as r`;
  expect(c.r).toMatchObject({valuesDiffer:0,raisesDiffer:0});
 },600_000);
});

