/** ADR 0181 read budgets (docs/architecture/FUTURE-BUILD-CONTRACT.md, "Database read cost") for board 179689a3: the
 * First-time login save (app/admin/users/first-login-actions.ts firstLoginPasswordAction), first set for a person and
 * replacement on a login still Pending Activation.
 *
 * The action is called as the panel calls it, with the embedded HR login selected, on the fictional 71-company /
 * 1,000-employment group fixture (test/helpers/ai-centre-scale-fixture.ts). Statements and transactions are counted with
 * observeStatements (test/helpers/statement-observer.ts). It proves:
 *  - budget: no measurement exceeds the recorded BUDGETS; the cost does not depend on the group's size (keyed reads and
 *    the existing manual setup's fixed stages only). Budgets only go down; raising one needs an ADR note;
 *  - the measurement is real: each save takes effect and returns no password.
 * Every measurement is printed as one `ACTION_BUDGET {json}` line. All names are invented. */
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({headers:async()=>new Headers(),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false})}));
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import {firstLoginPasswordAction} from '../app/admin/users/first-login-actions';
import {credentialByLogin} from '../lib/internal-auth/service';
import {bootstrapInternalOwner} from '../lib/internal-auth/bootstrap';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';

type Budgeted='firstLoginPasswordAction:create'|'firstLoginPasswordAction:replace';
/** Recorded budgets: provisional ceilings until the first hosted measurement, then the largest (transactions,
 * statements) it printed. First set reuses the manual setup's fixed stages (its own authorization, reservation,
 * identity, password, link and finish transactions plus the private auth transactions); replacement is one tenant
 * transaction: the exclusive Access lock, the admission before and after the subject lock, the encrypted records,
 * the enrollment mark and the audit event. Budgets only go down; raising one needs an ADR note
 * (docs/adr/0181-database-read-cost-architecture.md). */
const BUDGETS:Record<Budgeted,{transactions:number;statements:number}>={
 'firstLoginPasswordAction:create':{transactions:12,statements:90},
 'firstLoginPasswordAction:replace':{transactions:1,statements:24},
};
let b:Base,fixture:ScaleFixture;
const measured:Record<string,{transactions:number;statements:number}>={};
const ownerPassword='Fictional owner passphrase 722!',P1='Fictional budget temporary 381!',P2='Fictional budget temporary 492!';

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:500});
 vi.stubEnv('AUTH_PROVIDER','internal');vi.stubEnv('AUTH_PUBLIC_ORIGIN','https://hr.test');vi.stubEnv('AUTH_SESSION_KEY','9'.repeat(64));
 vi.stubEnv('AUTH_DEFAULT_ORGANIZATION','alpha');
 await bootstrapInternalOwner(owner.client,{appUserId:fixture.personas.group.userId!,organization:'alpha',username:'owner',email:'owner@example.test',password:ownerPassword,installationOperator:false});
},300_000);
afterAll(async()=>{console.log('ACTION_BUDGET_SUMMARY '+JSON.stringify(measured));vi.unstubAllEnvs();await closeAll();});

const group=():SessionContext=>({...fixture.personas.group});
async function measure<T>(what:Budgeted,scope:string,work:()=>Promise<T>){
 const observed=await observeStatements(work);
 const row={action:what,scope,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('ACTION_BUDGET '+JSON.stringify(row));
 const key=`${what}|${scope}`;
 measured[key]={transactions:row.transactions,statements:row.statements};
 expect(observed.transactions,`${key} transactions`).toBeGreaterThan(0);
 expect(observed.transactions,`${key} transactions`).toBeLessThanOrEqual(BUDGETS[what].transactions);
 expect(observed.statements.length,`${key} statements`).toBeLessThanOrEqual(BUDGETS[what].statements);
 return observed;
}
const form=(values:Record<string,string>)=>{const data=new FormData();for(const [k,v] of Object.entries(values))data.set(k,v);return data;};

describe('179689a3: First-time login save at group scale',()=>{
 it('sets and replaces a first-time login temporary password in a bounded number of reads',async()=>{
  state.session=group();
  const [p]=await owner.db.execute<{id:string}>(sql`insert into person(tenant_id,full_name,primary_email) values(${b.tenantId}::uuid,'Fictional First Login Budget','first.budget@example.test') returning id::text`);
  const created=await measure('firstLoginPasswordAction:create','all',()=>firstLoginPasswordAction({status:'idle'},form({mode:'create',targetId:p.id,
   id:'55555555-5555-4555-8555-555555555555',username:'first.budget',password:P1,confirmPassword:P1,hours:'72',role:'employee',companyId:'',attested:'true'})));
  expect(created.result).toMatchObject({status:'saved',username:'first.budget',organization:'alpha'});
  expect(JSON.stringify(created.result)).not.toContain(P1);
  expect((await credentialByLogin('alpha','first.budget'))?.pendingActivation).toBe(true);
  const [login]=await owner.db.execute<{id:string}>(sql`select id::text from app_user where person_id=${p.id}::uuid`);
  const replaced=await measure('firstLoginPasswordAction:replace','all',()=>firstLoginPasswordAction({status:'idle'},form({mode:'replace',targetId:login.id,
   username:'first.budget2',password:P2,confirmPassword:P2,hours:'24'})));
  expect(replaced.result).toMatchObject({status:'saved',username:'first.budget2'});expect(JSON.stringify(replaced.result)).not.toContain(P2);
  expect(await credentialByLogin('alpha','first.budget')).toBeNull();
  expect((await credentialByLogin('alpha','first.budget2'))?.pendingActivation).toBe(true);
 },300_000);
});
