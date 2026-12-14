/** AI-native S6b — the sensitive mark on leave, claim and pay item types and the tenant's strict disclosure setting
 * (core/ai-sensitivity.ts, migration 9500), against the real database and its row security:
 *  - a new type starts sensitive, whichever service creates it (a create that asks otherwise is ignored);
 *  - each type's own update changes the mark only when it is supplied, records it on the type's audit event, and an AI
 *    principal is refused;
 *  - the set-based reader answers every kind in one statement, the same for one id or hundreds, sees only the caller's
 *    tenant, and fails closed (another tenant's, unknown and malformed ids are sensitive);
 *  - the strict setting is off until a current group administrator, as a person, turns it on; it is per tenant,
 *    readable by anyone in the tenant, audited when it moves, and refused to an employee, a company administrator, a
 *    forged group grant and an agent.
 * Fictional data only. */
import {randomUUID} from 'node:crypto';
import {and,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {createLeaveType,updateLeaveType} from '../core/admin';
import {createClaimItem,createClaimType,updateClaimItem,updateClaimType} from '../core/claims';
import {createPayComponent,STATUTORY_RELEVANT_FIELDS,updatePayComponent,type PayComponentInput} from '../core/pay-components';
import {AI_SENSITIVITY_MAX_REFS,AiDisclosureSettingRefused,readAiStrictDisclosure,readTypeSensitivity,setAiStrictDisclosure,type AiSensitiveTypeRef} from '../core/ai-sensitivity';
import {adminCtx,closeAll,createAppUser,latestEventPayload,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {isIdentityStatement,observeStatements} from './helpers/statement-observer';

const payItem=(code:string,patch:Partial<PayComponentInput>={}):PayComponentInput=>({
 code,name:'Fictional '+code,label:'Fictional '+code,kind:'allowance',includedInEpf:false,includedInSocsoEis:false,
 includedInPcb:false,includedInHrdfBase:false,isNonPayable:false,prorates:false,...patch,
});
const claimTypeInput={name:'Fictional S6b claim',defaultTaxable:false,requiresReceipt:false};
const agentOf=(ctx:SessionContext):SessionContext=>({tenantId:ctx.tenantId,entitlements:ctx.entitlements,agent:{principalId:randomUUID(),enablements:[]}});

/** The stored marks, read as the owner (no row security), so the services' and the reader's answers are checked
 * against the table itself. */
async function storedMarks(ids:{leave:string;claim:string;item:string;pay:string}){
 const [leave]=await owner.db.select({mark:schema.leaveType.aiSensitive,version:sql<number>`rule_version`}).from(schema.leaveType).where(eq(schema.leaveType.id,ids.leave));
 const [claim]=await owner.db.select({mark:schema.claimType.aiSensitive}).from(schema.claimType).where(eq(schema.claimType.id,ids.claim));
 const [item]=await owner.db.select({mark:schema.claimItem.aiSensitive}).from(schema.claimItem).where(eq(schema.claimItem.id,ids.item));
 const [pay]=await owner.db.select({mark:schema.payComponent.aiSensitive}).from(schema.payComponent).where(eq(schema.payComponent.id,ids.pay));
 return {leave:leave.mark,leaveVersion:Number(leave.version),claim:claim.mark,item:item.mark,pay:pay.mark};
}
async function strictEvents(tenantId:string){
 const [row]=await owner.db.select({n:sql<number>`count(*)::int`}).from(schema.domainEvent)
  .where(and(eq(schema.domainEvent.tenantId,tenantId),eq(schema.domainEvent.eventType,'ai-disclosure.strict-changed')));
 return Number(row.n);
}

beforeAll(async()=>{await migrateTestDb();},600_000);
afterAll(closeAll);

describe('S6b: the sensitive mark on each leave, claim and pay item type',()=>{
 let b:Base,admin:SessionContext,ids:{leave:string;claim:string;item:string;pay:string};
 const refs=()=>[{kind:'leave_type',id:ids.leave},{kind:'claim_type',id:ids.claim},{kind:'claim_item',id:ids.item},{kind:'pay_component',id:ids.pay}] as const;
 beforeEach(async()=>{
  await resetDb();b=await seedBase();admin=adminCtx(b);
  const leave=await createLeaveType(admin,{code:'FIC_S6B',name:'Fictional S6b leave'});
  const claim=await createClaimType(admin,{code:'FIC_S6B',...claimTypeInput});
  const item=await createClaimItem(admin,{claimTypeId:claim.id,code:'FIC_S6B_ITEM',name:'Fictional S6b item'});
  // A create that asks for the name to be shown is ignored: every new type starts sensitive.
  const pay=await createPayComponent(admin,payItem('FIC_S6B',{aiSensitive:false}));
  ids={leave:(leave as {id:string}).id,claim:claim.id,item:item.id,pay:pay.id};
 },120_000);

 it('starts every new type sensitive, and the reader says so for all four kinds',async()=>{
  expect(await storedMarks(ids)).toEqual({leave:true,leaveVersion:1,claim:true,item:true,pay:true});
  const marks=await readTypeSensitivity(admin,refs());
  for(const ref of refs()){expect(marks.known(ref.kind,ref.id),ref.kind).toBe(true);expect(marks.sensitive(ref.kind,ref.id),ref.kind).toBe(true);}
 });

 it('changes a mark only through the type\'s own update, records it, and leaves it alone when not supplied',async()=>{
  await updateLeaveType(admin,{id:ids.leave,name:'Fictional S6b leave',aiSensitive:false});
  await updateClaimType(admin,{id:ids.claim,...claimTypeInput,aiSensitive:false});
  await updateClaimItem(admin,{id:ids.item,name:'Fictional S6b item',aiSensitive:false});
  const pay=await updatePayComponent(admin,payItem('FIC_S6B',{aiSensitive:false})) as {changed:string[]};
  // The leave type's rule version moves like any other edit of the type (0925's trigger).
  expect(await storedMarks(ids)).toEqual({leave:false,leaveVersion:2,claim:false,item:false,pay:false});
  const leaveEvent=await latestEventPayload(b.tenantId,ids.leave,'leave-type.updated');
  expect(leaveEvent).toMatchObject({before:{aiSensitive:true},after:{aiSensitive:false}});
  expect(await latestEventPayload(b.tenantId,ids.claim,'claim-type.updated')).toMatchObject({aiSensitive:false});
  expect(await latestEventPayload(b.tenantId,ids.item,'claim-item.updated')).toEqual({name:'Fictional S6b item',aiSensitive:false});
  // A pay item's mark is presentation to the AI: it is a recorded change but never makes a processed run stale.
  expect(pay.changed).toContain('aiSensitive');
  expect(pay.changed.filter(field=>(STATUTORY_RELEVANT_FIELDS as readonly string[]).includes(field))).toEqual([]);
  expect((await latestEventPayload(b.tenantId,ids.pay,'pay-component.updated'))?.changed).toEqual(pay.changed);
  const marks=await readTypeSensitivity(admin,refs());
  for(const ref of refs()){expect(marks.known(ref.kind,ref.id),ref.kind).toBe(true);expect(marks.sensitive(ref.kind,ref.id),ref.kind).toBe(false);}

  // Saves that do not carry the mark (every other sub-form, import and seed) leave it where it is.
  await updateLeaveType(admin,{id:ids.leave,name:'Fictional S6b leave renamed'});
  await updateClaimType(admin,{id:ids.claim,...claimTypeInput,name:'Fictional S6b claim renamed'});
  await updateClaimItem(admin,{id:ids.item,name:'Fictional S6b item renamed'});
  const renamed=await updatePayComponent(admin,payItem('FIC_S6B',{name:'Fictional S6b pay renamed'})) as {changed:string[]};
  expect(renamed.changed).not.toContain('aiSensitive');
  expect(await storedMarks(ids)).toMatchObject({leave:false,claim:false,item:false,pay:false});
  const renamedLeave=await latestEventPayload(b.tenantId,ids.leave,'leave-type.updated');
  expect(renamedLeave?.before).not.toHaveProperty('aiSensitive');expect(renamedLeave?.after).not.toHaveProperty('aiSensitive');
  expect(await latestEventPayload(b.tenantId,ids.item,'claim-item.updated')).toEqual({name:'Fictional S6b item renamed'});

  // And a person can mark it sensitive again.
  await updateLeaveType(admin,{id:ids.leave,name:'Fictional S6b leave renamed',aiSensitive:true});
  expect((await storedMarks(ids)).leave).toBe(true);
 },120_000);

 it('refuses an AI principal that tries to change a mark, and changes nothing',async()=>{
  const agent=agentOf(admin);
  const person=/Only a person can change/;
  await expect(updateLeaveType(agent,{id:ids.leave,name:'Fictional S6b leave',aiSensitive:false})).rejects.toThrow(person);
  await expect(updateClaimType(agent,{id:ids.claim,...claimTypeInput,aiSensitive:false})).rejects.toThrow(person);
  await expect(updateClaimItem(agent,{id:ids.item,name:'Fictional S6b item',aiSensitive:false})).rejects.toThrow(person);
  await expect(updatePayComponent(agent,payItem('FIC_S6B',{aiSensitive:false}))).rejects.toThrow(person);
  expect(await storedMarks(ids)).toEqual({leave:true,leaveVersion:1,claim:true,item:true,pay:true});
 },120_000);

 it('reads the caller\'s tenant only and fails closed for anything it cannot see',async()=>{
  // Another tenant's types, marked not sensitive there, are unknown and sensitive to this tenant.
  const other=await seedBase();const otherAdmin=adminCtx(other);
  const otherLeave=await createLeaveType(otherAdmin,{code:'FIC_S6B',name:'Fictional other leave'}) as {id:string};
  const otherPay=await createPayComponent(otherAdmin,payItem('FIC_S6B_OTHER'));
  await updateLeaveType(otherAdmin,{id:otherLeave.id,name:'Fictional other leave',aiSensitive:false});
  await updatePayComponent(otherAdmin,payItem('FIC_S6B_OTHER',{aiSensitive:false}));
  expect((await readTypeSensitivity(otherAdmin,[{kind:'leave_type',id:otherLeave.id}])).sensitive('leave_type',otherLeave.id)).toBe(false);
  await updateLeaveType(admin,{id:ids.leave,name:'Fictional S6b leave',aiSensitive:false});
  const missing=randomUUID();
  const marks=await readTypeSensitivity(admin,[
   {kind:'leave_type',id:otherLeave.id},{kind:'pay_component',id:otherPay.id},
   // The right id under the wrong kind is not the type.
   {kind:'claim_type',id:ids.leave},
   {kind:'claim_item',id:missing},{kind:'leave_type',id:'not-a-type-id'},
   {kind:'leave_type',id:ids.leave.toUpperCase()},
  ]);
  for(const [kind,id] of [['leave_type',otherLeave.id],['pay_component',otherPay.id],['claim_type',ids.leave],['claim_item',missing],['leave_type','not-a-type-id']] as const){
   expect(marks.known(kind,id),kind+' '+id).toBe(false);expect(marks.sensitive(kind,id),kind+' '+id).toBe(true);
  }
  // Ids are matched without regard to case; the type itself is found and shown.
  expect(marks.known('leave_type',ids.leave)).toBe(true);expect(marks.sensitive('leave_type',ids.leave)).toBe(false);
  // Only the four kinds, and a bounded number of ids per read.
  await expect(readTypeSensitivity(admin,[{kind:'department',id:randomUUID()} as unknown as AiSensitiveTypeRef])).rejects.toThrow(TypeError);
  await expect(readTypeSensitivity(admin,Array.from({length:AI_SENSITIVITY_MAX_REFS+1},()=>({kind:'leave_type' as const,id:randomUUID()})))).rejects.toThrow(RangeError);
 },120_000);

 it('answers every kind in one statement, the same for 4 ids as for 1,200',async()=>{
  const small=await observeStatements(()=>readTypeSensitivity(admin,refs()));
  const many:AiSensitiveTypeRef[]=[...refs(),...(['leave_type','claim_type','claim_item','pay_component'] as const).flatMap(kind=>Array.from({length:299},()=>({kind,id:randomUUID()})))];
  expect(many).toHaveLength(1200);
  const large=await observeStatements(()=>readTypeSensitivity(admin,many));
  console.log('S6B_READ_BUDGET '+JSON.stringify({small:{transactions:small.transactions,statements:small.statements.length},large:{transactions:large.transactions,statements:large.statements.length}}));
  for(const run of [small,large]){
   // One tenant transaction: its identity statement and the one read.
   expect(run.transactions).toBe(1);
   const reads=run.statements.filter(statement=>!isIdentityStatement(statement.sql));
   expect(reads).toHaveLength(1);
   expect(reads[0].sql).toMatch(/union all/i);
   expect(run.statements).toHaveLength(2);
  }
  for(const ref of refs())expect(large.result.sensitive(ref.kind,ref.id)).toBe(true);
  // An empty question asks the database nothing inside a caller's transaction (readTypeSensitivityTx); here the
  // read only opens its tenant transaction.
  const empty=await observeStatements(()=>readTypeSensitivity(admin,[{kind:'leave_type',id:'not-a-type-id'}]));
  expect(empty.statements.filter(statement=>!isIdentityStatement(statement.sql))).toEqual([]);
 },120_000);
});

describe('S6b: the strict disclosure setting',()=>{
 let b:Base,groupAdmin:SessionContext;
 beforeEach(async()=>{await resetDb();b=await seedBase();groupAdmin={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]};},120_000);

 it('is off until a group administrator turns it on, per tenant, readable by everyone in it, and audited when it moves',async()=>{
  const employeeUser=await createAppUser(b.tenantId,null,'employee');
  const employee:SessionContext={tenantId:b.tenantId,userId:employeeUser,roles:['employee'],grants:[{role:'employee',companyId:null}],entitlements:groupAdmin.entitlements};
  expect(await readAiStrictDisclosure(groupAdmin)).toBe(false);
  expect(await readAiStrictDisclosure(employee)).toBe(false);

  expect(await setAiStrictDisclosure(groupAdmin,true)).toEqual({previous:false,strict:true});
  expect(await readAiStrictDisclosure(groupAdmin)).toBe(true);
  // The AI turn reads it for whoever is asking.
  expect(await readAiStrictDisclosure(employee)).toBe(true);
  expect(await latestEventPayload(b.tenantId,b.tenantId,'ai-disclosure.strict-changed')).toEqual({before:{strict:false},after:{strict:true}});
  expect(await strictEvents(b.tenantId)).toBe(1);
  const [stored]=await owner.db.select().from(schema.aiDisclosureSetting).where(eq(schema.aiDisclosureSetting.tenantId,b.tenantId));
  expect(stored).toMatchObject({tenantId:b.tenantId,strict:true,changedByUserId:b.adminUserId});

  // Saying the same thing again records nothing.
  expect(await setAiStrictDisclosure(groupAdmin,true)).toEqual({previous:true,strict:true});
  expect(await strictEvents(b.tenantId)).toBe(1);

  // Another tenant is untouched.
  const other=await seedBase();
  expect(await readAiStrictDisclosure({...adminCtx(other),grants:[{role:'hr_admin',companyId:null}]})).toBe(false);

  expect(await setAiStrictDisclosure(groupAdmin,false)).toEqual({previous:true,strict:false});
  expect(await readAiStrictDisclosure(employee)).toBe(false);
  expect(await latestEventPayload(b.tenantId,b.tenantId,'ai-disclosure.strict-changed')).toEqual({before:{strict:true},after:{strict:false}});
  expect(await strictEvents(b.tenantId)).toBe(2);
 },120_000);

 it('refuses an employee, a company administrator, a forged group grant and an agent, and changes nothing',async()=>{
  expect(await setAiStrictDisclosure(groupAdmin,true)).toEqual({previous:false,strict:true});
  const employeeUser=await createAppUser(b.tenantId,null,'employee');
  const companyUser=await createAppUser(b.tenantId,null,'hr_admin');
  await owner.db.update(schema.roleAssignment).set({companyId:b.companyId}).where(eq(schema.roleAssignment.appUserId,companyUser));
  const base={tenantId:b.tenantId,entitlements:groupAdmin.entitlements};
  const refused:[string,SessionContext][]=[
   ['employee',{...base,userId:employeeUser,roles:['employee'],grants:[{role:'employee',companyId:null}]}],
   ['company administrator',{...base,userId:companyUser,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:b.companyId}]}],
   // The session claims a group grant the login does not hold: the database's principal check refuses it.
   ['forged group grant',{...base,userId:companyUser,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]}],
   ['agent',agentOf(groupAdmin)],
   ['no login',{...base,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]}],
  ];
  for(const [who,ctx] of refused)await expect(setAiStrictDisclosure(ctx,false),who).rejects.toBeInstanceOf(AiDisclosureSettingRefused);
  await expect(setAiStrictDisclosure(groupAdmin,'false' as unknown as boolean)).rejects.toBeInstanceOf(AiDisclosureSettingRefused);
  expect(await readAiStrictDisclosure(groupAdmin)).toBe(true);
  expect(await strictEvents(b.tenantId)).toBe(1);
 },120_000);
});
