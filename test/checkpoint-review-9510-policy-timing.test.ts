/** Migration 9510 (AI-native S3a part 1, the change review record) access-rule timing at group scale (ADR 0181 rule 2,
 * FUTURE-BUILD-CONTRACT; ratchet test/read-cost-ratchets.test.ts, policy-rewrite-evidence.json).
 *
 * 9510 adds three tables (app.ai_change_review, app.ai_change_review_pending, app.ai_change_review_approver) with forced
 * row security and eleven new policies. There is no old rule text: no existing table, policy or function a policy calls
 * changes. The new rules admit the physical owner (the definers) for the session's tenant, and the owner's own retention
 * session for expired rows only; every condition is a per-statement InitPlan and none calls a function with a column of
 * the row. This case builds the 71-company / 1,000-employment scale fixture, writes 6,000 records over the 71 companies
 * (a third waiting for a person, a third waiting for an approver, a third refused at birth), approvers for the waiting
 * ones and 2,000 records of a second tenant, and:
 *  - as the application role under row security, EXPLAIN ANALYZEs the readers (app.ai_change_review_mine, _to_approve,
 *    _admin and _card) for the group, multi-company and single-company administrators. Each stays within the ceilings
 *    and returns exactly the newest rows an independent owner query names. An administrator reader is held to what it
 *    adds to the shared company-scope answer (app.access_workforce_companies, migration 7210), which is measured alone:
 *    on the legacy access mode that answer checks each of the tenant's companies for a company-scoped administrator
 *    (71 here, about half a second on the CI runner), a cost the access-primitive work owns and precomputed access
 *    removes;
 *  - as a restricted owner under forced row security (the effective user inside the definers in an installation),
 *    EXPLAIN ANALYZEs the readers' own statements. The rules are InitPlans, never a per-row SubPlan; the owner sees its
 *    session's tenant only (independent counts); and each read stays within the ceilings.
 * Every measurement is printed as a POLICY_TIMING_9510 line. Fictional data only. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {adminChangeReviewsTx,changeReviewCardTx,changeReviewsToApproveTx,myChangeReviewsTx} from '../core/checkpoint/record';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';

/** First ceilings (rule 15): generous until the CI runner's values are recorded from POLICY_TIMING_9510 lines. */
const LIMITS={executionMs:500,planningMs:200};
/** The shared company-scope answer an administrator reader takes once per statement (an InitPlan), measured alone. */
const SHARED_SCOPE="select app.access_workforce_companies('workforce.view')";
/** A first ceiling on that answer itself, so a regression in it still fails here (measured 470 and 617 ms on the runner). */
const SHARED_SCOPE_MAX_MS=2000;
const CASE_TIMEOUT=300_000;
const RECORDS=6000,OTHER_TENANT_RECORDS=2000;
const TABLES=['app.ai_change_review','app.ai_change_review_pending','app.ai_change_review_approver'] as const;
let b:Base,other:Base,fixture:ScaleFixture;

type Plan={'Node Type':string;'Parent Relationship'?:string;'Subplan Name'?:string;Plans?:Plan[]};
type Explained={plan:Plan;executionMs:number;planningMs:number};
const nodes=(n:Plan):Plan[]=>[n,...(n.Plans??[]).flatMap(nodes)];
const round=(n:number)=>Math.round(n*100)/100;
function parse(rows:readonly Record<string,unknown>[]):Explained{
 const [result]=rows[0]['QUERY PLAN'] as [{Plan:Plan;'Execution Time':number;'Planning Time':number}];
 return {plan:result.Plan,executionMs:result['Execution Time'],planningMs:result['Planning Time']};
}
/** `sharedMs`: the shared company-scope answer's own time for this reader, measured alone; the reader may add at most
 * the ceiling to it. */
function held(label:string,explained:Explained,extra:Record<string,unknown>={},sharedMs=0){
 console.log('POLICY_TIMING_9510 '+JSON.stringify({label,executionMs:round(explained.executionMs),planningMs:round(explained.planningMs),...extra}));
 expect(sharedMs,`${label}: the shared company-scope answer, ms`).toBeLessThanOrEqual(SHARED_SCOPE_MAX_MS);
 expect(explained.executionMs,`${label}: execution ms`).toBeLessThanOrEqual(LIMITS.executionMs+sharedMs);
 expect(explained.planningMs,`${label}: planning ms`).toBeLessThanOrEqual(LIMITS.planningMs);
}

/** Records written as the test owner (row security does not apply to it), in bulk. Each satisfies the table's checks. */
async function writeRecords(tenantId:string,companyIds:readonly string[],starters:readonly string[],count:number){
 await owner.client.unsafe(`insert into app.ai_change_review(id,tenant_id,company_id,contract,contract_revision,rule_version,run_kind,run_id,run_step,
   mandate_id,agent_identity_id,starter_user_id,undo,moves_money,affects,regulated,unusual,outside_text,always_a_person,changes_controls,decision,dial,
   holds_authority,other_decider,run_state,answer,reason,state,closed_reason,intent_digest,reviewed_digest,prepare_key,ai_generation,created_at,expires_at,closed_at)
  select gen_random_uuid(),$1::uuid,($2::uuid[])[1+n%cardinality($2::uuid[])],'leave.apply',3,'checkpoint-rule:v1',
   case when k=2 then 'mandate' else 'person' end,gen_random_uuid(),0,
   case when k=2 then gen_random_uuid() end,case when k=2 then gen_random_uuid() end,
   ($3::uuid[])[1+n%cardinality($3::uuid[])],true,false,'self',false,false,false,null,false,k=2,'ask_first',k=1,k=2,
   case when k=2 then 'mandate_covers' else 'person' end,
   case k when 0 then 'refuse' when 1 then 'ask_me' else 'send_to_approver' end,
   case k when 0 then 'no_authority' when 1 then 'dial_ask_first' else 'other_decider' end,
   case k when 0 then 'refused' else 'prepared' end,null,
   encode(sha256(convert_to('intent '||n,'UTF8')),'hex'),case when k=1 then encode(sha256(convert_to('reviewed '||n,'UTF8')),'hex') end,
   encode(sha256(convert_to('prepare '||n||' '||$1,'UTF8')),'hex'),0,
   now()-make_interval(mins=>n),now()+interval '72 hours',case when k=0 then now()-make_interval(mins=>n) end
  from generate_series(1,$4::integer) n cross join lateral (select n%3 as k) x`,[tenantId,`{${companyIds.join(',')}}`,`{${starters.join(',')}}`,count]);
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 other=await seedBase();
 const {group,multi,single}=fixture.personas;
 // One record in ten is each administrator's own; the rest belong to 40 other (nominal) starters.
 const starters=[group.userId!,single.userId!,multi.userId!,...Array.from({length:7},()=>randomUUID())];
 await writeRecords(b.tenantId,fixture.companyIds,[...starters,...Array.from({length:40},()=>randomUUID())].slice(0,50),RECORDS);
 await writeRecords(other.tenantId,[other.companyId],[randomUUID(),randomUUID()],OTHER_TENANT_RECORDS);
 // Approvers (first tenant only): every record waiting for an approver has two; the group administrator is one of them
 // on every fourth.
 await owner.client.unsafe(`insert into app.ai_change_review_approver(tenant_id,review_id,approver_user_id,source,step_id,state,expires_at)
  select r.tenant_id,r.id,case when r.n%4=0 then $1::uuid else gen_random_uuid() end,'step_approver',gen_random_uuid(),'open',r.expires_at
  from (select r.*,row_number() over (order by r.created_at desc,r.id desc) as n from app.ai_change_review r
   where r.tenant_id=$2::uuid and r.answer='send_to_approver') r
  union all
  select r.tenant_id,r.id,gen_random_uuid(),'delegate',gen_random_uuid(),'open',r.expires_at from app.ai_change_review r
   where r.tenant_id=$2::uuid and r.answer='send_to_approver'`,
  [group.userId!,b.tenantId]);
 await owner.client.unsafe('analyze app.ai_change_review, app.ai_change_review_approver, app.ai_change_review_pending');
},600_000);
afterAll(closeAll);

/** The newest `limit` record ids an independent owner query names. */
async function newest(where:string,params:unknown[],limit=100):Promise<string[]>{
 const rows=await owner.client.unsafe(`select r.id::text as id from app.ai_change_review r ${where} order by r.created_at desc,r.id desc limit ${limit}`,params as never[]);
 return rows.map(r=>String(r.id));
}

describe('9510 change review access rules at group scale (71 companies, 1,000 employments, 6,000 records)',()=>{
 it('the readers, as the application role, stay bounded and return exactly the newest rows each reader may see',async()=>{
  expect(fixture.companyIds).toHaveLength(71);
  const [counts]=await owner.client<{mine:number;other:number;approvers:number}[]>`select
   (select count(*)::int from app.ai_change_review where tenant_id=${b.tenantId}::uuid) as mine,
   (select count(*)::int from app.ai_change_review where tenant_id=${other.tenantId}::uuid) as other,
   (select count(*)::int from app.ai_change_review_approver where tenant_id=${b.tenantId}::uuid) as approvers`;
  expect(counts).toEqual({mine:RECORDS,other:OTHER_TENANT_RECORDS,approvers:2*RECORDS/3});
  const {group,multi,single}=fixture.personas;
  const tenant=`where r.tenant_id='${b.tenantId}'::uuid`;
  const expected={
   group:await newest(tenant,[]),multi:await newest(tenant,[]),
   single:await newest(`${tenant} and r.company_id=$1::uuid`,[fixture.singleCompanyId]),
   mineGroup:await newest(`${tenant} and r.starter_user_id=$1::uuid`,[group.userId!]),
   waitingGroup:await newest(`${tenant} and r.starter_user_id=$1::uuid and r.state='prepared' and r.expires_at>now()`,[group.userId!]),
   approveGroup:await newest(`${tenant} and r.state='prepared' and r.expires_at>now() and exists(select 1 from app.ai_change_review_approver a
    where a.tenant_id=r.tenant_id and a.review_id=r.id and a.approver_user_id=$1::uuid and a.state='open')`,[group.userId!]),
  };
  // Every expected page is full or holds every row the reader may see, and they differ, so a reader that ignored its
  // filter would fail.
  expect(expected.group).toHaveLength(100);expect(expected.single.length).toBeGreaterThan(10);expect(expected.mineGroup).toHaveLength(100);
  expect(expected.approveGroup.length).toBeGreaterThan(50);expect(new Set([...expected.single,...expected.group]).size).toBeGreaterThan(100);
  const cases:[string,SessionContext,string,(tx:Tx)=>Promise<readonly {id:string}[]>,string[]][]=[
   ['admin group',group,'select app.ai_change_review_admin(null::uuid,null::timestamptz,null::uuid,100)',
    async tx=>(await adminChangeReviewsTx(tx,{limit:100})).rows,expected.group],
   ['admin multi',multi,'select app.ai_change_review_admin(null::uuid,null::timestamptz,null::uuid,100)',
    async tx=>(await adminChangeReviewsTx(tx,{limit:100})).rows,expected.multi],
   ['admin single',single,'select app.ai_change_review_admin(null::uuid,null::timestamptz,null::uuid,100)',
    async tx=>(await adminChangeReviewsTx(tx,{limit:100})).rows,expected.single],
   ['admin group, one company',group,`select app.ai_change_review_admin('${fixture.singleCompanyId}'::uuid,null::timestamptz,null::uuid,100)`,
    async tx=>(await adminChangeReviewsTx(tx,{companyId:fixture.singleCompanyId,limit:100})).rows,expected.single],
   ['mine group',group,'select app.ai_change_review_mine(false,null::timestamptz,null::uuid,100)',
    async tx=>(await myChangeReviewsTx(tx,{limit:100})).rows,expected.mineGroup],
   ['mine group, waiting',group,'select app.ai_change_review_mine(true,null::timestamptz,null::uuid,100)',
    async tx=>(await myChangeReviewsTx(tx,{waitingOnly:true,limit:100})).rows,expected.waitingGroup],
   ['to approve group',group,'select app.ai_change_review_to_approve(null::timestamptz,null::uuid,100)',
    async tx=>(await changeReviewsToApproveTx(tx,{limit:100})).rows,expected.approveGroup],
   ['to approve single (none)',single,'select app.ai_change_review_to_approve(null::timestamptz,null::uuid,100)',
    async tx=>(await changeReviewsToApproveTx(tx,{limit:100})).rows,[]],
  ];
  for(const [label,ctx,statement,read,ids] of cases){
   const explained=await withTenant(ctx,async tx=>{
    const [profile]=await tx.execute<{role:string;bypass:boolean;rowSecurity:string}>(sql`select current_user::text as role,
     (select rolbypassrls from pg_roles where rolname=current_user) as bypass,current_setting('row_security') as "rowSecurity"`);
    expect(profile,label).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on'});
    return parse(await tx.execute<Record<string,unknown>>(sql.raw(`explain (analyze, buffers, format json) ${statement}`)));
   });
   // A company-scoped administrator's reader evaluates the shared answer; a group administrator's never reaches it.
   const shared=label==='admin multi'||label==='admin single'?await withTenant(ctx,async tx=>
    parse(await tx.execute<Record<string,unknown>>(sql.raw(`explain (analyze, buffers, format json) ${SHARED_SCOPE}`)))):null;
   held(label,explained,{rows:ids.length,...(shared?{sharedScopeMs:round(shared.executionMs)}:{})},shared?.executionMs??0);
   expect((await withTenant(ctx,read)).map(r=>r.id),label).toEqual(ids);
  }
  // A card: the single-company administrator sees a record of their company and not one of another company. The
  // record outside is one they neither started nor may approve: the card also admits a record's starter and approvers,
  // and one record in ten is this administrator's own, in every company.
  const [outsideRow]=await owner.client<{id:string}[]>`select r.id::text as id from app.ai_change_review r
   where r.tenant_id=${b.tenantId}::uuid and r.company_id<>${fixture.singleCompanyId}::uuid and r.starter_user_id<>${single.userId!}::uuid
    and not exists(select 1 from app.ai_change_review_approver a where a.tenant_id=r.tenant_id and a.review_id=r.id and a.approver_user_id=${single.userId!}::uuid)
   order by r.created_at desc,r.id desc limit 1`;
  const [inside,outside]=[expected.single[0],outsideRow.id];
  expect(expected.single,'the record outside is not of the single company').not.toContain(outside);
  for(const [label,id,visible] of [['card inside',inside,true],['card outside',outside,false]] as const){
   const explained=await withTenant(single,async tx=>parse(await tx.execute<Record<string,unknown>>(sql.raw(
    `explain (analyze, buffers, format json) select app.ai_change_review_card('${id}'::uuid)`))));
   held(`card single, ${label}`,explained);
   expect((await withTenant(single,tx=>changeReviewCardTx(tx,id)))?.record.id??null,label).toBe(visible?id:null);
  }
 },CASE_TIMEOUT);

 it('as a restricted owner under forced row security the rules are per-statement InitPlans, see one tenant and stay bounded',async()=>{
  const role='ai_change_review_timing_'+randomUUID().replaceAll('-',''),rollback=new Error('rollback-9510-timing-owner');
  const {group}=fixture.personas;
  let measured=0;
  await expect(owner.db.transaction(async tx=>{
   await tx.execute(sql.raw(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`));
   await tx.execute(sql.raw(`GRANT USAGE ON SCHEMA public,app TO ${role}`));
   await tx.execute(sql.raw(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO ${role}`));
   for(const table of TABLES)await tx.execute(sql.raw(`ALTER TABLE ${table} OWNER TO ${role}`));
   // The definers' shape: the owner is the current user, the session user is another role, the tenant is the session's.
   await tx.execute(sql.raw(`SET LOCAL ROLE ${role}`));
   await tx.execute(sql`select set_config('app.tenant_id',${b.tenantId},true),set_config('app.user_id',${group.userId!},true)`);
   const [shape]=await tx.execute<{current:string;sessionIsOwner:boolean;forced:boolean}>(sql`select current_user::text as current,
    session_user::text=current_user::text as "sessionIsOwner",
    (select bool_and(c.relrowsecurity and c.relforcerowsecurity and pg_catalog.pg_get_userbyid(c.relowner)=current_user::text) from pg_catalog.pg_class c
     where c.oid in ('app.ai_change_review'::regclass,'app.ai_change_review_pending'::regclass,'app.ai_change_review_approver'::regclass)) as forced`);
   expect(shape).toEqual({current:role,sessionIsOwner:false,forced:true});
   const count=async(table:string)=>Number((await tx.execute<{n:number}>(sql.raw(`select count(*)::int as n from ${table}`)))[0].n);
   expect(await count('app.ai_change_review')).toBe(RECORDS);
   expect(await count('app.ai_change_review_approver')).toBe(2*RECORDS/3);
   const t=`'${b.tenantId}'::uuid`,me=`'${group.userId}'::uuid`;
   const statements=[
    ['owner whole table','select count(*) from app.ai_change_review r'],
    ['owner group page',`select r.id from app.ai_change_review r where r.tenant_id=${t} order by r.created_at desc,r.id desc limit 100`],
    ['owner one company page',`select r.id from app.ai_change_review r where r.tenant_id=${t} and r.company_id=any(array['${fixture.singleCompanyId}']::uuid[])
      order by r.created_at desc,r.id desc limit 100`],
    ['owner all companies page',`select r.id from app.ai_change_review r where r.tenant_id=${t} and r.company_id=any(array[${fixture.companyIds.map(id=>`'${id}'`).join(',')}]::uuid[])
      order by r.created_at desc,r.id desc limit 100`],
    ['owner starter page',`select r.id from app.ai_change_review r where r.tenant_id=${t} and r.starter_user_id=${me} order by r.created_at desc,r.id desc limit 100`],
    ['owner approver page',`select r.id from app.ai_change_review_approver a join app.ai_change_review r on r.tenant_id=a.tenant_id and r.id=a.review_id
      where a.tenant_id=${t} and a.approver_user_id=${me} and a.state='open' and r.state='prepared' and r.expires_at>now()
      order by r.created_at desc,r.id desc limit 100`],
    ['owner approver whole table','select count(*) from app.ai_change_review_approver a'],
   ] as const;
   for(const [label,statement] of statements){
    const explained=parse(await tx.execute<Record<string,unknown>>(sql.raw(`explain (analyze, buffers, format json) ${statement}`)));
    const all=nodes(explained.plan);
    held(label,explained,{initPlans:all.filter(n=>n['Parent Relationship']==='InitPlan').length,
     subPlans:all.filter(n=>n['Parent Relationship']==='SubPlan').length});
    expect(all.some(n=>n['Parent Relationship']==='InitPlan'),`${label}: the rule is an InitPlan`).toBe(true);
    expect(all.filter(n=>n['Parent Relationship']==='SubPlan'),`${label}: no per-row SubPlan`).toEqual([]);
    measured++;
   }
   // The other tenant's session sees only its own records.
   await tx.execute(sql`select set_config('app.tenant_id',${other.tenantId},true)`);
   expect(await count('app.ai_change_review')).toBe(OTHER_TENANT_RECORDS);
   expect(await count('app.ai_change_review_approver')).toBe(0);
   throw rollback;
  })).rejects.toBe(rollback);
  expect(measured).toBe(7);
 },CASE_TIMEOUT);
});
