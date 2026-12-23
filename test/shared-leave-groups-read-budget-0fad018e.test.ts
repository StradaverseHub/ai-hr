/** Board 0fad018e — Leave Settings > Shared Leave Groups at group scale: the measured read budgets of the list, the Create
 * and Edit pages and the two server actions (ADR 0181; FUTURE-BUILD-CONTRACT "Database read cost";
 * docs/SCALE-AND-RELEASE-RULES.md), on the fictional 71-company group fixture (test/helpers/ai-centre-scale-fixture.ts)
 * with 3,000 employments.
 *
 * THE DATA: 45 shared groups of three leave types each, 60 more leave types in no group, and 6,000 leave applications of
 * this year, last year and next year spread over the employees and the member types.
 *
 * Checked, for the group administrator, an administrator granted all 71 companies one by one, and a one-company
 * administrator:
 *  - transactions and statements of each page and action stay within BUDGETS and do not grow with the persona's companies;
 *  - none of them reads a statement per group, leave type, company or employee (the counts are constant);
 *  - what is rendered is right: twenty groups of the 45, the checklist with every active type and the holder of each taken
 *    one, and the number of applications equal to an owner's count of the employees that administrator may see;
 *  - the one statement that reads leave, the count behind Edit and Delete, is explained and stays within COUNT_LIMIT. It
 *    reads leave_request by the caller's own visibility: the table has no index on the leave type, and this change adds none.
 * One `SHARED_GROUPS_BUDGET {json}` line is printed per measurement. BUDGETS and COUNT_LIMIT are first-measurement
 * ceilings; they only go down. All names are invented. */
import {createElement} from 'react';
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/leave-config/shared-groups'}),
 cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false}),
}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{
  const t=(key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(values):''}`;
  return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});
 };
 return {getLocale:async()=>'en',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace)};
});
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}),
 notFound:vi.fn(()=>{throw Object.assign(new Error('NEXT_NOT_FOUND'),{digest:'NEXT_HTTP_ERROR_FALLBACK;404'});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import SharedGroupsPage from '../app/admin/leave-config/shared-groups/page';
import NewSharedGroupPage from '../app/admin/leave-config/shared-groups/new/page';
import EditSharedGroupPage from '../app/admin/leave-config/shared-groups/[id]/edit/page';
import {deleteLeaveSharedGroupAction,saveLeaveSharedGroupAction} from '../app/admin/leave-config/shared-groups/actions';
import {todayInKualaLumpur} from '../lib/hr-date';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

type Key='listPage'|'newPage'|'editPage'|'create'|'edit'|'delete';
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 listPage:{transactions:2,statements:4},
 newPage:{transactions:1,statements:2},
 editPage:{transactions:1,statements:4},
 create:{transactions:1,statements:6},
 edit:{transactions:1,statements:9},
 delete:{transactions:1,statements:8},
};
/** Execution ms of the count on the CI runner, EXPLAIN ANALYZE overhead included. */
const COUNT_LIMIT_MS=250;
const YEAR=Number(todayInKualaLumpur().slice(0,4));
type Persona='group'|'multi'|'single';
const PERSONAS:readonly Persona[]=['group','multi','single'];

let b:Base,fixture:ScaleFixture,edited:string;
let groups:{id:string;name:string}[]=[];
let members:{id:string;name:string;group:string}[]=[],free:{id:string;name:string}[]=[];
const measured:Record<string,unknown>={};
const inChunks=async<T,>(rows:T[],write:(part:T[])=>Promise<unknown>)=>{for(let i=0;i<rows.length;i+=1000)await write(rows.slice(i,i+1000));};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:3000,events:200});
 const two=(i:number)=>String(i).padStart(2,'0');
 const addTypes=(names:string[])=>owner.db.insert(schema.leaveType)
  .values(names.map(name=>({tenantId:b.tenantId,code:`B${randomUUID().slice(0,8).toUpperCase()}`,name,paid:true,counting:'calendar_days' as const})))
  .returning({id:schema.leaveType.id,name:schema.leaveType.name});
 groups=await owner.db.insert(schema.leaveSharedGroup).values(Array.from({length:45},(_,i)=>({tenantId:b.tenantId,name:`Fictional pool ${two(i)}`,
  description:i%2?null:'Fictional purpose',totalLimitDays:'10',maxDaysPerApplication:i%3?'3':null}))).returning({id:schema.leaveSharedGroup.id,name:schema.leaveSharedGroup.name});
 const added=await addTypes(groups.flatMap(g=>['A','B','C'].map(side=>`${g.name} type ${side}`)));
 members=added.map(type=>({...type,group:groups.find(g=>type.name.startsWith(`${g.name} type`))!.id}));
 await owner.db.insert(schema.leaveSharedGroupMember).values(members.map(m=>({tenantId:b.tenantId,groupId:m.group,leaveTypeId:m.id})));
 free=await addTypes(Array.from({length:60},(_,i)=>`Fictional free ${two(i)}`));
 edited=groups.find(g=>g.name==='Fictional pool 03')!.id;
 const own=members.filter(m=>m.group===edited),staff=fixture.activeEmploymentIds;
 // Two applications an employee at most, on dates of their own, one in three of the edited group's types.
 await inChunks(Array.from({length:6000},(_,i)=>{
  const type=i%3===0?own[i%own.length]:members[i%members.length];
  const year=[YEAR,YEAR-1,YEAR+1][Math.floor(i/staff.length)%3];
  const startDate=`${year}-${two(i%12+1)}-${two(i%28+1)}`;
  return {tenantId:b.tenantId,employmentId:staff[i%staff.length],leaveTypeId:type.id,startDate,endDate:startDate,days:'1',
   status:(['approved','pending','rejected','cancelled'] as const)[i%4]};
 }),part=>owner.db.insert(schema.leaveRequest).values(part));
 await owner.client.unsafe('analyze public.leave_type, public.leave_shared_group, public.leave_shared_group_member, public.leave_request');
},600_000);
afterAll(async()=>{console.log('SHARED_GROUPS_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
const statements:Partial<Record<Key,number>>={};
/** The driver's own type lookup, once per new connection and never again: not a read of the page (as in
 * test/ai-centre-scale-equivalence.test.ts). Everything else a page or an action sends is counted. */
const isDriverTypeLookup=(text:string)=>/^select b\.oid, b\.typarray/i.test(text.trim());
async function measure<T>(key:Key,persona:Persona,work:()=>Promise<T>){
 state.session=personaCtx(persona);
 const observed=await observeStatements(work);
 const sent=observed.statements.filter(s=>!isDriverTypeLookup(s.sql));
 const row={key,persona,transactions:observed.transactions,statements:sent.length,driverTypeLookups:observed.statements.length-sent.length,ms:Math.round(observed.ms)};
 console.log('SHARED_GROUPS_BUDGET '+JSON.stringify(row));
 measured[`${key}|${persona}`]=row;
 expect(row.transactions,`${key} ${persona} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 statements[key]??=row.statements;
 expect(row.statements,`${key} ${persona}: does not grow with the persona's companies`).toBe(statements[key]);
 return observed;
}
/** The props of one client island in a rendered page. The snapshot writes a number as text (test/helpers/server-tree-snapshot.ts). */
function island(tree:unknown,type:string):Record<string,unknown>{
 const out:Record<string,unknown>[]=[];
 const walk=(node:unknown)=>{
  if(node===null||typeof node!=='object')return;
  if(Array.isArray(node)){node.forEach(walk);return;}
  const n=node as Record<string,unknown>;
  if(n.type===type&&n.props){out.push(n.props as Record<string,unknown>);return;}
  Object.values(n).forEach(walk);
 };
 walk(tree);expect(out,type).toHaveLength(1);return out[0];
}
/** Pending and approved applications of the group from 1 January, of the companies the persona administers, read as the owner. */
async function counted(groupId:string,persona:Persona):Promise<number>{
 const [row]=Array.from(await owner.db.execute<{n:number}>(sql`select count(*)::int as n from leave_request r join employment e on e.id=r.employment_id
  where r.tenant_id=${b.tenantId}::uuid and r.status in ('pending','approved') and r.start_date>=${`${YEAR}-01-01`}::date
  and r.leave_type_id in (select leave_type_id from leave_shared_group_member where group_id=${groupId}::uuid)
  and (${persona}::text<>'single' or e.company_id=${fixture.singleCompanyId}::uuid)`));
 return row.n;
}
const post=(ids:string[],values:Record<string,string>)=>{
 const fd=new FormData();
 for(const [key,value] of Object.entries({description:'',totalLimitDays:'10',maxDaysPerApplication:'',essPlacement:'hidden',...values}))fd.set(key,value);
 for(const id of ids)fd.append('leaveTypeIds',id);
 return fd;
};
const byId=(id:string)=>{const fd=new FormData();fd.set('id',id);return fd;};
async function redirectOf(work:()=>Promise<unknown>):Promise<string>{
 try{await work();}catch(e){const m=/^NEXT_REDIRECT (.*)$/.exec((e as Error).message);if(m)return m[1];throw e;}
 throw new Error('nothing was redirected');
}

describe('Shared Leave Groups at group scale (71 companies, 3,000 employments, 45 groups, 6,000 applications)',()=>{
 it('the list shows twenty of the groups in one read, the same for every persona',async()=>{
  const list=(query:Record<string,string>)=>serverTreeSnapshot(createElement(SharedGroupsPage,{searchParams:Promise.resolve(query)}));
  for(const persona of PERSONAS){
   const observed=await measure('listPage',persona,()=>list({saved:edited}));
   const props=island(observed.result,'LeaveSharedGroupConfig') as {page:{rows:{name:string;leaveTypes:unknown[]}[];total:string};savedName:string};
   expect(props.page.total).toBe('45');
   expect(props.page.rows.map(r=>r.name)).toEqual(groups.map(g=>g.name).sort().slice(0,20));
   expect(props.page.rows.every(r=>r.leaveTypes.length===3)).toBe(true);
   expect(props.savedName).toBe('Fictional pool 03');
  }
  const searched=await measure('listPage','group',()=>list({q:'pool 41 type b',sort:'allowance',dir:'desc',saved:edited}));
  expect((island(searched.result,'LeaveSharedGroupConfig') as {page:{rows:{name:string}[]}}).page.rows.map(r=>r.name)).toEqual(['Fictional pool 41']);
 },300_000);

 it('Create and Edit open with the whole checklist, and Edit with the number of applications, in a fixed number of statements',async()=>{
  type Form={groupId:string|null;leaveTypes:{id:string;heldBy:string|null}[];applications:string;initial:{leaveTypeIds:string[]}};
  const [{active}]=Array.from(await owner.db.execute<{active:number}>(sql`select count(*)::int as active from leave_type where tenant_id=${b.tenantId}::uuid and archived_at is null`));
  const totals:Partial<Record<Persona,number>>={};
  for(const persona of PERSONAS){
   const fresh=island((await measure('newPage',persona,()=>serverTreeSnapshot(createElement(NewSharedGroupPage)))).result,'SharedGroupForm') as Form;
   expect(fresh.groupId).toBeNull();
   expect(fresh.leaveTypes).toHaveLength(active);
   expect(fresh.leaveTypes.filter(t=>t.heldBy!==null)).toHaveLength(members.length);

   const observed=await measure('editPage',persona,()=>serverTreeSnapshot(createElement(EditSharedGroupPage,{params:Promise.resolve({id:edited})})));
   const form=island(observed.result,'SharedGroupForm') as Form;
   expect(form.groupId).toBe(edited);
   expect([...form.initial.leaveTypeIds].sort()).toEqual(members.filter(m=>m.group===edited).map(m=>m.id).sort());
   expect(form.leaveTypes.filter(t=>t.heldBy!==null)).toHaveLength(members.length-3);
   totals[persona]=await counted(edited,persona);
   expect(form.applications,`${persona}: the applications this administrator may see`).toBe(String(totals[persona]));
   const [count]=(await explainStatements(observed.statements)).filter(e=>/leave_request/.test(e.sql));
   expect(count,'the count is one of the page\'s statements').toBeTruthy();
   console.log('SHARED_GROUPS_BUDGET '+JSON.stringify({label:'count',persona,executionMs:count.executionMs,planningMs:count.planningMs,hotspots:count.hotspots.slice(0,6)}));
   expect(count.executionMs,`${persona}: the count was explained`).not.toBeNull();
   expect(count.executionMs!).toBeLessThanOrEqual(COUNT_LIMIT_MS);
  }
  expect(totals.group,'non-vacuous: applications count towards the group').toBeGreaterThan(100);
  expect(totals.multi).toBe(totals.group);
  expect(totals.single!,'a one-company administrator sees fewer').toBeLessThan(totals.group!);
 },300_000);

 it('each action stays within its budget and does what it says',async()=>{
  for(const [i,persona] of PERSONAS.entries()){
   const ids=free.slice(i*4,i*4+4).map(t=>t.id);
   const created=await measure('create',persona,()=>saveLeaveSharedGroupAction(post(ids.slice(0,3),{name:`Fictional new ${persona}`})));
   if(!created.result.ok)throw new Error('the group was not created');
   const {id}=created.result;
   const saved=await measure('edit',persona,()=>saveLeaveSharedGroupAction(post(ids.slice(1),{id,name:`Fictional renamed ${persona}`,totalLimitDays:'12'})));
   expect(saved.result).toEqual({ok:true,id});
   const stored=await owner.db.select({leaveTypeId:schema.leaveSharedGroupMember.leaveTypeId}).from(schema.leaveSharedGroupMember).where(eq(schema.leaveSharedGroupMember.groupId,id));
   expect(stored.map(m=>m.leaveTypeId).sort()).toEqual(ids.slice(1).sort());
   if(persona==='single'){
    // No leave they can see counts, but the group covers companies they do not administer: it is kept.
    state.session=personaCtx(persona);
    const refused=await observeStatements(()=>deleteLeaveSharedGroupAction(byId(id)));
    expect(refused.result).toEqual({ok:false,message:'admin.leave.sharedGroup.deleteOtherCompanies'});
    expect(refused.statements.filter(s=>!isDriverTypeLookup(s.sql)).length).toBeLessThanOrEqual(BUDGETS.delete.statements);
    continue;
   }
   const deleted=await measure('delete',persona,()=>deleteLeaveSharedGroupAction(byId(id)));
   expect(deleted.result).toEqual({ok:true,name:`Fictional renamed ${persona}`});
  }
  state.session=personaCtx('group');
  const expected=await counted(edited,'group');
  expect(await deleteLeaveSharedGroupAction(byId(edited))).toEqual({ok:false,message:`admin.leave.sharedGroup.deleteInUse${JSON.stringify({count:expected})}`});
 },300_000);

 it('an unknown group is a page that does not exist, and someone who is not an administrator is sent away from all of it',async()=>{
  state.session=personaCtx('group');
  for(const id of [randomUUID(),'not-an-id'])
   await expect(serverTreeSnapshot(createElement(EditSharedGroupPage,{params:Promise.resolve({id})}))).rejects.toThrow('NEXT_NOT_FOUND');
  state.session={tenantId:b.tenantId,userId:b.adminUserId,roles:['employee']} satisfies SessionContext;
  for(const page of [createElement(SharedGroupsPage,{searchParams:Promise.resolve({})}),createElement(NewSharedGroupPage),createElement(EditSharedGroupPage,{params:Promise.resolve({id:edited})})])
   expect(await redirectOf(()=>serverTreeSnapshot(page))).toBe('/');
  expect(await redirectOf(()=>saveLeaveSharedGroupAction(post(free.slice(20,22).map(t=>t.id),{name:'Fictional forged'})))).toBe('/');
  expect(await redirectOf(()=>deleteLeaveSharedGroupAction(byId(edited)))).toBe('/');
 },120_000);
});
