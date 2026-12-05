/** Programmatic native-account fixtures; no live employee enrollment or acceptance claim.
 * Board bdaae643: the removed Group structure page's option reader was the admission probe. The probe is now the
 * Organization page's Business Unit request (app.request_company_business_unit), which admits its doer through the same
 * app.company_org_hr native-account check: refused with 'HR administration of every company' when the account is not
 * admitted; otherwise sent, or refused for its line (an earlier probe already waits for its check). */
import {randomUUID,createHmac} from 'node:crypto';
import {afterAll,afterEach,beforeAll,beforeEach,expect,it,vi} from 'vitest';
import {sql} from 'drizzle-orm';
import {client,withTenant,type SessionContext} from '../db/client';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {writeRecord} from '../lib/internal-auth/record-store';
import {internalIssuer} from '../lib/internal-auth/config';
import {passwordPolicyKey} from '../lib/password-policy';
import type {Credential} from '../lib/internal-auth/credential';
import {refreshOrganisationAdmission} from '../lib/internal-auth/organisation-admission';
import {organisationAdmissionKey} from '../lib/internal-auth/organisation-admission-proof';
import {BusinessUnitChangeError,decideBusinessUnitChange,requestBusinessUnitChange} from '../core/company-business-unit';
import {pgErrorChain} from '../lib/db-error';
import {publishBusinessUnits} from './helpers/company-business-unit-fixture';
import {todayInKualaLumpur} from '../lib/hr-date';
let b:Base,c:Credential;const master='7'.repeat(64);
beforeAll(migrateTestDb);afterAll(closeAll);afterEach(()=>vi.unstubAllEnvs());
beforeEach(async()=>{
 await resetDb();b=await seedBase();probeUnit=undefined;vi.stubEnv('AUTH_PUBLIC_ORIGIN','https://hr.test');vi.stubEnv('AUTH_SESSION_KEY',master);
 await owner.client`truncate app.organisation_admission_verifier,app.organisation_admission_proof,app.organisation_native_identity_history`;
 await owner.client`insert into app.organisation_admission_verifier(singleton,secret) values(true,${organisationAdmissionKey(master)})`;
 c=await bind(b.adminUserId);
});
async function bind(userId:string):Promise<Credential>{
 const subject=randomUUID(),issuer=internalIssuer(b.tenantId);
 await owner.client`insert into app_external_identity(issuer,subject,app_user_id) values(${issuer},${subject},${userId})`;
 const credential:Credential={subject,tenantId:b.tenantId,issuer,organization:'fixture',username:'fixture',email:'fictional@example.test',emailVerified:true,enabled:true,password:'fictional-auth-fixture',mustChange:false,version:randomUUID(),totpSecret:'FictionalFixtureOnly',lastStep:-1,recoveryHashes:[],passwordChangedAt:Date.now()};
 await writeRecord(client,'credential:'+subject,credential,subject);return credential;
}
async function globalUnit(code:string,ctx=adminCtx(b)){
 const [unit]=await owner.withTenant(ctx,tx=>tx.execute<{id:string}>(sql`insert into business_unit(tenant_id,company_id,code,name,is_global) values(${ctx.tenantId}::uuid,${b.companyId}::uuid,${code},${'Fictional '+code+' unit'},true) returning id`));
 return unit.id;
}
let probeUnit:string|undefined;
const probeLines=async(ctx:SessionContext)=>[{companyId:b.companyId,businessUnitId:probeUnit??=await globalUnit('PROBE',ctx),effectiveOn:todayInKualaLumpur()}];
/** Whether the account is admitted as an HR doer, through the public service (refreshes the native admission first). */
async function admitted(ctx=adminCtx(b)){
 try{await requestBusinessUnitChange(ctx,{lines:await probeLines(ctx),reason:'Fictional admission probe',source:'single'});return true;}
 catch(error){if(error instanceof BusinessUnitChangeError&&error.code==='scope')return false;if(error instanceof BusinessUnitChangeError&&error.code==='lineProblems')return true;throw error;}
}
/** The same admission read straight from the definer with the stored proof (no refresh). */
const requestSql=async(ctx:SessionContext)=>sql`select app.request_company_business_unit(${JSON.stringify({lines:await probeLines(ctx),reason:'Fictional native admission probe',source:'single'})}::jsonb) as batch`;
async function nativeAdmitted(ctx=adminCtx(b)){
 const query=await requestSql(ctx);
 return withTenant(ctx,tx=>tx.execute(query)).then(()=>true,(error:unknown)=>{
  const messages=pgErrorChain(error).map(link=>link.message??'').join(' ');
  if(/HR administration of every company/.test(messages))return false;if(/Some lines cannot be sent/.test(messages))return true;throw error;
 });
}
async function storedProof(userId=b.adminUserId){const [row]=await owner.client`select payload from app.organisation_admission_proof where tenant_id=${b.tenantId} and user_id=${userId}`;return row.payload;}
it('admits a real native account with existing PostgreSQL tenant/user/person IDs and still refuses its suspension',async()=>{
 const tenantId='11111111-1111-1111-1111-111111111111',userId='22222222-2222-2222-2222-222222222222',personId='33333333-3333-3333-3333-333333333333';
 await owner.client`insert into tenant(id,workos_org_id,name) values(${tenantId},${'org_legacy_'+randomUUID()},'Fictional legacy tenant')`;
 await owner.client`insert into person(id,tenant_id,full_name,primary_email) values(${personId},${tenantId},'Fictional legacy administrator','legacy-administrator@admission.test')`;
 await owner.client`insert into app_user(id,tenant_id,workos_user_id,person_id) values(${userId},${tenantId},${'user_legacy_'+randomUUID()},${personId})`;
 await owner.client`insert into role_assignment(tenant_id,app_user_id,company_id,role) values(${tenantId},${userId},null,'hr_admin')`;
 const [company]=await owner.client`insert into company(tenant_id,legal_name) values(${tenantId},'Fictional legacy company') returning id`;
 b={...b,tenantId,adminUserId:userId,companyId:company.id};c=await bind(userId);
 expect(await admitted()).toBe(true);
 expect(await storedProof()).toMatchObject({tenantId,userId,personId,subject:c.subject,available:true});
 await writeRecord(client,'credential:'+c.subject,{...c,suspended:true},c.subject);
 expect(await admitted()).toBe(false);
 expect(await storedProof()).toMatchObject({tenantId,userId,personId,available:false});
});
it('requires canonical native availability; revoked or deleted bindings never become compatibility actors',async()=>{
 expect(await nativeAdmitted()).toBe(false);
 expect(await admitted()).toBe(true);
 await owner.client`update app_external_identity set revoked_at=now() where subject=${c.subject}`;
 expect(await nativeAdmitted()).toBe(false);
 await owner.client`delete from app_external_identity where subject=${c.subject}`;
 expect(await nativeAdmitted()).toBe(false);
 const legacy:SessionContext={...adminCtx(b),userId:await createAppUser(b.tenantId,null,'hr_admin')};
 expect(await admitted(legacy)).toBe(true);
});
it.each([{suspended:true},{enabled:false},{accountActiveUntil:'2000-01-01'},{mustChange:true},{totpSecret:null},{emailVerified:false},{password:null}])('fails closed for unavailable canonical state %j',async change=>{
 await writeRecord(client,'credential:'+c.subject,{...c,...change},c.subject);
 expect(await admitted()).toBe(false);
});
it('invalidates old proofs immediately on ciphertext change, person rebinding or record expiry',async()=>{
 await refreshOrganisationAdmission(adminCtx(b));expect(await nativeAdmitted()).toBe(true);
 await writeRecord(client,'credential:'+c.subject,{...c,suspended:true},c.subject);
 expect(await nativeAdmitted()).toBe(false);
 await writeRecord(client,'credential:'+c.subject,c,c.subject);await refreshOrganisationAdmission(adminCtx(b));
 await owner.client`update app_external_identity set created_at=created_at+interval '1 microsecond' where subject=${c.subject}`;
 expect(await nativeAdmitted()).toBe(false);
 await refreshOrganisationAdmission(adminCtx(b));await owner.client`update app_internal_auth_record set expires_at=now()-interval '1 second' where record_key=${'credential:'+c.subject}`;
 expect(await nativeAdmitted()).toBe(false);
});
it('rejects forged, extra, expired, future and cross-tenant proofs and denies key/cache access',async()=>{
 await refreshOrganisationAdmission(adminCtx(b));const original=await storedProof();
 const submit=(payload:string,signature:string)=>client.unsafe('select app.organisation_admission_submit($1,$2)',[payload,signature]);
 await expect(submit(JSON.stringify({...original,available:true}),'0'.repeat(64))).rejects.toThrow();
 for(const claims of [{...original,expiresAt:Date.now()-1,issuedAt:Date.now()-60001},{...original,issuedAt:Date.now()+100000,expiresAt:Date.now()+100001},{...original,tenantId:randomUUID()},{...original,userId:randomUUID()},{...original,unexpected:true},{...original,purpose:'login'}]){
  const payload=JSON.stringify(claims),signature=createHmac('sha256',organisationAdmissionKey(master)).update(payload).digest('hex');await expect(submit(payload,signature)).rejects.toThrow();
 }
 for(const table of ['organisation_admission_verifier','organisation_admission_proof','organisation_native_identity_history']){
  await expect(client.unsafe('select * from app.'+table)).rejects.toThrow(/permission denied/);
  await expect(client.unsafe('delete from app.'+table)).rejects.toThrow(/permission denied/);
 }
 await expect(withTenant(adminCtx(b),tx=>tx.execute(sql`select app.organisation_actor_account_available(${b.adminUserId}::uuid)`))).rejects.toThrow();
 await expect(withTenant(adminCtx(b),tx=>tx.execute(sql`select * from app.organisation_admission_identity(${randomUUID()}::uuid,null)`))).rejects.toThrow();
 await owner.client`delete from app.organisation_admission_verifier`;
 expect(await nativeAdmitted()).toBe(false);
 await expect(refreshOrganisationAdmission(adminCtx(b))).rejects.toThrow();
});
it('retains admission credential locks through the native transaction commit',async()=>{
 await refreshOrganisationAdmission(adminCtx(b));let release!:()=>void,ready!:()=>void,rejectReady!:(e:unknown)=>void;
 const released=new Promise<void>(r=>{release=r;}),started=new Promise<void>((r,reject)=>{ready=r;rejectReady=reject;});
 const query=await requestSql(adminCtx(b));
 const holding=withTenant(adminCtx(b),async tx=>{await tx.execute(query);ready();await released;});
 void holding.catch(rejectReady);
 try{await started;await expect(client.begin(async tx=>{await tx.unsafe("set local lock_timeout='100ms'");await writeRecord(tx,'credential:'+c.subject,{...c,suspended:true},c.subject);})).rejects.toMatchObject({code:'55P03'});}finally{release();await holding;}
});
it('refreshes exact native doer/checker identities for the Business Unit change and rechecks the checker\'s suspension',async()=>{
 const checkerId=await createAppUser(b.tenantId,null,'hr_admin'),checker={...adminCtx(b),userId:checkerId};const checked=await bind(checkerId);
 const unit=await globalUnit('PROOF');
 const batchId=await requestBusinessUnitChange(adminCtx(b),{lines:[{companyId:b.companyId,businessUnitId:unit,effectiveOn:todayInKualaLumpur()}],reason:'Fictional canonical account change',source:'single'});
 await writeRecord(client,'credential:'+checked.subject,{...checked,suspended:true},checked.subject);
 await expect(decideBusinessUnitChange(checker,{batchId,approve:true,reason:'Independent canonical account review'})).rejects.toMatchObject({code:'samePerson'});
 const [state]=await owner.client`select array_agg(state) states,(select count(*)::int from company_organisation_mapping where tenant_id=${b.tenantId}) mapped from company_organisation_run where batch_id=${batchId}`;
 expect(state).toMatchObject({states:['prepared'],mapped:0});
});

it('honours canonical password expiry, stale proof TTL and exact same-payload replay without renewal',async()=>{
 await refreshOrganisationAdmission(adminCtx(b));const original=await storedProof();
 const payload=JSON.stringify(original),signature=createHmac('sha256',organisationAdmissionKey(master)).update(payload).digest('hex');
 await client.unsafe('select app.organisation_admission_submit($1,$2)',[payload,signature]);
 expect((await storedProof()).expiresAt).toBe(original.expiresAt);
 // The owner installs an already-expired persisted fixture; the runtime has no cache mutation grant.
 await owner.client`update app.organisation_admission_proof set payload=jsonb_set(payload,'{expiresAt}',to_jsonb((${Date.now()-1})::bigint)) where user_id=${b.adminUserId}`;
 expect(await nativeAdmitted()).toBe(false);
 await writeRecord(client,passwordPolicyKey(b.tenantId),{policy:{enabled:true,interval:1,unit:'days'}},null);
 await writeRecord(client,'credential:'+c.subject,{...c,passwordChangedAt:Date.now()-3*86400000},c.subject);
 expect(await admitted()).toBe(false);
});
it('publishes a Business Unit change with two canonical native accounts and refuses a checker whose permission was revoked',async()=>{
 const checkerId=await createAppUser(b.tenantId,null,'hr_admin'),checker={...adminCtx(b),userId:checkerId};await bind(checkerId);
 const first=await globalUnit('NATIVE'),second=await globalUnit('NATIVE-2');
 const {decision}=await publishBusinessUnits(adminCtx(b),checker,{effectiveOn:todayInKualaLumpur(),changes:[{companyId:b.companyId,businessUnitId:first}],reason:'Independent native-account change'});
 expect(decision).toMatchObject({hrChecker:true,retag:'queued'});expect(decision.published).toHaveLength(1);
 const next=await requestBusinessUnitChange(adminCtx(b),{lines:[{companyId:b.companyId,businessUnitId:second,effectiveOn:todayInKualaLumpur()}],reason:'Second fictional native-account change',source:'single'});
 await owner.client`delete from role_assignment where app_user_id=${checkerId}`;
 await expect(decideBusinessUnitChange(checker,{batchId:next,approve:true,reason:'Second independent native-account approval'})).rejects.toBeInstanceOf(BusinessUnitChangeError);
 const [run]=await owner.client`select state from company_organisation_run where batch_id=${next}`;expect(run.state).toBe('prepared');
});

it('binds native proof to the exact current person without creating a forged checker context',async()=>{
 await refreshOrganisationAdmission(adminCtx(b));
 const [person]=await owner.client`insert into person(tenant_id,full_name,primary_email) values(${b.tenantId},'Fictional rebound person',${'rebound-'+randomUUID()+'@admission.test'}) returning id`;
 await owner.client`update app_user set person_id=${person.id} where id=${b.adminUserId}`;
 const current={...adminCtx(b),personId:person.id};
 expect(await nativeAdmitted(current)).toBe(false);
 expect(await admitted(current)).toBe(true);
});

it('closes identity FK insert phantoms until native admission commits through the STABLE options caller',async()=>{
 await refreshOrganisationAdmission(adminCtx(b));
 let release!:()=>void,ready!:()=>void,rejectReady!:(error:unknown)=>void;
 const released=new Promise<void>(resolve=>{release=resolve;}),started=new Promise<void>((resolve,reject)=>{ready=resolve;rejectReady=reject;});
 const issuer=internalIssuer(b.tenantId),subject=randomUUID();
 // The Business Unit request admits its doer through app.company_org_hr, which invokes the VOLATILE native lock helper.
 // Success here proves that the real outer caller can take and retain the admission locks.
 const query=await requestSql(adminCtx(b));
 const holding=withTenant(adminCtx(b),async tx=>{
  const [row]=await tx.execute<{batch:string|null}>(query);
  expect(row.batch).toMatch(/^[0-9a-f-]{36}$/);
  ready();await released;
 });
 void holding.catch(rejectReady);
 try{
  await started;
  await expect(owner.client.begin(async tx=>{
   await tx.unsafe("set local lock_timeout='100ms'");
   await tx`insert into app_external_identity(issuer,subject,app_user_id) values(${issuer},${subject},${b.adminUserId})`;
  })).rejects.toMatchObject({code:'55P03'});
 }finally{release();await holding;}
 // The same FK insert succeeds after commit; the extra live native binding then fails closed.
 await owner.client`insert into app_external_identity(issuer,subject,app_user_id) values(${issuer},${subject},${b.adminUserId})`;
 const [inserted]=await owner.client`select count(*)::int count from app_external_identity where issuer=${issuer} and subject=${subject} and app_user_id=${b.adminUserId}`;
 expect(inserted.count).toBe(1);
 expect(await nativeAdmitted()).toBe(false);
});
