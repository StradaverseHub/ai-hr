/** Boards ae15b9d4 (Organisation & route) and 08405a0f (Eligibility & dates) against the database (migration 7960 and
 * packs/rewards/organisation.ts), on the v42 fixture (test/helpers/reward-desk-v42-fixture.ts: four companies, each in
 * its own business unit, reviews returned to the Company CEO (A), with the BU CEO (B), approved for payroll (C) and with
 * Group Rewards (D)). Fictional data only. It proves:
 *  - who sees the pages and the PAT figures (Group Rewards, CTRO, Executive Chairman) and who is refused (a Company CEO,
 *    the PBP), with the raw tables closed to the application role;
 *  - naming a seat: an active employee only, no sign-in link made, one change-log row, an unchanged pick writes nothing;
 *    the Access names come from reward_member; O02 counts a company until all three named people hold their seats;
 *  - the settings: checks refuse before anything is saved; a first save sets every company's calendar; saving the
 *    reviews' own dates re-projects nothing (parity); a separate confirmation-with-pay-change date reaches the reviews not
 *    yet finally approved and never the approved one, and a submitted review must return to draft; a stale editor is
 *    refused; one company's override is kept by a later cycle change; the cycle readiness C01, C02 and E01 read them;
 *  - PAT through the PAT Inputs owner: a draft review's company saves at once, a released review's needs the reviewed
 *    digest and a reason;
 *  - the employee search is for editors only. */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {decideRewardUnit,getRewardUnit} from '../packs/rewards/service';
import {rewardCycleReadiness} from '../packs/rewards/readiness';
import {RewardOrgError,rewardCycleSettingsDefaults,rewardOrganisation,saveRewardCompanyRoute,saveRewardCycleSettings,saveRewardOrgPat,searchRewardOrgEmployees,setRewardOrgSeat,
 type RewardCycleSettings} from '../packs/rewards/organisation';
import {closeAll,migrateTestDb,owner} from './harness';
import {buildRewardDeskV42Fixture,type RewardDeskFixture} from './helpers/reward-desk-v42-fixture';

let f:RewardDeskFixture,gr:SessionContext,cycleId:string,year:number;
const read=async(ctx:SessionContext)=>(await rewardOrganisation(ctx,cycleId));
const value=async()=>(await read(gr)).value!;
const policyOf=async(unitId:string)=>(await owner.db.select({policy:schema.rewardUnit.policy,revision:schema.rewardUnit.revision}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,unitId)))[0];
const calendarOf=async(companyId:string)=>(await owner.db.select().from(schema.rewardCalendar).where(sql`${schema.rewardCalendar.cycleId}=${cycleId}::uuid and ${schema.rewardCalendar.companyId}=${companyId}::uuid`))[0];
const logCount=async()=>Number((await owner.db.execute<{n:number}>(sql`select count(*)::int as n from reward_config_change where tenant_id=${f.b.tenantId}::uuid and area='preparation' and item_id=${cycleId}::uuid`))[0].n);
async function refused(work:Promise<unknown>,code:RewardOrgError['code']){
 const error=await work.then(()=>null,(e:unknown)=>e);
 expect(error,`expected ${code}`).toBeInstanceOf(RewardOrgError);expect((error as RewardOrgError).code).toBe(code);return error as RewardOrgError;
}

beforeAll(async()=>{
 await migrateTestDb();f=await buildRewardDeskV42Fixture();gr=f.admin;
 const [unit]=await owner.db.select({cycleId:schema.rewardUnit.cycleId}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,f.units.A.id));cycleId=unit.cycleId;
 const [cycle]=await owner.db.select({year:schema.rewardCycle.year}).from(schema.rewardCycle).where(eq(schema.rewardCycle.id,cycleId));year=cycle.year;
},300_000);
afterAll(async()=>{await closeAll();});

describe('ae15b9d4 / 08405a0f access',()=>{
 it('opens to Group Rewards (editing), CTRO and the Executive Chairman (reading, with PAT) and refuses everyone else',async()=>{
  const g=await read(gr);
  expect(g.allowed).toBe(true);expect(g.value!.canEdit).toBe(true);expect(g.value!.patVisible).toBe(true);
  expect(g.value!.companies.map(c=>c.company)).toEqual(['A','B','C','D'].map(k=>f.units[k as 'A'].company));
  expect(g.value!.businessUnits).toBe(4);
  for(const p of ['ctro','ec'] as const){const r=await read(f.who[p]);expect(r.allowed,p).toBe(true);expect(r.value!.canEdit,p).toBe(false);expect(r.value!.patVisible,p).toBe(true);}
  for(const p of ['ceoA','buCeo','pbp','payroll'] as const)expect((await read(f.who[p])).allowed,p).toBe(false);
  // The Access names are the reward_member seat holders today.
  const a=g.value!.companies[0];
  expect(a.access.bu).toEqual(['Fictional ceoA']);expect(a.access.bg).toEqual(['Fictional buCeo']);
  // The raw tables are closed to the application role; only the definers reach them.
  for(const table of ['reward_org_seat','reward_cycle_setting']){
   const error=await withTenant(gr,tx=>tx.execute(sql.raw(`select 1 from public.${table} limit 1`))).then(()=>null,(e:unknown)=>e);
   expect(String((error as {cause?:{code?:string}})?.cause?.code??(error as {code?:string})?.code),table).toBe('42501');
  }
 });
});

describe('named seats',()=>{
 it('names active employees without linking sign-ins, logs each change once and counts O02 until all three match',async()=>{
  const before=await value();
  expect(before.facts.o02).toBe(4);
  const [pbpJob]=await owner.db.select({id:schema.employment.id}).from(schema.employment).where(eq(schema.employment.personId,f.who.pbp.personId!));
  const others=await owner.db.execute<{id:string}>(sql`select e.id from employment e join person p on p.id=e.person_id where e.tenant_id=${f.b.tenantId}::uuid and p.full_name like 'Fictional Home Employee B%' order by e.id`);
  expect(others.length).toBeGreaterThan(0);
  const users=Number((await owner.db.execute<{n:number}>(sql`select count(*)::int as n from app_user where tenant_id=${f.b.tenantId}::uuid`))[0].n);
  const members=Number((await owner.db.execute<{n:number}>(sql`select count(*)::int as n from reward_member where tenant_id=${f.b.tenantId}::uuid`))[0].n);
  const logs=await logCount();
  const A=f.units.A;
  expect(await setRewardOrgSeat(gr,{cycleId,seat:'pbp',scopeId:A.companyId,employmentId:pbpJob.id})).toEqual({changed:true});
  expect(await setRewardOrgSeat(gr,{cycleId,seat:'pbp',scopeId:A.companyId,employmentId:pbpJob.id})).toEqual({changed:false});
  await setRewardOrgSeat(gr,{cycleId,seat:'bu',scopeId:A.companyId,employmentId:others[0].id});
  await setRewardOrgSeat(gr,{cycleId,seat:'bg',scopeId:A.businessUnitId,employmentId:others[0].id});
  expect(await logCount()).toBe(logs+3);
  const after=await value(),a=after.companies.find(c=>c.companyId===A.companyId)!;
  expect(a.seats.pbp).toMatchObject({employmentId:pbpJob.id,active:true});expect(a.seats.bu?.name).toMatch(/^Fictional Home Employee B/);
  // Named, but the Company CEO and BU CEO picked do not hold those seats through a sign-in: A still counts.
  expect(after.facts.o02).toBe(4);
  // No sign-in account or Access seat was created or changed.
  expect(Number((await owner.db.execute<{n:number}>(sql`select count(*)::int as n from app_user where tenant_id=${f.b.tenantId}::uuid`))[0].n)).toBe(users);
  expect(Number((await owner.db.execute<{n:number}>(sql`select count(*)::int as n from reward_member where tenant_id=${f.b.tenantId}::uuid`))[0].n)).toBe(members);
  // Clearing writes one more row.
  await setRewardOrgSeat(gr,{cycleId,seat:'bu',scopeId:A.companyId,employmentId:null});
  expect((await value()).companies.find(c=>c.companyId===A.companyId)!.seats.bu).toBeNull();
  expect(await logCount()).toBe(logs+4);
 });
 it('refuses a leaver, a scope outside the cycle and anyone but Group Rewards',async()=>{
  const [leaver]=await owner.db.execute<{id:string}>(sql`select e.id from employment e join person p on p.id=e.person_id where e.tenant_id=${f.b.tenantId}::uuid and p.full_name like 'Fictional Home Employee C%' limit 1`);
  await owner.db.execute(sql`update employment set terminated_on=current_date-10 where id=${leaver.id}::uuid`);
  await refused(setRewardOrgSeat(gr,{cycleId,seat:'bu',scopeId:f.units.C.companyId,employmentId:leaver.id}),'inactive');
  await refused(setRewardOrgSeat(gr,{cycleId,seat:'bu',scopeId:randomUUID(),employmentId:null}),'invalid');
  await refused(setRewardOrgSeat(f.who.ctro,{cycleId,seat:'bu',scopeId:f.units.C.companyId,employmentId:null}),'forbidden');
  await refused(searchRewardOrgEmployees(f.who.ctro,'Fictional'),'forbidden');
  const found=await searchRewardOrgEmployees(gr,'fictional home employee a');
  expect(found.length).toBeGreaterThanOrEqual(3);expect(found.every(r=>r.grade==='12'&&/Home Employee A/.test(r.name))).toBe(true);
  expect(await searchRewardOrgEmployees(gr,'x')).toEqual([]);
 });
});

describe('cycle settings',()=>{
 let first:RewardCycleSettings;
 it('refuses a failing check before anything is saved',async()=>{
  const v=await value();
  expect(v.saved).toBe(false);expect(v.revision).toBe(0);
  const d=rewardCycleSettingsDefaults(year);
  first={...v.settings,due:d.due,caseDecisionBy:d.caseDecisionBy,offcycleBlockedFrom:d.offcycleBlockedFrom,offcycleBlockedTo:d.offcycleBlockedTo};
  const logs=await logCount();
  const e=await refused(saveRewardCycleSettings(gr,{cycleId,expectedRevision:0,settings:{...first,caseDecisionBy:first.due.bu},source:'dates'}),'invalid');
  expect(e.issues).toEqual([{field:'caseDecisionBy',key:'caseAfterBu',values:{date:first.due.bu}}]);
  await refused(saveRewardCycleSettings(gr,{cycleId,expectedRevision:0,settings:{...first,blockedTo:`${year}-09-01`},source:'dates'}),'invalid');
  // 182c7136: the review snapshot date is fixed at 31 December of the cycle's year: another date, or another year's
  // 31 December, is refused by the service and again by the database (8270: the CHECK and the year trigger).
  expect(first.snapshotDate).toBe(`${year}-12-31`);
  expect((await refused(saveRewardCycleSettings(gr,{cycleId,expectedRevision:0,settings:{...first,snapshotDate:`${year}-11-30`},source:'dates'}),'invalid')).issues)
   .toEqual([{field:'snapshotDate',key:'missing'}]);
  expect((await refused(saveRewardCycleSettings(gr,{cycleId,expectedRevision:0,settings:{...first,snapshotDate:`${year-1}-12-31`},source:'dates'}),'invalid')).issues)
   .toEqual([{field:'snapshotDate',key:'missing',values:{scope:'cycle'}}]);
  await refused(saveRewardCycleSettings(f.who.ctro,{cycleId,expectedRevision:0,settings:first,source:'dates'}),'forbidden');
  expect((await value()).revision).toBe(0);expect(await logCount()).toBe(logs);
 });
 it('first save sets every company calendar and, with the reviews\' own dates, re-projects nothing (parity)',async()=>{
  const policies=await Promise.all((['A','B','C','D'] as const).map(k=>policyOf(f.units[k].id)));
  const r=await saveRewardCycleSettings(gr,{cycleId,expectedRevision:0,settings:first,source:'dates'});
  expect(r).toEqual({revision:1,reviews:0,calendars:4});
  for(const [i,k] of (['A','B','C','D'] as const).entries()){
   expect(await policyOf(f.units[k].id),k).toEqual(policies[i]);
   expect(await calendarOf(f.units[k].companyId),k).toMatchObject({buDue:first.due.bu,bgDue:first.due.bg,grDue:first.due.gr,ctroDue:first.due.ctro,ecDue:first.due.ec,payrollDue:first.due.payroll,caseDue:first.caseDecisionBy});
  }
  const v=await value();expect(v.saved).toBe(true);expect(v.revision).toBe(1);expect(v.issues).toEqual([]);
  const readiness=(await rewardCycleReadiness(gr,cycleId)).value!;
  expect(readiness.checks.C01.status).toBe('ok');expect(readiness.checks.C02.status).toBe('ok');
 });
 it('re-projects a changed date into the reviews not yet finally approved only, and refuses a stale editor',async()=>{
  const approved=await policyOf(f.units.C.id),beforeB=await policyOf(f.units.B.id);
  const logs=await logCount();
  const r=await saveRewardCycleSettings(gr,{cycleId,expectedRevision:1,settings:{...first,confirmationPayChangeFrom:`${year}-11-01`},source:'dates'});
  expect(r.revision).toBe(2);expect(r.reviews).toBe(3);
  for(const k of ['A','B','D'] as const)expect((await policyOf(f.units[k].id)).policy.confirmationPayChangeFrom,k).toBe(`${year}-11-01`);
  expect(await policyOf(f.units.C.id)).toEqual(approved);
  expect((await policyOf(f.units.B.id)).revision).toBe(beforeB.revision+1);
  // One change-log row with the old and new value and the reviews reached.
  expect(await logCount()).toBe(logs+1);
  const [row]=await owner.db.execute<{summary:{lines:{key:string;before:string;after:string}[];affected:{stage:string}[]}}>(sql`select summary from reward_config_change where tenant_id=${f.b.tenantId}::uuid and item_id=${cycleId}::uuid order by at desc limit 1`);
  expect(row.summary.lines).toEqual([expect.objectContaining({key:'confirmationPayChangeFrom',before:first.confirmationPayChangeFrom,after:`${year}-11-01`})]);
  expect(row.summary.affected.map(a=>a.stage).sort()).toEqual(['bg','draft','gr']);
  // The review with the BU CEO was submitted on the old dates: it must return to draft before it moves on.
  const unit=await getRewardUnit(f.admin,f.units.B.id);
  await expect(decideRewardUnit(f.who.buCeo,f.units.B.id,unit.unit.revision,'approve','Fictional approval after a date change')).rejects.toThrow(/inputs changed after submission/);
  await refused(saveRewardCycleSettings(gr,{cycleId,expectedRevision:1,settings:first,source:'dates'}),'changed');
 });
 it('keeps one company\'s own route dates when the cycle dates change later',async()=>{
  const A=f.units.A,B=f.units.B,cal=await calendarOf(A.companyId);
  const own={bu:first.due.bu,bg:first.due.bg,gr:first.due.gr,ctro:first.due.ctro,ec:first.due.ec,payroll:first.due.payroll.replace(/-\d\d$/,'-27')};
  // 0015f666: steps out of order are a warning now; a step starting after it ends is still refused.
  await refused(saveRewardCompanyRoute(gr,{cycleId,companyId:A.companyId,expectedRevision:cal.revision,due:{...own,start:{gr:own.ctro}}}),'invalid');
  await saveRewardCompanyRoute(gr,{cycleId,companyId:A.companyId,expectedRevision:cal.revision,due:own});
  const v=await value(),next=first.due.payroll.replace(/-\d\d$/,'-28');
  await saveRewardCycleSettings(gr,{cycleId,expectedRevision:v.revision,settings:{...v.settings,due:{...v.settings.due,payroll:next}},source:'route'});
  expect((await calendarOf(A.companyId)).payrollDue).toBe(own.payroll);
  expect((await calendarOf(B.companyId)).payrollDue).toBe(next);
 });
});

describe('PAT through the PAT Inputs owner',()=>{
 it('saves a draft review\'s company at once and asks a released one for its reviewed digest and a reason',async()=>{
  const v=await value(),A=v.companies.find(c=>c.companyId===f.units.A.companyId)!,D=v.companies.find(c=>c.companyId===f.units.D.companyId)!;
  expect(await saveRewardOrgPat(gr,{year,companyId:A.companyId,expectedRevision:A.patRevision,targetCents:4_800_000_000,achievedCents:4_560_000_000,forecastCents:null,targetMonthsBp:20000})).toEqual({saved:true});
  const a=(await value()).companies.find(c=>c.companyId===A.companyId)!;
  expect(a.pat?.inputs).toMatchObject({targetCents:4_800_000_000,actualCents:4_560_000_000});
  const ctroView=(await read(f.who.ctro)).value!.companies.find(c=>c.companyId===A.companyId)!;
  expect(ctroView.pat?.inputs.targetCents).toBe(4_800_000_000);
  const first=await saveRewardOrgPat(gr,{year,companyId:D.companyId,expectedRevision:D.patRevision,targetCents:2_000_000_000,achievedCents:2_140_000_000,forecastCents:null,targetMonthsBp:20000});
  expect('review' in first).toBe(true);
  const digest=(first as {review:{digest:string;affected:number}}).review.digest;
  expect((first as {review:{affected:number}}).review.affected).toBeGreaterThan(0);
  await refused(saveRewardOrgPat(gr,{year,companyId:D.companyId,expectedRevision:D.patRevision,targetCents:2_000_000_000,achievedCents:2_140_000_000,forecastCents:null,targetMonthsBp:20000,summaryDigest:digest,reason:'short'}),'invalid');
  expect(await saveRewardOrgPat(gr,{year,companyId:D.companyId,expectedRevision:D.patRevision,targetCents:2_000_000_000,achievedCents:2_140_000_000,forecastCents:null,targetMonthsBp:20000,
   summaryDigest:digest,reason:'Fictional 9+3 results confirmed by Finance'})).toEqual({saved:true});
  // PAT keeps the PAT Inputs owner's authority (its Role permissions row): a Company CEO and Payroll are refused.
  const saved=(await value()).companies.find(c=>c.companyId===A.companyId)!;
  for(const p of ['ceoA','payroll'] as const){
   const denied=await saveRewardOrgPat(f.who[p],{year,companyId:A.companyId,expectedRevision:saved.patRevision,targetCents:100,achievedCents:100,forecastCents:null,targetMonthsBp:20000}).then(()=>null,(e:unknown)=>e);
   expect(denied,p).toBeInstanceOf(RewardOrgError);expect(['forbidden','invalid'],p).toContain((denied as RewardOrgError).code);
  }
  expect((await value()).companies.find(c=>c.companyId===A.companyId)!.pat?.inputs.targetCents).toBe(4_800_000_000);
 });
});
