/**
 * 939767d3 — THE AUDIT HISTORY'S READER (core/leave-credit-movements.ts). Before and After are added up by the database, and the
 * filters and the page come after that.
 *
 * Two proofs, on one mixed history (every source, used, returned, reversed, expired, paid out, a backdated line, old adjustments):
 *  · against the reader it replaces, line for line, under every filter;
 *  · against what each line must say, written out by hand.
 */
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {setReportingLine} from '../core/org';
import {listLeaveCreditMovements as listPreviously} from './helpers/previous-leave-credit-movements';
import {listLeaveCreditMovements,type LeaveCreditMovementFilters} from '../core/leave-credit-movements';
import type {CreditScope} from '../core/replacement-credit-scope';
import {LEAVE_CREDIT_MOVEMENTS,type LeaveCreditMovementRow} from '../lib/leave-credit-movements';
import type {SessionContext} from '../db/client';
import {companyAdmin,HISTORY_TODAY as today,historyPerson,historyWriter,mixedHistory,type MixedHistory} from './helpers/replacement-credit-history-fixture';

let b:Base,h:MixedHistory,admin:SessionContext;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();h=await mixedHistory(b);admin=adminCtx(b);});

type Asked=CreditScope&LeaveCreditMovementFilters;
/** Every page there is, in order. */
async function every(ctx:SessionContext,p:Asked={}):Promise<{rows:LeaveCreditMovementRow[];matched:number;pages:number[]}>{
 const rows:LeaveCreditMovementRow[]=[],pages:number[]=[];let matched=0;
 for(let page=1;;page++){
  const read=await listLeaveCreditMovements(ctx,{...p,page,today});
  matched=read.matched;pages.push(read.rows.length);rows.push(...read.rows);
  if(rows.length>=matched)return {rows,matched,pages};
  expect(read.page,'the page asked for').toBe(page);expect(read.rows.length,'a full page while more is left').toBe(50);
 }
}
/** The reader this one replaces. Two differences are meant: it offered Reverse, which the panel does not (D2); and it called a
 * credit past its date Available until the sweep had run, which the list above it did not (D1). */
async function previously(ctx:SessionContext,p:Asked={}){
 const {companyIds,...rest}=p,read=await listPreviously(ctx,{...rest,companyIds:companyIds?[...companyIds]:undefined,today,limit:100_000});
 let expiredUnswept=0;
 const rows=read.rows.map(({reversible:_reversible,...row})=>{
  if(row.status!=='available'||row.expiresOn===null||row.expiresOn>=today)return row;
  expiredUnswept++;return {...row,status:'expired' as const};
 });
 return {rows,matched:read.matched,expiredUnswept};
}

describe('the new reader gives today’s answer, line for line',()=>{
 it('on the mixed history: every filter, alone and together',async()=>{
  const whole=await previously(admin);
  expect(new Set(whole.rows.map(row=>row.movement)),'the history holds every movement').toEqual(new Set(LEAVE_CREDIT_MOVEMENTS));
  expect(whole.expiredUnswept,'and a credit past its date that is not swept').toBe(1);
  expect(await every(admin)).toMatchObject({rows:whole.rows,matched:whole.matched});
  const asks:Asked[]=[
   ...LEAVE_CREDIT_MOVEMENTS.map(movement=>({movement})),
   ...[h.aina,h.daniel,h.nur,h.hr].map(person=>({employmentId:person.employmentId})),
   {companyIds:[b.companyId]},{companyIds:[h.other]},{companyIds:[b.companyId,h.other]},{companyIds:[]},
   {from:'2026-04-01'},{to:'2026-04-01'},{from:'2026-04-01',to:'2026-05-01'},{from:'2030-01-01'},
   {companyIds:[b.companyId],employmentId:h.aina.employmentId,movement:'used',from:'2026-04-02',to:'2026-04-20'},
   {companyIds:[h.other],employmentId:h.aina.employmentId},
  ];
  for(const ask of asks){
   const before=await previously(admin,ask),now=await every(admin,ask);
   expect(now.rows,JSON.stringify(ask)).toEqual(before.rows);
   expect(now.matched,JSON.stringify(ask)).toBe(before.matched);
  }
 });
 it('on more than 500 lines, over every page, for the group’s administrator and for one company’s',async()=>{
  // 640 lines on 40 days, written in 160 instants, so that the instant and then the id decide the order again and again.
  await owner.db.execute(sql`insert into leave_ledger (tenant_id,employment_id,leave_type_id,entry_type,days,effective_on,reason,created_at)
   select ${b.tenantId}::uuid,(array[${h.daniel.employmentId}::uuid,${h.nur.employmentId}::uuid])[1+n%2],${h.types.replacement}::uuid,'adjustment',(n%7-3)*0.25,
    date '2026-06-01'+(n*13)%40,'Line '||n,timestamptz '2026-08-01 01:00:00Z'+((n*7)%160)*interval '1 second' from generate_series(1,640) n where n%7<>3`);
  const one=await companyAdmin(b,h.other);
  for(const [ctx,ask] of [[admin,{}],[admin,{employmentId:h.daniel.employmentId}],[admin,{movement:'other',from:'2026-06-03',to:'2026-06-30'}],[one,{}]] as [SessionContext,Asked][]){
   const before=await previously(ctx,ask),now=await every(ctx,ask);
   expect(before.rows.length,'more than one page').toBeGreaterThan(100);
   expect(now.rows).toEqual(before.rows);
   expect(now.pages.length).toBe(Math.ceil(before.matched/50));
  }
  expect((await every(admin)).matched).toBeGreaterThan(500);
 });
});

type Said=[date:string,movement:string,before:number,days:number,after:number,reason:string|null,by:string|null,status:string|null];
const said=(row:LeaveCreditMovementRow):Said=>[row.effectiveOn,row.movement,row.balanceBefore,row.days,row.balanceAfter,row.reason,row.actorIsSystem?'(system)':row.actorName,row.status];
const HR='Farid Osman',AINA='Aina Rahman';
/** Aina's Replacement Leave, newest first. The credit of 1 January was written on 1 July: every later Before counts it. */
const AINA_SAYS:Said[]=[
 ['2026-06-06','paid_out',7.08,-2,5.08,null,'(system)','paid_out'],
 ['2026-06-05','expired',8.08,-1,7.08,null,'(system)','expired'],
 ['2026-05-02','other',7.75,.33,8.08,null,null,null],
 ['2026-05-01','other',8,-.25,7.75,null,'(system)',null],
 // Written in one transaction with the line above it, so it was the same hand.
 ['2026-05-01','other',5,3,8,'CNY 2026','(system)',null],
 ['2026-04-20','returned',4,1,5,'Trip',HR,null],
 ['2026-04-20','used',5,-1,4,'Trip',AINA,'used'],
 ['2026-04-02','used',5.5,-.5,5,null,AINA,'used'],
 ['2026-04-01','used',6.5,-1,5.5,'Family matter',AINA,'used'],
 ['2026-03-10','reversed',7.5,-1,6.5,'Entered twice',HR,'reversed'],
 ['2026-03-06','added_hr',5.5,2,7.5,'System move',HR,'paid_out'],
 ['2026-03-05','added_hr',4.5,1,5.5,'Event duty',HR,'expired'],
 ['2026-03-01','earned_other',3.5,1,4.5,null,HR,'reversed'],
 ['2026-02-10','earned_attendance',2,1.5,3.5,null,AINA,'available'],
 // Past its date with 0.50 day left, and not swept yet: Expired, as the list says.
 ['2026-02-02','earned_roster',1.5,.5,2,null,'(system)','expired'],
 ['2026-01-06','earned_request',.5,1,1.5,'Stock count',HR,'used'],
 ['2026-01-01','added_hr',0,.5,.5,'Found on an old form',HR,'available'],
];

describe('what each line says',()=>{
 it('Before, amount, After, reason, by whom and status, against values written out by hand',async()=>{
  const aina=await every(admin,{employmentId:h.aina.employmentId});
  expect(aina.rows.filter(row=>row.leaveTypeId===h.types.replacement).map(said)).toEqual(AINA_SAYS);
  // The older type has a balance of its own: its Before starts at nothing.
  expect(aina.rows.filter(row=>row.leaveTypeId===h.types.older).map(said)).toEqual([['2026-02-01','other',0,2,2,'Brought forward',HR,null]]);
  expect(aina.matched,'and Annual Leave is not in it').toBe(18);
  const at=(date:string,movement:string)=>aina.rows.find(row=>row.effectiveOn===date&&row.movement===movement);
  expect(at('2026-01-06','earned_request')).toMatchObject({employeeName:AINA,employeeCode:'RC-0067',workedDate:'2026-01-03',workedDayKind:'rest_day',expiresOn:'2026-04-06',recordedAt:'2026-01-06T09:00:00.000Z'});
  expect(at('2026-02-02','earned_roster'),'the kind of day, where only the attendance kind was kept').toMatchObject({workedDayKind:'workday',expiresOn:'2026-12-10'});
  expect(at('2026-03-10','reversed'),'a reversal has no expiry of its own').toMatchObject({workedDate:'2026-02-28',workedDayKind:'off_day',expiresOn:null});
  expect(at('2026-06-05','expired')).toMatchObject({workedDate:'2026-03-04',expiresOn:'2026-06-04'});
  expect(at('2026-04-01','used')).toMatchObject({accrualId:null,workedDate:null,workedDayKind:null,expiresOn:null});
 });
 it('the last After is the balance, and a filter or a page never changes a Before or an After',async()=>{
  const [balance]=Array.from(await owner.db.execute<{days:string}>(sql`select sum(days)::text as days from leave_ledger where employment_id=${h.aina.employmentId}::uuid and leave_type_id=${h.types.replacement}::uuid`));
  expect(Number(balance.days)).toBe(AINA_SAYS[0][4]);
  const figures=(row:LeaveCreditMovementRow)=>[row.balanceBefore,row.days,row.balanceAfter] as const;
  const whole=new Map((await every(admin)).rows.map(row=>[row.ledgerEntryId,figures(row)]));
  const asks:Asked[]=[...LEAVE_CREDIT_MOVEMENTS.map(movement=>({movement})),{from:'2026-04-02'},{to:'2026-03-05'},{employmentId:h.aina.employmentId,movement:'added_hr',from:'2026-03-06',to:'2026-03-06'}];
  for(const ask of asks){
   const {rows}=await every(admin,ask);
   expect(rows.length,JSON.stringify(ask)).toBeGreaterThan(0);
   for(const row of rows)expect(figures(row),JSON.stringify(ask)).toEqual(whole.get(row.ledgerEntryId));
  }
 });
 it('two lines of one millisecond stay in the order they were counted in',async()=>{
  const person=await historyPerson(b,b.companyId,'Quick Hands','RC-0099'),w=historyWriter(b,h.types.replacement);
  // The later line has the smaller id: only its microseconds put it second.
  await w.line(person,{id:'00000000-0000-4000-8000-0000000000ff',on:'2026-10-01',at:'2026-10-01T01:00:00.000100Z',days:1,reason:'First'});
  await w.line(person,{id:'00000000-0000-4000-8000-0000000000f0',on:'2026-10-01',at:'2026-10-01T01:00:00.000900Z',days:2,reason:'Second'});
  expect((await every(admin,{employmentId:person.employmentId})).rows.map(said)).toEqual([['2026-10-01','other',1,2,3,'Second',null,null],['2026-10-01','other',0,1,1,'First',null,null]]);
 });
});

describe('pages',()=>{
 it('50 lines at a time, newest first; a page past the end answers with the last one',async()=>{
  const person=await historyPerson(b,b.companyId,'Many Lines','RC-0100');
  await owner.db.execute(sql`insert into leave_ledger (tenant_id,employment_id,leave_type_id,entry_type,days,effective_on,reason,created_at)
   select ${b.tenantId}::uuid,${person.employmentId}::uuid,${h.types.replacement}::uuid,'adjustment',0.5,date '2025-01-01'+n,'Line '||n,timestamptz '2026-08-01 01:00:00Z' from generate_series(1,520) n`);
  const read=(page:number|undefined,more:Asked={})=>listLeaveCreditMovements(admin,{employmentId:person.employmentId,...more,page,today});
  const first=await read(1),last=await read(11);
  expect(first).toMatchObject({matched:520,page:1});expect(first.rows).toHaveLength(50);
  expect(first.rows[0]).toMatchObject({reason:'Line 520',balanceBefore:259.5,balanceAfter:260});
  expect(last).toMatchObject({matched:520,page:11});expect(last.rows.map(row=>row.reason)).toEqual(Array.from({length:20},(_,i)=>`Line ${20-i}`));
  expect(await read(undefined)).toEqual(first);
  for(const wild of [0,-3,Number.NaN])expect(await read(wild),String(wild)).toEqual(first);
  for(const beyond of [12,99_999_999])expect(await read(beyond),String(beyond)).toEqual(last);
  // 12 March 2025 is the date of line 70. Its second page starts at line 20, with the figures that line always had.
  const filtered=await read(2,{to:'2025-03-12'});
  expect(filtered).toMatchObject({matched:70,page:2});expect(filtered.rows[0]).toMatchObject({reason:'Line 20',balanceBefore:9.5,balanceAfter:10});
  expect(await read(1,{movement:'paid_out'})).toEqual({rows:[],matched:0,page:1});
 });
});

describe('whose history',()=>{
 it('an administrator of one company never gets another company’s line, whatever is asked for',async()=>{
  const one=await companyAdmin(b,h.other);
  expect(new Set((await every(one)).rows.map(row=>row.employeeName))).toEqual(new Set(['Nur Ainaa']));
  const none={rows:[],matched:0,page:1};
  for(const ask of [{employmentId:h.aina.employmentId},{companyIds:[b.companyId]},{employmentId:h.aina.employmentId,companyIds:[b.companyId,h.other]},{employmentId:'00000000-0000-4000-8000-000000000000'}] as Asked[])
   expect(await listLeaveCreditMovements(one,{...ask,today}),JSON.stringify(ask)).toEqual(none);
 });
 it('not even their own history, or a report’s, when that person is in another company',async()=>{
  // Farid administers the sister company only, works in the first one, and manages Aina there.
  await setReportingLine(admin,{subordinateEmploymentId:h.aina.employmentId,managerEmploymentId:h.hr.employmentId,lineType:'administrative',validFrom:'2024-01-01'});
  await historyWriter(b,h.types.replacement).line(h.hr,{on:'2026-09-01',days:1,reason:'Own line'});
  const farid:SessionContext={...admin,userId:h.hrUser,personId:h.hr.personId,roles:['hr_admin','manager'],grants:[{role:'hr_admin',companyId:h.other},{role:'manager',companyId:b.companyId}]};
  const visible=new Set((await listPreviously(farid,{today})).rows.map(row=>row.employeeName));
  expect(visible,'row security alone shows them').toEqual(new Set(['Nur Ainaa',AINA,HR]));
  expect(new Set((await every(farid)).rows.map(row=>row.employeeName))).toEqual(new Set(['Nur Ainaa']));
  expect((await every(farid,{employmentId:h.hr.employmentId})).matched).toBe(0);
 });
 it('a line manager and an employee are refused, for their own history too',async()=>{
  const manager:SessionContext={...admin,userId:await createAppUser(b.tenantId,h.daniel.personId,'manager'),personId:h.daniel.personId,roles:['manager'],grants:[{role:'manager',companyId:b.companyId}]};
  const employee:SessionContext={...admin,userId:h.ainaUser,personId:h.aina.personId,roles:['employee'],grants:[{role:'employee',companyId:b.companyId}]};
  for(const ctx of [manager,employee])await expect(listLeaveCreditMovements(ctx,{employmentId:h.aina.employmentId,today})).rejects.toThrow('Only an HR administrator');
 });
});
