/** ADR 0181 read budget for board b47378d2 (docs/architecture/FUTURE-BUILD-CONTRACT.md "Database read cost", rules 6
 * and 7; docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3): app/admin/rewards/access/users-actions.ts
 * saveRewardAccessUserAction, the Access Users table's Add / Edit save.
 *
 * On the fictional 71-company / 1,000-employment group fixture (test/helpers/ai-centre-scale-fixture.ts) a 2026 cycle
 * holds one annual review for each of the 60 staffed companies and a 2025 cycle one review of one company. The action is
 * called as the browser calls it (real modules; the session is mocked at the Next.js edge only) and its transactions and
 * statements are counted with observeStatements. It proves:
 *  - budget: no measurement exceeds BUDGETS; budgets only go down;
 *  - no per-company loop: a whole-group Payroll grant that reaches 60 reviews costs exactly the statements of a grant on
 *    the one-company cycle (the projection, the guard and the Activity row run inside the one definer call);
 *  - the save is right at scale: the grant is projected onto all 60 reviews (counted independently).
 *  - df0567ea: a whole-group role grant from the same form stays within the same budget.
 *  - 6b85f06a: "Mark list as reviewed" (markRewardAccessReviewedAction) is one transaction of a few statements, the same
 *    for 60 reviews of access as for none (one definer call writes the review, the Activity row and the event).
 * Board 6b85f06a (8610): Security Center roles give no Rewards access, so the seeded administrator acts here as a current
 * whole-group Group Rewards holder (test/helpers/rewards-owner.ts).
 * Every measurement is printed as one `RDUSERS_BUDGET {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/rewards/access'}),
 cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false}),
}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {markRewardAccessReviewedAction,saveRewardAccessUserAction} from '../app/admin/rewards/access/users-actions';
import {hireEmployee} from '../core/org';
import {defaultPolicy} from '../packs/rewards/model';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {grantRewardsWholeGroup} from './helpers/rewards-owner';

type Key='saveRewardAccessUserAction'|'markRewardAccessReviewedAction';
/** Recorded budgets: the largest (transactions, statements) measured. Budgets only go down; raising one needs an ADR note.
 * Measured on the CI runner (run 46840588789, RDUSERS_BUDGET lines): 1 transaction, 4 statements, 60 reviews or one. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 saveRewardAccessUserAction:{transactions:1,statements:4},
 // 6b85f06a: first budget, set from the design (one definer call inside one Rewards transaction); lower it to the CI
 // measurement (RDUSERS_BUDGET lines) once recorded.
 markRewardAccessReviewedAction:{transactions:1,statements:4},
};
let b:Base,admin:SessionContext,bigCycle:string,smallCycle:string,companies:string[]=[];
const measured:Record<string,{transactions:number;statements:number}>={};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 await buildScaleFixture(b,{employments:1000,events:200});
 admin=adminCtx(b);
 await grantRewardsWholeGroup(b,['gr']);
 const employments=await owner.db.execute<{company_id:string}>(sql`select distinct company_id from employment where tenant_id=${b.tenantId}::uuid and employee_code like 'FX-%'`);
 companies=employments.map(e=>e.company_id).sort();
 expect(companies.length).toBeGreaterThanOrEqual(60);
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  const units=await tx.insert(schema.businessUnit).values(companies.map((companyId,i)=>({tenantId:b.tenantId,companyId,code:`RDU-${i}`,name:`Fictional scale unit ${i}`}))).returning({id:schema.businessUnit.id,companyId:schema.businessUnit.companyId});
  const [big]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:'Fictional 2026 scale year-end',year:2026,createdBy:b.adminUserId}).returning();bigCycle=big.id;
  const [small]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:'Fictional 2025 single-company year-end',year:2025,createdBy:b.adminUserId}).returning();smallCycle=small.id;
  await tx.insert(schema.rewardUnit).values([
   ...units.map(u=>({tenantId:b.tenantId,cycleId:bigCycle,companyId:u.companyId!,businessUnitId:u.id,policy:defaultPolicy(2026),snapshotDate:'2026-10-31',createdBy:b.adminUserId})),
   {tenantId:b.tenantId,cycleId:smallCycle,companyId:units[0].companyId!,businessUnitId:units[0].id,policy:defaultPolicy(2025),snapshotDate:'2025-10-31',createdBy:b.adminUserId}]);
 });
 await owner.db.execute(sql`analyze public.reward_unit, public.reward_member, public.employment, public.person, public.app_user`);
},300_000);
afterAll(async()=>{console.log('RDUSERS_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

async function measure<T>(key:Key,label:string,work:()=>Promise<T>){
 state.session=admin;
 const observed=await observeStatements(work);
 const row={key,label,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('RDUSERS_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${label} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${label} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${label} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return{...observed,row};
}
async function payrollPerson(label:string){
 const h=await hireEmployee(admin,{person:{fullName:`Fictional scale Payroll ${label}`,primaryEmail:randomUUID()+'@access-users-scale.test'},companyId:b.companyId,departmentId:b.deptA,
  employmentType:'full_time',employeeCode:'RDU-'+randomUUID().slice(0,6),hiredOn:'2024-01-01'});
 return createAppUser(b.tenantId,h.personId,'employee');
}
const grant=(cycleId:string,userId:string,over:Record<string,unknown>={})=>({kind:'scope',id:null,revision:0,cycleId,userId,role:'payroll',coversUserId:null,wholeGroup:true,companyIds:[],unitIds:[],
 validFrom:'2026-11-01',validTo:null,status:'active',reason:'Fictional scale Payroll hand-off',extraPages:[],...over});

describe('b47378d2 at group scale',()=>{
 it('saves a whole-group grant reaching 60 reviews in the statements of a one-company grant',async()=>{
  const [wideUser,narrowUser]=[await payrollPerson('wide'),await payrollPerson('narrow')];
  const wide=await measure('saveRewardAccessUserAction','whole group, 60 reviews',()=>saveRewardAccessUserAction(grant(bigCycle,wideUser)));
  const narrow=await measure('saveRewardAccessUserAction','one company, 1 review',()=>saveRewardAccessUserAction(grant(smallCycle,narrowUser,{wholeGroup:false,companyIds:[companies[0]]})));
  expect(wide.result).toEqual({ok:true});expect(narrow.result).toEqual({ok:true});
  expect(wide.row.statements).toBe(narrow.row.statements);
  const projected=Number((await owner.db.execute<{n:number}>(sql`select count(*)::int as n from reward_member m join reward_unit u on u.id=m.unit_id
   where u.cycle_id=${bigCycle}::uuid and m.user_id=${wideUser}::uuid and m.role='payroll' and m.source='scope_grant'`))[0].n);
  expect(projected).toBe(companies.length);
 },300_000);
 // Board df0567ea: granting Group Rewards, HR Admin or CTRO for the whole group from the same form stays within the same
 // budget at group scale (one definer call writes the grant, the guard, the Activity row and the event; one notice).
 it('grants a whole-group role in the same budget',async()=>{
  const ctroUser=await payrollPerson('whole-group CTRO');
  const saved=await measure('saveRewardAccessUserAction','whole-group CTRO',()=>saveRewardAccessUserAction({kind:'group',userId:ctroUser,role:'ctro',status:'active',revision:0,
   validFrom:'2026-11-01',validTo:null,reason:'Fictional scale whole-group CTRO'}));
  expect(saved.result).toEqual({ok:true});
  expect((await owner.db.execute<{active:boolean}>(sql`select active from reward_group_role_grant where user_id=${ctroUser}::uuid and role='ctro'`))[0].active).toBe(true);
 },300_000);
 // Board 6b85f06a: the quarterly "Mark list as reviewed" save costs the same with 60 reviews of access as on the small
 // cycle (it reads no review or grant rows; one definer call writes the review, the Activity row and the event).
 it('marks the Rewards access list reviewed in one transaction',async()=>{
  const before=Number((await owner.db.execute<{n:number}>(sql`select count(*)::int as n from reward_access_review where tenant_id=${b.tenantId}::uuid`))[0].n);
  const marked=await measure('markRewardAccessReviewedAction','list reviewed',()=>markRewardAccessReviewedAction('Fictional quarterly review of the access list'));
  expect(marked.result).toEqual({ok:true});
  expect(Number((await owner.db.execute<{n:number}>(sql`select count(*)::int as n from reward_access_review where tenant_id=${b.tenantId}::uuid`))[0].n)).toBe(before+1);
 },300_000);
});
