/** AI-native rebuild, phase 2 slice P2-6 — asking HR to change one's own profile through the checkpoint, on the real
 * profile store, as fixture logins on fictional data.
 *
 *  1. The model names the details; the person types every new value on the card. Confirming files one pending request
 *     for HR, as My Profile files it, and changes nothing in the record.
 *  2. A detail My Profile saves at once (not through HR) is not offered on a card.
 *  3. Values that do not match the details named, or are not the person's own typed values, are refused before any write.
 *  4. A detail that changed after the card was drawn is not requested: the card is refused as stale.
 *  5. Nothing the person typed, nor the current values, goes to the model. */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {decideProfileChange,requestProfileChange} from '../core/profile';
import {readOwnProfileWorkspace} from '../core/profile-edit';
import {saveProfileEditPolicy} from '../core/profile-edit-policy';
import {confirmContractChange} from '../core/checkpoint/contract-path';
import {openToolSession,runTool,type FixedToolReply} from '../core/tool-catalogue';
import {revealHeld,toolByName,type HeldValue,type ToolContract} from '../core/tool-contract';
import {todayInKualaLumpur} from '../lib/hr-date';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

const preferred='profile.personal_details.preferredname',phone='profile.contact_and_permanent_address.phone';
let b:Base,me:{employmentId:string;personId:string;ctx:SessionContext};
const group=()=>({...adminCtx(b),grants:[{role:'hr_admin' as const,companyId:null}]}) as SessionContext;
const contract=():ToolContract=>{const found=toolByName('employees.request_profile_change');if(!found)throw Error('no contract');return found;};
const run=async(input:Record<string,unknown>)=>
 runTool(await openToolSession(me.ctx,{companyId:b.companyId,run:{runId:randomUUID()}}),{name:'employees.request_profile_change',input});
const cardOf=(reply:FixedToolReply):string=>{
 if(!reply.ok||reply.tool!=='run')throw Error('expected a card, got '+JSON.stringify(reply));
 return revealHeld(reply.card as HeldValue) as string;
};
const confirm=(card:string,values:Record<string,unknown>)=>
 confirmContractChange(me.ctx,contract(),card,randomUUID(),{fieldValues:JSON.stringify(values)});
const requests=()=>owner.db.select().from(schema.profileChangeRequest).where(eq(schema.profileChangeRequest.tenantId,b.tenantId));
const preferredName=async()=>(await owner.db.select({value:schema.person.preferredName}).from(schema.person).where(eq(schema.person.id,me.personId)))[0]?.value;

beforeAll(async()=>{vi.stubEnv('AI_CONFIG_SECRET','fictional-employees-profile-request-passphrase-12345');await migrateTestDb();},120_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});
beforeEach(async()=>{
 await resetDb();
 b=await seedBase();
 await setModule(b.tenantId,'assistant','active');
 const hired=await hireEmployee(group(),{person:{fullName:'Fictional Profile Requester',primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,
  departmentId:b.deptA,employmentType:'full_time',hiredOn:todayInKualaLumpur()});
 const userId=await createAppUser(b.tenantId,hired.personId,'employee');
 await grantAssistant(group(),{appUserId:userId});
 me={employmentId:hired.employmentId as string,personId:hired.personId,
  ctx:{...await entitledCtx(b,['employee']),userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext};
 // As in the own-profile source test: the preferred name goes to HR for approval, the phone is saved at once.
 await saveProfileEditPolicy(group(),{keys:[preferred,phone],withdrawnReason:'Fictional approved policy'});
},120_000);

describe('asking HR to change my own profile through the checkpoint',()=>{
 it('files one pending request with the values the person typed, and changes nothing until HR decides',async()=>{
  const before=await preferredName();
  const reply=await run({employmentId:me.employmentId,fieldIds:[preferred]});
  const card=cardOf(reply);
  expect(await requests()).toHaveLength(0);
  const typed='Fictional Typed Preferred';
  expect(await confirm(card,{[preferred]:typed})).toMatchObject({outcome:'committed',record:{receiptKind:'profile_change_requested',subjectEmploymentId:me.employmentId}});
  const filed=await requests();
  expect(filed).toHaveLength(1);
  expect(filed[0]).toMatchObject({status:'pending'});
  expect(JSON.stringify(filed[0].proposed)).toContain(typed);
  expect(await preferredName()).toBe(before);
  // The model was told nothing of the current value, and never sees the typed one.
  expect(JSON.stringify(reply)).not.toContain('Fictional Profile Requester');
  expect(JSON.stringify(reply)).not.toContain(typed);
 });

 it('does not offer a detail My Profile saves at once',async()=>{
  expect(await run({employmentId:me.employmentId,fieldIds:[phone]})).not.toMatchObject({ok:true,tool:'run'});
  expect(await run({employmentId:me.employmentId,fieldIds:[preferred,phone]})).not.toMatchObject({ok:true,tool:'run'});
 });

 it.each([
  ['a value for another detail',{[phone]:'0112223333'}],
  ['a value too many',{[preferred]:'Fictional A',[phone]:'0112223333'}],
  ['a value that is not typed text',{[preferred]:42}],
 ])('refuses %s before any write',async(_label,values)=>{
  const card=cardOf(await run({employmentId:me.employmentId,fieldIds:[preferred]}));
  await expect(confirm(card,values)).rejects.toThrow();
  expect(await requests()).toHaveLength(0);
 });

 it('does not file a request for a detail that changed after the card was drawn',async()=>{
  const card=cardOf(await run({employmentId:me.employmentId,fieldIds:[preferred]}));
  // HR approves another request for the same detail on the page: the baseline the card was drawn on is gone.
  const workspace=await readOwnProfileWorkspace(me.ctx,{employmentId:me.employmentId});
  const other=await requestProfileChange(me.ctx,{employmentId:me.employmentId,
   proposed:{v:2,fields:[{fieldId:preferred,before:workspace.baselines[preferred]??null,value:'Fictional Page Value'}],registers:[]}});
  await decideProfileChange(group(),{requestId:other.requestId,decision:'approved'});
  expect(await confirm(card,{[preferred]:'Fictional Late Value'})).toMatchObject({outcome:'refused',reason:'stale'});
  expect((await requests()).map(row=>row.status)).toEqual(['approved']);
  expect(await preferredName()).toBe('Fictional Page Value');
 });
});
