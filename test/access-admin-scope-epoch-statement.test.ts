/**
 * Migration 10010, header 3: the organisation source epoch moves once per writing statement instead of once per row
 * (docs/adr/2026-12-14-access-primitive-sweep.md, amendment of 17 December 2026).
 *
 * - Parity: for every table whose writes bumped the epoch through a row trigger, every INSERT, UPDATE and DELETE shape
 *   moves exactly the tenants the row trigger moved, and the shapes that moved none still move none. Each shape runs
 *   twice in rolled-back transactions, once under the previous row trigger (reinstalled from 2126's and 9660's text)
 *   and once under the installed statement triggers, and the tenants moved are compared.
 * - Order: two statements bumping overlapping tenants, their rows in opposite orders, never deadlock.
 * - Churn: a 5,000-row statement updates the epoch row once per tenant it touched, and the served path's per-call
 *   reads of the epoch and serving rows stay within a fixed buffer bound afterwards. The previous row trigger, put back
 *   for the same statement, fails both (negative control).
 * The run staleness this must keep (a run prepared between two writes of one transaction reads stale) is pinned in
 * test/group-structure-restore-bdaae643-db.test.ts.
 */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import postgres from 'postgres';
import {owner} from './harness';
import {b,other,buildFixture,teardownFixture} from './access-effective-company-fixture';
type Tx=postgres.TransactionSql;
class RollBack extends Error{}
async function rolledBack<T>(work:(tx:Tx)=>Promise<T>):Promise<T>{
 let out:T|undefined;
 await owner.client.begin(async tx=>{out=await work(tx);throw new RollBack();}).catch((e:unknown)=>{if(!(e instanceof RollBack))throw e;});
 return out as T;
}
const STEP='admin_scope_memo';

/** A function's text from a migration, renamed: the previous row-trigger functions, for the comparisons. */
function previousFunction(file:string,name:string,as:string){
 const text=readFileSync(file,'utf8');
 const at=text.indexOf(`CREATE FUNCTION app.${name}()`);
 expect(at,`${name} in ${file}`).toBeGreaterThan(-1);
 const end=text.indexOf('$$;',text.indexOf('AS $$',at)+5);
 return text.slice(at,end+3).replace(`CREATE FUNCTION app.${name}()`,`CREATE FUNCTION app.${as}()`);
}
const PREVIOUS={
 source:previousFunction('db/migrations/2126_company_organisation_tagging.sql','company_org_source_changed','zz_previous_source_changed'),
 identity:previousFunction('db/migrations/2126_company_organisation_tagging.sql','company_org_identity_changed','zz_previous_identity_changed'),
 mapping:previousFunction('db/migrations/9660_access_admin_scope_fast_path.sql','admin_scope_mapping_epoch','zz_previous_mapping_epoch'),
};
type Kind=keyof typeof PREVIOUS;
const TABLES:{t:string;stem:string;kind:Kind}[]=[
 ...['app_user','assignment','business_unit','company','employment','employment_organisation_classification','label_company_assignment','person','role_assignment']
  .map(t=>({t,stem:'company_org',kind:'source' as Kind})),
 {t:'app_external_identity',stem:'company_org_identity',kind:'identity'},
 {t:'company_organisation_mapping',stem:'admin_scope_mapping',kind:'mapping'},
];
const EVENTS=['insert','update','delete'] as const;

let users:Record<string,string>={};
let preparedRun='';
beforeAll(async()=>{
 await buildFixture();
 for(const tenant of [b.tenantId,other.tenantId]){
  const[u]=await owner.client<{id:string}[]>`select id::text as id from app_user where tenant_id=${tenant}::uuid order by id limit 1`;
  users[tenant]=u.id;
 }
},600_000);
afterAll(async()=>{await teardownFixture();});

/** Every tenant's revision. */
async function revisions(tx:Tx){
 return Object.fromEntries((await tx<{t:string;r:string}[]>`select tenant_id::text as t,revision::text as r from company_organisation_source_epoch`).map(x=>[x.t,Number(x.r)])) as Record<string,number>;
}
function moved(before:Record<string,number>,after:Record<string,number>){
 return Object.fromEntries(Object.keys(after).map(t=>[t,after[t]-(before[t]??0)]).filter(([,n])=>n!==0)) as Record<string,number>;
}
/** Rows to write, for the two fixture tenants: synthetic where the fixture has none (foreign keys are not checked:
 * the comparisons run with session_replication_role=replica, only the bump triggers enabled ALWAYS). */
function synthetic(t:string,tenant:string):Record<string,unknown>[]{
 const id=randomUUID(),n=randomUUID().slice(0,8);
 switch(t){
  case 'business_unit':return[{id,tenant_id:tenant,company_id:randomUUID(),code:`ZZ${n}`,name:'Fictional Unit'}];
  case 'label_company_assignment':return[{id,tenant_id:tenant,label_kind:'business_unit',label_id:randomUUID(),company_id:randomUUID()}];
  case 'employment_organisation_classification':return[{id,tenant_id:tenant,employment_id:randomUUID(),company_id:randomUUID(),effective_on:'2026-01-01',
   mapping_version_id:randomUUID(),tags:{},trigger:'fixture',idempotency_key:`zz-${n}`,actor_kind:'system'}];
  case 'assignment':return[{id,tenant_id:tenant,employment_id:randomUUID(),department_id:randomUUID(),employment_type:'full_time',valid_from:'2026-01-01'}];
  case 'app_external_identity':return[{issuer:'https://fixture.example.test',subject:`zz-${n}`,app_user_id:users[tenant]}];
  // A run that is gone: its mapping rows move the epoch, as a published run's do.
  case 'company_organisation_mapping':return[{run_id:randomUUID(),tenant_id:tenant,company_id:randomUUID()}];
  default:return[];
 }
}
/** The comparisons' row sets: per table, rows of both tenants; and, where the previous trigger moved nothing for a
 * row, a set of only such rows (an identity whose user does not exist, mapping rows of a run being prepared). */
async function rowSets(tx:Tx,t:string){
 const pk=(await tx<{a:string}[]>`select a.attname as a from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=any(i.indkey) where i.indrelid=${'public.'+t}::regclass and i.indisprimary order by array_position(i.indkey::int2[],a.attnum)`).map(x=>x.a);
 const cols=(await tx<{a:string}[]>`select attname as a from pg_attribute where attrelid=${'public.'+t}::regclass and attnum>0 and not attisdropped and attgenerated='' order by attnum`).map(x=>x.a);
 const sets:Record<string,Record<string,unknown>[]>={};
 const both:Record<string,unknown>[]=[];
 const found:Record<string,Record<string,unknown>[]>={};
 for(const tenant of [b.tenantId,other.tenantId]){
  const existing=t==='app_external_identity'
   ?await tx<{j:Record<string,unknown>}[]>`select to_jsonb(x) as j from app_external_identity x join app_user u on u.id=x.app_user_id where u.tenant_id=${tenant}::uuid limit 2`
   :await tx.unsafe<{j:Record<string,unknown>}[]>(`select to_jsonb(x) as j from public.${t} x where x.tenant_id=$1::uuid limit 2`,[tenant]);
  found[tenant]=existing.map(r=>r.j);
 }
 // A tenant with no row of the table gets a copy of another tenant's row (new key, its tenant, unique text made
 // unique), or a synthetic row where the fixture has none at all.
 const any=Object.values(found).flat()[0];
 for(const tenant of [b.tenantId,other.tenantId]){
  const n=randomUUID().slice(0,8);
  both.push(...(found[tenant].length?found[tenant]:any&&'tenant_id' in any&&'id' in any?[{...any,id:randomUUID(),tenant_id:tenant,
   ...('primary_email' in any?{primary_email:`zz-${n}@example.test`}:{}),...('employee_code' in any?{employee_code:`ZZ${n}`}:{}),
   ...('workos_user_id' in any?{workos_user_id:`fixture_zz_${n}`}:{})}]:synthetic(t,tenant)));
 }
 sets['rows of both tenants']=both;
 if(t==='app_external_identity')sets['identity of no user']=[{issuer:'https://fixture.example.test',subject:`zz-${randomUUID().slice(0,8)}`,app_user_id:randomUUID()}];
 if(t==='company_organisation_mapping')sets['mapping rows of a run being prepared']=[{run_id:preparedRun,tenant_id:other.tenantId,company_id:randomUUID()}];
 return{pk,cols,sets};
}
/** Runs every shape over every row set under one bump implementation; returns the tenants each shape moved. */
async function shapes(t:string,implementation:'previous'|'statement'){
 const table=TABLES.find(x=>x.t===t)!;
 return rolledBack(async tx=>{
  if(implementation==='previous'){
   await tx.unsafe(PREVIOUS[table.kind]);
   const fn=PREVIOUS[table.kind].match(/app\.(zz_previous_[a-z_]+)\(\)/)![1];
   await tx.unsafe(`CREATE TRIGGER zz_previous_epoch AFTER INSERT OR UPDATE OR DELETE ON public.${t} FOR EACH ROW EXECUTE FUNCTION app.${fn}()`);
   await tx.unsafe(`ALTER TABLE public.${t} ENABLE ALWAYS TRIGGER zz_previous_epoch`);
   for(const e of EVENTS)await tx.unsafe(`ALTER TABLE public.${t} DISABLE TRIGGER aa_${table.stem}_epoch_${e}`);
  }else for(const e of EVENTS)await tx.unsafe(`ALTER TABLE public.${t} ENABLE ALWAYS TRIGGER aa_${table.stem}_epoch_${e}`);
  await tx`set local session_replication_role=replica`;
  if(t==='company_organisation_mapping'){
   await tx`insert into company_organisation_run(id,tenant_id,kind,effective_on,company_ids,authority_company_ids,mapping,source_epoch,digest,requested_by,state)
    values(${preparedRun}::uuid,${other.tenantId}::uuid,'mapping','2090-01-01','{}','{}','{}'::jsonb,0,'fixture',${users[other.tenantId]}::uuid,'prepared')`;
  }
  const{pk,cols,sets}=await rowSets(tx,t);
  const list=cols.map(c=>`"${c}"`).join(','),keys=pk.map(c=>`"${c}"`).join(',');
  const out:Record<string,Record<string,number>>={};
  const run=async(label:string,statement:string)=>{const a=await revisions(tx);await tx.unsafe(statement);out[label]=moved(a,await revisions(tx));};
  for(const[setName,rows]of Object.entries(sets)){
   await tx.unsafe(`create temp table zz_rows on commit drop as select * from jsonb_populate_recordset(null::public.${t},$1::jsonb)`,[JSON.stringify(rows)]);
   const carried=cols.filter(c=>rows.some(r=>c in r)).map(c=>`"${c}"`).join(',');
   // The rows that exist already are taken out first (the insert puts them back); the synthetic ones are inserted.
   await tx.unsafe(`delete from public.${t} where (${keys}) in (select ${keys} from zz_rows)`);
   await run(`${setName}: insert`,`insert into public.${t}(${carried}) select ${carried} from zz_rows`);
   await run(`${setName}: update`,`update public.${t} x set "${cols.includes('tenant_id')?'tenant_id':'app_user_id'}"=x."${cols.includes('tenant_id')?'tenant_id':'app_user_id'}" where (${keys}) in (select ${keys} from zz_rows)`);
   await run(`${setName}: delete`,`delete from public.${t} where (${keys}) in (select ${keys} from zz_rows)`);
   await tx.unsafe('drop table zz_rows');
  }
  await run('no row: insert',`insert into public.${t}(${list}) select ${list} from public.${t} where false`);
  await run('no row: update',`update public.${t} set ${cols[0]}=${cols[0]} where false`);
  await run('no row: delete',`delete from public.${t} where false`);
  return out;
 });
}

describe('organisation source epoch once per writing statement (10010)',()=>{
 it('installs one statement trigger per event on each table, first among its AFTER STATEMENT triggers, and no row trigger',async()=>{
  const rows=await owner.client<{t:string;name:string;fn:string;type:number;old:string|null;new:string|null}[]>`
   select c.relname as t,g.tgname as name,g.tgfoid::regprocedure::text as fn,g.tgtype::int as type,g.tgoldtable as old,g.tgnewtable as new
   from pg_trigger g join pg_class c on c.oid=g.tgrelid where not g.tgisinternal and g.tgfoid in ('app.company_org_source_rows_changed()'::regprocedure,
    'app.company_org_identity_rows_changed()'::regprocedure,'app.admin_scope_mapping_rows_epoch()'::regprocedure) order by 1,2`;
  const fnOf:Record<Kind,string>={source:'app.company_org_source_rows_changed()',identity:'app.company_org_identity_rows_changed()',mapping:'app.admin_scope_mapping_rows_epoch()'};
  const bit={insert:4,update:16,delete:8} as const;
  expect(rows).toEqual(TABLES.flatMap(x=>[...EVENTS].sort().map(e=>({t:x.t,name:`aa_${x.stem}_epoch_${e}`,fn:fnOf[x.kind],type:bit[e],
   old:e==='insert'?null:'old_rows',new:e==='delete'?null:'new_rows'}))).sort((p,q)=>p.t.localeCompare(q.t)||p.name.localeCompare(q.name)));
  // Definers with a pinned search_path, owned as the tables are, callable by neither the application nor PUBLIC (a
  // trigger function runs as its owner whoever writes; transition tables are visible only inside it).
  const attrs=await owner.client<{fn:string;secdef:boolean;config:string[];app:boolean;pub:boolean}[]>`select p.oid::regprocedure::text as fn,p.prosecdef as secdef,p.proconfig as config,
   has_function_privilege('ai_hr_app',p.oid,'execute') as app,exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') as pub
   from pg_proc p where p.oid in ('app.company_org_source_rows_changed()'::regprocedure,'app.company_org_identity_rows_changed()'::regprocedure,'app.admin_scope_mapping_rows_epoch()'::regprocedure) order by 1`;
  expect(attrs).toEqual(['app.admin_scope_mapping_rows_epoch()','app.company_org_identity_rows_changed()','app.company_org_source_rows_changed()']
   .map(fn=>({fn,secdef:true,config:['search_path=pg_catalog, public, pg_temp'],app:false,pub:false})));
  // The previous functions are gone, and nothing else bumps the epoch per row on these tables.
  for(const fn of ['app.company_org_source_changed()','app.company_org_identity_changed()','app.admin_scope_mapping_epoch()']){
   const[{gone}]=await owner.client<{gone:boolean}[]>`select to_regprocedure(${fn}) is null as gone`;
   expect(gone,fn).toBe(true);
  }
  const perRow=await owner.client<{t:string;name:string}[]>`select c.relname as t,g.tgname as name from pg_trigger g join pg_class c on c.oid=g.tgrelid join pg_proc p on p.oid=g.tgfoid
   where not g.tgisinternal and (g.tgtype & 1)=1 and p.prosrc like '%company_organisation_source_epoch%' and c.relname=any(${TABLES.map(x=>x.t)}) order by 1,2`;
  // Only the company's tenant move stays a row trigger (one company row moves at a time).
  expect(perRow).toEqual([{t:'company',name:'admin_scope_company_tenant_moved'}]);
  // Each bump fires first among its table's AFTER STATEMENT triggers of the same event (name order).
  const[{before}]=await owner.client<{before:number}[]>`select count(*)::int as before from pg_trigger a join pg_trigger o on o.tgrelid=a.tgrelid and not o.tgisinternal
   and (o.tgtype & 1)=0 and (o.tgtype & 2)=0 and (o.tgtype & 64)=0 and (o.tgtype & a.tgtype & 28)<>0 and o.tgname<a.tgname and o.tgname not like 'aa\\_%'
   where a.tgname like 'aa\\_%\\_epoch\\_%'`;
  expect(before).toBe(0);
  // Tenants are bumped in order (two statements over overlapping tenants lock their epoch rows in the same order).
  for(const fn of Object.values(fnOf)){
   const[{src}]=await owner.client<{src:string}[]>`select prosrc as src from pg_proc where oid=${fn}::regprocedure`;
   const inserts=src.split('INSERT INTO public.company_organisation_source_epoch').slice(1);
   expect(inserts.length,fn).toBeGreaterThan(0);
   for(const insert of inserts)expect(insert.split('ON CONFLICT')[0],fn).toMatch(/ORDER BY 1\s*$/);
  }
 });

 for(const{t}of TABLES)it(`moves the tenants the row trigger moved, for every shape: ${t}`,async()=>{
  preparedRun=randomUUID();
  const previous=await shapes(t,'previous');
  const statement=await shapes(t,'statement');
  console.log(`[epoch-statement] ${t} ${JSON.stringify({previous,statement})}`);
  expect(Object.keys(statement).sort()).toEqual(Object.keys(previous).sort());
  for(const[shape,was]of Object.entries(previous)){
   const now=statement[shape];
   // The same tenants move (never fewer; none where none moved before), each once per statement.
   expect(Object.keys(now).sort(),`${t} · ${shape}`).toEqual(Object.keys(was).sort());
   for(const n of Object.values(now))expect(n,`${t} · ${shape}`).toBe(1);
  }
  // Not vacuous: the rows of both tenants moved both, and the no-op shapes moved nothing.
  for(const e of EVENTS){
   expect(Object.keys(previous[`rows of both tenants: ${e}`]).sort(),`${t} · ${e}`).toEqual([b.tenantId,other.tenantId].sort());
   expect(previous[`no row: ${e}`],`${t} · no row ${e}`).toEqual({});
  }
  if(t==='app_external_identity')for(const e of EVENTS)expect(previous[`identity of no user: ${e}`]).toEqual({});
  if(t==='company_organisation_mapping')for(const e of EVENTS)expect(previous[`mapping rows of a run being prepared: ${e}`]).toEqual({});
 },300_000);

 it('never deadlocks two statements that bump overlapping tenants, their rows in opposite orders; the row trigger does',async()=>{
  // Two connections each insert one classification row into each of the two fixture tenants in one statement, in
  // opposite tenant orders, the second starting 100 ms after the first. The table carries no trigger but the bump, so
  // only the epoch rows can make them wait (foreign keys are off: session_replication_role=replica, the triggers
  // below enabled ALWAYS). A test-only row trigger sleeps 300 ms after each row: under the previous per-row bump the
  // first locks tenant 1's epoch row, the second tenant 2's, and each then waits for the other, a deadlock every time.
  // The statement bump locks both in tenant order after the rows, so the second waits for the first and both finish.
  // Both transactions roll back; the test's triggers are removed and the bump's enable state restored after.
  const T='public.employment_organisation_classification';
  const[t1,t2]=[b.tenantId,other.tenantId].sort();
  const second=postgres(process.env.TEST_MIGRATION_DATABASE_URL!,{max:1,onnotice:()=>{}});
  const insert=(conn:postgres.Sql,tenants:string[],delay:number)=>conn.begin(async tx=>{
   await tx`set local session_replication_role=replica`;
   await tx`select pg_sleep(${delay})`;
   await tx.unsafe(`insert into ${T}(id,tenant_id,employment_id,company_id,effective_on,mapping_version_id,tags,trigger,idempotency_key,actor_kind)
    select gen_random_uuid(),t,gen_random_uuid(),gen_random_uuid(),'2026-01-01',gen_random_uuid(),'{}','fixture','zz-order-'||gen_random_uuid(),'system'
    from unnest($1::uuid[]) with ordinality u(t,o) order by o`,[tenants]);
   throw new RollBack();
  }).then(()=>'ok',(e:unknown)=>e instanceof RollBack?'ok':(e as {code?:string}).code??String(e));
  const race=()=>Promise.all([insert(owner.client,[t1,t2],0),insert(second,[t2,t1],0.1)]);
  await owner.client.unsafe(`CREATE FUNCTION app.zz_order_sleep() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN PERFORM pg_sleep(0.3);RETURN NULL;END$$;
   CREATE TRIGGER zz_order_sleep AFTER INSERT ON ${T} FOR EACH ROW EXECUTE FUNCTION app.zz_order_sleep();
   ALTER TABLE ${T} ENABLE ALWAYS TRIGGER zz_order_sleep;ALTER TABLE ${T} ENABLE ALWAYS TRIGGER aa_company_org_epoch_insert;`).simple();
  try{
   expect(await race()).toEqual(['ok','ok']);
   // Negative control: the previous row trigger in place of the statement trigger.
   await owner.client.unsafe(`${PREVIOUS.source};
    CREATE TRIGGER zz_previous_epoch AFTER INSERT ON ${T} FOR EACH ROW EXECUTE FUNCTION app.zz_previous_source_changed();
    ALTER TABLE ${T} ENABLE ALWAYS TRIGGER zz_previous_epoch;ALTER TABLE ${T} DISABLE TRIGGER aa_company_org_epoch_insert;`).simple();
   try{
    const outcome=await race();
    expect(outcome.filter(o=>o==='40P01'),JSON.stringify(outcome)).toHaveLength(1);
   }finally{
    await owner.client.unsafe(`DROP TRIGGER zz_previous_epoch ON ${T};DROP FUNCTION app.zz_previous_source_changed();
     ALTER TABLE ${T} ENABLE ALWAYS TRIGGER aa_company_org_epoch_insert;`).simple();
   }
   expect(await race()).toEqual(['ok','ok']);
  }finally{
   await owner.client.unsafe(`DROP TRIGGER zz_order_sleep ON ${T};DROP FUNCTION app.zz_order_sleep();ALTER TABLE ${T} ENABLE TRIGGER aa_company_org_epoch_insert;`).simple();
   await second.end();
  }
  const[{state}]=await owner.client<{state:string}[]>`select tgenabled as state from pg_trigger where tgrelid=${T}::regclass and tgname='aa_company_org_epoch_insert'`;
  expect(state).toBe('O');
 },120_000);

 describe('churn: a 5,000-row statement',()=>{
  // One read of the serve decision and one of the epoch, as the served path makes them (inside its SECURITY DEFINER
  // function, as the tables' owner, under their owner policy), in shared buffers.
  const readBuffers=async(tx:Tx,tenant:string)=>{
   await tx`select app.payroll_read_access_set_mode(${STEP},'precomputed')`;
   await tx`insert into payroll_read_access_tenant(tenant_id,step,trusted,last_compared_at) values(${tenant}::uuid,${STEP},true,now()) on conflict(tenant_id,step) do update set trusted=true,last_compared_at=now()`;
   await tx`select set_config('app.tenant_id',${tenant},true)`;
   const[o]=await tx<{owner:string}[]>`select tableowner as owner from pg_tables where schemaname='public' and tablename='admin_scope_serving'`;
   await tx.unsafe(`set local role "${o.owner}"`);
   const plan=async(q:string)=>{
    await tx.unsafe(`explain (analyze,buffers,format json) ${q}`);
    const[r]=await tx.unsafe(`explain (analyze,buffers,format json) ${q}`) as unknown as {'QUERY PLAN':[{Plan:Record<string,number>}]}[];
    return r['QUERY PLAN'][0].Plan['Shared Hit Blocks']+r['QUERY PLAN'][0].Plan['Shared Read Blocks'];
   };
   const out={
    serve:await plan(`select true,(select e.revision from public.company_organisation_source_epoch e where e.tenant_id=s.tenant_id) from public.admin_scope_serving s where s.tenant_id=app.current_tenant_id() and s.mode='precomputed' and s.trusted and s.last_compared_at>now()-interval '2 days'`),
    epoch:await plan(`select e.revision from public.company_organisation_source_epoch e where e.tenant_id=app.current_tenant_id()`),
   };
   await tx`reset role`;
   return out;
  };
  // Clean, a read costs 2 to 4 buffers (the index and heap page of one row, the serving row and its epoch sub-read).
  const READ_BOUND=6;
  const churn=(implementation:'previous'|'statement')=>rolledBack(async tx=>{
   const tenant=randomUUID();
   await tx`insert into tenant(id,workos_org_id,name) values(${tenant}::uuid,${'fixture_churn_'+tenant},'Fictional churn tenant')`;
   await tx`insert into company_organisation_source_epoch(tenant_id,revision) values(${tenant}::uuid,1)`;
   if(implementation==='previous'){
    await tx.unsafe(PREVIOUS.source);
    await tx.unsafe('CREATE TRIGGER zz_previous_epoch AFTER INSERT OR UPDATE OR DELETE ON public.company FOR EACH ROW EXECUTE FUNCTION app.zz_previous_source_changed()');
    for(const e of EVENTS)await tx.unsafe(`ALTER TABLE public.company DISABLE TRIGGER aa_company_org_epoch_${e}`);
   }
   const stats=async()=>(await tx<{upd:string}[]>`select n_tup_upd::text as upd from pg_stat_xact_user_tables where relid='public.company_organisation_source_epoch'::regclass`)[0];
   const before=Number((await stats()).upd);
   const[{r0}]=await tx<{r0:string}[]>`select revision::text as r0 from company_organisation_source_epoch where tenant_id=${tenant}::uuid`;
   await tx`insert into company(tenant_id,legal_name) select ${tenant}::uuid,'Fictional Churn Company '||g||' Sdn Bhd' from generate_series(1,5000) g`;
   const updates=Number((await stats()).upd)-before;
   const[{r1}]=await tx<{r1:string}[]>`select revision::text as r1 from company_organisation_source_epoch where tenant_id=${tenant}::uuid`;
   return{updates,revisionMoved:Number(r1)-Number(r0),reads:await readBuffers(tx,tenant)};
  });
  it('updates the epoch row once and keeps the per-call reads within the bound; the row trigger fails both',async()=>{
   const now=await churn('statement'),was=await churn('previous');
   console.log(`[epoch-statement] churn ${JSON.stringify({statement:now,previous:was})}`);
   expect(now.updates).toBe(1);
   expect(now.revisionMoved).toBe(1);
   expect(now.reads.serve).toBeLessThanOrEqual(READ_BOUND);
   expect(now.reads.epoch).toBeLessThanOrEqual(READ_BOUND);
   // Negative control: one update per row, and reads past the bound.
   expect(was.updates).toBe(5000);
   expect(was.revisionMoved).toBe(5000);
   expect(Math.max(was.reads.serve,was.reads.epoch)).toBeGreaterThan(READ_BOUND);
  },300_000);
 });

 it('rewrites the serving row only when its copy changes',async()=>{
  await rolledBack(async tx=>{
   const tenant=b.tenantId;
   await tx`select app.payroll_read_access_set_mode(${STEP},'precomputed')`;
   await tx`insert into payroll_read_access_tenant(tenant_id,step,trusted,last_compared_at) values(${tenant}::uuid,${STEP},true,'2026-12-17 00:00+00') on conflict(tenant_id,step) do update set trusted=true,last_compared_at='2026-12-17 00:00+00'`;
   const version=async()=>(await tx<{v:string}[]>`select ctid::text as v from admin_scope_serving where tenant_id=${tenant}::uuid`)[0]?.v;
   const first=await version();
   expect(first).toBeTruthy();
   // The same trust and time written again: the serving row keeps its version.
   await tx`update payroll_read_access_tenant set trusted=true,last_compared_at='2026-12-17 00:00+00' where tenant_id=${tenant}::uuid and step=${STEP}`;
   expect(await version()).toBe(first);
   // A new comparison time: a new version, with the new time.
   await tx`update payroll_read_access_tenant set last_compared_at='2026-12-17 01:00+00' where tenant_id=${tenant}::uuid and step=${STEP}`;
   expect(await version()).not.toBe(first);
   const[{at}]=await tx<{at:string}[]>`select (last_compared_at at time zone 'UTC')::text as at from admin_scope_serving where tenant_id=${tenant}::uuid`;
   expect(at).toBe('2026-12-17 01:00:00');
  });
 });

 it('sets fillfactor and prompt autovacuum on the two rows every served call reads',async()=>{
  const rows=await owner.client<{rel:string;opts:string[]}[]>`select relname as rel,reloptions as opts from pg_class where oid in ('public.company_organisation_source_epoch'::regclass,'public.admin_scope_serving'::regclass) order by 1`;
  const want=['fillfactor=50','autovacuum_vacuum_scale_factor=0','autovacuum_vacuum_threshold=50','autovacuum_vacuum_insert_scale_factor=0','autovacuum_vacuum_insert_threshold=50'];
  expect(rows).toEqual([{rel:'admin_scope_serving',opts:want},{rel:'company_organisation_source_epoch',opts:want}]);
 });
});
