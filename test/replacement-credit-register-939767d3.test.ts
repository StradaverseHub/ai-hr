/**
 * 939767d3 — THE LIST OF CREDITS AND THE FIGURES ABOVE IT (listEarnedLeaveCredits). The database now filters, counts and adds up
 * every credit and reads the details of one page only, so three things are held here:
 *  · its rule for a credit's status and what is left is the rule of lib/leave-credit-register.ts, over every state a credit can be in;
 *  · the figures are those of ALL the filtered credits, never of the page, and a credit past its date is Expired in both (D1);
 *  · who is asked about: the administrator's own companies, and no one else's.
 */
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import * as schema from '../db/schema';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {listEarnedLeaveCredits} from '../core/toil';
import {creditEmployee,searchCreditEmployees} from '../core/replacement-credit-scope';
import {CREDIT_REGISTER_STATUSES,creditRegisterFigures} from '../lib/leave-credit-register';
import type {SessionContext} from '../db/client';
import {listLeaveCreditMovements as listPreviously} from './helpers/previous-leave-credit-movements';
import {companyAdmin,HISTORY_TODAY as today,historyPerson,mixedHistory,type HistoryPerson,type MixedHistory} from './helpers/replacement-credit-history-fixture';

let b:Base,h:MixedHistory,admin:SessionContext;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();h=await mixedHistory(b);admin=adminCtx(b);});

const STATES=['active','taken','lapsed','converted_to_pay','reversed'] as const;
/** Every stored state × nothing, some, all and more than all used × expired yesterday, expiring today, expiring later. */
const CASES=STATES.flatMap(state=>[0,.5,1.25,1.5].flatMap(taken=>['2026-12-14',today,'2027-03-01'].map(expiresOn=>({state,taken,expiresOn,earned:1.25}))));
async function everyCase(who:HistoryPerson){
 await owner.db.insert(schema.toilAccrual).values(CASES.map((c,i)=>({tenantId:b.tenantId,employmentId:who.employmentId,workedDate:new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10),
  otMinutes:0,accrualBasis:'hours_worked' as const,daysCredited:String(c.earned),daysTaken:String(c.taken),status:c.state,expiresOn:c.expiresOn})));
}
const cents=(n:number)=>Math.round(n*100)/100;

describe('one rule for what a credit is worth',()=>{
 it('the database and lib/leave-credit-register.ts agree over every state, use and expiry date',async()=>{
  const who=await historyPerson(b,b.companyId,'Every Case','RC-0200');await everyCase(who);
  const figures=CASES.map(c=>creditRegisterFigures({earned:c.earned,taken:c.taken,state:c.state,expiresOn:c.expiresOn,today}));
  expect(new Set(figures.map(f=>f.status)),'the cases hold every status').toEqual(new Set(CREDIT_REGISTER_STATUSES));
  const total=(of:typeof figures)=>({earned:cents(of.reduce((n,f)=>n+f.earned,0)),used:cents(of.reduce((n,f)=>n+f.used,0)),expired:cents(of.reduce((n,f)=>n+f.expired,0)),
   available:cents(of.reduce((n,f)=>n+f.available,0)),paidOut:cents(of.reduce((n,f)=>n+f.paidOut,0))});
  const {nextExpiry:_whole,...whole}=(await listEarnedLeaveCredits(admin,{employmentId:who.employmentId,today})).summary;
  expect(whole).toEqual(total(figures));
  for(const status of CREDIT_REGISTER_STATUSES){
   const read=await listEarnedLeaveCredits(admin,{employmentId:who.employmentId,status,today}),mine=figures.filter(f=>f.status===status);
   expect(read.matched,status).toBe(mine.length);
   expect(read.rows.map(row=>row.status),status).toEqual(mine.map(()=>status));
   const {nextExpiry:_some,...some}=read.summary;expect(some,status).toEqual(total(mine));
  }
 });
 it('a credit past its date is Expired before the sweep has run, in the list and in the figures',async()=>{
  const read=await listEarnedLeaveCredits(admin,{employmentId:h.aina.employmentId,status:'expired',today});
  expect(read.rows.map(row=>[row.workedDate,row.expiresOn,row.settled,row.expired])).toEqual([['2026-03-04','2026-06-04',true,1],['2026-01-31','2026-12-10',false,.5]]);
  expect(read.summary).toEqual({earned:1.5,used:0,expired:1.5,available:0,paidOut:0,nextExpiry:null});
  // On its last day it can still be used.
  const day=await listEarnedLeaveCredits(admin,{employmentId:h.aina.employmentId,status:'available',today:'2026-12-10'});
  expect(day.rows.map(row=>row.workedDate)).toEqual(['2026-01-31','2025-12-31']);
  expect(day.summary.nextExpiry).toEqual({on:'2026-12-10',days:.5,employees:1,employeeName:'Aina Rahman'});
 });
 it('Reverse is offered for every credit the old ledger offered it for',async()=>{
  const reversible=async()=>({before:(await listPreviously(admin,{today,limit:10_000})).rows.filter(row=>row.reversible).map(row=>row.accrualId!).sort(),
   now:(await listEarnedLeaveCredits(admin,{today})).rows.filter(row=>row.reversible).map(row=>row.accrualId).sort()});
  const mixed=await reversible();
  expect(mixed.before,'non-vacuous').toHaveLength(3);expect(mixed.now).toEqual(mixed.before);
  const who=await historyPerson(b,b.companyId,'Every Case','RC-0200');await everyCase(who);
  // The old ledger only knew a credit by its ledger line.
  await owner.db.execute(sql`insert into leave_ledger (id,tenant_id,employment_id,leave_type_id,entry_type,days,effective_on)
   select id,tenant_id,employment_id,${h.types.replacement}::uuid,'accrual',days_credited,worked_date from toil_accrual where employment_id=${who.employmentId}::uuid`);
  await owner.db.execute(sql`update toil_accrual set ledger_entry_id=id where employment_id=${who.employmentId}::uuid`);
  const every=await reversible();
  expect(every.before.length).toBeGreaterThan(3);expect(every.now).toEqual(expect.arrayContaining(every.before));
 });
});

describe('the figures are of every filtered credit, the rows of one page',()=>{
 it('60 credits: two pages, one set of figures, and the filters change both together',async()=>{
  const who=await historyPerson(b,b.companyId,'Every Case','RC-0200');await everyCase(who);
  const read=(page?:number,more:object={})=>listEarnedLeaveCredits(admin,{employmentId:who.employmentId,limit:50,page,today,...more});
  const first=await read(1),second=await read(2);
  expect(first).toMatchObject({matched:60,page:1,truncated:true});expect(second).toMatchObject({matched:60,page:2,truncated:false});
  expect(first.rows).toHaveLength(50);expect(second.rows).toHaveLength(10);
  expect(second.summary).toEqual(first.summary);
  const all=[...first.rows,...second.rows];
  expect(all.map(row=>row.workedDate)).toEqual(CASES.map((_,i)=>new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10)).reverse());
  expect(first.summary.earned).toBe(cents(all.reduce((n,row)=>n+row.earned,0)));
  expect(first.summary.earned,'more than the page holds').toBeGreaterThan(cents(first.rows.reduce((n,row)=>n+row.earned,0)));
  for(const beyond of [3,99_999_999])expect(await read(beyond),String(beyond)).toEqual(second);
  for(const wild of [undefined,0,-1,1.5])expect(await read(wild),String(wild)).toEqual(first);
  const dated=await read(1,{from:'2026-01-10',to:'2026-01-12'});
  expect(dated.rows.map(row=>row.workedDate)).toEqual(['2026-01-12','2026-01-11','2026-01-10']);
  expect(dated.summary.earned).toBe(3.75);
  expect(await read(1,{from:'2030-01-01'})).toEqual({rows:[],matched:0,truncated:false,page:1,summary:{earned:0,used:0,expired:0,available:0,paidOut:0,nextExpiry:null}});
 });
 it('Next Expiry: the earliest date with something left, whose it is, and together when several share the day',async()=>{
  const [one,two]=[await historyPerson(b,b.companyId,'Tan Mei Ling','RC-0110'),await historyPerson(b,b.companyId,'Lim Wei','RC-0111')];
  const lot=(who:HistoryPerson,workedDate:string,expiresOn:string,daysTaken='0')=>owner.db.insert(schema.toilAccrual).values({tenantId:b.tenantId,employmentId:who.employmentId,workedDate,expiresOn,otMinutes:0,accrualBasis:'hours_worked',daysCredited:'1',daysTaken});
  await lot(one,'2026-11-01','2026-12-20','1');                       // Nothing left: it cannot expire.
  await lot(one,'2026-11-02','2026-12-24','0.25');await lot(one,'2026-11-03','2026-12-24');
  const next=async(more:object={})=>(await listEarnedLeaveCredits(admin,{today,...more})).summary.nextExpiry;
  expect(await next()).toEqual({on:'2026-12-24',days:1.75,employees:1,employeeName:'Tan Mei Ling'});
  await lot(two,'2026-11-02','2026-12-24');
  expect(await next()).toEqual({on:'2026-12-24',days:2.75,employees:2,employeeName:null});
  expect(await next({employmentId:two.employmentId})).toEqual({on:'2026-12-24',days:1,employees:1,employeeName:'Lim Wei'});
  expect(await next({companyIds:[h.other]}),'the other company’s own').toEqual({on:'2027-08-30',days:1,employees:1,employeeName:'Nur Ainaa'});
 });
});

describe('whose credits',()=>{
 it('one company’s administrator: the list, the figures, Next Expiry and the search hold that company only',async()=>{
  const one=await companyAdmin(b,h.other),ids=[b.companyId,h.other];
  const read=await listEarnedLeaveCredits(one,{companyIds:ids,today});
  expect(new Set(read.rows.map(row=>row.employeeName))).toEqual(new Set(['Nur Ainaa']));
  expect(read.summary).toEqual({earned:3,used:0,expired:0,available:3,paidOut:0,nextExpiry:{on:'2027-08-30',days:1,employees:1,employeeName:'Nur Ainaa'}});
  expect(await listEarnedLeaveCredits(one,{companyIds:ids,employmentId:h.aina.employmentId,today})).toMatchObject({rows:[],matched:0,summary:{earned:0,nextExpiry:null}});
  expect(await listEarnedLeaveCredits(one,{companyIds:[b.companyId],today})).toMatchObject({rows:[],matched:0});
  expect(await searchCreditEmployees(one,{companyIds:ids,search:'ain'})).toEqual({rows:[{id:h.nur.employmentId,name:'Nur Ainaa',employeeCode:'RC-0080'}],more:false});
  expect((await searchCreditEmployees(one,{companyIds:ids,search:'RC-0067'})).rows).toEqual([]);
  expect(await creditEmployee(one,{companyIds:ids,employmentId:h.aina.employmentId})).toBeNull();
  expect(await creditEmployee(one,{companyIds:ids,employmentId:h.nur.employmentId})).toEqual({id:h.nur.employmentId,name:'Nur Ainaa',employeeCode:'RC-0080'});
 });
 it('someone who works in another company is not shown to its administrator, though row security lets them see themselves',async()=>{
  const farid:SessionContext={...admin,userId:h.hrUser,personId:h.hr.personId,roles:['hr_admin','employee'],grants:[{role:'hr_admin',companyId:h.other},{role:'employee',companyId:b.companyId}]};
  await owner.db.insert(schema.toilAccrual).values({tenantId:b.tenantId,employmentId:h.hr.employmentId,workedDate:'2026-11-01',expiresOn:'2026-12-20',otMinutes:0,accrualBasis:'hours_worked',daysCredited:'1'});
  const read=await listEarnedLeaveCredits(farid,{today});
  expect(new Set(read.rows.map(row=>row.employeeName))).toEqual(new Set(['Nur Ainaa']));
  expect(read.summary.nextExpiry?.employeeName).toBe('Nur Ainaa');
  expect((await searchCreditEmployees(farid,{companyIds:[b.companyId,h.other],search:'Farid'})).rows).toEqual([]);
 });
 it('the search finds a name or an Employee ID, somebody who has left, and says when there are more than it lists',async()=>{
  const ids=[b.companyId,h.other],names=async(search:string)=>(await searchCreditEmployees(admin,{companyIds:ids,search})).rows.map(row=>row.name);
  expect(await names('rahman')).toEqual(['Aina Rahman']);
  expect(await names('rc0071')).toEqual(['Daniel Wong']);
  expect(await names('100%')).toEqual([]);
  await owner.db.execute(sql`update employment set terminated_on='2026-06-30' where id=${h.daniel.employmentId}::uuid`);
  expect(await names('Daniel'),'their credits stay on record').toEqual(['Daniel Wong']);
  for(let i=0;i<21;i++)await historyPerson(b,b.companyId,`Same Name ${String(i).padStart(2,'0')}`,`RC-1${String(i).padStart(2,'0')}`);
  const many=await searchCreditEmployees(admin,{companyIds:ids,search:'same name'});
  expect(many.more).toBe(true);expect(many.rows).toHaveLength(20);
  expect(await searchCreditEmployees(admin,{companyIds:[],search:'same name'})).toEqual({rows:[],more:false});
 });
 it('a line manager and an employee are refused everywhere',async()=>{
  const manager:SessionContext={...admin,userId:await createAppUser(b.tenantId,h.daniel.personId,'manager'),personId:h.daniel.personId,roles:['manager'],grants:[{role:'manager',companyId:b.companyId}]};
  const employee:SessionContext={...admin,userId:h.ainaUser,personId:h.aina.personId,roles:['employee'],grants:[{role:'employee',companyId:b.companyId}]};
  for(const ctx of [manager,employee]){
   await expect(listEarnedLeaveCredits(ctx,{today})).rejects.toThrow(/Only HR administrators/);
   await expect(searchCreditEmployees(ctx,{companyIds:[b.companyId],search:'Aina'})).rejects.toThrow(/Only an HR administrator/);
   await expect(creditEmployee(ctx,{companyIds:[b.companyId],employmentId:h.aina.employmentId})).rejects.toThrow(/Only an HR administrator/);
  }
 });
});
