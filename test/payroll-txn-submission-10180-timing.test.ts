/** ADR 0181 read budgets and access-rule timing for board 6e7d2d2f, Payroll › Transaction Submission (migration 10180,
 * db/migrations/10180_payroll_txn_submission.sql), on the fictional 71-company / 1,000-employment group fixture
 * (buildScaleFixture, test/helpers/ai-centre-scale-fixture.ts) with 600 submissions (1,800 rows plus one of 500 rows)
 * spread over every company, 200 configurations (each with its own eligibility fields), a submitter with all 71 companies in
 * one of them, another with the other 199, and payroll administrators of one company and of all of them:
 *  - the pages (app/payroll/my-transaction-submission and its [submissionId], app/payroll/transaction-submission and its
 *    [submissionId], and app/payroll/setup/transaction-submission; plus the two addresses kept from before plan revision 2,
 *    review and settings, which only redirect), each rendered as one server render (test/helpers/server-tree-snapshot.ts);
 *  - the five server actions of app/payroll/transaction-submission/actions.ts (submissionLookupAction, submissionEditAction, submissionAttachmentAction, submissionReviewAction and
 *    submissionSettingsAction), called as the browser calls them (session, cookies and translations mocked at the
 *    Next.js edge only).
 * Statements and transactions are counted with observeStatements. It proves:
 *  - budget: no measurement exceeds BUDGETS. Budgets only go down; raising one needs an ADR note;
 *  - no per-company or per-row loop: a reviewer of all 71 companies costs no more statements than a reviewer of one,
 *    and the 500-row submission costs no more than a 3-row one;
 *  - the reads are real: the review list's first page equals an independent owner query, in order;
 *  - RULE TEXT: 10180 creates new tables with new policies (the caller's own rows, or the company in
 *    app.payroll_txn_submit_company_ids() / app.payroll_txn_review_company_ids() / app.payroll_admin_company_ids(), each
 *    asked once per statement as an InitPlan) and changes no existing table, policy or function, so the new text is
 *    timed alone with EXPLAIN ANALYZE (explainStatements) on the pages' real statements and held to absolute bounds; no
 *    node over a submission table loops more than once.
 *  - 10210 (owner answers, 19 Dec 2026, db/migrations/10210_payroll_txn_submission_answers.sql): the new
 *    payroll_txn_submission_setting rules (the same three company sets, InitPlans) are timed on the settings page's real
 *    statements, the detail page reads one page of rows with
 *    the count, duplicates and import job folded into its header statement, and the possible-duplicate definer
 *    (app.payroll_txn_submission_duplicates) is timed over the 500-row submission against the 600 others of its month.
 *  - 10480 (plan revision 2, db/migrations/10480_payroll_txn_submission_config.sql): the new configuration tables' rules and
 *    the altered grant and submission rules are timed on the settings page's and the pages' real statements; the
 *    configuration set (app.payroll_txn_config_ids) is one InitPlan per statement.
 *  - 10490 (stage 2, db/migrations/10490_payroll_txn_submission_transfer_check.sql): the check tables' rules (the review company
 *    set, one InitPlan) are timed on the HR page of a confirmed 500-row submission with a finished check of every row; starting a
 *    check, starting a transfer and closing the remaining rows are measured as submissionReviewAction; and asking what
 *    Individual Transaction would answer costs the same number of statements for 100 rows as for 3.
 *  - 10690 (aa66fa72, db/migrations/10690_payroll_txn_submission_one_config.sql): it changes no policy. Which employees a
 *    configuration covers is one set-based rule: timed on the settings list (200 configurations over 1,000 employments), the
 *    form's "N employees match", the submitter's employee lookup and the check of a 500-row submission when it is opened.
 *  - aa66fa72, stage 2 (no migration): Enter Transactions and what its choices, its employee list and a first saved row read, also
 *    in one company of 1,200 employees, which it lists 50 at a time.
 *  - 10760 (c464e05a, db/migrations/10760_payroll_txn_submission_cycle_by_hr.sql): the read and insert rules of the history table are
 *    restated so that a submitter neither reads nor writes the entry that names the payroll cycle HR chose; timed on the detail
 *    pages' real statements of the submitter and of the payroll administrators. A check that also saves the choice
 *    (reviewCheckChoose) is measured beside one that leaves it as it is.
 * Every measurement is printed as one `TXN_SUBMISSION_BUDGET {json}` line and every plan as `POLICY_TIMING_10180 {json}`.
 * All names are invented. */
import {randomUUID} from 'node:crypto';
import {createElement} from 'react';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/payroll/transaction-submission'}),
 cookies:async()=>({get:(name:string)=>name in state.cookies?{name,value:state.cookies[name]}:undefined,
  getAll:()=>Object.entries(state.cookies).map(([name,value])=>({name,value})),has:(name:string)=>name in state.cookies}),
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
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}),
 notFound:vi.fn(()=>{throw Object.assign(new Error('NEXT_NOT_FOUND'),{digest:'NEXT_HTTP_ERROR_FALLBACK;404'});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import TransactionSubmissionPage from '../app/payroll/transaction-submission/page';
import OldReviewPage from '../app/payroll/transaction-submission/review/page';
import OldSettingsPage from '../app/payroll/transaction-submission/settings/page';
import TransactionSubmissionDetailPage from '../app/payroll/transaction-submission/[submissionId]/page';
import MySubmissionPage from '../app/payroll/my-transaction-submission/page';
import MySubmissionDetailPage from '../app/payroll/my-transaction-submission/[submissionId]/page';
import SubmissionConfigurationsPage from '../app/payroll/setup/transaction-submission/page';
import {submissionAttachmentAction,submissionEditAction,submissionLookupAction,submissionReviewAction,submissionSettingsAction}
 from '../app/payroll/transaction-submission/actions';
import {withTenant} from '../db/client';
import {checkIndividualTxnRowsTx} from '../packs/payroll/service';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements,type Captured} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

type Key='landing'|'enter'|'review'|'detail'|'settings'|'oldAddress'|'submissionLookupAction'|'entryLookup'|'submissionEditAction'|'firstRow'|'submissionAttachmentAction'
 |'submissionReviewAction'|'submissionSettingsAction'|'reviewCheck'|'reviewCheckChoose'|'reviewTransfer'|'reviewCloseRest';
/** Recorded budgets: the largest (transactions, statements) measured over every persona below. Budgets only go down;
 * raising one needs an ADR note. First recorded from alpha-focused-checks run 50256686134 on this branch (the maxima
 * measured there). Plan revision 2 keeps every one of them on the page that took the work over (landing: the submitter's own
 * page; review: HR's list; settings: the configurations page) and adds two keys: the submitter's page with the create form
 * open (one read more), and the two addresses that only redirect (a third, the Master Person's header, ended with
 * aa66fa72). The settings page and
 * the edit action are recorded lower than before (run 51023299313). Stage 2 adds three keys for the three operations of
 * submissionReviewAction never measured before (a transfer already existed; it now also reads its check); the action's own
 * budget keeps covering Start review, Return, Reject and Confirm. aa66fa72, stage 2: Enter Transactions (enter) takes the place of
 * the create form, and its first saved row (firstRow) that of createSubmissionAction, which is gone: it finds the open draft or
 * starts it and saves the row in one transaction. What its choices open (entryLookup) is measured for the first time. c464e05a: a check for which HR chose another payroll
 * cycle (reviewCheckChoose) also saves the choice and its history entry; one that leaves it keeps its budget. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 landing:{transactions:3,statements:7},
 enter:{transactions:3,statements:7},
 review:{transactions:3,statements:7},
 detail:{transactions:2,statements:8},
 settings:{transactions:4,statements:9},
 oldAddress:{transactions:1,statements:2},
 submissionLookupAction:{transactions:1,statements:2},
 entryLookup:{transactions:1,statements:3},
 submissionEditAction:{transactions:1,statements:9},
 // The first saved row starts its draft: in one transaction what were two actions before, starting one and adding a row.
 firstRow:{transactions:1,statements:13},
 submissionAttachmentAction:{transactions:1,statements:6},
 submissionReviewAction:{transactions:1,statements:5},
 reviewCheck:{transactions:1,statements:7},
 reviewCheckChoose:{transactions:1,statements:10},
 reviewTransfer:{transactions:1,statements:10},
 reviewCloseRest:{transactions:1,statements:7},
 submissionSettingsAction:{transactions:1,statements:8},
};
/** Ceilings for one statement reading a submission table (ms on the CI runner, EXPLAIN ANALYZE overhead included). */
const PLAN_LIMITS={executionMs:400,planningMs:400};
const SUBMISSION_TABLE=/payroll_txn_(submission|submitter|config_employees|criteria_employments)/;
/** The fixture's submissions are all of PERIOD; what the tests enter themselves is for NEXT. */
const PERIOD='2026-11',NEXT='2026-12';
let b:Base,fixture:ScaleFixture;
let submitter:SessionContext,second:SessionContext,componentId:string,bigId:string,smallId:string,returnedId:string,configId:string;
const pending:string[]=[];
let checkedId:string,toCheckId:string,toCloseId:string,toChooseId:string;
const measured:Record<string,{transactions:number;statements:number}>={};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'payroll','active');
 await setSetting(b.tenantId,'payroll.individual_txn_pay_enabled',true);
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const companyId=fixture.singleCompanyId;
 // The submitter: an ordinary employee of one company, granted on all 71 companies with one Pay Item.
 const [p]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Site Clerk SUB1',primaryEmail:`sub1-${randomUUID().slice(0,8)}@fixture.test`})
  .returning({id:schema.person.id});
 await owner.db.insert(schema.employment).values({tenantId:b.tenantId,personId:p.id,companyId,employeeCode:'FX-SUB1',hiredOn:'2020-01-01'});
 const [u]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:`user_${randomUUID()}`,personId:p.id}).returning({id:schema.appUser.id});
 await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:u.id,companyId:null,role:'employee'});
 submitter={...fixture.personas.single,userId:u.id,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext;
 const [c]=await owner.db.execute<{id:string}>(sql`insert into pay_component (tenant_id, code, name, kind)
  values (${b.tenantId}::uuid, 'TS_SITE', 'Fictional site allowance', 'allowance') returning id`);
 componentId=c.id;
 // The other submitter: an ordinary employee named in 199 configurations of three companies each.
 const [mp]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Site Clerk SUB2',primaryEmail:`sub2-${randomUUID().slice(0,8)}@fixture.test`})
  .returning({id:schema.person.id});
 await owner.db.insert(schema.employment).values({tenantId:b.tenantId,personId:mp.id,companyId,employeeCode:'FX-SUB2',hiredOn:'2020-01-01'});
 const [mu]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:`user_${randomUUID()}`,personId:mp.id}).returning({id:schema.appUser.id});
 await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:mu.id,companyId:null,role:'employee'});
 second={...submitter,userId:mu.id} as SessionContext;
 configId=randomUUID();
 const group=fixture.personas.group.userId!,single=fixture.personas.single.userId!;
 const employments=fixture.activeEmploymentIds;
 await owner.client.begin(async tx=>{
  // Fixture rows are written as the owner with the guards off (they check the caller, which the owner is not).
  await tx`set local session_replication_role = replica`;
  await tx`insert into assignment (tenant_id, employment_id, department_id, employment_type, valid_from)
   select x.tenant_id, x.id, case when x.n % 2 = 0 then ${b.deptA}::uuid else ${b.deptB}::uuid end, 'full_time', '2015-01-01'
   from (select e.id, e.tenant_id, row_number() over (order by e.id) as n from employment e where e.tenant_id = ${b.tenantId}::uuid
     and not exists (select 1 from assignment a where a.employment_id = e.id)) x`;
  await tx`insert into payroll_txn_submission_config (id, tenant_id, name, criteria, cutoff_day, after_cutoff, created_by, updated_by)
   values (${configId}::uuid, ${b.tenantId}::uuid, 'Fictional group sites', ${JSON.stringify({employmentTypes:['full_time'],employmentStatuses:['active','probation','active_serving_notice']})}::text::jsonb,
    25, 'late', ${group}::uuid, ${group}::uuid)`;
  await tx`insert into payroll_txn_submission_config_pay_item (config_id, tenant_id, component_id) values (${configId}::uuid, ${b.tenantId}::uuid, ${componentId}::uuid)`;
  await tx`insert into payroll_txn_submitter_grant (tenant_id, config_id, app_user_id, company_id, active, created_by)
   select ${b.tenantId}::uuid, ${configId}::uuid, ${u.id}::uuid, c, true, ${group}::uuid from unnest(${fixture.companyIds}::uuid[]) c`;
  // 199 more configurations, each with one submitter, three companies and its own fields.
  await tx`insert into payroll_txn_submission_config (tenant_id, name, criteria, cutoff_day, after_cutoff, created_by, updated_by)
   select ${b.tenantId}::uuid, 'Fictional sites ' || i, jsonb_build_object('departmentIds', jsonb_build_array(case when i % 2 = 0 then ${b.deptA}::text else ${b.deptB}::text end),
     'hiredFrom', to_char('2010-01-01'::date + i, 'YYYY-MM-DD')), 1 + i % 31, 'refuse', ${group}::uuid, ${group}::uuid from generate_series(1, 199) i`;
  await tx`insert into payroll_txn_submission_config_pay_item (config_id, tenant_id, component_id)
   select x.id, x.tenant_id, ${componentId}::uuid from payroll_txn_submission_config x where x.tenant_id = ${b.tenantId}::uuid and x.id <> ${configId}::uuid`;
  await tx`insert into payroll_txn_submitter_grant (tenant_id, config_id, app_user_id, company_id, active, created_by)
   select x.tenant_id, x.id, ${mu.id}::uuid, (${fixture.companyIds}::uuid[])[1 + ((x.k * 3 + n) % ${fixture.companyIds.length}::int)], true, ${group}::uuid
   from (select c.id, c.tenant_id, row_number() over (order by c.name)::int as k from payroll_txn_submission_config c where c.tenant_id = ${b.tenantId}::uuid and c.id <> ${configId}::uuid) x
   cross join generate_series(0, 2) n`;
  await tx`insert into payroll_txn_submission_reviewer (tenant_id, app_user_id, company_id, created_by)
   select ${b.tenantId}::uuid, ${group}::uuid, c, ${group}::uuid from unnest(${fixture.companyIds}::uuid[]) c
   union all select ${b.tenantId}::uuid, ${single}::uuid, ${companyId}::uuid, ${group}::uuid`;
  // 600 submissions over every company and status, three rows and two history lines each.
  await tx`insert into payroll_txn_submission (tenant_id, company_id, pay_period, ref_year, ref_seq, reference, status, version, round, submitted_by,
    submitter_name, submitted_at, created_at, config_id)
   select ${b.tenantId}::uuid, (${fixture.companyIds}::uuid[])[1 + (i % ${fixture.companyIds.length}::int)], ${PERIOD}, 2026, i, 'TS-2026-' || lpad(i::text, 5, '0'),
    (array['draft','submitted','in_review','returned','resubmitted','confirmed','partly_transferred','transferred','rejected','withdrawn'])[1 + (i % 10)],
    1, case when i % 10 = 0 then 0 else 1 end, ${u.id}::uuid, 'Fictional Site Clerk SUB1', now() - make_interval(hours => i), now() - make_interval(hours => i), ${configId}::uuid
   from generate_series(1, 600) i`;
  await tx`insert into payroll_txn_submission_line (tenant_id, submission_id, company_id, submitter_user_id, line_no, employment_id, employee_code,
    employee_name, component_id, txn_date, amount)
   select x.tenant_id, x.id, x.company_id, x.submitted_by, n, (${employments}::uuid[])[1 + ((x.ref_seq * 3 + n) % ${employments.length}::int)], 'FX-' || n,
    'Fictional Person', ${componentId}::uuid, ${PERIOD+'-10'}::date, 10 + n
   from payroll_txn_submission x cross join generate_series(1, 3) n where x.tenant_id = ${b.tenantId}::uuid`;
  await tx`insert into payroll_txn_submission_action (tenant_id, submission_id, company_id, submitter_user_id, action, actor_user_id, actor_name, round)
   select x.tenant_id, x.id, x.company_id, x.submitted_by, a, x.submitted_by, 'Fictional Site Clerk SUB1', 0
   from payroll_txn_submission x cross join unnest(array['created','submitted']) a where x.tenant_id = ${b.tenantId}::uuid`;
  await tx`insert into payroll_txn_submission_config_use (submission_id, round, config_id, tenant_id, company_id, submitter_user_id, config_name)
   select x.id, 1, ${configId}::uuid, x.tenant_id, x.company_id, x.submitted_by, 'Fictional group sites' from payroll_txn_submission x where x.tenant_id = ${b.tenantId}::uuid and x.round >= 1`;
 });
 // One 500-row submission in the single company, submitted; one 3-row submission beside it for the no-per-row check.
 const make=async(rows:number,seq:number)=>{
  const [x]=await owner.client<{id:string}[]>`insert into payroll_txn_submission (tenant_id, company_id, pay_period, ref_year, ref_seq, reference, status, round,
    submitted_by, submitter_name, submitted_at, config_id) values (${b.tenantId}::uuid, ${companyId}::uuid, ${PERIOD}, 2026, ${seq}::int, ${'TS-2026-'+String(seq).padStart(5,'0')},
    'submitted', 1, ${u.id}::uuid, 'Fictional Site Clerk SUB1', now(), ${configId}::uuid) returning id`;
  await owner.client.begin(async tx=>{await tx`set local session_replication_role = replica`;
   await tx`insert into payroll_txn_submission_line (tenant_id, submission_id, company_id, submitter_user_id, line_no, employment_id, employee_code, employee_name,
     component_id, txn_date, amount)
    select ${b.tenantId}::uuid, ${x.id}::uuid, ${companyId}::uuid, ${u.id}::uuid, n, (${employments}::uuid[])[1 + (n % ${employments.length}::int)], 'FX-' || n,
     'Fictional Person', ${componentId}::uuid, ${PERIOD+'-10'}::date, 10 + n from generate_series(1, ${rows}::int) n`;
   await tx`insert into payroll_txn_submission_config_use (submission_id, round, config_id, tenant_id, company_id, submitter_user_id, config_name)
    values (${x.id}::uuid, 1, ${configId}::uuid, ${b.tenantId}::uuid, ${companyId}::uuid, ${u.id}::uuid, 'Fictional group sites')`;});
  return x.id;
 };
 bigId=await make(500,9001);smallId=await make(3,9002);returnedId=await make(500,9004);
 for(let i=0;i<4;i++)pending.push(await make(3,9100+i));
 // 10490: a confirmed 500-row submission whose check is finished with every row valid, a confirmed one still to check, and a
 // partly transferred one with rows left.
 checkedId=await make(500,9003);toCheckId=await make(3,9200);toCloseId=await make(3,9201);
 // 10760: a confirmed one whose payroll cycle is not chosen yet.
 toChooseId=await make(3,9202);
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  await tx`update payroll_txn_submission set status = case when id = ${toCloseId}::uuid then 'partly_transferred' else 'confirmed' end where id = any (${[checkedId,toCheckId,toCloseId,toChooseId]}::uuid[])`;
  await tx`update payroll_txn_submission set cycle_pending = true where id = ${toChooseId}::uuid`;
  // Opened by its submitter, a returned one has its rows checked against the configuration again.
  await tx`update payroll_txn_submission set status = 'returned' where id = ${returnedId}::uuid`;
  await tx`update payroll_txn_submission_line set txn_id = gen_random_uuid(), transferred_at = now() where submission_id = ${toCloseId}::uuid and line_no = 1`;
  const job=randomUUID();
  await tx`insert into payroll_txn_submission_check (submission_id, tenant_id, company_id, submitter_user_id, submission_version, job_id, checked_by, checked_by_name, finished_at)
   select x.id, x.tenant_id, x.company_id, x.submitted_by, x.version, ${job}::uuid, ${group}::uuid, 'Fictional Administrator', now() from payroll_txn_submission x where x.id = ${checkedId}::uuid`;
  await tx`insert into payroll_txn_submission_check_line (line_id, submission_id, tenant_id, company_id, job_id, amount)
   select l.id, l.submission_id, l.tenant_id, l.company_id, ${job}::uuid, l.amount from payroll_txn_submission_line l where l.submission_id = ${checkedId}::uuid`;
 });
 await owner.db.execute(sql`analyze public.payroll_txn_submission, public.payroll_txn_submission_line, public.payroll_txn_submission_action,
  public.payroll_txn_submitter_grant, public.payroll_txn_submission_config, public.payroll_txn_submission_config_pay_item,
  public.payroll_txn_submission_config_use, public.payroll_txn_submission_reviewer, public.payroll_txn_submission_check, public.payroll_txn_submission_check_line, public.assignment, public.employment, public.person, public.company`);
},300_000);
afterAll(async()=>{console.log('TXN_SUBMISSION_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

type Persona='submitter'|'second'|'group'|'single';
const ctxOf=(persona:Persona):SessionContext=>persona==='submitter'?submitter:persona==='second'?second:{...fixture.personas[persona]};
async function measure<T>(key:Key,label:string,persona:Persona,work:()=>Promise<T>){
 state.session=ctxOf(persona);state.cookies={};
 const observed=await observeStatements(()=>work().catch((error:unknown)=>{
  const digest=(error as {digest?:unknown})?.digest;if(typeof digest==='string'&&digest.startsWith('NEXT_'))return {redirect:digest} as T;throw error;}));
 const row={key,label,persona,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('TXN_SUBMISSION_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}|${persona}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${label} ${persona} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {...observed,row};
}
async function timed(label:string,statements:readonly Captured[]){
 const explained=await explainStatements(statements);
 // By the whole statement: what is explained keeps only its first 300 characters.
 const reads=explained.filter(e=>SUBMISSION_TABLE.test(statements[e.ordinal-1].sql));
 expect(reads.length,`${label} reads a submission table`).toBeGreaterThan(0);
 for(const e of reads){
  console.log('POLICY_TIMING_10180 '+JSON.stringify({migration:'10180',label,sql:e.sql.slice(0,160),executionMs:e.executionMs,planningMs:e.planningMs,hotspots:e.hotspots.slice(0,4)}));
  expect(e.error,`${label}: ${e.sql.slice(0,80)}`).toBeUndefined();
  expect(e.executionMs??0,`${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS.executionMs);
  expect(e.planningMs??0,`${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS.planningMs);
  // Submissions, grants and reviewer rows are scanned once per statement; a page's child rows (lines, history) at most
  // once per listed submission (a page is at most 51 rows), never once per submission of the tenant. A configuration's Pay
  // Items are counted by primary key per LISTED configuration, so their loops follow the settings list
  // (capped by submissionConfigs) and are held by the execution limit above, not by this check.
  const perRow=e.hotspots.filter(h=>h.relation!=null&&SUBMISSION_TABLE.test(h.relation)&&!/^payroll_txn_submission_config_pay_item$/.test(h.relation)&&(
   /^payroll_txn_(submission|submitter_grant|submission_reviewer|submission_config)$/.test(h.relation)?h.loops>1:h.loops>51));
  expect(perRow,`${label}: submissions and grants scanned once per statement: ${JSON.stringify(e.hotspots.slice(0,4))}`).toEqual([]);
 }
}
function linksTo(tree:unknown,prefix:string):string[]{
 const out:string[]=[];
 const walk=(node:unknown)=>{
  if(node===null||typeof node!=='object')return;
  if(Array.isArray(node)){node.forEach(walk);return;}
  const n=node as Record<string,unknown>;
  const href=(n.props as {href?:unknown}|undefined)?.href;
  if(typeof href==='string'&&href.startsWith(prefix)){const id=href.slice(prefix.length).split(/[?#/]/)[0];if(/^[0-9a-f-]{36}$/.test(id)&&!out.includes(id))out.push(id);}
  Object.values(n).forEach(walk);
 };
 walk(tree);return out;
}

describe('6e7d2d2f: the Transaction Submission pages at group scale',()=>{
 it('renders each page in a bounded number of reads, without a per-company or per-row cost, on the same rows as an independent query',async()=>{
  const mine=(sp:Record<string,string>={})=>serverTreeSnapshot(createElement(MySubmissionPage,{searchParams:Promise.resolve(sp)}));
  const list=(sp:Record<string,string>={})=>serverTreeSnapshot(createElement(TransactionSubmissionPage,{searchParams:Promise.resolve(sp)}));
  const configurations=(sp:Record<string,string>={})=>serverTreeSnapshot(createElement(SubmissionConfigurationsPage,{searchParams:Promise.resolve(sp)}));
  const submissions={tab:'submissions'};
  state.session=ctxOf('submitter');await mine(submissions);
  const landing=await measure('landing','mine','submitter',()=>mine(submissions));
  expect(linksTo(landing.result,'/payroll/my-transaction-submission/')).toHaveLength(25);
  await measure('landing','filtered','submitter',()=>mine({...submissions,status:'returned',month:PERIOD,q:'TS-2026'}));
  const entering=await measure('enter','one configuration','submitter',()=>mine({company:fixture.singleCompanyId,month:PERIOD}));
  // 199 configurations cost no more statements than one, and show none of the other submitter's submissions.
  const [one]=await owner.client<{config_id:string;company_id:string}[]>`select config_id, company_id from payroll_txn_submitter_grant where app_user_id = ${second.userId!}::uuid order by id limit 1`;
  const many=await measure('enter','199 configurations','second',()=>mine({config:one.config_id,company:one.company_id,month:PERIOD}));
  expect(many.row.statements,'199 configurations cost no more statements than one').toBeLessThanOrEqual(entering.row.statements);
  expect(linksTo(many.result,'/payroll/my-transaction-submission/')).toEqual([]);
  const reviewAll=await measure('review','all','group',()=>list());
  const reviewOne=await measure('review','one','single',()=>list());
  await measure('review','filtered','group',()=>list({company:fixture.singleCompanyId,month:PERIOD,by:'Fictional Site',status:'all'}));
  const undecided=await measure('review','cycle not chosen yet','group',()=>list({cycle:'none',status:'all'}));
  expect(linksTo(undecided.result,'/payroll/transaction-submission/')).toEqual([toChooseId]);
  expect(reviewAll.row.statements,'71 companies cost no more statements than one').toBeLessThanOrEqual(reviewOne.row.statements);
  // The review list's first page: the review queue's statuses in every company, newest first.
  const expected=Array.from(await owner.db.execute<{id:string}>(sql`select x.id from payroll_txn_submission x where x.tenant_id = ${b.tenantId}::uuid
   and x.status in ('submitted','resubmitted','in_review','confirmed','transfer_failed','partly_transferred') and x.rest_closed_at is null order by x.created_at desc, x.id desc limit 25`)).map(r=>r.id);
  expect(expected.length).toBe(25);
  expect(linksTo(reviewAll.result,'/payroll/transaction-submission/')).toEqual(expected);
  const detail=(id:string)=>serverTreeSnapshot(createElement(TransactionSubmissionDetailPage,{params:Promise.resolve({submissionId:id}),searchParams:Promise.resolve({})}));
  const myDetail=(id:string)=>serverTreeSnapshot(createElement(MySubmissionDetailPage,{params:Promise.resolve({submissionId:id}),searchParams:Promise.resolve({})}));
  const big=await measure('detail','500 rows','group',()=>detail(bigId));
  const small=await measure('detail','3 rows','group',()=>detail(smallId));
  expect(big.row.statements,'500 rows cost no more statements than 3').toBeLessThanOrEqual(small.row.statements);
  const checked=await measure('detail','500 checked rows','group',()=>detail(checkedId));
  expect(checked.row.statements,'a finished check costs no statement of its own').toBeLessThanOrEqual(small.row.statements);
  await measure('detail','submitter','submitter',()=>myDetail(bigId));
  const returned=await measure('detail','returned 500 rows','submitter',()=>myDetail(returnedId));
  const settings=await measure('settings','group','group',()=>configurations({company:fixture.singleCompanyId}));
  await measure('settings','single','single',()=>configurations());
  const editor=await measure('settings','editor','group',()=>configurations({config:configId}));
  await measure('settings','create form','group',()=>configurations({config:'new'}));
  // The addresses from before plan revision 2 only take the reader on.
  const oldReview=await measure('oldAddress','review','group',()=>serverTreeSnapshot(createElement(OldReviewPage,{searchParams:Promise.resolve({status:'submitted'})})));
  expect(oldReview.result).toMatchObject({redirect:expect.stringContaining('/payroll/transaction-submission?status=submitted')});
  state.session=ctxOf('group');
  await expect(serverTreeSnapshot(createElement(OldSettingsPage,{searchParams:Promise.resolve({company:fixture.singleCompanyId})}))).rejects
   .toMatchObject({digest:expect.stringContaining(`/payroll/setup/transaction-submission?company=${fixture.singleCompanyId}`)});

  // Migrations 10180, 10480, 10490 and 10690: the read rules on the pages' real statements.
  await timed('landing',landing.statements);
  await timed('enter transactions',entering.statements);
  await timed('199 configurations',many.statements);
  await timed('returned detail',returned.statements);
  await timed('review all',reviewAll.statements);
  await timed('review one',reviewOne.statements);
  await timed('detail',big.statements);
  await timed('checked detail',checked.statements);
  await timed('configuration editor',editor.statements);
  await timed('settings',settings.statements);
 },300_000);
});

describe('6e7d2d2f: the Transaction Submission actions at group scale',()=>{
 it('enters, looks up, edits, attaches, reviews and grants in a bounded number of reads',async()=>{
  const form=(values:Record<string,string|File>)=>{const f=new FormData();for(const [k,v] of Object.entries(values))f.set(k,v);return f;};
  const place={configId,companyId:fixture.singleCompanyId,payPeriod:NEXT};
  const month=await measure('submissionLookupAction','month','submitter',()=>submissionLookupAction({kind:'month',companyId:fixture.singleCompanyId,payPeriod:PERIOD}));
  expect(month.result).toEqual({ok:true,monthOpen:true});
  const lookup=await measure('submissionLookupAction','employees','submitter',()=>submissionLookupAction({kind:'employees',...place,term:'Fictional'}));
  const employees=(lookup.result as {ok:true;employees:{employmentId:string}[]}).employees;
  expect(employees.length).toBeGreaterThan(0);
  await timed('employee lookup',lookup.statements);
  const opened=await measure('entryLookup','nothing entered yet','submitter',()=>submissionLookupAction({kind:'entry',...place}));
  expect(opened.result).toMatchObject({ok:true,entry:{monthOpen:true,draft:null,returned:null,payItems:[{id:componentId}]}});
  await timed('entry',opened.statements);
  const rowOf=(amount:string)=>({employmentId:employees[0].employmentId,componentId,txnDate:`${NEXT}-10`,unit:null,quantity:null,amount,remarks:null});
  const first=await measure('firstRow','starts a draft','submitter',()=>submissionEditAction({op:'addLine',header:{...place},line:rowOf('24.00')}));
  expect(first.result).toMatchObject({ok:true,started:true,state:{rows:1,employees:1,total:'24.00'}});
  const draftId=(first.result as {state:{id:string}}).state.id;
  const again=await measure('firstRow','continues the draft','submitter',()=>submissionEditAction({op:'addLine',header:{...place},line:rowOf('24.50')}));
  expect(again.result).toMatchObject({ok:true,started:false,state:{id:draftId,rows:2,total:'48.50'}});
  await measure('entryLookup','an open draft','submitter',()=>submissionLookupAction({kind:'entry',...place}));
  const rows=await measure('submissionLookupAction','rows of one employee','submitter',()=>submissionLookupAction({kind:'rows',id:draftId,employmentId:employees[0].employmentId}));
  expect(rows.result).toMatchObject({ok:true,state:{id:draftId,lineCount:2,lines:[{amount:'24.00'},{amount:'24.50'}]}});
  await timed('rows of one employee',rows.statements);
  const version=async()=>(await owner.client<{version:number}[]>`select version from payroll_txn_submission where id = ${draftId}::uuid`)[0].version;
  const added=await measure('submissionEditAction','addLine','submitter',async()=>submissionEditAction({op:'addLine',id:draftId,expectedVersion:await version(),
   line:rowOf('25.00')}));
  expect(added.result).toMatchObject({ok:true});
  const csv=['Employee ID,Pay Item,Effective Date,Amount',...Array.from({length:40},(_,i)=>`FX-SUB1,TS_SITE,${NEXT}-${String(1+i%28).padStart(2,'0')},${10+i}.00`)].join('\n');
  const imported=await measure('submissionEditAction','import 40','submitter',async()=>submissionEditAction({op:'import',id:draftId,expectedVersion:await version(),csvText:csv}));
  expect(imported.result).toMatchObject({ok:true});
  const [keyed]=await owner.client<{id:string}[]>`select id from payroll_txn_submission_line where submission_id = ${draftId}::uuid order by line_no limit 1`;
  const changed=await measure('submissionEditAction','updateLine','submitter',async()=>submissionEditAction({op:'updateLine',id:draftId,expectedVersion:await version(),lineId:keyed.id,
   line:rowOf('26.00')}));
  expect(changed.result).toMatchObject({ok:true});
  const header=await measure('submissionEditAction','header','submitter',async()=>submissionEditAction({op:'header',id:draftId,expectedVersion:await version(),configId,payPeriod:NEXT,description:'Fictional again'}));
  expect(header.result).toMatchObject({ok:true});
  const attached=await measure('submissionAttachmentAction','pdf','submitter',()=>submissionAttachmentAction(form({id:draftId,
   file:new File([new TextEncoder().encode('%PDF-1.4\n% fictional\n')],'timesheet.pdf',{type:'application/pdf'})})));
  expect(attached.result).toEqual({ok:true,attachment:{id:expect.any(String),fileName:'timesheet.pdf'}});
  const submitted=await measure('submissionEditAction','submit','submitter',async()=>submissionEditAction({op:'submit',id:draftId,expectedVersion:await version()}));
  expect(submitted.result).toMatchObject({ok:true});
  for(const [i,persona] of (['group','single'] as const).entries()){
   const id=pending[i];
   const v=(await owner.client<{version:number}[]>`select version from payroll_txn_submission where id = ${id}::uuid`)[0].version;
   const r=await measure('submissionReviewAction','start',persona,()=>submissionReviewAction({op:'start',id,expectedVersion:v}));
   expect(r.result,persona).toMatchObject({ok:true});
  }
  // 10490 (stage 2): a check and a transfer are admitted as background jobs, and the rows left over are closed at once.
  for(const [key,op,id] of [['reviewCheck','check',toCheckId],['reviewCheckChoose','check',toChooseId],['reviewTransfer','transfer',checkedId],['reviewCloseRest','closeRest',toCloseId]] as const){
   const [{version:expectedVersion}]=await owner.client<{version:number}[]>`select version from payroll_txn_submission where id = ${id}::uuid`;
   const [found]=await owner.client<{job_id:string}[]>`select job_id from payroll_txn_submission_check where submission_id = ${id}::uuid`;
   const r=await measure(key,op,'group',()=>submissionReviewAction({op,id,expectedVersion,checkId:found?.job_id,reason:'Fictional reason',...(op==='check'?{payrollCycleId:'regular'}:{})}));
   expect(r.result,op).toMatchObject({ok:true});
  }
  for(const persona of ['group','single'] as const){
   const companyIds=persona==='group'?[...fixture.companyIds]:[fixture.singleCompanyId];
   const made=await measure('submissionSettingsAction','new configuration',persona,()=>submissionSettingsAction({op:'saveConfig',name:`Fictional new sites ${persona}`,description:'',active:true,
    masterEmployeeIds:[submitter.userId!,second.userId!],companyIds,componentIds:[componentId],criteria:{departmentIds:[b.deptA]},cutoffDay:'25',afterCutoff:'refuse'}));
   expect(made.result,persona).toEqual({ok:true,version:1,navigate:'/payroll/setup/transaction-submission'});
   const [row]=await owner.client<{id:string;version:number;access:number}[]>`select c.id, c.version, (select count(*)::int from payroll_txn_submitter_grant g where g.config_id = c.id) as access
    from payroll_txn_submission_config c where c.name = ${`Fictional new sites ${persona}`}`;
   expect(row.access,persona).toBe(2*companyIds.length);
   const saved=await measure('submissionSettingsAction','save configuration',persona,()=>submissionSettingsAction({op:'saveConfig',id:row.id,expectedVersion:row.version,name:`Fictional new sites ${persona}`,
    description:'Fictional',active:true,masterEmployeeIds:[submitter.userId!],companyIds:companyIds.slice(0,1),componentIds:[componentId],criteria:{},cutoffDay:null,afterCutoff:'late'}));
   expect(saved.result,persona).toMatchObject({ok:true,version:2});
   const off=await measure('submissionSettingsAction','switch off',persona,()=>submissionSettingsAction({op:'setConfigActive',id:row.id,expectedVersion:2,active:false}));
   expect(off.result,persona).toEqual({ok:true,version:3});
   const gone=await measure('submissionSettingsAction','delete',persona,()=>submissionSettingsAction({op:'deleteConfig',id:row.id,expectedVersion:3}));
   expect(gone.result,persona).toMatchObject({ok:true});
  }
  const people=await measure('submissionLookupAction','people','group',()=>submissionLookupAction({kind:'people',term:'Fictional'}));
  expect((people.result as {people:unknown[]}).people.length).toBeGreaterThan(0);
  // 10690: the form's number of matching employees, over every company, against an independent count.
  const matched=await measure('submissionLookupAction','eligible','group',()=>submissionLookupAction({kind:'eligible',companyIds:[...fixture.companyIds],criteria:{departmentIds:[b.deptA]}}));
  const [today]=await owner.client<{n:number}[]>`select count(*)::int as n from employment e where e.company_id = any (${[...fixture.companyIds]}::uuid[])
   and e.hired_on <= (now() at time zone 'Asia/Kuala_Lumpur')::date and (e.terminated_on is null or e.terminated_on >= (now() at time zone 'Asia/Kuala_Lumpur')::date)
   and exists (select 1 from assignment a where a.employment_id = e.id and a.department_id = ${b.deptA}::uuid)`;
  expect(today.n).toBeGreaterThan(100);
  expect((matched.result as {eligible:{count:number}}).eligible.count).toBe(today.n);
  await timed('eligible',matched.statements);
 },300_000);
});

describe('6e7d2d2f (10210): possible duplicates at group scale',()=>{
 it('reads the possible duplicates of a 500-row submission in one bounded statement',async()=>{
  // The 500-row submission's rows match rows of the 600 others of the month by employee, Pay Item and amount; the
  // definer answers for the caller's own submission in one statement, whatever the number of rows.
  const observed=await observeStatements(()=>withTenant(submitter,tx=>tx.execute<{n:number}>(sql`select count(*)::int as n
   from app.payroll_txn_submission_duplicates(${bigId}::uuid)`),{readOnlySnapshot:true}));
  const [r]=observed.result as unknown as {n:number}[];
  const [expected]=await owner.client<{n:number}[]>`select count(distinct l.id)::int as n from payroll_txn_submission_line l
   join payroll_txn_submission_line o on o.employment_id = l.employment_id and o.component_id = l.component_id and o.amount = l.amount and o.submission_id <> l.submission_id
   join payroll_txn_submission x on x.id = o.submission_id
   where l.submission_id = ${bigId}::uuid and x.pay_period = ${PERIOD} and x.company_id = ${fixture.singleCompanyId}::uuid
     and x.status in ('submitted','in_review','resubmitted','confirmed','transfer_failed','partly_transferred','transferred') and o.closed_at is null`;
  expect(r.n).toBe(expected.n);
  await timed('duplicates',observed.statements);
 },300_000);
});

describe('6e7d2d2f (10490): the check before transfer at group scale',()=>{
 it('asks what Individual Transaction would answer in a fixed number of statements, whatever the number of rows',async()=>{
  const people=(await owner.client<{id:string}[]>`select id from employment where company_id = ${fixture.singleCompanyId}::uuid order by id limit 100`).map(e=>e.id);
  expect(people.length).toBeGreaterThan(0);
  const ask=async(rows:number)=>observeStatements(()=>withTenant(ctxOf('group'),tx=>checkIndividualTxnRowsTx(tx,ctxOf('group'),{companyId:fixture.singleCompanyId,payPeriod:PERIOD,intendedCycleId:null,
   rows:Array.from({length:rows},(_,i)=>({employmentId:people[i%people.length],componentId,txnDate:`${PERIOD}-10`,amount:10+i,quantity:null,unit:null}))})));
  const few=await ask(3),many=await ask(100);
  expect(many.result).toHaveLength(100);
  expect(many.result.filter(r=>r.ok).length).toBeGreaterThan(0);
  expect(few.statements.length).toBeGreaterThan(0);
  expect(many.statements.length,'100 rows cost no more statements than 3').toBeLessThanOrEqual(few.statements.length);
 },300_000);
});

describe('aa66fa72 (stage 2): entering for a company of 1,200 employees',()=>{
 it('lists them 50 at a time in Employee ID order and finds one by name, each in one read',async()=>{
  const [{id:large}]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Large Company'}).returning({id:schema.company.id});
  await owner.client.begin(async tx=>{
   await tx`with p as (insert into person (tenant_id, full_name, primary_email) select ${b.tenantId}::uuid, 'Fictional Large ' || lpad(i::text, 4, '0'), 'large-' || i || '@fixture.test'
     from generate_series(1, 1200) i returning id, full_name)
    insert into employment (tenant_id, person_id, company_id, employee_code, hired_on) select ${b.tenantId}::uuid, p.id, ${large}::uuid, 'FL-' || right(p.full_name, 4), '2022-01-01' from p`;
   await tx`set local session_replication_role = replica`;
   await tx`insert into assignment (tenant_id, employment_id, department_id, employment_type, valid_from)
    select e.tenant_id, e.id, ${b.deptA}::uuid, 'full_time', '2022-01-01' from employment e where e.company_id = ${large}::uuid`;
   await tx`insert into payroll_txn_submitter_grant (tenant_id, config_id, app_user_id, company_id, active, created_by)
    values (${b.tenantId}::uuid, ${configId}::uuid, ${submitter.userId!}::uuid, ${large}::uuid, true, ${fixture.personas.group.userId!}::uuid)`;
  });
  await owner.db.execute(sql`analyze public.person, public.employment, public.assignment, public.company, public.payroll_txn_submitter_grant`);
  const place={configId,companyId:large,payPeriod:NEXT};
  type Listed={employees:{employmentId:string;employeeCode:string}[]};
  const codes=(from:number,to:number)=>Array.from({length:to-from+1},(_,i)=>`FL-${String(from+i).padStart(4,'0')}`);
  const page=await measure('enter','1,200 employees','submitter',()=>serverTreeSnapshot(createElement(MySubmissionPage,{searchParams:Promise.resolve({company:large,month:NEXT})})));
  await timed('enter transactions, 1,200 employees',page.statements);
  const ask=(label:string,more:{term?:string;after?:string})=>measure('submissionLookupAction',`1,200 employees: ${label}`,'submitter',()=>submissionLookupAction({kind:'employees',...place,...more}));
  // One more than a page is read, which says that there is a next one.
  const first=await ask('first page',{}),firstPage=(first.result as unknown as Listed).employees;
  expect(firstPage.map(e=>e.employeeCode)).toEqual(codes(1,51));
  const next=await ask('second page',{after:firstPage[49].employmentId});
  expect((next.result as unknown as Listed).employees.map(e=>e.employeeCode)).toEqual(codes(51,101));
  const last=await ask('a search',{term:'Large 1199'});
  expect((last.result as unknown as Listed).employees.map(e=>e.employeeCode)).toEqual(['FL-1199']);
  const wide=await ask('a wide search',{term:'Fictional Large'});
  expect((wide.result as unknown as Listed).employees).toHaveLength(51);
  for(const [label,read] of [['first page',first],['second page',next],['search',last],['wide search',wide]] as const)await timed(`1,200 employees, ${label}`,read.statements);
 },300_000);
});
