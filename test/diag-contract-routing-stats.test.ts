/** TEMPORARY DIAGNOSTIC ONLY (gate-timeout-reliability): the routing-check test body under forced planner-statistics states. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import type {SessionContext} from '../db/client';
import {closeAll,migrateTestDb,resetDb,seedBase,setModule,entitledCtx,createAppUser,owner,type Base} from './harness';
import {v9Setup} from '../packs/lifecycle/service';
import {saveContractSharedRole,saveContractSharedMember,contractSharedPage,contractRoutingCheck} from '../packs/contracts/service';
import type {Routing} from '../lib/automation/routing';
import {diagInit,diagDone,diagWatchdog} from './helpers/diag-timing';

let b:Base,admin:SessionContext;
let diagDb='',stopWatch=()=>{};
beforeAll(async()=>{await migrateTestDb();diagDb=await diagInit(1000);stopWatch=diagWatchdog('stats');});
afterAll(async()=>{stopWatch();await diagDone(diagDb);await closeAll();});

async function setup(){
 await resetDb();b=await seedBase();await setModule(b.tenantId,'lifecycle','active');admin=await entitledCtx(b);
 const [person]=await owner.db.execute<{id:string}>(sql`insert into person(tenant_id,full_name,primary_email) values(${b.tenantId}::uuid,'Fictional Contract administrator',${randomUUID()+'@contracts.test'}) returning id`);
 await owner.db.execute(sql`update app_user set person_id=${person.id}::uuid where tenant_id=${b.tenantId}::uuid and id=${b.adminUserId}::uuid`);admin={...admin,personId:person.id};await v9Setup(admin);
}
async function ordinary(){
 const [p]=await owner.db.execute<{id:string}>(sql`insert into person(tenant_id,full_name,primary_email) values(${b.tenantId}::uuid,'Fictional Contract operator',${randomUUID()+'@contracts.test'}) returning id`);
 const userId=await createAppUser(b.tenantId,p.id,'employee');
 return {...admin,userId,personId:p.id,roles:['employee'],grants:undefined} as SessionContext;
}
async function seedScale(){
  await owner.db.execute(sql`
   with companies as (
    insert into company(tenant_id,legal_name) select ${b.tenantId}::uuid,'Contract scale company '||lpad(n::text,2,'0') from generate_series(1,70) n returning id,legal_name
   ), numbered as materialized(select id,row_number() over(order by legal_name) as n from companies), fixture as materialized(
    select series.n,gen_random_uuid() as person_id,gen_random_uuid() as employment_id,gen_random_uuid() as term_id,gen_random_uuid() as case_id,c.id as company_id
    from generate_series(1,1000) series(n) join numbered c on c.n=((series.n-1)%70)+1
   ), people as (
    insert into person(id,tenant_id,full_name,primary_email) select person_id,${b.tenantId}::uuid,'Contract scale employee '||lpad(n::text,4,'0'),'scale-'||n||'@contracts.test' from fixture
   ), employments as (
    insert into employment(id,tenant_id,person_id,company_id,hired_on,employee_code,contract_start_date,contract_end_date,contract_number)
    select employment_id,${b.tenantId}::uuid,person_id,company_id,'2026-01-01'::date,'SCALE-'||n,'2026-01-01'::date,'2027-12-31'::date,4 from fixture
   ), terms as (
    insert into contract_term(id,tenant_id,company_id,employment_id,version,kind,start_on,end_on,source_revision)
    select term_id,${b.tenantId}::uuid,company_id,employment_id,1,'project','2026-01-01'::date,'2027-12-31'::date,'scale-fixture' from fixture
   )
   insert into contract_case(id,tenant_id,company_id,employment_id,term_id,number,revision,data)
   select case_id,${b.tenantId}::uuid,company_id,employment_id,term_id,'CT-2026-'||lpad(n::text,4,'0'),1,
    jsonb_build_object('revision',1,'state','upcoming','term',jsonb_build_object('startOn','2026-01-01','endOn','2027-12-31'),'decision',NULL,'decisionDraft',NULL) from fixture`);
}
async function body(tag:string){
 const L:[string,number][]=[];const t=async<T>(label:string,fn:()=>Promise<T>)=>{const s=performance.now();try{return await fn();}finally{L.push([label,Math.round(performance.now()-s)]);}};
 admin=await t('entitledCtx',async()=>({...await entitledCtx(b),personId:admin.personId}));const cases=await t('sharedPage',()=>contractSharedPage(admin,{limit:1})),named=await t('ordinary1',()=>ordinary());
 const routing:Routing={id:randomUUID(),name:'Fictional matching row',rows:[{match:{company:[cases.rows[0].companyId]},assignTo:{kind:'people',userIds:[named.userId!]}},{match:{},assignTo:{kind:'people',userIds:[admin.userId!]}}]};
 const checker=await t('ordinary2',()=>ordinary()),roleId=randomUUID();await t('saveRole',()=>saveContractSharedRole(admin,{id:roleId,name:'Scoped routing checker',permissions:['view','groups'],expectedRevision:0}));await t('saveMember',()=>saveContractSharedMember(admin,{id:randomUUID(),roleId,userId:checker.userId,companyId:cases.rows[0].companyId,businessGroupId:null,validFrom:'2020-01-01',validTo:null,revoked:false}));
 expect(await t('routingCheckChecker',()=>contractRoutingCheck(checker,routing,cases.rows[0].id))).toEqual({employee:'Contract scale employee 0001',row:1,people:['Fictional Contract operator']});
 await t('archiveUser',()=>owner.db.execute(sql`update app_user set archived_at=now() where tenant_id=${b.tenantId}::uuid and id=${named.userId}::uuid`));
 expect(await t('routingCheckAdmin',()=>contractRoutingCheck(admin,routing,cases.rows[0].id))).toEqual({employee:'Contract scale employee 0001',row:1,people:[]});
 console.log('DIAG-SCENARIO '+tag+' total='+L.reduce((a,[,ms])=>a+ms,0)+' '+JSON.stringify(L));
}
const analyzeAll=()=>owner.client.unsafe('analyze');
const dropStats=()=>owner.client.unsafe(`delete from pg_statistic s using pg_class c join pg_namespace n on n.oid=c.relnamespace where s.starelid=c.oid and n.nspname in ('public','app')`);

it('routing check under forced statistics states',async()=>{
 // A: statistics describe the PREVIOUS tenant (analysed before the reset).
 await setup();await seedScale();await body('warmup');await analyzeAll();await setup();await seedScale();await body('A-stale-previous-tenant');
 // B: statistics describe EMPTY tables (analysed right after the reset, before seeding).
 await resetDb();await analyzeAll();await setup();await seedScale();await body('B-empty-tables');
 // C: fresh statistics of this fixture.
 await setup();await seedScale();await analyzeAll();await body('C-fresh');
 // D: no statistics at all.
 await setup();await seedScale();await dropStats();await body('D-none');
},600_000);
