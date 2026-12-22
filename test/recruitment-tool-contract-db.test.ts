/** AI-native rebuild, phase 3 slice P3-2 — the Recruitment referral reads, on real referrals and a real referral portal, as
 * real fixture logins on fictional data.
 *
 *  1. The referrer reads their own referrals (recruitment.own_referrals), newest first, as the job, the day, the coarse
 *     status and where the reward stands; another person's referral is not theirs. No candidate name, contact, typed
 *     reason, job title, job number, record id, amount or date leaves unheld.
 *  2. The referrer reads the jobs on their portal (recruitment.referral_jobs) as the job, its types and whether it carries
 *     a reward; a job HR kept off the portal is not there. No title, number, company, location or amount leaves unheld.
 *  3. A login with no employment reads that they may not refer and nothing else; a login of another tenant reads none of
 *     this tenant's referrals or jobs.
 *  4. The tool session offers both reads only while Recruitment is active, they take no input, and the model's reply
 *     carries no held value. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import {jobGrade,person} from '../db/schema';
import {hireEmployee} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {openToolSession,readTool} from '../core/tool-catalogue';
import {invokeRead,revealInProduct,toolByName,type ToolContract} from '../core/tool-contract';
import {todayInKualaLumpur} from '../lib/hr-date';
import {createJob,moveApplication,recruitmentSettings,setJobReferralPortal,setJobReferralReward,submitReferral} from '../packs/recruitment/service';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

type Login={personId:string;userId:string;ctx:SessionContext};
const SENTINEL='P32SENTINEL';
const ALPHA='Fictional Candidate Alpha',BRAVO='Fictional Candidate Bravo',CHARLIE='Fictional Candidate Charlie';
const ANALYST='Fictional Referral Analyst',DESIGNER='Fictional Referral Designer',HIDDEN='Fictional Off-portal Role';
let b:Base,admin:SessionContext,referrer:Login,colleague:Login;
let jobNumbers:string[],jobIds:string[],referralIds:string[],gradeId:string;
const group=(base:Base)=>({...adminCtx(base),grants:[{role:'hr_admin' as const,companyId:null}]}) as SessionContext;

async function login(base:Base,name:string):Promise<Login>{
 const hired=await hireEmployee(group(base),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:base.companyId,departmentId:base.deptA,
  employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(base.tenantId,hired.personId,'employee');
 await grantAssistant(group(base),{appUserId:userId});
 return {personId:hired.personId,userId,
  ctx:{...await entitledCtx(base,['employee']),userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext};
}
/** A login whose person has no employment anywhere: the portal's own rule says they may not refer. */
async function unemployed(base:Base,name:string):Promise<Login>{
 const [p]=await owner.db.insert(person).values({tenantId:base.tenantId,fullName:name,primaryEmail:randomUUID()+'@fixture.test'}).returning({id:person.id});
 const userId=await createAppUser(base.tenantId,p.id,'employee');
 return {personId:p.id,userId,
  ctx:{...await entitledCtx(base,['employee']),userId,personId:p.id,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext};
}
const contract=(name:string):ToolContract=>{const found=toolByName(name);if(!found)throw Error('no contract named '+name);return found;};
async function read(who:Login,name:string){
 const result=await invokeRead(contract(name),who.ctx,{});
 if(!result.ok)throw Error(name+' was refused: '+JSON.stringify(result.refusal));
 return {product:revealInProduct(result.output.value),sent:JSON.stringify(result.output.value)};
}
async function portalJob(title:string,over:Record<string,unknown>,onPortal=true){
 const created=await createJob(admin,{companyId:b.companyId,title,jobGradeIds:[gradeId],workLocation:'Fictional Location',
  description:'Fictional job description '+SENTINEL,...over});
 if(onPortal)await setJobReferralPortal(admin,created.id,true);
 return created;
}
const refer=(who:Login,jobId:string,fullName:string,mail:string)=>submitReferral(who.ctx,{jobId,fullName,email:mail+'@fixture.test',mobile:'',
 reason:'Fictional reason '+SENTINEL,confirmed:true});

beforeAll(async()=>{vi.stubEnv('AI_CONFIG_SECRET','fictional-recruitment-contract-storage-passphrase-12345');await migrateTestDb();},120_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});
beforeEach(async()=>{
 await resetDb();
 b=await seedBase();
 await setModule(b.tenantId,'assistant','active');
 await setModule(b.tenantId,'recruitment','active');
 admin={...(await entitledCtx(b)),grants:[{role:'hr_admin',companyId:null}]} as SessionContext;
 [{id:gradeId}]=await owner.db.insert(jobGrade).values({tenantId:b.tenantId,code:'FG1',name:'Fictional grade 1',rank:1}).returning({id:jobGrade.id});
 referrer=await login(b,'Fictional Referral Referrer');
 colleague=await login(b,'Fictional Referral Colleague');
 // Two portal jobs, the first with a referral reward, and one job HR keeps off the portal.
 const analyst=await portalJob(ANALYST,{recruitmentType:'budgeted',employmentType:'full_time'});
 await setJobReferralReward(admin,analyst.id,'7319.25');
 const designer=await portalJob(DESIGNER,{recruitmentType:'unbudgeted',employmentType:'contract'});
 const hidden=await portalJob(HIDDEN,{recruitmentType:'budgeted',employmentType:'full_time'},false);
 jobIds=[analyst.id,designer.id,hidden.id];jobNumbers=[analyst.jobNumber,designer.jobNumber,hidden.jobNumber];
 // The referrer refers Alpha to the analyst job, then Bravo to the designer job, whom HR moves on to an interview.
 const alpha=await refer(referrer,analyst.id,ALPHA,'alpha.p32');
 const bravo=await refer(referrer,designer.id,BRAVO,'bravo.p32');
 const charlie=await refer(colleague,designer.id,CHARLIE,'charlie.p32');
 referralIds=[alpha.referralId,bravo.referralId,charlie.referralId];
 const [{application_id:bravoApplication}]=await owner.db.execute<{application_id:string}>(sql`select application_id from recruitment_referral where id = ${bravo.referralId}::uuid`);
 const settings=await recruitmentSettings(admin,b.companyId);
 await moveApplication(admin,bravoApplication,settings.stages.find(stage=>stage.name==='Interview')!.id);
},120_000);

/** Everything that must never leave unheld, whichever read sends it. */
const held=()=>[ALPHA,BRAVO,CHARLIE,ANALYST,DESIGNER,HIDDEN,SENTINEL,'alpha.p32','bravo.p32','charlie.p32','Fictional Location','Fictional grade 1','7319',
 todayInKualaLumpur(),...jobNumbers,...jobIds,...referralIds];

describe('the caller\'s own referrals',()=>{
 it('reads them newest first as the job, the day, the status and the reward, with nothing about the candidate unheld',async()=>{
  const {product,sent}=await read(referrer,'recruitment.own_referrals');
  const today=todayInKualaLumpur();
  expect(product).toEqual({moreReferrals:false,referrals:[
   {candidate:BRAVO,job:DESIGNER,referredOn:today,status:'interviewing',reward:'none'},
   {candidate:ALPHA,job:ANALYST,referredOn:today,status:'in_review',reward:'if_hired'}]});
  // The colleague's referral is theirs alone.
  expect(JSON.stringify(product)).not.toContain(CHARLIE);
  expect((await read(colleague,'recruitment.own_referrals')).product).toEqual({moreReferrals:false,referrals:[
   {candidate:CHARLIE,job:DESIGNER,referredOn:today,status:'in_review',reward:'none'}]});
  for(const hidden of held())expect(sent,hidden).not.toContain(hidden);
  expect(sent).toContain('interviewing');
 });
});

describe('the jobs on the caller\'s referral portal',()=>{
 it('reads the portal\'s jobs as the job, its types and whether it carries a reward, never a job HR kept off it',async()=>{
  const {product,sent}=await read(referrer,'recruitment.referral_jobs');
  // The portal's own order: by company, newest job first.
  expect(product).toEqual({eligible:true,moreJobs:false,jobs:[
   {title:DESIGNER,employmentType:'contract',recruitmentType:'unbudgeted',hasReward:false},
   {title:ANALYST,employmentType:'full_time',recruitmentType:'budgeted',hasReward:true}]});
  expect(JSON.stringify(product)).not.toContain(HIDDEN);
  for(const hidden of held())expect(sent,hidden).not.toContain(hidden);
 });
});

describe('someone the portal does not admit',()=>{
 it('reads that a login with no employment may not refer, and a login of another tenant reads nothing of this tenant',async()=>{
  const nobody=await unemployed(b,'Fictional Referral Outsider');
  expect((await read(nobody,'recruitment.referral_jobs')).product).toEqual({eligible:false,jobs:[],moreJobs:false});
  expect((await read(nobody,'recruitment.own_referrals')).product).toEqual({referrals:[],moreReferrals:false});
  const foreignBase=await seedBase();
  await setModule(foreignBase.tenantId,'assistant','active');
  await setModule(foreignBase.tenantId,'recruitment','active');
  const foreign=await login(foreignBase,'Fictional Other Tenant Employee');
  expect((await read(foreign,'recruitment.referral_jobs')).product).toEqual({eligible:true,jobs:[],moreJobs:false});
  expect((await read(foreign,'recruitment.own_referrals')).product).toEqual({referrals:[],moreReferrals:false});
 });
});

describe('the tool session',()=>{
 it('offers both reads while Recruitment is active, takes no input, and the model\'s reply holds every personal value',async()=>{
  const session=await openToolSession(referrer.ctx,{companyId:b.companyId});
  expect(session.tools.map(entry=>entry.name).filter(name=>name.startsWith('recruitment.'))).toEqual(['recruitment.own_referrals','recruitment.referral_jobs']);
  for(const name of ['recruitment.own_referrals','recruitment.referral_jobs']){
   const reply=await readTool(session,{name,input:{}});
   expect(reply,name).toMatchObject({ok:true,tool:'read',name});
   for(const hidden of held())expect(JSON.stringify(reply),name+' '+hidden).not.toContain(hidden);
   // The model may not pass anything: neither read takes input.
   expect(await readTool(session,{name,input:{jobId:jobIds[0]}}),name).toMatchObject({ok:false,refusal:{kind:'invalid_input'}});
  }

  await setModule(b.tenantId,'recruitment','disabled');
  // The same login, with the tenant's modules read again after the switch-off.
  const off=await openToolSession({...referrer.ctx,entitlements:(await entitledCtx(b,['employee'])).entitlements},{companyId:b.companyId});
  expect(off.tools.map(entry=>entry.name).filter(name=>name.startsWith('recruitment.'))).toEqual([]);
 });
});
