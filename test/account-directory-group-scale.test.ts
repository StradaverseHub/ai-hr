/** Security Center > Users account directory at group scale (migration 8770, app.account_directory_records, and
 * readManagedAccountDirectory in core/account-management.ts). Real database, fictional people: the 71-company /
 * 1,000-employment group fixture (test/helpers/ai-centre-scale-fixture.ts), every fixture person given an embedded HR
 * login with a sealed credential, plus the edge cases the old per-login reader handled one by one. It proves
 * (docs/SCALE-AND-RELEASE-RULES.md rules 1-3):
 *  - one statement: the whole list is read in one tenant transaction with one directory statement, and 25 logins cost
 *    the same statements as every login; no app.account_management_subject or per-record read is sent;
 *  - no lock: the read takes no advisory lock and no row lock (the old reader's probe shows both), and it finishes while
 *    another session holds the exclusive Access configuration lock;
 *  - same scope results: for the group administrator ("All companies"), a company-by-company administrator of all 71
 *    companies, a one-company administrator and a company administrator whose people also work elsewhere, the new
 *    reader returns exactly what the previous per-login reader returned (kept below as `previousDirectory`), and both
 *    match an independent expectation built from the fixture's own facts;
 *  - nothing for a non-administrator, for another sign-in provider or for an empty or malformed list. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import * as schema from '../db/schema';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {readManagedAccountDirectory,authSql,type ManagedDirectoryAccount} from '../core/account-management';
import {internalIssuer} from '../lib/internal-auth/config';
import {encryptRecord} from '../lib/internal-auth/crypto';
import {readRecord} from '../lib/internal-auth/record-store';
import type {Credential} from '../lib/internal-auth/credential';
import {recoveryExemptionActive,accountAvailable,type RecoveryExemption} from '../lib/internal-auth/account-state';
import {recoveryExemptionKey} from '../lib/internal-auth/recovery-exemption';
import {closeAll,harnessSnapshot,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';

const DAY=86_400_000;
let b:Base,fixture:ScaleFixture,issuer:string,crossCompany:SessionContext,regionCompanies:string[];
type Login={id:string;personId:string|null;companies:string[];outsideRole:string|null;listed:boolean;expected?:ManagedDirectoryAccount};
const logins:Login[]=[];

/** The reader this migration replaces, verbatim apart from its name: one locking definer call and record reads per login. */
async function previousDirectory(ctx:SessionContext,userIds:string[]){
 const result:Record<string,ManagedDirectoryAccount>={};
 await withTenant(ctx,async tx=>{
  const auth=authSql(tx),now=Date.now();
  for(const id of [...new Set(userIds)].sort()){
   const [identity]=await tx.execute(sql`select app.account_management_subject(${id}::uuid,${issuer}) subject`) as unknown as {subject:string|null}[];
   if(!identity?.subject)continue;
   const c=await readRecord<Credential>(auth,`credential:${identity.subject}`);
   if(!c||c.subject!==identity.subject||c.tenantId!==ctx.tenantId||c.issuer!==issuer)continue;
   const exemption=await readRecord<RecoveryExemption>(auth,recoveryExemptionKey(c.subject));
   result[id]={username:c.username,status:!c.enabled?'preparing':c.pendingActivation?'pending':c.suspended?'suspended':!accountAvailable(c)?'expired':'active',
    activeUntil:c.accountActiveUntil??null,exemptionUntil:exemption&&recoveryExemptionActive(exemption,now)?exemption.expiresAt:null};
  }
 });
 return result;
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 vi.stubEnv('AUTH_PROVIDER','internal');vi.stubEnv('AUTH_PUBLIC_ORIGIN','https://hr.test');vi.stubEnv('AUTH_SESSION_KEY','9'.repeat(64));
 vi.stubEnv('AUTH_DEFAULT_ORGANIZATION','alpha');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 issuer=internalIssuer(b.tenantId);
 const people=await owner.db.execute(sql`select p.id::text person_id,array_agg(e.company_id::text order by e.company_id) companies
  from person p join employment e on e.person_id=p.id and e.tenant_id=p.tenant_id
  where p.tenant_id=${b.tenantId}::uuid and p.full_name like 'Fictional Person %' group by p.id order by min(e.employee_code)`) as unknown as {person_id:string;companies:string[]}[];
 expect(people.length).toBe(1000);
 const other=fixture.operatingCompanyIds.filter(id=>id!==fixture.singleCompanyId);
 // Every 37th person also works in a second company; every 41st login holds a company role in another company.
 const second=people.flatMap((p,i)=>i%37===10?[{personId:p.person_id,companyId:p.companies[0]===other[i%other.length]?other[(i+1)%other.length]:other[i%other.length]}]:[]);
 await owner.db.insert(schema.employment).values(second.map((s,k)=>({tenantId:b.tenantId,personId:s.personId,companyId:s.companyId,employeeCode:`FX-2ND-${k}`,hiredOn:'2023-01-01'})));
 for(const s of second)people.find(p=>p.person_id===s.personId)!.companies.push(s.companyId);
 // A few logins only group administration manages: no person, and a person with no employment.
 const [external]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional External Visitor',primaryEmail:`${randomUUID()}@fixture.test`}).returning({id:schema.person.id});
 const rows=[...people.map(p=>({personId:p.person_id as string|null,companies:p.companies})),{personId:null,companies:[]},{personId:external.id,companies:[]}];
 const users=await owner.db.insert(schema.appUser).values(rows.map(r=>({tenantId:b.tenantId,workosUserId:`user_${randomUUID()}`,personId:r.personId}))).returning({id:schema.appUser.id});
 const identities:(typeof schema.appExternalIdentity.$inferInsert)[]=[],records:{key:string;owner:string;sealed:string;expires:Date|null}[]=[],roles:(typeof schema.roleAssignment.$inferInsert)[]=[];
 const now=Date.now();
 users.forEach((u,i)=>{
  const row=rows[i],subject=randomUUID(),login:Login={id:u.id,personId:row.personId,companies:row.companies,outsideRole:null,listed:true};
  logins.push(login);
  if(i%41===11){login.outsideRole=other[(i+5)%other.length];roles.push({tenantId:b.tenantId,appUserId:u.id,role:'hr_admin',companyId:login.outsideRole});}
  if(i%23===7){identities.push({issuer,subject,appUserId:u.id,revokedAt:new Date()});return;}          // revoked identity: absent
  if(i%53===8){identities.push({issuer:'https://keycloak.example.test/realms/fictional',subject,appUserId:u.id});return;} // another provider: absent
  identities.push({issuer,subject,appUserId:u.id});
  if(i%29===8)return;                                                                                   // no credential: absent
  const c:Credential={subject,tenantId:i%31===9?randomUUID():b.tenantId,issuer,organization:'alpha',username:`fictional.${i}`,email:`fictional.${i}@fixture.test`,
   emailVerified:true,enabled:i%10!==3,password:null,mustChange:false,version:randomUUID(),totpSecret:null,lastStep:-1,recoveryHashes:[],
   ...(i%10===1?{suspended:true}:{}),...(i%10===2?{accountActiveUntil:'2020-01-31'}:i%10===5?{accountActiveUntil:'2099-12-31'}:{}),...(i%10===4?{pendingActivation:true}:{})};
  const sealedExpired=i%43===12;                                                                         // sealed expiry passed: absent
  records.push({key:`credential:${subject}`,owner:subject,sealed:encryptRecord(c,`credential:${subject}`,sealedExpired?now-DAY:null),expires:null});
  if(i%31===9||sealedExpired)return;                                                                     // other tenant: absent
  let exemptionUntil:number|null=null;
  if(i%17===5){const e:RecoveryExemption={purpose:'password-reset',expiresAt:now+2*DAY,reason:'Fictional lost phone'};exemptionUntil=e.expiresAt;
   records.push({key:recoveryExemptionKey(subject),owner:subject,sealed:encryptRecord(e,recoveryExemptionKey(subject),e.expiresAt+30*DAY),expires:new Date(e.expiresAt+30*DAY)});}
  if(i%17===6){const e:RecoveryExemption={purpose:'password-reset',expiresAt:now-DAY,reason:'Fictional ended pause'};
   records.push({key:recoveryExemptionKey(subject),owner:subject,sealed:encryptRecord(e,recoveryExemptionKey(subject),e.expiresAt+30*DAY),expires:new Date(e.expiresAt+30*DAY)});}
  if(i%17===7){const e:RecoveryExemption={purpose:'password-reset',expiresAt:now+DAY,reason:'Fictional row past its store expiry'};
   records.push({key:recoveryExemptionKey(subject),owner:subject,sealed:encryptRecord(e,recoveryExemptionKey(subject),null),expires:new Date(now-DAY)});}
  login.expected={username:c.username,status:!c.enabled?'preparing':c.pendingActivation?'pending':c.suspended?'suspended':c.accountActiveUntil==='2020-01-31'?'expired':'active',
   activeUntil:c.accountActiveUntil??null,exemptionUntil};
 });
 for(let k=0;k<identities.length;k+=500)await owner.db.insert(schema.appExternalIdentity).values(identities.slice(k,k+500));
 for(let k=0;k<records.length;k+=500)await owner.db.execute(sql`insert into app_internal_auth_record(record_key,owner_id,sealed,expires_at)
  select * from jsonb_to_recordset(${JSON.stringify(records.slice(k,k+500))}::jsonb) as r(key text,owner uuid,sealed text,expires timestamptz)`);
 await owner.db.insert(schema.roleAssignment).values(roles);
 // A company administrator of one regional holding company (and so of its operating companies), some of whose people
 // the fixture also employs elsewhere.
 const region=fixture.companyIds[1];
 regionCompanies=(await owner.db.execute(sql`with recursive tree as (select id from company where id=${region}::uuid
   union select c.id from company c join tree t on c.parent_company_id=t.id) select id::text from tree`) as unknown as {id:string}[]).map(r=>r.id);
 expect(regionCompanies.length).toBeGreaterThan(5);
 const [cp]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Cross Company Administrator XCA1',primaryEmail:`${randomUUID()}@fixture.test`}).returning({id:schema.person.id});
 await owner.db.insert(schema.employment).values({tenantId:b.tenantId,personId:cp.id,companyId:region,employeeCode:'FX-XCA1',hiredOn:'2020-01-01'});
 const [cu]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:`user_${randomUUID()}`,personId:cp.id}).returning({id:schema.appUser.id});
 await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:cu.id,role:'hr_admin',companyId:region});
 crossCompany={...fixture.personas.single,userId:cu.id,personId:cp.id,grants:[{role:'hr_admin',companyId:region}]};
 await owner.db.execute(sql`analyze public.app_user,public.app_external_identity,public.app_internal_auth_record,public.role_assignment,public.employment`);
},300_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});

const ids=()=>logins.map(l=>l.id);
/** Independent expectation: the 2106 scope rule written over the fixture's own facts, then the credential checks. */
function expected(companies:readonly string[]|'all'){
 const out:Record<string,ManagedDirectoryAccount>={};
 for(const l of logins){
  if(!l.expected)continue;
  if(companies!=='all'&&(!l.personId||!l.companies.length||l.companies.some(c=>!companies.includes(c))||(l.outsideRole!==null&&!companies.includes(l.outsideRole))))continue;
  out[l.id]=l.expected;
 }
 return out;
}

describe('Security Center > Users account directory at group scale (migration 8770)',()=>{
 it('returns the same logins and facts as the previous per-login reader for every administrator scope',async()=>{
  const cases:[string,SessionContext,readonly string[]|'all'][]=[
   ['group',fixture.personas.group,'all'],
   ['every company one by one',fixture.personas.multi,fixture.companyIds],
   ['one company',fixture.personas.single,[fixture.singleCompanyId]],
   ['one regional company and its companies, with people elsewhere',crossCompany,regionCompanies],
  ];
  for(const [name,ctx,companies] of cases){
   const now=await readManagedAccountDirectory(ctx,ids()),before=await previousDirectory(ctx,ids());
   expect(Object.keys(now).length,name).toBeGreaterThan(0);
   expect(now,name).toEqual(before);
   expect(now,name).toEqual(expected(companies));
  }
  // The group sees every kind of status and an active pause; the scoped reads are strict subsets of it.
  const all=await readManagedAccountDirectory(fixture.personas.group,ids());
  expect(new Set(Object.values(all).map(a=>a.status))).toEqual(new Set(['active','suspended','expired','preparing','pending']));
  expect(Object.values(all).filter(a=>a.exemptionUntil!==null).length).toBeGreaterThan(10);
  expect(Object.keys(all).length).toBeLessThan(logins.length);
  const one=await readManagedAccountDirectory(fixture.personas.single,ids()),cross=await readManagedAccountDirectory(crossCompany,ids());
  expect(Object.keys(one).length).toBeLessThan(Object.keys(all).length);
  // Some of the region's people also work elsewhere, or hold a role elsewhere, and are left out for its administrator.
  expect(Object.keys(cross).length).toBeGreaterThan(0);
  expect(logins.filter(l=>l.expected&&l.companies.some(c=>regionCompanies.includes(c))&&!(l.id in cross)).length).toBeGreaterThan(0);
  // 9.7 s in focused run 48116770069, almost all of it the previous per-login reader (4 x 1,002 locking calls); about 3x.
 },30_000);

 it('reads the whole list in one statement, the same for 25 logins as for every login',async()=>{
  const small=await observeStatements(()=>readManagedAccountDirectory(fixture.personas.group,ids().slice(0,25)));
  const large=await observeStatements(()=>readManagedAccountDirectory(fixture.personas.group,ids()));
  for(const run of [small,large]){
   expect(run.transactions).toBe(1);
   expect(run.statements.filter(s=>/account_directory_records/.test(s.sql))).toHaveLength(1);
   expect(run.statements.filter(s=>/account_management_subject|internal_auth_read|pg_advisory|for update/i.test(s.sql))).toEqual([]);
  }
  expect(large.statements.length).toBe(small.statements.length);
  expect(Object.keys(large.result).length).toBeGreaterThan(800);
  console.log('ACCOUNT_DIRECTORY '+JSON.stringify({logins:logins.length,returned:Object.keys(large.result).length,statements:large.statements.length,ms:Math.round(large.ms)}));
 });

 it('takes no advisory or row lock, and is not blocked by an Access configuration editor',async()=>{
  const lockProbe=(read:(tx:Tx)=>Promise<unknown>)=>withTenant(fixture.personas.group,async tx=>{
   await read(tx);
   return await tx.execute(sql`select locktype,mode from pg_locks where pid=pg_backend_pid() and (locktype='advisory' or mode='RowShareLock') order by 1,2`) as unknown as {locktype:string;mode:string}[];
  });
  const sample=`{${ids().slice(0,50).join(',')}}`;
  // Whatever the tenant transaction's own setup holds is the baseline; the directory read adds nothing to it.
  const baseline=await lockProbe(tx=>tx.execute(sql`select 1`));
  expect(baseline.filter(l=>l.mode==='RowShareLock')).toEqual([]);
  expect(await lockProbe(tx=>tx.execute(sql`select * from app.account_directory_records(${sample}::uuid[],${issuer})`))).toEqual(baseline);
  // The probe does see the previous admission's locks, so the comparison above is meaningful.
  const previous=await lockProbe(tx=>tx.execute(sql`select app.account_management_subject(${logins[0].id}::uuid,${issuer})`));
  expect(previous.filter(l=>l.locktype==='advisory').length).toBeGreaterThan(baseline.filter(l=>l.locktype==='advisory').length);
  expect(previous.map(l=>l.mode)).toContain('RowShareLock');
  // An editor holding the exclusive Access configuration lock does not hold up the page read.
  await owner.client.begin(async holder=>{
   await holder`select pg_advisory_xact_lock(hashtextextended(${'access-configuration:'+b.tenantId},0))`;
   let timer:ReturnType<typeof setTimeout>|undefined;
   const read=await Promise.race([readManagedAccountDirectory(fixture.personas.group,ids()),
    new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('directory read waited on the Access configuration lock')),15_000);})]).finally(()=>clearTimeout(timer));
   expect(Object.keys(read).length).toBeGreaterThan(800);
  });
 });

 it('returns nothing to a non-administrator, another provider or an empty or malformed list',async()=>{
  const login=logins.find(l=>l.expected&&l.personId)!;
  const employee:SessionContext={tenantId:b.tenantId,userId:login.id,roles:['employee'],entitlements:harnessSnapshot(b.tenantId)};
  const rows=await withTenant(employee,tx=>tx.execute(sql`select * from app.account_directory_records(${`{${login.id}}`}::uuid[],${issuer})`)) as unknown as unknown[];
  expect(rows).toEqual([]);
  expect(await readManagedAccountDirectory(employee,[login.id])).toEqual({});
  expect(await readManagedAccountDirectory(fixture.personas.group,[])).toEqual({});
  expect(await readManagedAccountDirectory(fixture.personas.group,['not-a-uuid'])).toEqual({});
  // Mixed-case and repeated ids read once, keyed by the stored id.
  expect(await readManagedAccountDirectory(fixture.personas.group,[login.id.toUpperCase(),login.id,'not-a-uuid'])).toEqual({[login.id]:login.expected});
  vi.stubEnv('AUTH_PROVIDER','keycloak');
  try{expect(await readManagedAccountDirectory(fixture.personas.group,[login.id])).toEqual({});}
  finally{vi.stubEnv('AUTH_PROVIDER','internal');}
 });
});
