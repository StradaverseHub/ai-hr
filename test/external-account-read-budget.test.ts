/** ADR 0181 read budgets (docs/architecture/FUTURE-BUILD-CONTRACT.md, "Database read cost") for board 15c75a96: the
 * Edit sign-in details and Delete account saves (app/admin/users/[userId]/account/external-actions.ts), the Pending
 * Activation email correction (app/admin/users/activation/[personId]/actions.ts) and the Users list's exclusion of
 * deleted logins (core/account-management.ts listDeletedLoginIds, read by app/admin/users/data.ts).
 *
 * Each action is called as <ActionNavigateForm> calls it, with the embedded HR login selected, on the fictional
 * 71-company / 1,000-employment group fixture (test/helpers/ai-centre-scale-fixture.ts). Statements and transactions are
 * counted with observeStatements (test/helpers/statement-observer.ts). It proves:
 *  - budget: no measurement exceeds the recorded BUDGETS. Budgets only go down; raising one needs an ADR note;
 *  - no per-row loop: the deleted-login exclusion costs one statement for 1 or 60 deleted logins, for a group and for
 *    a single-company administrator alike;
 *  - the measurement is real: each save takes effect.
 * Every measurement is printed as one `ACTION_BUDGET {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({headers:async()=>new Headers(),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false})}));
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});})}));
vi.mock('next-intl/server',()=>({getLocale:async()=>'en',getTranslations:async(namespace?:string)=>(key:string)=>`${namespace}.${key}`}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import {changeExternalAccountDetailsAction,deleteExternalAccountAction} from '../app/admin/users/[userId]/account/external-actions';
import {changePendingActivationEmailAction} from '../app/admin/users/activation/[personId]/actions';
import {listDeletedLoginIds} from '../core/account-management';
import {createManualAccount} from '../core/manual-identity';
import {credentialByLogin} from '../lib/internal-auth/service';
import {bootstrapInternalOwner} from '../lib/internal-auth/bootstrap';
import {ACTION_NAVIGATION_FIELD} from '../lib/action-navigation';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';

type Budgeted='changeExternalAccountDetailsAction'|'deleteExternalAccountAction'|'changePendingActivationEmailAction'|'deletedLoginExclusion';
/** Recorded budgets: the largest (transactions, statements) measured in focused run 46379562070 (30 Nov 2026). Each save is one tenant transaction: the
 * exclusive Access lock, the admission before and after the subject lock, the encrypted records and the audit event;
 * the delete adds one revoke per role the login held (one here) and the assistant; the email correction adds the
 * replacement invitation and its email delivery reservation (the email attempt itself runs after the commit). Budgets
 * only go down; raising one needs an ADR note (docs/adr/0181-database-read-cost-architecture.md). */
const BUDGETS:Record<Budgeted,{transactions:number;statements:number}>={
 changeExternalAccountDetailsAction:{transactions:1,statements:14},
 deleteExternalAccountAction:{transactions:1,statements:18},
 changePendingActivationEmailAction:{transactions:1,statements:19},
 deletedLoginExclusion:{transactions:1,statements:2},
};
let b:Base,fixture:ScaleFixture;
const measured:Record<string,{transactions:number;statements:number}>={};
const temp='Temporary private passphrase 722!';

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:500});
 vi.stubEnv('AUTH_PROVIDER','internal');vi.stubEnv('AUTH_PUBLIC_ORIGIN','https://hr.test');vi.stubEnv('AUTH_SESSION_KEY','9'.repeat(64));
 vi.stubEnv('AUTH_DEFAULT_ORGANIZATION','alpha');
 await bootstrapInternalOwner(owner.client,{appUserId:fixture.personas.group.userId!,organization:'alpha',username:'owner',email:'owner@example.test',password:temp,installationOperator:false});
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
const form=(values:Record<string,string>)=>{const data=new FormData();data.set(ACTION_NAVIGATION_FIELD,'client');for(const [k,v] of Object.entries(values))data.set(k,v);return data;};
async function external(username:string){
 return createManualAccount(group(),{id:randomUUID(),personId:null,fullName:`Fictional ${username}`,username,email:`${username}@example.test`,role:'employee',companyId:null,password:temp,ownershipAttested:true});
}

describe('15c75a96: External User saves and the deleted-login exclusion at group scale',()=>{
 it('edits, deletes and corrects a Pending Activation email in a bounded number of reads',async()=>{
  state.session=group();
  const target=await external('ext.budget');
  const edit=await measure('changeExternalAccountDetailsAction','all',()=>changeExternalAccountDetailsAction(form({userId:target,username:'ext.budget2',email:'ext.budget2@example.test',reason:'Fictional typo fix'})));
  expect(edit.result).toEqual({navigate:`/admin/users/${target}/account?toast=${encodeURIComponent('accountManagement.external.saved')}`});
  expect((await credentialByLogin('alpha','ext.budget2'))?.email).toBe('ext.budget2@example.test');
  const removed=await measure('deleteExternalAccountAction','all',()=>deleteExternalAccountAction(form({userId:target,reason:'Fictional contract ended',confirmation:'ext.budget2'})));
  expect(removed.result).toEqual({navigate:`/admin/users?toast=${encodeURIComponent('accountManagement.external.deleted')}`});
  expect(await credentialByLogin('alpha','ext.budget2')).toBeNull();
  const [p]=await owner.db.execute<{id:string}>(sql`insert into person(tenant_id,full_name,primary_email) values(${b.tenantId}::uuid,'Fictional Pending Budget','pending.budget@example.test') returning id::text`);
  await owner.db.execute(sql`insert into app_invitation(tenant_id,email,role,person_id,token_hash,status,expires_at,email_locale)
   values(${b.tenantId}::uuid,'pending.budget@example.test','employee',${p.id}::uuid,${randomUUID()},'pending',now()+interval '7 days','en')`);
  const pending=await measure('changePendingActivationEmailAction','all',()=>changePendingActivationEmailAction(form({personId:p.id,email:'pending.fixed@example.test',reason:'Fictional invited typo'})));
  expect(pending.result.navigate).toMatch(new RegExp(`^/admin/users/activation/${p.id}\\?`));
  const [invitations]=await owner.db.execute<{n:number}>(sql`select count(*)::int n from app_invitation where person_id=${p.id}::uuid and status='pending' and email='pending.fixed@example.test'`);
  expect(Number(invitations.n)).toBe(1);
 },300_000);

 it('excludes deleted logins with one statement, whatever their number and the administrator\'s scope',async()=>{
  const counts:number[]=[];
  for(const extra of [0,59]){
   if(extra)await owner.db.execute(sql`with u as (insert into app_user(tenant_id,workos_user_id,person_id)
     select ${b.tenantId}::uuid,'user_deleted_'||n||'_'||${randomUUID()},null from generate_series(1,${extra}::int) n returning id)
    insert into app_user_deletion(tenant_id,app_user_id,deleted_by,reason) select ${b.tenantId}::uuid,id,${fixture.personas.group.userId}::uuid,'Fictional deleted login' from u`);
   for(const [scope,ctx] of [['all',group()],['one',{...fixture.personas.single}]] as const){
    const observed=await measure('deletedLoginExclusion',`${scope}:${extra+1}`,()=>listDeletedLoginIds(ctx));
    expect(observed.result.size).toBe(extra+1);
    counts.push(observed.statements.length);
   }
  }
  expect(new Set(counts).size).toBe(1);
 },120_000);
});
