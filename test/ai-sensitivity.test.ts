/** AI-native S6b — the sensitive mark on leave, claim and pay item types and the tenant's strict disclosure setting
 * (core/ai-sensitivity.ts, migration 9500), against the real database and its row security:
 *  - a new type starts sensitive, whichever service creates it (a create that asks otherwise is ignored);
 *  - each claim and pay item type's own update changes the mark only when it is supplied, records it on the type's audit
 *    event, and an AI principal is refused; a leave type's update takes no mark (e0a606e2) and only ever raises it, when
 *    a rename gives an unprotected type a name on the frozen word list, recorded on the same event;
 *  - the set-based reader answers every kind in one statement, the same for one id or hundreds, sees only the caller's
 *    tenant, and fails closed (another tenant's, unknown and malformed ids are sensitive);
 *  - a mark-only change leaves the leave type's rule version where it is (9500's trigger condition);
 *  - the product's own standard types (a new tenant's leave catalogue, the default pay catalogue) are marked by the
 *    frozen word-list rule, as existing tenants' were, and a re-seed never changes a mark;
 *  - the strict setting is off until a current group administrator, as a person, turns it on for a company; it is per
 *    company, readable by anyone in the tenant, audited when it moves, a turn is strict when any company in its scope
 *    is (and when its scope is unknown, when any company is), and it is refused to an employee, a company
 *    administrator, a forged group grant, an agent and another tenant's or an unknown company;
 *  - two concurrent first-time sets record one change: the second waits for the first and reports what it found.
 * Fictional data only. */
import {randomUUID} from 'node:crypto';
import {and,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {createLeaveType,updateLeaveType} from '../core/admin';
import {createClaimItem,createClaimType,updateClaimItem,updateClaimType} from '../core/claims';
import {createPayComponent,seedPayComponentCatalog,STATUTORY_RELEVANT_FIELDS,updatePayComponent,type PayComponentInput} from '../core/pay-components';
import {AI_SENSITIVITY_MAX_REFS,AiDisclosureSettingRefused,readCompanyStrictDisclosure,readStrictDisclosureCompaniesTx,readTypeSensitivity,setAiStrictDisclosure,strictDisclosureForChat,type AiSensitiveTypeRef} from '../core/ai-sensitivity';
import {seededLeaveTypeAiSensitive,seededPayItemAiSensitive} from '../core/ai-sensitive-names';
import {seedTenantCatalogs} from '../db/provision';
import {legacyAiSensitive} from './helpers/ai-sensitive-legacy';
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
/** e0a606e2 — a leave type's mark has no screen or service input any more; the owner stores it as 9500 left an
 * unprotected type (a mark-only change, so the rule version stays). */
async function unprotectLeave(id:string){
 await owner.db.update(schema.leaveType).set({aiSensitive:false}).where(eq(schema.leaveType.id,id));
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
  const leave=await createLeaveType(admin,{counting:'calendar_days',category:'operational',code:'FIC_S6B',name:'Fictional S6b leave'});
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
  // e0a606e2: a leave type's mark is no longer an administrator's choice. Stored here as 9500 left an unprotected type.
  await unprotectLeave(ids.leave);
  await updateClaimType(admin,{id:ids.claim,...claimTypeInput,aiSensitive:false});
  await updateClaimItem(admin,{id:ids.item,name:'Fictional S6b item',aiSensitive:false});
  const pay=await updatePayComponent(admin,payItem('FIC_S6B',{aiSensitive:false})) as {changed:string[]};
  // A change to only the mark leaves the leave type's rule version where it was (9500's trigger condition).
  expect(await storedMarks(ids)).toEqual({leave:false,leaveVersion:1,claim:false,item:false,pay:false});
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
  // A rename still moves it, exactly as before 9500 (0925's trigger).
  expect(await storedMarks(ids)).toMatchObject({leave:false,leaveVersion:2,claim:false,item:false,pay:false});
  const renamedLeave=await latestEventPayload(b.tenantId,ids.leave,'leave-type.updated');
  expect(renamedLeave?.before).not.toHaveProperty('aiSensitive');expect(renamedLeave?.after).not.toHaveProperty('aiSensitive');
  expect(await latestEventPayload(b.tenantId,ids.item,'claim-item.updated')).toEqual({name:'Fictional S6b item renamed'});

  // e0a606e2 — a rename that gives an unprotected leave type a name on the frozen word list protects it in the same
  // update and records the change on the same event; the rename itself moves the rule version.
  expect(seededLeaveTypeAiSensitive('Fictional Medical Leave',null)).toBe(true);
  await updateLeaveType(admin,{id:ids.leave,name:'Fictional Medical Leave'});
  expect(await storedMarks(ids)).toMatchObject({leave:true,leaveVersion:3});
  expect(await latestEventPayload(b.tenantId,ids.leave,'leave-type.updated'))
   .toMatchObject({before:{name:'Fictional S6b leave renamed',aiSensitive:false},after:{name:'Fictional Medical Leave',aiSensitive:true}});
  // It never lowers the mark: renaming a protected type to a name off the list keeps it protected, with no mark diff.
  expect(seededLeaveTypeAiSensitive('Fictional Wellness Leave',null)).toBe(false);
  await updateLeaveType(admin,{id:ids.leave,name:'Fictional Wellness Leave'});
  expect(await storedMarks(ids)).toMatchObject({leave:true,leaveVersion:4});
  const kept=await latestEventPayload(b.tenantId,ids.leave,'leave-type.updated');
  expect(kept?.before).not.toHaveProperty('aiSensitive');expect(kept?.after).not.toHaveProperty('aiSensitive');
 },120_000);

 it('e0a606e2: a stale mark posted to the leave type update is ignored, and a stored localized name counts',async()=>{
  await unprotectLeave(ids.leave);
  // An old caller that still passes the retired input cannot clear or set the mark.
  await updateLeaveType(admin,{id:ids.leave,name:'Fictional S6b leave',aiSensitive:true} as Parameters<typeof updateLeaveType>[1]);
  expect(await storedMarks(ids)).toMatchObject({leave:false});
  // A rename to a neutral name raises the mark when a stored localized name is on the list (9500's reading).
  await owner.db.update(schema.leaveType).set({i18n:{ms:{name:'Cuti Rekaan Perubatan'}}}).where(eq(schema.leaveType.id,ids.leave));
  await updateLeaveType(admin,{id:ids.leave,name:'Fictional S6b leave two'});
  expect(await storedMarks(ids)).toMatchObject({leave:true});
 },120_000);

 it('refuses an AI principal that tries to change a mark, and changes nothing',async()=>{
  const agent=agentOf(admin);
  const person=/Only a person can change/;
  await expect(updateClaimType(agent,{id:ids.claim,...claimTypeInput,aiSensitive:false})).rejects.toThrow(person);
  await expect(updateClaimItem(agent,{id:ids.item,name:'Fictional S6b item',aiSensitive:false})).rejects.toThrow(person);
  await expect(updatePayComponent(agent,payItem('FIC_S6B',{aiSensitive:false}))).rejects.toThrow(person);
  expect(await storedMarks(ids)).toEqual({leave:true,leaveVersion:1,claim:true,item:true,pay:true});
 },120_000);

 it('reads the caller\'s tenant only and fails closed for anything it cannot see',async()=>{
  // Another tenant's types, marked not sensitive there, are unknown and sensitive to this tenant.
  const other=await seedBase();const otherAdmin=adminCtx(other);
  const otherLeave=await createLeaveType(otherAdmin,{counting:'calendar_days',category:'operational',code:'FIC_S6B',name:'Fictional other leave'}) as {id:string};
  const otherPay=await createPayComponent(otherAdmin,payItem('FIC_S6B_OTHER'));
  await unprotectLeave(otherLeave.id);
  await updatePayComponent(otherAdmin,payItem('FIC_S6B_OTHER',{aiSensitive:false}));
  expect((await readTypeSensitivity(otherAdmin,[{kind:'leave_type',id:otherLeave.id}])).sensitive('leave_type',otherLeave.id)).toBe(false);
  await unprotectLeave(ids.leave);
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

describe('S6b: the product\'s own standard types are marked by the frozen word-list rule',()=>{
 it('a newly provisioned tenant\'s leave catalogue and the default pay catalogue are marked as an existing tenant\'s were',async()=>{
  await resetDb();const b=await seedBase();
  // Provisioning's own catalogue step, for a new tenant (db/provision.ts provisionTenant → seedTenantCatalogs).
  const tenantId=await owner.db.transaction(async tx=>{
   const [t]=await tx.insert(schema.tenant).values({name:'Fictional S6b Provisioned',workosOrgId:'org_fixture_'+randomUUID()}).returning({id:schema.tenant.id});
   await seedTenantCatalogs(tx,t.id);return t.id;
  });
  const leave=await owner.db.select({code:schema.leaveType.code,name:schema.leaveType.name,i18n:schema.leaveType.i18n,mark:schema.leaveType.aiSensitive})
   .from(schema.leaveType).where(eq(schema.leaveType.tenantId,tenantId)).orderBy(schema.leaveType.code);
  expect(leave.length).toBeGreaterThanOrEqual(6);
  const leaveMark=Object.fromEntries(leave.map(row=>[row.code,row.mark]));
  expect(leaveMark).toMatchObject({ANNUAL:false,UNPAID:false,SICK:true,HOSPITALIZATION:true,MATERNITY:true,PATERNITY:true});
  // Every seeded leave type: the same answer migration 9500's backfill gives an existing tenant's row.
  for(const row of leave){
   expect(row.mark,row.code).toBe(legacyAiSensitive('leave_type',{name:row.name,i18n:row.i18n}));
   expect(row.mark,row.code).toBe(seededLeaveTypeAiSensitive(row.name,row.i18n));
  }

  // The default pay catalogue (an administrator's "seed the catalogue" action).
  const group:SessionContext={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]};
  await seedPayComponentCatalog(group);
  const pay=async()=>owner.db.select({code:schema.payComponent.code,name:schema.payComponent.name,label:schema.payComponent.label,mark:schema.payComponent.aiSensitive})
   .from(schema.payComponent).where(eq(schema.payComponent.tenantId,b.tenantId)).orderBy(schema.payComponent.code);
  const seeded=await pay();
  expect(seeded.length).toBeGreaterThanOrEqual(10);
  expect(Object.fromEntries(seeded.map(row=>[row.code,row.mark]))).toMatchObject({BASIC:false,ALLOWANCE:false,OVERTIME:false,BONUS:false});
  // The catalogue has no EPF item (EPF is a statutory contribution the payroll computes, not a pay item); the name
  // would not be marked if it had one.
  expect(seeded.map(row=>row.code)).not.toContain('EPF');
  expect(seededPayItemAiSensitive('EPF')).toBe(false);
  for(const row of seeded)expect(row.mark,row.code).toBe(legacyAiSensitive('pay_component',{name:row.name,label:row.label}));

  // A re-seed never changes a mark an administrator set.
  await owner.db.update(schema.payComponent).set({aiSensitive:true}).where(and(eq(schema.payComponent.tenantId,b.tenantId),eq(schema.payComponent.code,'BASIC')));
  await seedPayComponentCatalog(group);
  expect(Object.fromEntries((await pay()).map(row=>[row.code,row.mark]))).toMatchObject({BASIC:true,ALLOWANCE:false});

  // Back Pay's two items and Replacement Leave are created by the product on first use, with these names.
  expect(seededPayItemAiSensitive('Back Pay (Arrears)')).toBe(false);
  expect(seededPayItemAiSensitive('Back Pay Recovery')).toBe(false);
  expect(seededLeaveTypeAiSensitive('Replacement Leave (in lieu)',null)).toBe(false);
 },120_000);
});

describe('S6b: the strict disclosure setting, per company',()=>{
 let b:Base,groupAdmin:SessionContext,second:string;
 beforeEach(async()=>{
  await resetDb();b=await seedBase();groupAdmin={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]};
  const [c]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Second Sdn Bhd'}).returning({id:schema.company.id});
  second=c.id;
 },120_000);
 const strictOf=async(ctx:SessionContext,companies:readonly string[]|null)=>[...await withTenant(ctx,tx=>readStrictDisclosureCompaniesTx(tx,companies))].sort();

 it('is off until a group administrator turns it on for a company, readable by everyone in the tenant, and audited when it moves',async()=>{
  const employeeUser=await createAppUser(b.tenantId,null,'employee');
  const employee:SessionContext={tenantId:b.tenantId,userId:employeeUser,roles:['employee'],grants:[{role:'employee',companyId:null}],entitlements:groupAdmin.entitlements};
  expect(await strictOf(groupAdmin,null)).toEqual([]);
  expect(await strictDisclosureForChat(employee,b.companyId)).toBe(false);
  expect(await strictDisclosureForChat(employee,second)).toBe(false);
  expect(await readCompanyStrictDisclosure(groupAdmin)).toEqual([
   {companyId:b.companyId,name:'Acme Sdn Bhd',strict:false},{companyId:second,name:'Fictional Second Sdn Bhd',strict:false}]);

  expect(await setAiStrictDisclosure(groupAdmin,b.companyId,true)).toEqual({previous:false,strict:true});
  expect(await strictOf(groupAdmin,null)).toEqual([b.companyId]);
  // Part B review: a chat is strict when its company is, or when the caller administers a strict company
  // (app.is_admin_for). An employee's tenant-wide grant releases no name, so it widens nothing.
  expect(await strictDisclosureForChat(employee,b.companyId)).toBe(true);
  expect(await strictDisclosureForChat(employee,second)).toBe(false);
  expect(await strictDisclosureForChat(employee,b.companyId.toUpperCase())).toBe(true);
  expect(await strictDisclosureForChat(groupAdmin,second)).toBe(true);
  // Unsure is private: a malformed chat company counts as strict.
  expect(await strictDisclosureForChat(employee,'not-a-company')).toBe(true);
  expect(await readCompanyStrictDisclosure(groupAdmin)).toEqual([
   {companyId:b.companyId,name:'Acme Sdn Bhd',strict:true},{companyId:second,name:'Fictional Second Sdn Bhd',strict:false}]);
  expect(await latestEventPayload(b.tenantId,b.companyId,'ai-disclosure.strict-changed')).toEqual({companyId:b.companyId,before:{strict:false},after:{strict:true}});
  expect(await strictEvents(b.tenantId)).toBe(1);
  const stored=await owner.db.select().from(schema.aiDisclosureSetting).where(eq(schema.aiDisclosureSetting.tenantId,b.tenantId));
  expect(stored).toEqual([expect.objectContaining({tenantId:b.tenantId,companyId:b.companyId,strict:true,changedByUserId:b.adminUserId})]);

  // Saying the same thing again records nothing.
  expect(await setAiStrictDisclosure(groupAdmin,b.companyId,true)).toEqual({previous:true,strict:true});
  expect(await strictEvents(b.tenantId)).toBe(1);

  // Another tenant is untouched, and cannot see this tenant's companies.
  const other=await seedBase();const otherAdmin:SessionContext={...adminCtx(other),grants:[{role:'hr_admin',companyId:null}]};
  expect(await strictDisclosureForChat(otherAdmin,other.companyId)).toBe(false);
  expect(await strictOf(otherAdmin,[b.companyId])).toEqual([]);

  // A setting whose company no longer exists is ignored (there is no company key, on purpose).
  await owner.db.insert(schema.aiDisclosureSetting).values({tenantId:other.tenantId,companyId:randomUUID(),strict:true,changedByUserId:other.adminUserId});
  expect(await strictDisclosureForChat(otherAdmin,other.companyId)).toBe(false);

  expect(await setAiStrictDisclosure(groupAdmin,b.companyId,false)).toEqual({previous:true,strict:false});
  expect(await strictDisclosureForChat(employee,b.companyId)).toBe(false);
  expect(await latestEventPayload(b.tenantId,b.companyId,'ai-disclosure.strict-changed')).toEqual({companyId:b.companyId,before:{strict:true},after:{strict:false}});
  expect(await strictEvents(b.tenantId)).toBe(2);
 },120_000);

 it('refuses an employee, a company administrator, a forged group grant, an agent and a company outside the tenant, and changes nothing',async()=>{
  expect(await setAiStrictDisclosure(groupAdmin,b.companyId,true)).toEqual({previous:false,strict:true});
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
  for(const [who,ctx] of refused)await expect(setAiStrictDisclosure(ctx,b.companyId,false),who).rejects.toBeInstanceOf(AiDisclosureSettingRefused);
  await expect(setAiStrictDisclosure(groupAdmin,b.companyId,'false' as unknown as boolean)).rejects.toBeInstanceOf(AiDisclosureSettingRefused);
  // Only a company of the caller's tenant: another tenant's, an unknown one and a malformed id are refused.
  const other=await seedBase();
  for(const company of [other.companyId,randomUUID(),'not-a-company'])
   await expect(setAiStrictDisclosure(groupAdmin,company,true),company).rejects.toBeInstanceOf(AiDisclosureSettingRefused);
  expect(await strictOf(groupAdmin,null)).toEqual([b.companyId]);
  expect(await owner.db.select().from(schema.aiDisclosureSetting).where(eq(schema.aiDisclosureSetting.tenantId,b.tenantId))).toHaveLength(1);
  expect(await owner.db.select().from(schema.aiDisclosureSetting).where(eq(schema.aiDisclosureSetting.tenantId,other.tenantId))).toEqual([]);
  expect(await strictEvents(b.tenantId)).toBe(1);
  expect(await strictEvents(other.tenantId)).toBe(0);
 },120_000);

 it('records one change when two first-time sets race: the second waits for the first and reports what it found',async()=>{
  // Two real transactions on the application pool. The first sets the company through the definer and holds its
  // transaction open; the second (the service) must wait on the first's new row, then find it on and record nothing.
  let entered!:()=>void,release!:()=>void;
  const inside=new Promise<void>(resolve=>{entered=resolve;}),hold=new Promise<void>(resolve=>{release=resolve;});
  const first=withTenant(groupAdmin,async tx=>{
   const [row]=await tx.execute<{previous:boolean}>(sql`select app.ai_strict_disclosure_set(${b.companyId}::uuid,true) as previous`);
   entered();await hold;return row.previous;
  });
  let racing:Promise<{previous:boolean;strict:boolean}>|undefined,blocked=0;
  try{
   await Promise.race([inside,first.then(()=>{throw new Error('the first transaction finished before it was held');})]);
   racing=setAiStrictDisclosure(groupAdmin,b.companyId,true);
   for(let attempt=0;attempt<100&&blocked===0;attempt++){
    await new Promise(resolve=>setTimeout(resolve,100));
    const [row]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from pg_stat_activity a
     where a.datname=current_database() and cardinality(pg_blocking_pids(a.pid))>0 and a.query ilike '%ai_strict_disclosure_set%'`);
    blocked=Number(row?.n??0);
   }
  }finally{release();}
  expect(blocked,'the second set waited on the first').toBeGreaterThanOrEqual(1);
  expect(await first).toBe(false);
  expect(await racing).toEqual({previous:true,strict:true});
  // The first was the bare definer (it records no event); the second found the value already on and recorded none.
  expect(await strictEvents(b.tenantId)).toBe(0);

  // Two services at once on another company: exactly one reports a change, and one change is recorded.
  const both=await Promise.all([setAiStrictDisclosure(groupAdmin,second,true),setAiStrictDisclosure(groupAdmin,second,true)]);
  expect(both.map(result=>result.previous).sort()).toEqual([false,true]);
  expect(await strictEvents(b.tenantId)).toBe(1);
  expect(await strictOf(groupAdmin,null)).toEqual([b.companyId,second].sort());
 },120_000);
});
