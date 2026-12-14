/** Board 0364a272 — read budgets for System Configuration › Organisation names (ADR 0181 rule 6).
 *
 *  - the page: the names come from the session's entitlement snapshot, so drawing it sends no statement of its own;
 *  - saveOrganisationNamesAction: one transaction (identity, the tenant's save lock, the current row, the tenant-setting
 *    writer's authority checks and upsert, two Activity entries). No per-language or per-name statement.
 * Every measurement is printed as one `ON_BUDGET {json}` line. Budgets only go down. Fictional data only. */
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,editable:true}));
vi.mock('next-intl/server',()=>({getTranslations:async(namespace?:string)=>Object.assign((key:string)=>`${namespace}.${key}`,{has:()=>true})}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),getSession:async()=>state.session}));
vi.mock('../lib/organisation-names',async importOriginal=>{
 const actual=await importOriginal<typeof import('../lib/organisation-names')>();
 return {...actual,get ORGANISATION_NAMES_EDITABLE(){return state.editable;}};
});

import type {SessionContext} from '../db/client';
import OrganisationNamesPage from '../app/admin/settings/organisation-names/page';
import {saveOrganisationNamesAction} from '../app/admin/settings/organisation-names/actions';
import {EMPTY_ORGANISATION_NAMES} from '../lib/organisation-names';
import {closeAll,entitledCtx,migrateTestDb,resetDb,seedBase,type Base} from './harness';
import {observeStatements} from './helpers/statement-observer';

type Key='page'|'saveOrganisationNamesAction';
/** Budgets (transactions, statements). Budgets only go down. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 page:{transactions:0,statements:0},
 saveOrganisationNamesAction:{transactions:1,statements:12},
};

let base:Base,admin:SessionContext;
beforeAll(migrateTestDb);
beforeEach(async()=>{await resetDb();base=await seedBase();admin={...(await entitledCtx(base)),grants:[{role:'hr_admin',companyId:null}]};state.session=admin;});
afterAll(closeAll);

async function measure<T>(key:Key,work:()=>Promise<T>){
 const {result,statements,transactions}=await observeStatements(work);
 const row={key,transactions,statements:statements.length};
 console.log('ON_BUDGET '+JSON.stringify(row));
 expect(transactions,`${key} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(statements.length,`${key} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return result;
}

describe('Organisation names read budgets',()=>{
 it('draws the page from the session snapshot alone',async()=>{
  const page=await measure('page',()=>OrganisationNamesPage());
  expect(page).toBeTruthy();
 });
 it('saves every language’s names in one transaction, whatever their number',async()=>{
  const form=new FormData();form.set('revision',EMPTY_ORGANISATION_NAMES.revision);
  for(const locale of ['en','ms','zh','th','vi','ta'])for(const term of ['legalEntity.one','legalEntity.other','businessGroup.one','role.legalEntityCeo'])
   form.set(`${locale}:${term}`,`Fictional ${locale} ${term.replace('.','-')}`);
  const result=await measure('saveOrganisationNamesAction',()=>saveOrganisationNamesAction({status:'idle'},form));
  expect(result.status).toBe('saved');
 });
});
