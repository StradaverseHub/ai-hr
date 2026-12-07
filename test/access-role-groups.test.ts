/** Board a9cfdca9 — Security Center › Role / User Groups (first slice) against the real restricted runtime.
 *
 * Proves, with the actual access owner (migration 8530) and the real pages:
 *  - delete refusal: a default role group ('builtIn') and a group with a direct or role-derived member ('assigned') are
 *    refused by the reducer and independently by raw SQL; an unassigned custom group is retired and audited;
 *  - hierarchy: Edit without View for the same scope is refused ('requiresView'); the pair saves;
 *  - grant ceiling: a configure-only delegate cannot grant a capability it does not hold ('ceiling');
 *  - metadata: the owner names each group's default role key (custom groups null) and nothing else;
 *  - pages: a user without access.configure is redirected; the listing's assigned-user and type columns equal values
 *    computed here from the owner rows (nonempty);
 *  - ADR 0181 read budgets (docs/architecture/FUTURE-BUILD-CONTRACT.md "Database read cost"): both pages on the fictional
 *    71-company / 1,000-employment group fixture, measured with observeStatements; the role page costs the same for a
 *    role held across the whole group as for an empty role. Every measurement prints one `RG_BUDGET {json}` line.
 * All names are invented. */
import {randomUUID} from 'node:crypto';
import {isValidElement,type ReactElement,type ReactNode} from 'react';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/security-center/roles'}),
 cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false}),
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

import {withTenant,type SessionContext} from '../db/client';
import {appUser,roleAssignment} from '../db/schema';
import RoleGroupsPage from '../app/admin/security-center/roles/page';
import RoleGroupPage from '../app/admin/security-center/roles/[groupId]/page';
import {RolesListing,type RoleListingRow} from '../app/admin/security-center/roles/roles-listing';
import {RoleEditor} from '../app/admin/security-center/roles/role-editor';
import {accessConfigurationStore} from '../core/access-configuration-store';
import {previewAccessConfiguration,saveAccessConfiguration} from '../core/access-configuration';
import {readAccessConfigurationEditor} from '../core/access-configuration-editor';
import type {AccessConfigurationCommand} from '../lib/access-configuration-command';
import {pgErrorChain,pgSqlState} from '../lib/db-error';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';

type Key='listing'|'role';
/** Recorded budgets: the largest (transactions, statements) measured. Budgets only go down; raising one needs an ADR note.
 * Measured on the CI runner (focused run 47895617592, RG_BUDGET lines): 1 transaction, 2 statements for both pages. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 listing:{transactions:1,statements:2},
 role:{transactions:1,statements:2},
};
let b:Base,fixture:ScaleFixture;
const measured:Record<string,{transactions:number;statements:number}>={};
const admin=()=>({...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]}) as SessionContext;
const current=(ctx:SessionContext=admin())=>withTenant(ctx,tx=>accessConfigurationStore.loadCurrent(tx,ctx));
async function change(command:AccessConfigurationCommand,ctx:SessionContext=admin()){
 const now=await current(ctx),edit={expectedRevision:now.snapshot.revision,command};
 const preview=await previewAccessConfiguration(ctx,edit,accessConfigurationStore);
 return saveAccessConfiguration(ctx,{...edit,previewFingerprint:preview.fingerprint},accessConfigurationStore);
}
async function login(role:'hr_admin'|'employee'){
 const [user]=await owner.db.insert(appUser).values({tenantId:b.tenantId,workosUserId:`fictional_${randomUUID()}`}).returning({id:appUser.id});
 await owner.db.insert(roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,role,companyId:null});
 return {userId:user.id,ctx:{...adminCtx(b),userId:user.id,roles:[role],grants:[{role,companyId:null}]} satisfies SessionContext};
}
/** Walks a server render's element tree for one client component's props. */
function propsOf<P>(node:ReactNode,type:unknown):P{
 const found:P[]=[];
 const walk=(value:ReactNode)=>{
  if(Array.isArray(value)){value.forEach(walk);return;}
  if(!isValidElement(value))return;
  const element=value as ReactElement<{children?:ReactNode}>;
  if(element.type===type)found.push(element.props as P);
  walk(element.props.children);
 };
 walk(node);expect(found).toHaveLength(1);return found[0];
}
async function measure<T>(key:Key,label:string,work:()=>Promise<T>){
 const observed=await observeStatements(work);
 const row={key,label,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('RG_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${label} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${label} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${label} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return{...observed,row};
}
async function refusal(run:()=>Promise<unknown>){let error:unknown;try{await run();}catch(caught){error=caught;}expect(error).toBeDefined();return error;}
const capabilities=['workforce.view','workforce.maintain'];

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 // Isolated algebra fixture only (as in access-configuration-storage.test.ts): publish view/maintain for the hierarchy cases.
 await owner.db.execute(sql`update access_capability set supported=true,bindings='[{"owner":"fictional-role-matrix-fixture","operation":"read"}]'::jsonb where id in ('workforce.view','workforce.maintain')`);
 await current();
},600_000);
afterAll(async()=>{
 console.log('RG_BUDGET_SUMMARY '+JSON.stringify(measured));
 await owner.db.execute(sql`update access_capability set supported=false,bindings='[]'::jsonb where id in ('workforce.view','workforce.maintain','profile.review')`);
 await closeAll();
});

describe('a9cfdca9 Role / User Groups owner rules',()=>{
 it('names default role keys in the minimized editor metadata and none for a custom group',async()=>{
  const custom=randomUUID();await change({kind:'createGroup',groupId:custom,name:'Fictional metadata role'});
  const editor=await readAccessConfigurationEditor(admin());
  expect(editor.groupRoles).toBeDefined();
  const keys=Object.values(editor.groupRoles!).filter((key):key is NonNullable<typeof key>=>key!==null).sort();
  expect(keys).toEqual(['employee','hr_admin','manager','payroll_partner','performance_comp_partner','system_administrator']);
  expect(editor.groupRoles![custom]).toBeNull();
 });
 it('refuses deleting a default role group and a group with a direct member, in the reducer and in raw SQL',async()=>{
  const now=await current();
  const memberless=now.snapshot.groups.filter(group=>!group.systemAdministrator&&!now.snapshot.memberships.some(row=>row.groupId===group.id));
  const editor=await readAccessConfigurationEditor(admin());
  const builtIn=memberless.find(group=>editor.groupRoles![group.id]!==null);
  expect(builtIn,'a default role group without members').toBeDefined();
  await expect(change({kind:'retireGroup',groupId:builtIn!.id})).rejects.toMatchObject({code:'builtIn'});
  const derived=now.snapshot.groups.find(group=>!group.systemAdministrator&&now.snapshot.memberships.some(row=>row.groupId===group.id&&row.derived));
  expect(derived,'a default role group with role-derived members: '+JSON.stringify(now.snapshot.groups.map(group=>[group.name,group.systemAdministrator,now.snapshot.memberships.filter(row=>row.groupId===group.id).map(row=>row.derived)]))).toBeDefined();
  await expect(change({kind:'retireGroup',groupId:derived!.id})).rejects.toMatchObject({code:'assigned'});
  const custom=randomUUID(),user=await login('employee');
  await change({kind:'createGroup',groupId:custom,name:'Fictional assigned role'});
  await change({kind:'setMembership',groupId:custom,userId:user.userId,companyId:b.companyId,enabled:true});
  await expect(change({kind:'retireGroup',groupId:custom})).rejects.toMatchObject({code:'assigned'});
  // The SQL owner refuses independently of the TypeScript reducer.
  const latest=await current(),error=await refusal(()=>withTenant(admin(),tx=>tx.execute(sql`select app.access_configuration_commit(${latest.snapshot.revision}::uuid,${latest.scopeFingerprint},${JSON.stringify({kind:'retireGroup',groupId:custom})}::jsonb,${randomUUID()}::uuid)`)));
  expect(pgSqlState(error)).toBe('23514');expect(pgErrorChain(error).map(link=>link.message)).toContain('access assigned');
  const builtInError=await refusal(()=>withTenant(admin(),tx=>tx.execute(sql`select app.access_configuration_commit(${latest.snapshot.revision}::uuid,${latest.scopeFingerprint},${JSON.stringify({kind:'retireGroup',groupId:builtIn!.id})}::jsonb,${randomUUID()}::uuid)`)));
  expect(pgErrorChain(builtInError).map(link=>link.message)).toContain('access built in');
  expect((await current()).snapshot.groups.find(group=>group.id===custom)?.retired).toBe(false);
  // Once its user is removed, the custom role is deleted (retired, history kept) with one bounded event.
  await change({kind:'setMembership',groupId:custom,userId:user.userId,companyId:b.companyId,enabled:false});
  await change({kind:'retireGroup',groupId:custom});
  expect((await current()).snapshot.groups.find(group=>group.id===custom)?.retired).toBe(true);
  const [event]=await owner.db.execute<{payload:Record<string,unknown>}>(sql`select payload from domain_event where tenant_id=${b.tenantId}::uuid and event_type='access-configuration.changed' and payload->>'kind'='retireGroup' order by sequence desc limit 1`);
  expect(event.payload).toMatchObject({kind:'retireGroup',groupId:custom,retired:true});
 });
 it('requires View for Edit at the same scope and keeps the grant ceiling for a configure-only delegate',async()=>{
  const role=randomUUID();await change({kind:'createGroup',groupId:role,name:'Fictional hierarchy role'});
  await expect(change({kind:'replaceGroupGrants',groupId:role,grants:[{capabilityId:'workforce.maintain',companyId:b.companyId}]})).rejects.toMatchObject({code:'requiresView'});
  await change({kind:'replaceGroupGrants',groupId:role,grants:capabilities.map(capabilityId=>({capabilityId,companyId:b.companyId}))});
  expect((await current()).snapshot.groups.find(group=>group.id===role)?.grants).toHaveLength(2);
  // A delegate who may configure access but holds no Workforce view cannot grant it.
  const delegate=await login('employee');
  await change({kind:'setOverride',userId:delegate.userId,capabilityId:'access.configure',companyId:null,effect:'allow'});
  const other=randomUUID();await change({kind:'createGroup',groupId:other,name:'Fictional delegate role'},delegate.ctx);
  await expect(change({kind:'replaceGroupGrants',groupId:other,grants:[{capabilityId:'workforce.view',companyId:b.companyId}]},delegate.ctx)).rejects.toMatchObject({code:'ceiling'});
 });
});

describe('a9cfdca9 pages at group scale',()=>{
 it('redirects a user without access configuration',async()=>{
  const employee=await login('employee');state.session=employee.ctx;
  await expect(RoleGroupsPage()).rejects.toMatchObject({digest:'NEXT_REDIRECT;replace;/'});
 });
 it('lists every role with its type and active assigned users within the listing budget',async()=>{
  state.session=admin();
  const {result,row}=await measure('listing','group fixture',()=>RoleGroupsPage());
  const rows=propsOf<{rows:RoleListingRow[]}>(result,RolesListing).rows;
  const now=await current(),active=new Set(now.snapshot.users.filter(user=>user.active).map(user=>user.id));
  expect(rows.length).toBe(now.snapshot.groups.length);expect(rows.length).toBeGreaterThanOrEqual(6);
  for(const group of now.snapshot.groups){
   const expected=new Set(now.snapshot.memberships.filter(item=>item.groupId===group.id&&active.has(item.userId)).map(item=>item.userId)).size;
   expect(rows.find(item=>item.id===group.id)).toMatchObject({assignedUsers:expected,retired:group.retired});
  }
  expect(rows.filter(item=>item.kind==='builtIn')).toHaveLength(5);expect(rows.filter(item=>item.kind==='protected')).toHaveLength(1);
  expect(rows.some(item=>item.assignedUsers>0)).toBe(true);
  expect(rows.filter(item=>item.kind!=='custom').every(item=>!item.deletable)).toBe(true);
  expect(row.statements).toBeGreaterThan(0);
 },300_000);
 it('opens a role held across the whole group in the statements of an empty role',async()=>{
  state.session=admin();
  const wide=randomUUID(),empty=randomUUID(),users=await Promise.all(Array.from({length:20},()=>login('employee')));
  await change({kind:'createGroup',groupId:wide,name:'Fictional group-wide role'});
  await change({kind:'createGroup',groupId:empty,name:'Fictional empty role'});
  for(const [index,user] of users.entries())await change({kind:'setMembership',groupId:wide,userId:user.userId,companyId:index%2?null:fixture.companyIds[index%fixture.companyIds.length],enabled:true});
  const big=await measure('role','20 members across companies',()=>RoleGroupPage({params:Promise.resolve({groupId:wide}),searchParams:Promise.resolve({mode:'edit'})}));
  const small=await measure('role','no members',()=>RoleGroupPage({params:Promise.resolve({groupId:empty})}));
  expect(big.row.statements).toBe(small.row.statements);
  const props=propsOf<{members:unknown[];mode:string;kind:string}>(big.result,RoleEditor);
  expect(props.members).toHaveLength(20);expect(props.mode).toBe('edit');expect(props.kind).toBe('custom');
  expect(propsOf<{members:unknown[];mode:string}>(small.result,RoleEditor)).toMatchObject({members:[],mode:'view'});
  await expect(RoleGroupPage({params:Promise.resolve({groupId:'not-a-role'})})).rejects.toMatchObject({digest:'NEXT_HTTP_ERROR_FALLBACK;404'});
  await expect(RoleGroupPage({params:Promise.resolve({groupId:randomUUID()})})).rejects.toMatchObject({digest:'NEXT_HTTP_ERROR_FALLBACK;404'});
 },300_000);
});
