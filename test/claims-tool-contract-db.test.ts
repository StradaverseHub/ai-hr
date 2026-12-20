/** AI-native rebuild, phase 1 — the Claims contracts on the real claims service, as real fixture users on fictional data.
 *
 *  1. The reads: own statuses carry no amount; own limits are the caller's own employment's only, and their money leaves
 *     as a range; the approvals read is the approver's inbox without the approver's own claims.
 *  2. The changes run only through the checkpoint: preparing one writes nothing to Claims, and each commits at confirm as
 *     the person, through the claims service.
 *  3. A decision needs the person's decision, and a rejection their reason; nobody decides their own claim.
 *  4. Someone else's claim, a claim already decided and a draft changed after its card was drawn are refused.
 *  5. The module switched off: no Claims tool is offered. */
import {randomUUID} from 'node:crypto';
import {and,eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee,setReportingLine} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {confirmContractChange} from '../core/checkpoint/contract-path';
import {openToolSession,runTool,type FixedToolReply} from '../core/tool-catalogue';
import {invokeRead,revealHeld,revealInProduct,toolByName,type HeldValue,type ToolContract} from '../core/tool-contract';
import {todayInKualaLumpur} from '../lib/hr-date';
import {cancelClaim,createClaimType,decideClaim,saveClaimDraft,setClaimPolicy,submitClaim} from '../packs/claims/service';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

type Role='employee'|'manager'|'hr_admin';
type Login={employmentId:string;personId:string;userId:string;ctx:SessionContext};
let b:Base,hr:Login,claimant:Login,colleague:Login,typeId:string;
const today=todayInKualaLumpur();
const group=()=>({...adminCtx(b),grants:[{role:'hr_admin' as const,companyId:null}]});

async function login(name:string,role:Role):Promise<Login>{
 const hired=await hireEmployee(group(),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId:b.deptA,
  employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,role);
 await grantAssistant(group(),{appUserId:userId});
 return {employmentId:hired.employmentId,personId:hired.personId,userId,
  ctx:{...await entitledCtx(b,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:null}]} as SessionContext};
}
const contract=(name:string):ToolContract=>{const found=toolByName(name);if(!found)throw Error('no contract named '+name);return found;};
const sessionOf=(who:Login)=>openToolSession(who.ctx,{companyId:b.companyId,run:{runId:randomUUID()}});
const runAs=async(who:Login,name:string,claimRequestId:string)=>runTool(await sessionOf(who),{name,input:{claimRequestId}});
const cardOf=(reply:FixedToolReply):string=>{
 if(!reply.ok||reply.tool!=='run')throw Error('expected a card, got '+JSON.stringify(reply));
 return revealHeld(reply.card as HeldValue) as string;
};
const confirm=(who:Login,name:string,card:string,human:Record<string,unknown>={})=>confirmContractChange(who.ctx,contract(name),card,randomUUID(),human);
const claimOf=(who:Login,amount=42.5)=>submitClaim(who.ctx,{employmentId:who.employmentId,claimTypeId:typeId,amount,incurredOn:today,description:'Fictional taxi fare'});
const draftOf=(who:Login,amount=18.2)=>saveClaimDraft(who.ctx,{employmentId:who.employmentId,claimTypeId:typeId,amount,incurredOn:today,description:'Fictional parking'});
const statusOf=async(id:string)=>(await owner.db.select({status:schema.claimRequest.status}).from(schema.claimRequest).where(eq(schema.claimRequest.id,id)))[0]?.status;
const claimEvents=async()=>(await owner.db.select({id:schema.domainEvent.id}).from(schema.domainEvent)
 .where(and(eq(schema.domainEvent.tenantId,b.tenantId),eq(schema.domainEvent.aggregateType,'claim-request')))).length;
async function read(who:Login,name:string,input:Record<string,unknown>={}){
 const result=await invokeRead(contract(name),who.ctx,input);
 if(!result.ok)throw Error(name+' was refused: '+JSON.stringify(result.refusal));
 return {product:revealInProduct(result.output.value) as Record<string,unknown>&{claims:Record<string,unknown>[]},sent:JSON.stringify(result.output.value)};
}

beforeAll(async()=>{vi.stubEnv('AI_CONFIG_SECRET','fictional-claims-contract-storage-passphrase-12345');await migrateTestDb();},120_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});
beforeEach(async()=>{
 await resetDb();
 b=await seedBase();
 await setModule(b.tenantId,'assistant','active');
 await setModule(b.tenantId,'claims','active');
 hr=await login('Fictional Claims Administrator','hr_admin');
 claimant=await login('Fictional Claims Owner','employee');
 colleague=await login('Fictional Claims Colleague','employee');
 await setReportingLine(adminCtx(b),{subordinateEmploymentId:claimant.employmentId,managerEmploymentId:hr.employmentId,lineType:'administrative',validFrom:'2020-01-01'});
 typeId=(await createClaimType(group(),{code:'FIC-TRAVEL',name:'Fictional travel',defaultTaxable:false,requiresReceipt:false})).id;
 await setClaimPolicy(group(),{claimTypeId:typeId,annualBudget:1000,perClaimCap:500,effectiveFrom:today});
},120_000);

describe('the Claims reads',()=>{
 it('gives the caller their own claims and where each stands, with no amount',async()=>{
  const mine=await claimOf(claimant,61.35);
  await claimOf(colleague,77.45);
  const {product,sent}=await read(claimant,'claims.own_statuses');
  expect(product).toMatchObject({hasEmployment:true,truncated:false});
  // The record id is dropped, on screen as to the model: the colleague's claim would be a second row.
  expect(product.claims.map(row=>[row.status,row.claimType])).toEqual([['pending','Fictional travel']]);
  expect(product.claims[0]).not.toHaveProperty('id');
  for(const hidden of ['61.35','77.45',mine.id,claimant.employmentId])expect(sent).not.toContain(hidden);
 });

 it('gives the caller their own limits only, each amount held as a range',async()=>{
  await claimOf(claimant,61.35);
  const result=await invokeRead(contract('claims.own_limits'),claimant.ctx,{employmentId:claimant.employmentId});
  if(!result.ok)throw Error('expected the limits');
  const [type]=revealInProduct(result.output.value) as {name:string;balance:Record<string,number>}[];
  expect(type.name).toBe('Fictional travel');
  expect(type.balance).toMatchObject({annualLimit:1000,usedThisYear:61.35,remainingThisYear:938.65,perClaimCap:500});
  const sent=JSON.stringify(result.output.value);
  for(const hidden of ['61.35','938.65',typeId])expect(sent).not.toContain(hidden);
  // A colleague's limits, and a report's for their manager: not through this contract.
  for(const [who,whose] of [[claimant,colleague],[hr,claimant]] as const)
   expect(await invokeRead(contract('claims.own_limits'),who.ctx,{employmentId:whose.employmentId})).toMatchObject({ok:false,refusal:{code:'subject_not_authorised'}});
 });

 it('gives the approver the claims that wait, without their own, and holds names and amounts',async()=>{
  const theirs=await claimOf(claimant,61.35);
  await claimOf(hr,88.15);
  const {product,sent}=await read(hr,'claims.requests_to_decide');
  expect(product.claims.map(row=>[row.claimantName,row.status])).toEqual([['Fictional Claims Owner','pending']]);
  expect(product).toMatchObject({hasNext:false});
  for(const hidden of ['Fictional Claims Owner','61.35','88.15','Fictional taxi fare',theirs.id])expect(sent).not.toContain(hidden);
 });
});

describe('the Claims changes, through the checkpoint',()=>{
 it('cancels the caller\'s own pending claim at confirm, and nothing before',async()=>{
  const {id}=await claimOf(claimant),events=await claimEvents();
  const reply=await runAs(claimant,'claims.cancel_own_request',id);
  expect(reply).toMatchObject({ok:true,tool:'run',answer:'ask_me',changed:false});
  expect([await statusOf(id),await claimEvents()]).toEqual(['pending',events]);
  expect(await confirm(claimant,'claims.cancel_own_request',cardOf(reply))).toMatchObject({outcome:'committed',
   record:{receiptKind:'claim_request_cancelled',receiptTargetId:id,subjectEmploymentId:claimant.employmentId}});
  expect([await statusOf(id),await claimEvents()]).toEqual(['cancelled',events+1]);
 });

 it('sends the caller\'s own draft for approval, as it stands',async()=>{
  const {id}=await draftOf(claimant);
  const reply=await runAs(claimant,'claims.submit_own_draft',id);
  expect(reply).toMatchObject({ok:true,answer:'ask_me',changed:false});
  expect(await statusOf(id)).toBe('draft');
  expect(await confirm(claimant,'claims.submit_own_draft',cardOf(reply))).toMatchObject({outcome:'committed',record:{receiptKind:'claim_request_submitted',receiptTargetId:id}});
  expect(await statusOf(id)).toBe('pending');
 });

 it('refuses a draft that changed after its card was drawn',async()=>{
  const {id}=await draftOf(claimant,18.2),card=cardOf(await runAs(claimant,'claims.submit_own_draft',id));
  await saveClaimDraft(claimant.ctx,{id,employmentId:claimant.employmentId,claimTypeId:typeId,amount:19.9,incurredOn:today,description:'Fictional parking'});
  expect(await confirm(claimant,'claims.submit_own_draft',card)).toMatchObject({outcome:'refused',recorded:true});
  expect(await statusOf(id)).toBe('draft');
 });

 it('decides only with the person\'s decision, and rejects only with their reason',async()=>{
  const first=await claimOf(claimant),second=await claimOf(claimant,12);
  // The model may not send a decision.
  expect(await runTool(await sessionOf(hr),{name:'claims.decide_request',input:{claimRequestId:first.id,decision:'approved'}}))
   .toMatchObject({ok:false,refusal:{kind:'invalid_input'}});
  const approve=cardOf(await runAs(hr,'claims.decide_request',first.id)),reject=cardOf(await runAs(hr,'claims.decide_request',second.id));
  await expect(confirm(hr,'claims.decide_request',approve)).rejects.toMatchObject({code:'malformed'});
  await expect(confirm(hr,'claims.decide_request',reject,{decision:'rejected'})).rejects.toMatchObject({code:'malformed'});
  expect([await statusOf(first.id),await statusOf(second.id)]).toEqual(['pending','pending']);
  expect(await confirm(hr,'claims.decide_request',approve,{decision:'approved'})).toMatchObject({outcome:'committed',record:{receiptKind:'claim_request_decided',receiptTargetId:first.id}});
  expect(await confirm(hr,'claims.decide_request',reject,{decision:'rejected',rejectReason:'Fictional reason: no receipt'})).toMatchObject({outcome:'committed'});
  expect([await statusOf(first.id),await statusOf(second.id)]).toEqual(['approved','rejected']);
 });

 it('refuses another person\'s claim, the approver\'s own, and one already decided, and writes nothing to Claims',async()=>{
  const theirs=await claimOf(claimant),own=await claimOf(hr),draft=await draftOf(claimant);
  const events=await claimEvents();
  for(const [who,name,id] of [[colleague,'claims.cancel_own_request',theirs.id],[hr,'claims.cancel_own_request',theirs.id],[colleague,'claims.submit_own_draft',draft.id],
   [hr,'claims.decide_request',own.id]] as const)
   expect(await runAs(who,name,id),name).not.toMatchObject({answer:'ask_me'});
  expect(await claimEvents()).toBe(events);
  // Decided on the page while the card was open.
  const card=cardOf(await runAs(hr,'claims.decide_request',theirs.id));
  await decideClaim(hr.ctx,{claimRequestId:theirs.id,decision:'approve',deciderEmploymentId:hr.employmentId});
  expect(await confirm(hr,'claims.decide_request',card,{decision:'rejected',rejectReason:'Fictional late reason'})).toMatchObject({outcome:'refused',recorded:true});
  expect(await statusOf(theirs.id)).toBe('approved');
  // Cancelled on the page while the card was open.
  const mine=await claimOf(claimant,15),cancelCard=cardOf(await runAs(claimant,'claims.cancel_own_request',mine.id));
  await cancelClaim(claimant.ctx,mine.id);
  expect(await confirm(claimant,'claims.cancel_own_request',cancelCard)).toMatchObject({outcome:'refused'});
 });

 it('offers no Claims tool where the module is off',async()=>{
  await setModule(b.tenantId,'claims','disabled');
  const fresh={...hr,ctx:{...hr.ctx,entitlements:(await entitledCtx(b,['hr_admin'])).entitlements}} as Login;
  expect((await sessionOf(fresh)).tools.filter(tool=>tool.name.startsWith('claims.'))).toEqual([]);
  expect((await sessionOf(hr)).tools.filter(tool=>tool.name.startsWith('claims.')).length).toBe(6);
 });
});
