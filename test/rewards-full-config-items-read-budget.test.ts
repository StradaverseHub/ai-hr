/** ADR 0181 read budgets for board 44c00a5d's delete / archive / restore actions (docs/architecture/FUTURE-BUILD-CONTRACT.md
 * "Database read cost", rule 6): app/admin/rewards/config-items/actions.ts removeConfigItemAction and
 * restoreConfigItemAction. Each is one transaction whatever the number of companies or reviews: the authority, the item
 * facts (one set-based usage count), the state row and the change-log row. Measured on the 71-company / 1,000-employment
 * scale fixture as the group administrator, each action called as <ActionNavigateForm> calls it (the navigation mark
 * set, so it returns where to go). Every measurement is printed as one `FULL_CONFIG_ITEMS_BUDGET {json}` line. All names
 * are invented. */
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/admin/rewards/salary-structures'}),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false})}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{
  const t=(key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(values):''}`;
  return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});
 };
 return {getLocale:async()=>'en',getTimeZone:async()=>'Asia/Kuala_Lumpur',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace)};
});
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import {removeConfigItemAction,restoreConfigItemAction} from '../app/admin/rewards/config-items/actions';
import {ACTION_NAVIGATION_FIELD} from '../lib/action-navigation';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {keepCarriedRewardsAdmin} from './helpers/rewards-owner';

type Key='remove'|'restore';
/** Recorded budgets: budgets only go down; raising one needs an ADR note. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={remove:{transactions:1,statements:8},restore:{transactions:1,statements:8}};
let b:Base,fixture:ScaleFixture,libraryId='';
beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 // Board 6b85f06a (9010): the group administrator holds full set-up rights as the whole-group HR Admin (Rewards) the
 // carry-over keeps; the Security Center role alone gives no Rewards access.
 await keepCarriedRewardsAdmin(fixture.personas.group);
 const [row]=await owner.db.execute<{id:string}>(sql`insert into reward_library(tenant_id,kind,name,year,created_by) values(${b.tenantId}::uuid,'salary','Fictional budget structure',2026,${fixture.personas.group.userId!}::uuid) returning id::text`);
 libraryId=row.id;
},600_000);
afterAll(closeAll);

const form=(reason:string)=>{const data=new FormData();data.set('kind','library');data.set('itemId',libraryId);data.set('reason',reason);data.set('back','/admin/rewards/salary-structures?view=versions');data.set(ACTION_NAVIGATION_FIELD,'client');return data;};
async function measure<T>(key:Key,work:()=>Promise<T>){
 state.session={...fixture.personas.group};
 const observed=await observeStatements(work);
 const row={key,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('FULL_CONFIG_ITEMS_BUDGET '+JSON.stringify(row));
 expect(row.transactions,`${key} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return observed.result;
}

describe('Delete / archive / restore actions at group scale',()=>{
 it('removes and restores a set-up item in one bounded transaction each',async()=>{
  const removed=await measure('remove',()=>removeConfigItemAction(form('Fictional budget check removal')));
  expect(removed.navigate).toMatch(/^\/admin\/rewards\/salary-structures\?view=versions&toast=/);
  const restored=await measure('restore',()=>restoreConfigItemAction(form('Fictional budget check restore')));
  expect(restored.navigate).toContain('toast=');
  const log=await owner.db.execute<{action:string}>(sql`select action from reward_config_change where tenant_id=${b.tenantId}::uuid and item_id=${libraryId}::uuid order by at,id`);
  expect(log.map(r=>r.action)).toEqual(['deleted','restored']);
 },300_000);
});
