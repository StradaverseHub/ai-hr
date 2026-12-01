/** ADR 0181 access-rule timing evidence for the payroll read steps (docs/adr/0181-addendum-payroll-read-access-and-read-model.md,
 * PR 308): each step's old and new rule text, timed with explain (analyze, buffers) on the fictional 71-company /
 * 1,000-employment group fixture (buildScaleFixture, test/helpers/ai-centre-scale-fixture.ts) with four monthly payroll
 * runs added for every staffed company (about 4,000 payslips, every tenth carrying an imported tax-basis stamp).
 *
 * The steps install inert ('legacy') and change policy text only when an operator switches them
 * (app.payroll_read_access_set_mode). So for each step this test switches only that step (with the steps it needs),
 * reads, and switches it back:
 *  - 7460 (P1): the two payslip reader guards.
 *  - 7470 (P2): payroll administration once per statement (payroll_batch_rls, payslip_rls admin arm, original employer).
 *  - 7480 (P3): the payslip_rls own-payslip arm.
 *  - 7490 (P4): the stored payroll history barrier (payroll_history_effective_only).
 *  - 7500 (F): the effective-run view served from imported-history run summaries (with P2 and P4 switched in both
 *    measures; the fixture's runs are native, so this times the view's added check; serving itself is proven with real
 *    imports in test/payroll-read-access-f.test.ts).
 * Release B (provisional 7740 and 7750, 1 December 2026) restates P2's original-employer map (7740: the 7470 row times
 * it, since the map is read once per statement in P2's text) and P3's own-payslip piece (7750: the 7480 row times the
 * new piece against the legacy EXISTS, because 7750 replaces the text P3 switches to).
 *  - 7760 (Release B fix C): the employment_rls administration arm once per statement; it adds an employment count and
 *    the employment-person list to the statements (test/employment-admin-companies.test.ts holds its equivalence).
 *  - 7910 (Release B fix D): person_rls's administration arm once per statement, timed with 7760 switched in both measures;
 *    it adds a person count and the employment-person list, a company-scoped Payroll partner (the administrators never
 *    reach the arm: person_rls admits them first) and holds every statement's plan tree, policy sub-plans included,
 *    for every persona (the 7240/7245 lesson: person_rls's cost reordered the History joins). Equivalence:
 *    test/person-admin-companies.test.ts.
 * Later steps add their rows to STEPS below.
 *
 * Statements, each in the application role (ai_hr_app, row security on) under the persona's own identity statement, in
 * a rolled-back transaction: a Transaction View History period across all companies, a count of every visible payslip,
 * the Payroll list's run rows, and the effective-run view the list reads. Personas: the fixture's group administrator,
 * the administrator granted company by company on all 71 companies, and a single-company administrator.
 *
 * For every statement and persona it asserts the same row count old and new (non-vacuous for the administrators), and
 * that the new text is no slower than the old beyond runner noise (execution within 1.25x + 25 ms of the warm old
 * measure). Every pair is printed as one `POLICY_TIMING_<migration> {json}` line. All names are invented. */
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import type {SessionContext,Tx} from '../db/client';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';

type Step={migration:string;step:string;needs:readonly string[];extra?:Record<string,ReturnType<typeof sql>>;partner?:boolean;samePlan?:boolean};
const STEPS:readonly Step[]=[
 {migration:'7460',step:'p1_tax_reader_guards',needs:[]},
 {migration:'7470',step:'p2_admin_companies',needs:[]},
 {migration:'7480',step:'p3_own_payslips',needs:[]},
 {migration:'7490',step:'p4_history_filter',needs:[]},
 {migration:'7500',step:'f_history_summary',needs:['p2_admin_companies','p4_history_filter']},
 {migration:'7760',step:'employment_admin_companies',needs:[],extra:{
  employment:sql`select count(*) from employment`,
  employmentPerson:sql`select e.id from employment e join person p on p.id=e.person_id order by p.full_name,e.id`,
 }},
 {migration:'7910',step:'person_admin_companies',needs:['employment_admin_companies'],partner:true,samePlan:true,extra:{
  person:sql`select count(*) from person`,
  employmentPerson:sql`select e.id from employment e join person p on p.id=e.person_id order by p.full_name,e.id`,
 }},
];
const PERIODS=['2025-09','2025-10','2025-11','2025-12'] as const;
const STATEMENTS:Record<string,ReturnType<typeof sql>>={
 history:sql`select p.id from payslip p join payroll_batch pb on pb.id=p.batch_id join company c on c.id=pb.company_id
  join employment e on e.id=p.employment_id join person pe on pe.id=e.person_id
  where pb.pay_period='2025-12' order by pb.pay_period desc,pb.run_seq,pe.full_name`,
 count:sql`select count(*) from payslip`,
 list:sql`select pb.id from payroll_batch pb join company c on c.id=pb.company_id order by pb.pay_period desc,c.legal_name,pb.run_seq`,
 view:sql`select id,employee_count,totals from payroll_history_effective_batch`,
};

let b:Base,fixture:ScaleFixture,slips=0,partner:SessionContext;
beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'payroll','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:2000});
 const T=b.tenantId;
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  const staffed=(await tx<{id:string}[]>`select distinct company_id::text as id from employment where tenant_id=${T}::uuid order by 1`).map(r=>r.id);
  await tx`insert into pay_period(tenant_id,company_id,period,status) select ${T}::uuid,c,p,'closed' from unnest(${staffed}::uuid[]) c cross join unnest(${[...PERIODS]}::text[]) p`;
  await tx`insert into payroll_batch(tenant_id,company_id,pay_period_id,pay_period,batch_date,status,released_at,run_type,run_seq,employee_count,totals)
   select pp.tenant_id,pp.company_id,pp.id,pp.period,(pp.period||'-25')::date,'closed',now(),'regular',1,0,'{}'::jsonb
   from pay_period pp where pp.tenant_id=${T}::uuid and pp.period=any(${[...PERIODS]}::text[])`;
  await tx`insert into payslip(tenant_id,batch_id,employment_id,basic_salary,gross_pay,statutory,total_deductions,net_pay,employer_cost)
   select ${T}::uuid,pb.id,e.id,'3000.00','3000.00',
    case when right(e.employee_code,1)='0' then '{"importedTaxBasis":{"version":1,"source":"fictional"}}'::jsonb else '{}'::jsonb end,'0.00','3000.00','3000.00'
   from employment e join payroll_batch pb on pb.company_id=e.company_id and pb.tenant_id=e.tenant_id
   where e.tenant_id=${T}::uuid and pb.pay_period=any(${[...PERIODS]}::text[])`;
 });
 slips=Number((await owner.client<{n:number}[]>`select count(*)::int as n from payslip where tenant_id=${b.tenantId}`)[0].n);
 // A Payroll partner of the single administrator's company: no administrator anywhere, so person_rls reaches its arm.
 const[u]=await owner.client<{id:string}[]>`insert into app_user(tenant_id,workos_user_id) values(${b.tenantId}::uuid,${'fixture_partner_'+fixture.singleCompanyId}) returning id::text`;
 await owner.client`insert into role_assignment(tenant_id,app_user_id,role,company_id) values(${b.tenantId}::uuid,${u.id}::uuid,'payroll_partner',${fixture.singleCompanyId}::uuid)`;
 partner={...fixture.personas.single,userId:u.id,personId:undefined,roles:['payroll_partner'],grants:[{role:'payroll_partner',companyId:fixture.singleCompanyId}]};
 await owner.client`analyze company,person,employment,pay_period,payroll_batch,payslip,app_user,role_assignment`;
},600_000);
afterAll(async()=>{
 try{for(const s of [...STEPS].reverse())await owner.client`select app.payroll_read_access_set_mode(${s.step},'legacy')`;}
 finally{await closeAll();}
});

type Measure={executionMs:number;planningMs:number;rows:number;buffers:number;tree:unknown};
type PlanNode={'Actual Rows':number;'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number;'Node Type':string;'Relation Name'?:string;'Plan Rows':number;
 'Parent Relationship'?:string;'Join Type'?:string;'Subplan Name'?:string;Plans?:PlanNode[]};
/** Sub-plans the plan runs hashed. EXPLAIN (PostgreSQL 16) names a sub-plan 'SubPlan N' and shows that it is hashed only
 * where an expression uses it ("(hashed SubPlan N)"), so the label is read from the whole plan's text. */
const hashedSubplans=(plan:unknown)=>new Set([...JSON.stringify(plan).matchAll(/hashed (SubPlan \d+)/g)].map(m=>m[1]));
/** The plan tree with policy sub-plans (and whether each is hashed), without InitPlans; row estimates included. */
const tree=(node:PlanNode,hashed=hashedSubplans(node)):unknown=>({type:node['Node Type'],rel:node['Relation Name']??null,join:node['Join Type']??null,rows:node['Plan Rows'],
 sub:node['Parent Relationship']==='SubPlan'?hashed.has((node['Subplan Name']??'').replace(/^hashed /,''))?'hashed':'per-row':null,
 children:(node.Plans??[]).filter(c=>c['Parent Relationship']!=='InitPlan').map(c=>tree(c,hashed))});
/** One analysed statement as the application role under the persona's identity, rolled back. */
async function analyse(ctx:SessionContext,query:ReturnType<typeof sql>):Promise<Measure>{
 class Done{constructor(readonly value:Measure){}}
 try{
  await owner.db.transaction(async tx=>{
   await tx.execute(sql`set local role ai_hr_app`);
   await tx.execute(sql`select set_config('app.tenant_id',${ctx.tenantId},true),set_config('app.user_id',${ctx.userId??''},true),set_config('app.roles',${(ctx.roles??[]).join(',')},true),
    set_config('app.grants',${JSON.stringify(ctx.grants??(ctx.roles??[]).map(role=>({role,companyId:null})))},true),set_config('app.agent_principal_id','',true),
    set_config('app.payroll_tax_basis_reader','1',true),set_config('app.payroll_import_tax_basis_reader','1',true),set_config('jit','off',true)`);
   const [row]=await (tx as unknown as Tx).execute<{'QUERY PLAN':{Plan:PlanNode;'Execution Time':number;'Planning Time':number}[]}>(sql`explain (analyze, buffers, format json) ${query}`);
   const p=row['QUERY PLAN'][0];
   throw new Done({executionMs:p['Execution Time'],planningMs:p['Planning Time'],rows:p.Plan['Actual Rows'],buffers:(p.Plan['Shared Hit Blocks']??0)+(p.Plan['Shared Read Blocks']??0),tree:tree(p.Plan)});
  });
 }catch(error){if(error instanceof Done)return error.value;throw error;}
 throw new Error('the analysed transaction did not run');
}
const setMode=async(step:string,mode:'legacy'|'precomputed')=>{await owner.client`select app.payroll_read_access_set_mode(${step},${mode})`;};
/**
 * The verdict on one old/new pair. Deterministic: the same row count, which fails at once and is never measured again.
 * A ceiling only: runner timing, the new execution within 1.25x + 25 ms of the warm old one. Identical work measured past
 * it on a shared gate runner (gate 46746882286: 7910 group count 332.319 ms against 313.376), so only a timing-only
 * breach (rows equal) is measured again, at most TIMING_RETAKES times, every attempt printed; the ceiling is unchanged.
 */
const timingVerdict=(before:Pick<Measure,'executionMs'|'rows'>,after:Pick<Measure,'executionMs'|'rows'>)=>{
 const rows=after.rows!==before.rows?`rows ${after.rows} against ${before.rows}`:null;
 const ceiling=before.executionMs*1.25+25;
 const timing=after.executionMs>ceiling?`execution ${after.executionMs} ms > ${Math.round(ceiling*1000)/1000} ms (1.25x + 25 ms of ${before.executionMs})`:null;
 return {rows,timing,retake:rows===null&&timing!==null};
};
const TIMING_RETAKES=2;

describe('payroll read steps: old vs new rule text at 71 companies and 1,000 employments',()=>{
 it('the fixture holds the payroll the reads walk',async()=>{
  expect(slips).toBeGreaterThanOrEqual(3900);
  expect(fixture.personas.group.grants).toEqual([{role:'hr_admin',companyId:null}]);
 });

 it('the verdict: a row difference fails at once and is never retaken; only a timing-only breach is measured again',()=>{
  // Rows differ, timing fine: fails, no retake.
  expect(timingVerdict({executionMs:100,rows:10},{executionMs:100,rows:11})).toMatchObject({retake:false,timing:null,rows:expect.stringContaining('rows 11 against 10')});
  // Rows differ and slow: the row difference decides, no retake.
  expect(timingVerdict({executionMs:100,rows:10},{executionMs:500,rows:9})).toMatchObject({retake:false,rows:expect.any(String),timing:expect.any(String)});
  // Timing-only breach with equal rows (gate 46746882286's row): retaken.
  expect(timingVerdict({executionMs:230.7,rows:1},{executionMs:332.319,rows:1})).toEqual({rows:null,timing:expect.stringContaining('332.319 ms'),retake:true});
  // Inside the ceiling, and exactly at it: passes, no retake.
  expect(timingVerdict({executionMs:100,rows:5},{executionMs:140,rows:5})).toEqual({rows:null,timing:null,retake:false});
  expect(timingVerdict({executionMs:100,rows:5},{executionMs:150,rows:5})).toEqual({rows:null,timing:null,retake:false});
 });

 for(const s of STEPS)it(`${s.migration} (${s.step}): the same rows, no slower`,async()=>{
  const personas=[...Object.entries(fixture.personas),...(s.partner?[['partner',partner]]:[])] as [string,SessionContext][];
  const planDiffs:string[]=[];
  for(const need of s.needs)await setMode(need,'precomputed');
  try{
   for(const [persona,ctx] of personas)for(const [label,query] of Object.entries({...STATEMENTS,...(s.extra??{})})){
    for(let attempt=0;;attempt++){
     // Warm both texts first, then measure old and new back to back.
     await setMode(s.step,'legacy');await analyse(ctx,query);const before=await analyse(ctx,query);
     await setMode(s.step,'precomputed');await analyse(ctx,query);const after=await analyse(ctx,query);
     await setMode(s.step,'legacy');
     const{tree:oldTree,...old}=before,{tree:newTree,...changed}=after;
     const verdict=timingVerdict(before,after);
     console.info(`POLICY_TIMING_${s.migration}`,JSON.stringify({step:s.step,persona,statement:label,attempt,old,new:changed,...(verdict.rows||verdict.timing?{breach:{rows:verdict.rows,timing:verdict.timing}}:{})}));
     if(attempt===0&&s.samePlan&&JSON.stringify(newTree)!==JSON.stringify(oldTree)){
      planDiffs.push(`${persona} ${label}`);
      console.info(`POLICY_PLAN_DIFF_${s.migration}`,JSON.stringify({persona,statement:label,old:oldTree,new:newTree}));
     }
     if(verdict.retake&&attempt<TIMING_RETAKES)continue;
     expect(after.rows,`${s.migration} ${persona} ${label} rows`).toBe(before.rows);
     if(persona!=='single'&&persona!=='partner'&&label!=='view')expect(before.rows,`${s.migration} ${persona} ${label} non-vacuous`).toBeGreaterThan(0);
     expect(verdict.timing,`${s.migration} ${persona} ${label} execution${attempt?` (after ${attempt} timing retake${attempt>1?'s':''})`:''}`).toBeNull();
     break;
    }
   }
   expect(planDiffs,`${s.migration} plan trees`).toEqual([]);
  }finally{
   await setMode(s.step,'legacy');
   for(const need of [...s.needs].reverse())await setMode(need,'legacy');
  }
 },1_800_000);
});
