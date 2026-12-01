/**
 * 8030 (owner "Yes, build it", 2 December 2026): company_organisation_mapping (tenant_id, company_id).
 *
 * app.company_org_parent_for_tenant(tenant, company) finds a company's latest published, effective organisation mapping
 * by tenant and company; before 8030 the table's only key was (run_id, company_id), so every lookup read the whole
 * table, every tenant's rows. The legacy administration functions call it per row (through
 * app.company_org_descendant_for_tenant) and 7760's per-statement map once per company of the reader's tenant.
 *
 * Fixture (fictional, this file's own worker database): two tenants of 40 companies in a three-level tree, each with
 * whole-group restructures at different effective days, a narrow run moving each company, prepared and stale runs, a run
 * effective in the future, and two published the same day (the published_at tie-break), so every company has several
 * candidate rows; and a third tenant with 150 group restructures, so the mapping table spans many pages, as an
 * installation's accumulated history does.
 *
 * Proves, without wall-clock: the index is installed, valid and built inline (the table is under the 2103 bound); the
 * installed function body's lookup uses it and never scans the table; and, in one rolled-back transaction that drops it
 * to show the before, the same parent for every company of both tenants and the same 7760 map for a company-scoped
 * Payroll partner, with fewer buffers after (EXPLAIN (ANALYZE, BUFFERS), printed as COMPANY_ORG_MAPPING_INDEX).
 */
import {randomUUID} from 'node:crypto';
import type postgres from 'postgres';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {todayInKualaLumpur} from '../lib/hr-date';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

const INDEX='company_organisation_mapping_tenant_company_idx';
const day=(offset:number)=>new Date(Date.parse(todayInKualaLumpur()+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
type Group={base:Base;root:string;level1:string[];all:string[]};
let tenants:Group[]=[];

async function group(base:Base,label:string):Promise<Group>{
 const add=async(names:string[],parents:(string|null)[])=>(await owner.client<{id:string}[]>`insert into company(tenant_id,legal_name,parent_company_id)
  select ${base.tenantId}::uuid,n,p from unnest(${names}::text[],${parents}::uuid[]) with ordinality x(n,p,k) order by k returning id::text`).map(r=>r.id);
 const root=base.companyId;
 const level1=await add(Array.from({length:6},(_,i)=>`Fictional ${label} ${i+1} Sdn Bhd`),Array(6).fill(root));
 const level2=await add(Array.from({length:33},(_,i)=>`Fictional ${label} unit ${i+1} Sdn Bhd`),Array.from({length:33},(_,i)=>level1[i%6]));
 return{base,root,level1,all:[root,...level1,...level2]};
}

/** Organisation runs and their mappings, inserted directly by the owner with past and future effective days. 'detailed':
 * a few candidate rows per company (group restructures, one narrow move per company, unpublished and future runs, a
 * same-day tie); 'bulk': 150 group restructures, the other tenants' history a full-table scan must also read. */
async function mappings(g:Group,shape:'detailed'|'bulk'){
 await owner.client.begin(async tx=>{
  await tx`alter table company_organisation_run disable trigger user`;
  await tx`alter table company_organisation_mapping disable trigger user`;
  const run=async(effective:string,state:string,publishedAt:string|null,companies:string[],parentOf:(c:string,i:number)=>string|null)=>{
   const[r]=await tx<{id:string}[]>`insert into company_organisation_run(tenant_id,kind,effective_on,state,company_ids,authority_company_ids,mapping,source_epoch,digest,requested_by,published_at)
    values(${g.base.tenantId}::uuid,'restructure',${effective}::date,${state},${companies}::uuid[],${companies}::uuid[],'{}'::jsonb,0,${'fictional-'+randomUUID()},${g.base.adminUserId}::uuid,${publishedAt}::timestamptz)
    returning id::text`;
   await tx`insert into company_organisation_mapping(run_id,tenant_id,company_id,parent_company_id)
    select ${r.id}::uuid,${g.base.tenantId}::uuid,c,p from unnest(${companies}::uuid[],${companies.map(parentOf)}::uuid[]) x(c,p)`;
  };
  const movable=g.all.slice(1);
  // A level-one parent other than the company itself (the root keeps no parent).
  const parent=(shift:number)=>(c:string,i:number)=>{const p=g.level1[(i+shift)%g.level1.length];return p===c?g.root:p;};
  if(shape==='bulk'){
   for(let k=0;k<150;k++)await run(day(-900+k*5),'published',`${day(-900+k*5)}T02:00:00Z`,movable,parent(k));
  }else{
   for(let k=0;k<3;k++)await run(day(-360+k*100),'published',`${day(-360+k*100)}T02:00:00Z`,movable,parent(k));
   for(const [k,c] of movable.entries()){const p=g.level1[(k+1)%g.level1.length];await run(day(-200+k*3),'published',`${day(-200+k*3)}T03:00:00Z`,[c],()=>p===c?g.root:p);}
   for(const [k,state] of (['prepared','stale'] as const).entries())await run(day(-5+k),state,null,movable,parent(k+3));
   await run(day(15),'published',`${day(-1)}T04:00:00Z`,movable,parent(5));
   // Two published the same effective day: the later published_at wins.
   await run(day(-2),'published',`${day(-2)}T05:00:00Z`,g.level1,()=>g.root);
   await run(day(-2),'published',`${day(-2)}T06:00:00Z`,g.level1.slice(0,3),()=>null);
  }
  await tx`alter table company_organisation_mapping enable trigger user`;
  await tx`alter table company_organisation_run enable trigger user`;
 });
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();
 const first=await seedBase(),second=await seedBase(),third=await seedBase();
 tenants=[await group(first,'A'),await group(second,'B')];
 for(const g of tenants)await mappings(g,'detailed');
 await mappings(await group(third,'C'),'bulk');
 await owner.client.unsafe('vacuum analyze public.company,public.company_organisation_run,public.company_organisation_mapping');
},600_000);
afterAll(async()=>{await closeAll();});

type Node={'Node Type':string;'Relation Name'?:string;'Index Name'?:string;'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number;Plans?:Node[]};
const nodes=(n:Node):Node[]=>[n,...(n.Plans??[]).flatMap(nodes)];
const blocks=(n:Node)=>(n['Shared Hit Blocks']??0)+(n['Shared Read Blocks']??0);
type Tx=postgres.TransactionSql;
const ROLLBACK=Symbol('rollback');

/** The installed function's own lookup, with its parameters as $1 (tenant) and $2 (company). */
async function lookupText():Promise<string>{
 const[{body}]=await owner.client<{body:string}[]>`select prosrc as body from pg_proc where oid='app.company_org_parent_for_tenant(uuid,uuid)'::regprocedure`;
 const text=body.trim().replace(/;$/,'').replace(/\bp_tenant\b/g,'$1').replace(/\bp_company\b/g,'$2');
 expect(text,'the lookup reads company_organisation_mapping by tenant and company').toMatch(/m\.tenant_id=c\.tenant_id AND m\.company_id=c\.id/);
 return text;
}
async function explain(tx:Tx,statement:string,params:unknown[],analyze:boolean):Promise<Node>{
 const rows=await tx.unsafe(`explain (${analyze?'analyze, buffers, ':''}format json) ${statement}`,params as never[]);
 return((rows[0] as Record<string,unknown>)['QUERY PLAN'] as [{Plan:Node}])[0].Plan;
}
const WALK='select c.id::text as company,app.company_org_parent_for_tenant(c.tenant_id,c.id)::text as parent from company c where c.tenant_id=$1 order by c.id';
/** How a plan reads company_organisation_mapping: its scans of the table (a Bitmap Heap Scan names no index; its Bitmap
 * Index Scan child does) and every index of the table it uses. */
const mapping=(n:Node)=>{
 const all=nodes(n);
 return{scans:all.filter(x=>x['Relation Name']==='company_organisation_mapping').map(x=>x['Node Type']),
  indexes:all.filter(x=>(x['Index Name']??'').startsWith('company_organisation_mapping')).map(x=>`${x['Node Type']} ${x['Index Name']}`)};
};
const usesIndex=(m:ReturnType<typeof mapping>)=>m.indexes.some(i=>i.endsWith(' '+INDEX));

/** What the walk, one lookup and the 7760 map answer and read, in this transaction. */
async function measure(tx:Tx,lookup:string,g:Group,partner:string){
 const walk=await tx.unsafe(WALK,[g.base.tenantId]) as unknown as {company:string;parent:string|null}[];
 const walkPlan=await explain(tx,WALK,[g.base.tenantId],true);
 const company=g.all[7];
 const lookupPlan=await explain(tx,lookup,[g.base.tenantId,company],true);
 await tx`select set_config('app.tenant_id',${g.base.tenantId},true),set_config('app.grants',${JSON.stringify([{role:'payroll_partner',companyId:partner}])},true)`;
 const[{map}]=await tx<{map:unknown}[]>`select app.employment_admin_maps(true) as map`;
 const mapPlan=await explain(tx,'select app.employment_admin_maps(true)',[],true);
 return{walk,map,buffers:{walk:blocks(walkPlan),lookup:blocks(lookupPlan),map:blocks(mapPlan)},lookupMapping:mapping(lookupPlan)};
}

describe('company_organisation_mapping (tenant_id, company_id) (8030)',()=>{
 it('installs the index valid, inline (the table is under the 2103 bound), on (tenant_id, company_id)',async()=>{
  const[idx]=await owner.client<{valid:boolean;def:string}[]>`select i.indisvalid as valid,pg_get_indexdef(i.indexrelid) as def from pg_index i where i.indexrelid=to_regclass(${'public.'+INDEX})`;
  expect(idx).toEqual({valid:true,def:`CREATE INDEX ${INDEX} ON public.company_organisation_mapping USING btree (tenant_id, company_id)`});
  expect(await owner.client`select index_name from online_migration.deferred_index where index_name=${INDEX}`).toEqual([]);
  const[{rows,pages}]=await owner.client<{rows:number;pages:number}[]>`select count(*)::int as rows,(pg_relation_size('public.company_organisation_mapping')/8192)::int as pages from company_organisation_mapping`;
  // Non-vacuous: the table spans many pages, so a scan of it is not one page per lookup.
  expect(rows).toBeGreaterThan(5000);expect(pages).toBeGreaterThan(50);
 });

 it('the installed lookup reads the mapping by the index for every company kind, and never scans the table',async()=>{
  const lookup=await lookupText();
  const seen:Record<string,unknown>={};
  await owner.client.begin(async tx=>{
   for(const g of tenants)for(const company of [g.root,g.level1[0],g.level1[5],g.all[7],g.all.at(-1)!]){
    const used=mapping(await explain(tx,lookup,[g.base.tenantId,company],false));
    seen[`${g.level1[0].slice(0,4)}:${company.slice(0,4)}`]=used;
    expect(used.scans.length,'the plan reads company_organisation_mapping').toBeGreaterThan(0);
    expect(used.scans.filter(t=>t==='Seq Scan'),'no scan of the whole table').toEqual([]);
    expect(used.indexes.length,'the table is read by an index').toBeGreaterThan(0);
    expect(used.indexes.filter(i=>!i.endsWith(' '+INDEX)),'every index read of the table is the new index').toEqual([]);
   }
   throw ROLLBACK;
  }).catch(error=>{if(error!==ROLLBACK)throw error;});
  console.info('COMPANY_ORG_MAPPING_INDEX_PLANS',JSON.stringify(seen));
 });

 it('answers the same parents and the same 7760 map with fewer buffers (before: the index dropped, rolled back)',async()=>{
  const lookup=await lookupText();
  const report:Record<string,unknown>={};
  for(const g of tenants){
   const partner=g.level1[1];
   let after:Awaited<ReturnType<typeof measure>>|undefined,before:typeof after;
   await owner.client.begin(async tx=>{
    await measure(tx,lookup,g,partner);after=await measure(tx,lookup,g,partner);
    await tx.unsafe(`drop index public.${INDEX}`);
    await measure(tx,lookup,g,partner);before=await measure(tx,lookup,g,partner);
    throw ROLLBACK;
   }).catch(error=>{if(error!==ROLLBACK)throw error;});
   report[g.level1[0].slice(0,8)]={before:{buffers:before!.buffers,lookup:before!.lookupMapping},after:{buffers:after!.buffers,lookup:after!.lookupMapping}};
   console.info('COMPANY_ORG_MAPPING_INDEX',JSON.stringify(report));
   expect(after!.walk).toEqual(before!.walk);
   expect(after!.map).toEqual(before!.map);
   // Non-vacuous: every company answered, the published mappings moved some parents away from the company table's,
   // and the partner's map names companies.
   expect(after!.walk).toHaveLength(40);
   const[{moved}]=await owner.client<{moved:number}[]>`select count(*)::int as moved from company c where c.tenant_id=${g.base.tenantId}::uuid
    and app.company_org_parent_for_tenant(c.tenant_id,c.id) is distinct from c.parent_company_id`;
   expect(moved).toBeGreaterThan(0);
   expect(Object.keys((after!.map as {p:{ids:Record<string,boolean>}}).p.ids).length).toBeGreaterThan(1);
   expect([usesIndex(before!.lookupMapping),usesIndex(after!.lookupMapping)]).toEqual([false,true]);
   expect(after!.buffers.walk,'the walk reads fewer buffers').toBeLessThan(before!.buffers.walk);
   expect(after!.buffers.map,'the map reads fewer buffers').toBeLessThan(before!.buffers.map);
   expect(after!.buffers.lookup,'one lookup reads fewer buffers').toBeLessThan(before!.buffers.lookup);
  }
 },300_000);
});
