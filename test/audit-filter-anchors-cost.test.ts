/**
 * ADR 0181 Audit Trail filter reads (migration 8040): cost and comparison on the same fixture as
 * test/audit-filter-anchors.test.ts (helpers/audit-filter-anchors-fixture.ts: the 7240 persona fixture, 70 fictional
 * companies, 1,000 employments, about 22,000 fictional audit events). Split from that file so the two run in parallel
 * worker databases within the focused job limit.
 *
 * Proves: the per-read pin check costs at most 100 catalog buffers warm (cold logged); fewer buffers and no sequential
 * scan of domain_event where the step serves, from EXPLAIN (ANALYZE, BUFFERS)
 * (deterministic; timing logged only); the legacy fallback costs no more than the legacy reader; the every-user
 * comparison (every user plus a no-user and an agent-principal session) is clean, an untrusted tenant is served the
 * legacy reader with the same answer and a clean comparison retrusts it; the index build times on this fixture.
 */
import {performance} from 'node:perf_hooks';
import postgres from 'postgres';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {owner} from './harness';
import {other,teardownFixture} from './access-effective-company-fixture';
import {actors,b} from './access-visible-employment-fixture';
import {median,setStepMode} from './helpers/payroll-read-access';
import {MEASURED,STEP,buildAuditFilterFixture,cost,evidence,look,traced} from './helpers/audit-filter-anchors-fixture';

beforeAll(buildAuditFilterFixture,1_800_000);
afterAll(async()=>{try{await setStepMode(STEP,'legacy');await owner.client`delete from payroll_read_access_tenant where step=${STEP}`;}finally{await teardownFixture();}});

describe('Audit Trail filter reads from the scope anchors: cost and comparison (8040)',()=>{
 it('reads fewer buffers and never scans domain_event where the step serves (EXPLAIN ANALYZE BUFFERS)',traced('reads fewer buffers and never scans domain_event where the step serves (EXPLAIN ANALYZE BUFFERS)',async()=>{
  const reads={types:sql`select * from app.audit_filter_types()`,users:sql`select * from app.audit_filter_actors(null::text[],false)`};
  const report:Record<string,unknown>={};
  for(const label of MEASURED){
   const ctx=actors[label];
   for(const [name,q] of Object.entries(reads)){
    // Per mode: one transaction, two warm-up runs, two measured runs (helpers/audit-filter-anchors-fixture.ts cost()).
    console.info('AUDIT_FILTER_ANCHORS_COST_STEP',JSON.stringify({actor:label,read:name}));
    await setStepMode(STEP,'legacy');const legacy=await cost(ctx,q);
    await setStepMode(STEP,'precomputed');const switched=await cost(ctx,q);
    await setStepMode(STEP,'legacy');
    const l=legacy.first,s1=switched.first,s2=switched.second;
    const row={kind:s1.kind,legacy:{buffers:l.buffers,second:legacy.second.buffers,ms:l.ms,rows:l.rows,seqScans:l.seqScans},
     precomputed:{buffers:s1.buffers,ms:median([s1.ms,s2.ms]),rows:s1.rows,seqScans:s1.seqScans}};
    report[`${label} · ${name}`]=row;
    // Printed before any check, with every attempt and the kept runs' top relations, so a failing gate carries them.
    console.info('AUDIT_FILTER_ANCHORS_COST_ROW',JSON.stringify({actor:label,read:name,...row,
     evidence:{legacy:[evidence(legacy.first),evidence(legacy.second)],precomputed:[evidence(s1),evidence(s2)]}}));
    expect(s1.rows,`${label} · ${name} rows`).toBe(l.rows);
    // Buffers and scan counts do not depend on the runner; timing is logged only. Two identical kept runs may differ by
    // a few buffers (gate 47532842108: 19,461 vs 19,467 with the file alone in its unit, after VACUUM, warm-up and the
    // catalog-refill retakes), so "stable" allows 0.1% (owner approval 6 December 2026). The budgets below are unchanged.
    const drift=Math.abs(s2.buffers-s1.buffers),allowed=Math.max(1,Math.ceil(s1.buffers*0.001));
    expect(drift,`${label} · ${name} buffers stable (${s1.buffers} then ${s2.buffers}; at most ${allowed} apart)`).toBeLessThanOrEqual(allowed);
    if(s1.kind==='admin'||s1.kind==='member'){
     expect(s1.seqScans,`${label} · ${name} no sequential scan of domain_event`).toBe(0);
     expect(s1.buffers,`${label} · ${name} buffers`).toBeLessThan(l.buffers);
    }else{
     // Served legacy: the anchor set costs at most what it reads before it gives up (the administered companies, or a
     // non-administrator's visible set), measured on its own, plus a constant (pins, catalog, the capped counts: at most
     // 1,001 index entries each).
     const before=(await cost(ctx,sql`select cardinality(app.admin_company_ids()),cardinality(app.visible_employment_ids())`)).first.buffers;
     expect(s1.buffers,`${label} · ${name} legacy fallback overhead`).toBeLessThanOrEqual(l.buffers+before+2500);
    }
   }
  }
  console.info('AUDIT_FILTER_ANCHORS_COST',JSON.stringify(report));
  // Who is served: company-scoped administrators and narrow viewers; group administrators and wide viewers stay legacy.
  const kind=(label:string)=>(report[`${label} · types`] as {kind:string}).kind;
  expect(kind('leaf administrator')).toBe('admin');
  // About 140 visible employments: past the 64-employment cap, served legacy (its walk read more than legacy).
  expect(kind('three-company administrator')).toBe('legacy');
  expect(kind('manager EQ100')).toBe('member');expect(kind('employee')).toBe('member');
  expect(kind('group administrator')).toBe('legacy');
  // The root manager: the precomputed reporting tree gives them at most 64 visible employments here, so served.
  expect(kind('manager EQ1')).toBe('member');
  // Ten employees, but about ten times the fixture's events per company (the review's item 4): past the 1,000-event
  // history cap of the walk, served legacy (its own actions alone are 3,000).
  expect(kind('long-history administrator')).toBe('legacy');
  // The cases staging measured. A line manager reads under half the legacy buffers for both lists; a narrow company
  // administrator reads under half for the users list and fewer for the record types, whose remaining cost is the
  // once-per-statement set-up (the administered companies and their aggregates), shared with the legacy reader.
  for(const key of ['manager EQ100 · types','manager EQ100 · users','leaf administrator · users']){
   const r=report[key] as {legacy:{buffers:number};precomputed:{buffers:number}};
   expect(r.precomputed.buffers*2,`${key} at most half the legacy buffers`).toBeLessThan(r.legacy.buffers);
  }
 }),1_200_000);

 it('the every-user comparison is clean; an untrusted tenant is served the legacy reader with the same answer',traced('the every-user comparison is clean; an untrusted tenant is served the legacy reader with the same answer',async()=>{
  const[{users}]=await owner.client<{users:number}[]>`select count(*)::int as users from app_user where tenant_id=${b.tenantId}`;
  console.info('AUDIT_FILTER_ANCHORS_COMPARE_START',JSON.stringify({users}));
  const t0=Date.now();
  const result=await owner.client.begin(async tx=>{
   await tx`set local statement_timeout = '600s'`;
   return (await tx<{r:Record<string,unknown>}[]>`select app.audit_filter_compare(${b.tenantId}::uuid) as r`)[0];
  });
  console.info('AUDIT_FILTER_ANCHORS_COMPARE',JSON.stringify({ms:Date.now()-t0,result:result.r}));
  expect(result.r).toMatchObject({step:STEP,users,sessions:users+2,differ:0,trusted:true});
  // Per session (every user, one without a user, one agent principal): the record types and the users for every
  // area, half the types and their complement. The two sessions without a user are served legacy.
  expect(Number(result.r.reads)).toBe((users+2)*4);
  expect(Number(result.r.served)).toBeGreaterThan(0);
  const ctx=actors['leaf administrator'],types=sql`select * from app.audit_filter_types()`;
  await setStepMode(STEP,'precomputed');
  const served=(await cost(ctx,types)).first,answer=await look(ctx);
  await owner.client`insert into payroll_read_access_tenant(tenant_id,step,trusted) values(${b.tenantId},${STEP},false) on conflict(tenant_id,step) do update set trusted=false`;
  const untrusted=(await cost(ctx,types)).first;
  expect(untrusted.rows).toBe(served.rows);
  expect(untrusted.buffers).toBeGreaterThan(served.buffers);
  expect(await look(ctx)).toEqual(answer);
  // Trusted again (the clean comparison above stands): served once more, at the same cost.
  await owner.client`update payroll_read_access_tenant set trusted=true where tenant_id=${b.tenantId} and step=${STEP}`;
  expect((await cost(ctx,types)).first.buffers).toBe(served.buffers);
  // Retrust compares again and trusts only a clean result: on the fixture's second (small) tenant, so the focused job
  // does not run the 122-user comparison twice.
  await owner.client`insert into payroll_read_access_tenant(tenant_id,step,trusted) values(${other.tenantId},${STEP},false) on conflict(tenant_id,step) do update set trusted=false`;
  const[retrusted]=await owner.client<{r:Record<string,unknown>}[]>`select app.audit_filter_retrust(${other.tenantId}::uuid) as r`;
  expect(retrusted.r).toMatchObject({step:STEP,differ:0,trusted:true});
  expect(Number(retrusted.r.sessions)).toBeGreaterThanOrEqual(2);
  expect(await owner.client`select trusted from payroll_read_access_tenant where tenant_id=${other.tenantId} and step=${STEP}`).toEqual([{trusted:true}]);
  await setStepMode(STEP,'legacy');
  // The comparison leaves the operator's own settings as they were.
  const[after]=await owner.client<{user:string}[]>`select current_user as user`;
  expect(after.user).not.toBe('ai_hr_app');
 }),1_800_000);

 it('the per-read pin check is bounded: at most 100 catalog buffers warm (the cold figure is logged)',traced('the per-read pin check is bounded: at most 100 catalog buffers warm (the cold figure is logged)',async()=>{
  // app.audit_filter_pins_hold() runs once per filter read while the step serves (inside the anchor set). Cold, a new
  // backend's first call deparses the nine domain_event policies and fills its catalog caches (staging, read-only,
  // 1 December 2026: about 480 buffers plus 250 planning); warm it is the statement's own catalog work (staging: 61
  // buffers, 0.45 ms). Measured as the owner, who alone may call it, on a connection of its own (a new backend).
  const fresh=postgres(process.env.TEST_MIGRATION_DATABASE_URL!,{max:1,onnotice:()=>{}});
  try{
   const measure=async()=>{
    const[row]=await fresh<{'QUERY PLAN':{Plan:{'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number};Planning?:{'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number};'Execution Time':number}[]}[]>`
     explain (analyze, buffers, format json) select app.audit_filter_pins_hold()`;
    const p=row['QUERY PLAN'][0];
    return{buffers:(p.Plan['Shared Hit Blocks']??0)+(p.Plan['Shared Read Blocks']??0),planning:(p.Planning?.['Shared Hit Blocks']??0)+(p.Planning?.['Shared Read Blocks']??0),ms:p['Execution Time']};
   };
   const cold=await measure();
   const warm:Awaited<ReturnType<typeof measure>>[]=[];for(let i=0;i<4;i++)warm.push(await measure());
   console.info('AUDIT_FILTER_ANCHORS_PIN_COST',JSON.stringify({cold,warm}));
   expect(await fresh`select app.audit_filter_pins_hold() as held`).toEqual([{held:true}]);
   for(const w of warm.slice(1))expect(w.buffers,'warm pin check buffers').toBeLessThanOrEqual(100);
   // Deterministic once warm: the same catalog work every read.
   expect(new Set(warm.slice(1).map(w=>w.buffers)).size).toBe(1);
  }finally{await fresh.end({timeout:5});}
 }));

 it('logs the index builds on this fixture (the production window decision; no timing assertion)',traced('logs the index builds on this fixture (the production window decision; no timing assertion)',async()=>{
  const out:Record<string,unknown>={};
  await owner.client.begin(async tx=>{
   const[shape]=await tx<{rows:number;size:string}[]>`select count(*)::int as rows,pg_size_pretty(pg_total_relation_size('public.domain_event')) as size from domain_event`;
   out.domainEvent=shape;
   for(const [name,ddl] of [
    ['subject',`create index audit_filter_probe_subject on public.domain_event (tenant_id, subject_employment_id, aggregate_type, actor_id)`],
    ['payloadCompany',`create index audit_filter_probe_company on public.domain_event (tenant_id, (payload->>'companyId'), aggregate_type, actor_id) where (payload->>'companyId') is not null`],
    ['invokerArm',`create index audit_filter_probe_arm on public.domain_event (tenant_id, aggregate_type, actor_id) where event_type in ('attendance-rule.clock-policy.scheduled','notice.acknowledged')`]] as const){
    const t=performance.now();await tx.unsafe(ddl);out[name]=Math.round(performance.now()-t);
   }
   throw new Error('rolled back');
  }).catch(e=>{if(!String(e).includes('rolled back'))throw e;});
  console.info('AUDIT_FILTER_ANCHORS_INDEX_BUILD_MS',JSON.stringify(out));
  expect(out.domainEvent).toBeTruthy();
 }));

});
