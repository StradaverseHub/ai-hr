/** 7150: the Contract list evaluates company-level rights once per company; 9470: it runs the
 * per-case check only for superior and People Business Partner candidate cases. It must return exactly what the
 * original 6314 list returned, for every kind of access, must not run the permission check once per case for a user
 * whose company rights already permit every case, and must run it only for a superior's reports and a PBP's
 * companies otherwise. The original list is recreated from its own migration source, and every page is also compared
 * with the 7150 body that 9470 keeps, owner-only, for rollback. */
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import {closeAll,migrateTestDb,resetDb,seedBase,setModule,createAppUser,entitledCtx,owner,type Base} from './harness';
import {v9Setup} from '../packs/lifecycle/service';
import {automationBusinessPartnerWorkspace,saveAutomationBusinessPartners} from '../packs/automation/service';

let b:Base;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();await setModule(b.tenantId,'lifecycle','active');});

const ORACLE='app.contract_shared_page_6314_oracle';
function originalListSource(){
 const migration=readFileSync(new URL('../db/migrations/6314_contract_shared_projections.sql',import.meta.url),'utf8');
 const head='CREATE FUNCTION app.contract_shared_page(';
 const start=migration.indexOf(head),end=migration.indexOf('$$;',start)+3;
 const statement=migration.slice(start,end);
 if(!statement.includes("WHERE app.contract_shared_case_permitted(c.id,'view') AND"))throw Error('The original 6314 Contract list oracle changed');
 return statement.replace(head,`CREATE FUNCTION ${ORACLE}(`);
}
async function withOracle<T>(fn:()=>Promise<T>):Promise<T>{
 await owner.client.unsafe(originalListSource());
 try{return await fn();}finally{await owner.client.unsafe(`DROP FUNCTION ${ORACLE}(text,integer,integer)`);}
}
type Page={rows:{id:string;companyId:string}[]};
async function pages(userId:string,search:string,limit:number,offset:number,againstOriginal=true){
 return owner.client.begin(async connection=>{
  await connection`select set_config('app.tenant_id',${b.tenantId},true),set_config('app.user_id',${userId},true),set_config('jit','off',true)`;
  const [live]=await connection<{page:Page}[]>`select app.contract_shared_page(${search},${limit},${offset}) as page`;
  const original=againstOriginal?(await connection.unsafe<{page:Page}[]>(`select ${ORACLE}($1,$2,$3) as page`,[search,limit,offset]))[0].page:undefined;
  const [kept]=await connection<{page:Page}[]>`select app.contract_shared_page_7150(${search},${limit},${offset}) as page`;
  return {live:live.page,original,kept:kept.page};
 });
}

async function company(name:string,parent:string|null=null){
 const [row]=await owner.db.execute<{id:string}>(sql`insert into company(tenant_id,legal_name,parent_company_id) values(${b.tenantId}::uuid,${name},${parent}::uuid) returning id`);return row.id;
}
async function employee(name:string,companyId:string){
 const [p]=await owner.db.execute<{id:string}>(sql`insert into person(tenant_id,full_name,primary_email) values(${b.tenantId}::uuid,${name},${randomUUID()+'@rights.test'}) returning id`);
 const [e]=await owner.db.execute<{id:string}>(sql`insert into employment(tenant_id,person_id,company_id,hired_on,employee_code,contract_start_date,contract_end_date,contract_number)
  values(${b.tenantId}::uuid,${p.id}::uuid,${companyId}::uuid,'2020-01-01'::date,${'R-'+randomUUID().slice(0,8)},'2026-01-01'::date,'2027-12-31'::date,2) returning id`);
 return {personId:p.id,employmentId:e.id};
}
async function contractCase(employmentId:string,companyId:string,number:string){
 const [term]=await owner.db.execute<{id:string}>(sql`insert into contract_term(id,tenant_id,company_id,employment_id,version,kind,start_on,end_on,source_revision)
  values(gen_random_uuid(),${b.tenantId}::uuid,${companyId}::uuid,${employmentId}::uuid,1,'project','2026-01-01'::date,'2027-12-31'::date,'rights-fixture') returning id`);
 await owner.db.execute(sql`insert into contract_case(id,tenant_id,company_id,employment_id,term_id,number,revision,data)
  values(gen_random_uuid(),${b.tenantId}::uuid,${companyId}::uuid,${employmentId}::uuid,${term.id}::uuid,${number},1,
   jsonb_build_object('revision',1,'state','upcoming','term',jsonb_build_object('startOn','2026-01-01','endOn','2027-12-31'),'decision',NULL,'decisionDraft',NULL))`);
}
async function user(name:string,companyId:string){
 const person=await employee(name,companyId);
 return {...person,userId:await createAppUser(b.tenantId,person.personId,'employee')};
}
// Canonical People Business Partner responsibility, saved through the real Business Partner service.
async function businessPartners(adminPersonId:string,rules:{userId:string;rules:{company:string[]}}[]){
 const ctx={...await entitledCtx(b),personId:adminPersonId};
 await v9Setup(ctx);
 const partners=await automationBusinessPartnerWorkspace(ctx);
 if(!partners)throw Error('The Business Partner workspace is unavailable');
 await saveAutomationBusinessPartners(ctx,{expectedRevision:partners.revision,rules,reason:'Configure fictional Contract list Business Partner responsibility'});
}
async function pbpRole(userId:string,companyId:string,revoked=false){
 await owner.db.execute(sql`insert into contract_role_assignment(tenant_id,company_id,user_id,role,valid_from,revoked_at,revoked_by,created_by)
  values(${b.tenantId}::uuid,${companyId}::uuid,${userId}::uuid,'pbp','2020-01-01'::date,${revoked?sql`now()`:sql`null`},${revoked?b.adminUserId:null}::uuid,${b.adminUserId}::uuid)`);
}
type Calls={permitted:number;casePermitted:number;rows:number};
// Machine-speed independent: calls of the shared permission functions made by one first-page read of one row (the
// list returns one extra row to signal a next page).
/** Counted with the joins in the order the function writes them (join_collapse_limit 1). Left free, PostgreSQL may put the
 *  per-employment check before the join to the employment, depending on whether autovacuum has analysed the fixture yet: the
 *  case whose employment moved company is then checked as well, and one call more is counted for the same list. */
async function listCalls(userId:string):Promise<Calls>{
 return owner.client.begin(async connection=>{
  await connection`select set_config('app.tenant_id',${b.tenantId},true),set_config('app.user_id',${userId},true),set_config('jit','off',true),set_config('join_collapse_limit','1',true),set_config('track_functions','all',true)`;
  const count=async()=>Object.fromEntries((await connection<{funcname:string;calls:number}[]>`select funcname,sum(calls)::int as calls from pg_stat_xact_user_functions where schemaname='app' and funcname in('contract_shared_permitted','contract_shared_case_permitted') group by funcname`).map(row=>[row.funcname,row.calls]));
  const before=await count();
  const [page]=await connection<{page:Page}[]>`select app.contract_shared_page('',1,0) as page`;
  const after=await count();
  return {permitted:(after.contract_shared_permitted??0)-(before.contract_shared_permitted??0),casePermitted:(after.contract_shared_case_permitted??0)-(before.contract_shared_case_permitted??0),rows:page.page.rows.length};
 });
}
async function grant(userId:string,permissions:string[],scope:{companyId?:string;groupId?:string},extra:{validTo?:string;revoked?:boolean}={}){
 const roleId=randomUUID();
 await owner.db.execute(sql`insert into contract_access_role(tenant_id,id,name,permissions,updated_by) values(${b.tenantId}::uuid,${roleId}::uuid,${'Rights '+roleId.slice(0,8)},${`{${permissions.join(',')}}`}::text[],${b.adminUserId}::uuid)`);
 await owner.db.execute(sql`insert into contract_access_member(tenant_id,role_id,user_id,company_id,business_group_id,valid_from,valid_to,revoked_at,created_by)
  values(${b.tenantId}::uuid,${roleId}::uuid,${userId}::uuid,${scope.companyId??null}::uuid,${scope.groupId??null}::uuid,'2020-01-01'::date,${extra.validTo??null}::date,${extra.revoked?sql`now()`:sql`null`},${b.adminUserId}::uuid)`);
}

class RolledBack extends Error{}
const LIST_7150_SHA256='ce1371da52a6b502f68391f3e670acc28f320cbb316afee2ca7c2b902fae679c';
type FunctionRow={sha:string;definer:boolean;volatility:string;config:string[]|null;owner:string;args:string;returns:string;cost:number;parallel:string;strict:boolean;appExecute:boolean;publicExecute:boolean};
async function functionRow(connection:typeof owner.client,signature:string):Promise<FunctionRow>{
 const [row]=await connection<FunctionRow[]>`select encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') as sha,p.prosecdef as definer,p.provolatile::text as volatility,
  p.proconfig as config,pg_get_userbyid(p.proowner) as owner,pg_get_function_arguments(p.oid) as args,format_type(p.prorettype,null) as returns,
  p.procost::float8 as cost,p.proparallel::text as parallel,p.proisstrict as strict,has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as "appExecute",
  exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') as "publicExecute"
  from pg_proc p where p.oid=to_regprocedure(${signature})`;
 return row;
}

describe('Contract list function (9470)',()=>{
 it('changes only the body, and keeps the exact 7150 body owner-only for rollback',async()=>{
  const live=await functionRow(owner.client,'app.contract_shared_page(text,integer,integer)'),kept=await functionRow(owner.client,'app.contract_shared_page_7150(text,integer,integer)');
  const [{definerOwner}]=await owner.client<{definerOwner:string}[]>`select pg_get_userbyid(proowner) as "definerOwner" from pg_proc where oid='app.contract_shared_permitted(text,uuid,uuid,uuid)'::regprocedure`;
  const attributes={definer:true,volatility:'s',config:['search_path=pg_catalog, public, pg_temp'],owner:definerOwner,
   args:"p_search text DEFAULT ''::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0",returns:'jsonb',cost:100,parallel:'u',strict:false};
  expect(live).toMatchObject({...attributes,appExecute:true,publicExecute:false});
  expect(live.sha).not.toBe(LIST_7150_SHA256);
  expect(kept).toEqual({...attributes,sha:LIST_7150_SHA256,appExecute:false,publicExecute:false});
  // Rollback is one statement: the list recreated from the kept body (shown in a transaction that is rolled back).
  let restored:FunctionRow|undefined;
  await owner.client.begin(async connection=>{
   const [{src}]=await connection<{src:string}[]>`select prosrc as src from pg_proc where oid='app.contract_shared_page_7150(text,integer,integer)'::regprocedure`;
   await connection.unsafe(`CREATE OR REPLACE FUNCTION app.contract_shared_page(p_search text DEFAULT '',p_limit integer DEFAULT 50,p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $rollback$${src}$rollback$`);
   restored=await functionRow(connection as unknown as typeof owner.client,'app.contract_shared_page(text,integer,integer)');
   throw new RolledBack();
  }).catch((error:unknown)=>{if(!(error instanceof RolledBack))throw error;});
  expect(restored).toEqual({...live,sha:LIST_7150_SHA256});
  expect((await functionRow(owner.client,'app.contract_shared_page(text,integer,integer)')).sha).toBe(live.sha);
 });
});

describe('Contract list company rights (7150)',()=>{
 it('returns exactly the original 6314 list for every kind of Contract access',async()=>{
  const [admin]=await owner.db.execute<{id:string}>(sql`insert into person(tenant_id,full_name,primary_email) values(${b.tenantId}::uuid,'Fictional rights administrator',${randomUUID()+'@rights.test'}) returning id`);
  await owner.db.execute(sql`update app_user set person_id=${admin.id}::uuid where tenant_id=${b.tenantId}::uuid and id=${b.adminUserId}::uuid`);
  const group=await company('Fictional Rights Group'),first=await company('Fictional Rights S1',group),second=await company('Fictional Rights S2',group),other=await company('Fictional Rights C3');
  const cases:Record<string,string[]>={};let n=0;
  for(const [label,companyId] of [['group',group],['first',first],['second',second],['other',other]] as const){
   cases[label]=[];
   for(let i=0;i<3;i++){const e=await employee(`Fictional rights ${label} ${i}`,companyId);await contractCase(e.employmentId,companyId,`CT-R-${++n}`);cases[label].push(e.employmentId);}
  }
  // A case whose employment has since moved company is not company-current and is not listed by either source.
  const moved=await employee('Fictional rights moved',first);await contractCase(moved.employmentId,first,'CT-R-moved');
  await owner.db.execute(sql`update employment set company_id=${second}::uuid where id=${moved.employmentId}::uuid`);
  // A blacklisted employment is filtered by both.
  const blacklisted=await employee('Fictional rights blacklisted',other);await contractCase(blacklisted.employmentId,other,'CT-R-blacklisted');
  await owner.db.execute(sql`update employment set blacklisted_at=now() where id=${blacklisted.employmentId}::uuid`);

  const firstMember=await user('Fictional rights first member',b.companyId);await grant(firstMember.userId,['view'],{companyId:first});
  const groupMember=await user('Fictional rights group member',b.companyId);await grant(groupMember.userId,['view'],{groupId:group});
  const revoked=await user('Fictional rights revoked member',b.companyId);await grant(revoked.userId,['view'],{companyId:second},{revoked:true});
  const expired=await user('Fictional rights expired member',b.companyId);await grant(expired.userId,['view'],{companyId:other},{validTo:'2021-12-31'});
  const templates=await user('Fictional rights templates member',b.companyId);await grant(templates.userId,['templates'],{companyId:other});
  const tenantWide=await user('Fictional rights tenant member',b.companyId);await grant(tenantWide.userId,['view'],{});
  // The superior has no company rights: every case they see comes from the per-employment check.
  const superior=await user('Fictional rights superior',second);
  for(const subordinate of [cases.second[0],cases.other[0],cases.first[1]])
   await owner.db.execute(sql`insert into reporting_line(tenant_id,subordinate_employment_id,manager_employment_id,line_type,valid_from) values(${b.tenantId}::uuid,${subordinate}::uuid,${superior.employmentId}::uuid,'administrative','2020-01-01'::date)`);
  await owner.db.execute(sql`insert into contract_shared_settings(tenant_id,company_id,superior_enabled,updated_by) values(${b.tenantId}::uuid,${other}::uuid,false,${b.adminUserId}::uuid)`);
  await owner.db.execute(sql`insert into contract_shared_settings(tenant_id,company_id,superior_permissions,updated_by) values(${b.tenantId}::uuid,${first}::uuid,'{decide}'::text[],${b.adminUserId}::uuid)`);
  const nobody=await user('Fictional rights nobody',b.companyId);
  const blank=await user('   ',b.companyId);await grant(blank.userId,['view'],{companyId:first});
  // People Business Partners have no company rights either: the canonical PBP of the first company with a live
  // assignment sees its cases; a PBP assignment without the canonical responsibility, and a canonical responsibility
  // whose assignment is revoked, see none.
  const pbp=await user('Fictional rights PBP',b.companyId),pbpNotCanonical=await user('Fictional rights PBP not canonical',b.companyId),pbpRevoked=await user('Fictional rights PBP revoked',b.companyId);
  await businessPartners(admin.id,[{userId:pbp.userId,rules:{company:[first]}},{userId:pbpRevoked.userId,rules:{company:[second]}}]);
  await pbpRole(pbp.userId,first);await pbpRole(pbpNotCanonical.userId,other);await pbpRole(pbpRevoked.userId,second,true);

  const users={admin:b.adminUserId,firstMember:firstMember.userId,groupMember:groupMember.userId,revoked:revoked.userId,expired:expired.userId,
   templates:templates.userId,tenantWide:tenantWide.userId,superior:superior.userId,nobody:nobody.userId,blank:blank.userId,
   pbp:pbp.userId,pbpNotCanonical:pbpNotCanonical.userId,pbpRevoked:pbpRevoked.userId};
  const counts:Record<string,number>={};
  await withOracle(async()=>{
   for(const [label,userId] of Object.entries(users))for(const [search,limit,offset] of [['',100,0],['',2,1],['Rights S1',100,0],['rights other',100,0]] as const){
    const {live,original,kept}=await pages(userId,search,limit,offset);
    expect(live,`${label} ${search} ${limit}/${offset}`).toEqual(original);expect(live,`${label} ${search} ${limit}/${offset} against 7150`).toEqual(kept);
    if(search===''&&limit===100)counts[label]=live.rows.length;
   }
  });
  // The comparison exercised every branch: company grants (admin, members) and the per-employment superior and PBP grants.
  expect(counts).toEqual({admin:12,firstMember:3,groupMember:9,revoked:0,expired:0,templates:0,tenantWide:12,superior:1,nobody:0,blank:0,pbp:3,pbpNotCanonical:0,pbpRevoked:0});
  // Only candidate cases reach the per-employment check: none for a user with neither reports nor a PBP assignment,
  // the superior's three reports, and the three company-current cases of each PBP assignment's company.
  expect(await listCalls(nobody.userId)).toEqual({permitted:4,casePermitted:0,rows:0});
  expect(await listCalls(superior.userId)).toEqual({permitted:4+3,casePermitted:0,rows:1});
  expect(await listCalls(pbp.userId)).toEqual({permitted:4+3,casePermitted:0,rows:2});
  expect(await listCalls(pbpNotCanonical.userId)).toEqual({permitted:4+3,casePermitted:0,rows:0});
  expect(await listCalls(pbpRevoked.userId)).toEqual({permitted:4,casePermitted:0,rows:0});
 });

 it('checks company rights once per company, and case-level permission only for superior and PBP candidate cases',async()=>{
  await owner.db.execute(sql`
   with companies as (
    insert into company(tenant_id,legal_name) select ${b.tenantId}::uuid,'Rights scale company '||lpad(n::text,2,'0') from generate_series(1,70) n returning id,legal_name
   ), numbered as materialized(select id,row_number() over(order by legal_name) as n from companies), fixture as materialized(
    select series.n,gen_random_uuid() as person_id,gen_random_uuid() as employment_id,gen_random_uuid() as term_id,c.id as company_id
    from generate_series(1,1000) series(n) join numbered c on c.n=((series.n-1)%70)+1
   ), people as (
    insert into person(id,tenant_id,full_name,primary_email) select person_id,${b.tenantId}::uuid,'Rights scale employee '||lpad(n::text,4,'0'),'rights-scale-'||n||'@rights.test' from fixture
   ), employments as (
    insert into employment(id,tenant_id,person_id,company_id,hired_on,employee_code,contract_start_date,contract_end_date,contract_number)
    select employment_id,${b.tenantId}::uuid,person_id,company_id,'2026-01-01'::date,'RS-'||n,'2026-01-01'::date,'2027-12-31'::date,4 from fixture
   ), terms as (
    insert into contract_term(id,tenant_id,company_id,employment_id,version,kind,start_on,end_on,source_revision)
    select term_id,${b.tenantId}::uuid,company_id,employment_id,1,'project','2026-01-01'::date,'2027-12-31'::date,'rights-scale' from fixture
   )
   insert into contract_case(id,tenant_id,company_id,employment_id,term_id,number,revision,data)
   select gen_random_uuid(),${b.tenantId}::uuid,company_id,employment_id,term_id,'CT-RS-'||lpad(n::text,4,'0'),1,
    jsonb_build_object('revision',1,'state','upcoming','term',jsonb_build_object('startOn','2026-01-01','endOn','2027-12-31'),'decision',NULL,'decisionDraft',NULL) from fixture`);
  const [admin]=await owner.db.execute<{id:string}>(sql`insert into person(tenant_id,full_name,primary_email) values(${b.tenantId}::uuid,'Fictional rights administrator',${randomUUID()+'@rights.test'}) returning id`);
  await owner.db.execute(sql`update app_user set person_id=${admin.id}::uuid where tenant_id=${b.tenantId}::uuid and id=${b.adminUserId}::uuid`);
  const [scale]=await owner.db.execute<{id:string}>(sql`select id from company where tenant_id=${b.tenantId}::uuid and legal_name='Rights scale company 07'`);
  const member=await user('Fictional rights scale member',b.companyId);await grant(member.userId,['view'],{companyId:scale.id});
  // A superior of three employees in three companies, and the canonical PBP of the 15 cases of company 07.
  const superior=await user('Fictional rights scale superior',b.companyId);
  await owner.db.execute(sql`insert into reporting_line(tenant_id,subordinate_employment_id,manager_employment_id,line_type,valid_from)
   select ${b.tenantId}::uuid,e.id,${superior.employmentId}::uuid,'administrative','2020-01-01'::date from employment e where e.tenant_id=${b.tenantId}::uuid and e.employee_code in('RS-1','RS-2','RS-3')`);
  const pbp=await user('Fictional rights scale PBP',b.companyId);
  await businessPartners(admin.id,[{userId:pbp.userId,rules:{company:[scale.id]}}]);await pbpRole(pbp.userId,scale.id);
  await owner.client.unsafe('analyze');
  // Exact results at the 70-company shape, for every kind of access, first and last pages: every persona against the
  // kept 7150 body, and the company-grant personas also against the original 6314 list (the small fixture above
  // compares every persona with both; the superior and PBP original pages would only repeat its per-case work).
  const firstPage:Record<string,number>={};
  await withOracle(async()=>{
   for(const [userId,againstOriginal] of [[b.adminUserId,true],[member.userId,true],[superior.userId,false],[pbp.userId,false]] as const)for(const offset of [0,950]){
    const {live,original,kept}=await pages(userId,'',100,offset,againstOriginal);
    if(againstOriginal)expect(live,`${userId} ${offset}`).toEqual(original);
    expect(live,`${userId} ${offset} against 7150`).toEqual(kept);
    if(offset===0)firstPage[userId]=live.rows.length;
   }
  });
  expect({member:firstPage[member.userId],superior:firstPage[superior.userId],pbp:firstPage[pbp.userId]}).toEqual({member:15,superior:3,pbp:15});
  // Machine-speed independent: one company-level check per company with cases, and a case-level check only for
  // candidate cases: none for the administrator and the one-company member (previously about 985 for the member),
  // the superior's three reports, and the PBP company's 15 cases.
  expect({admin:await listCalls(b.adminUserId),member:await listCalls(member.userId),superior:await listCalls(superior.userId),pbp:await listCalls(pbp.userId)})
   .toEqual({admin:{permitted:70,casePermitted:0,rows:2},member:{permitted:70,casePermitted:0,rows:2},superior:{permitted:73,casePermitted:0,rows:2},pbp:{permitted:85,casePermitted:0,rows:2}});
 },180_000);
});
