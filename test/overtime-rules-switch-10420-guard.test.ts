/** Board 94b2edd0 — app.guard_overtime_rules_comparison_rows() (migration 10420) on many rows at once.
 *
 * The guard is asked once per statement, for all the rows it adds. So every refusal is tested with a statement in which exactly
 * one row is wrong, first, in the middle and last: the whole statement is refused and nothing is written. And its cost must not
 * grow with the rows: the person's companies are worked out as often for 200 rows as for 1, for the group administrator, the
 * administrator granted all 71 companies one by one and a one-company administrator. That is a count, not a time, so it does
 * not depend on the machine; the first draft of the guard, put back for a moment, fails it. Times are printed as
 * `OVERTIME_RULES_GUARD {json}` lines for the record. All names are invented. */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {overtimeRulesComparison as report,overtimeRulesComparisonAcceptance as acceptance,overtimeRulesComparisonAmount as amount,overtimeRulesComparisonLine as line} from '../db/schema';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {accessCalls,withPreviousRowGuard} from './helpers/overtime-rules-row-guard';
import {asApp,must} from './helpers/payroll-read-access';

type Persona='group'|'multi'|'single';
type Table='acceptance'|'line'|'amount';
/** A row as every table names it; each table adds its own columns in `insert`. */
type Row={comparisonId:string;employmentId:string;companyId:string};
const PERSONAS=['group','multi','single'] as const,MONTH='2026-01-01',MANY=200;
let b:Base,fixture:ScaleFixture,company:string,otherCompany:string,people:string[];
const session=(persona:Persona)=>({...fixture.personas[persona]}) as SessionContext;

const insert:Record<Table,(tx:Tx,ctx:SessionContext,rows:readonly Row[])=>Promise<unknown>>={
 line:(tx,ctx,rows)=>tx.insert(line).values(rows.map(row=>({...row,tenantId:ctx.tenantId,month:MONTH,paidMinutes:60,proposedMinutes:45,daysCompared:1,daysDiffering:1,daysUnavailable:0,amountState:'same' as const,days:[]}))),
 amount:(tx,ctx,rows)=>tx.insert(amount).values(rows.map(row=>({...row,tenantId:ctx.tenantId,month:MONTH,currency:'MYR',paidMinorUnits:3600,proposedMinorUnits:2700}))),
 acceptance:(tx,ctx,rows)=>tx.insert(acceptance).values(rows.map(row=>({...row,tenantId:ctx.tenantId,reason:'Fictional agreed change',acceptedByUserId:ctx.userId!}))),
};
/** A check of `companyId` made by this administrator, as the job leaves it: these employees differ, those do not. */
async function check(persona:Persona,p:{companyId?:string;differ?:readonly string[];same?:readonly string[];finished?:boolean}={}){
 const ctx=session(persona),id=randomUUID(),companyId=p.companyId??company;
 await withTenant(ctx,async tx=>{
  await tx.insert(report).values({id,tenantId:ctx.tenantId,companyId,bulkJobId:randomUUID(),effectiveFrom:'2099-01-01',months:[MONTH],settingsDigest:'a'.repeat(64),plan:{version:1,groups:[],daysOutside:0},createdByUserId:ctx.userId!});
  if(p.differ?.length)await insert.line(tx,ctx,p.differ.map(employmentId=>({comparisonId:id,employmentId,companyId})));
  if(p.same?.length)await tx.insert(line).values(p.same.map(employmentId=>({comparisonId:id,employmentId,companyId,tenantId:ctx.tenantId,month:MONTH,paidMinutes:60,proposedMinutes:60,daysCompared:1,daysDiffering:0,daysUnavailable:0,amountState:'same' as const,days:[]})));
  if(p.finished)await tx.update(report).set({completedAt:sql`now()`}).where(eq(report.id,id));
 });
 return (employmentId:string,under=companyId):Row=>({comparisonId:id,employmentId,companyId:under});
}
type Check=Awaited<ReturnType<typeof check>>;
const written=async()=>({line:await owner.db.$count(line),amount:await owner.db.$count(amount),acceptance:await owner.db.$count(acceptance)});
async function refusal(work:Promise<unknown>):Promise<string>{
 try{await work;return 'accepted';}
 catch(error){const e=error as {code?:string;message?:string;cause?:{code?:string;message?:string}};return `${e.cause?.code??e.code} ${e.cause?.message??e.message}`;}
}
/** The right rows alone are accepted (and undone); with the wrong one among them, wherever it stands, nothing is written. */
async function oneWrongRow(persona:Persona,table:Table,right:readonly Row[],wrong:Row,expected:RegExp){
 const ctx=session(persona),before=await written(),at=`${table} by ${persona}`;
 must(await asApp(ctx,'1',tx=>insert[table](tx,ctx,right)));
 for(let place=0;place<=right.length;place++){
  const rows=[...right.slice(0,place),wrong,...right.slice(place)];
  expect(await refusal(withTenant(ctx,tx=>insert[table](tx,ctx,rows))),`${at}, wrong row ${place+1} of ${rows.length}`).toMatch(expected);
 }
 expect(await written(),at+': nothing written').toEqual(before);
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 company=fixture.singleCompanyId;otherCompany=fixture.operatingCompanyIds.find(id=>id!==company)!;people=fixture.employmentIds.slice(0,MANY);
 expect(fixture.companyIds.length).toBeGreaterThanOrEqual(71);
},300_000);
afterAll(closeAll);

describe('10420: one wrong row refuses the whole statement',()=>{
 const NOT_A_DIFFERENCE=/^23514 Accept a difference of a finished check$/,KEEPS=/^23514 A finished check keeps its figures$/;
 // Another company's row never reaches the guard: the tables' own access rule refuses it, and the key refuses a row that names
 // this company beside the other one's check.
 const OUTSIDE=/^42501 .*row-level security/,NOT_THIS_COMPANY=/^23503 .*_report_fk/;
 let finished:Check,open:Check,theirs:Check,otherFinished:Check,otherOpen:Check,p1:string,p2:string,p3:string,same:string,absent:string;
 beforeAll(async()=>{
  [p1,p2,p3,same,absent]=people;
  const rows={differ:[p1,p2,p3],same:[same]};
  finished=await check('single',{...rows,finished:true});open=await check('single',rows);
  theirs=await check('group',rows);
  otherFinished=await check('group',{...rows,companyId:otherCompany,finished:true});otherOpen=await check('group',{...rows,companyId:otherCompany});
 },60_000);

 it('accepting differences: a check that is not finished, a line with no difference, an employee outside the check, another company',async()=>{
  const right=[finished(p1),finished(p2)];
  await oneWrongRow('single','acceptance',right,open(p3),NOT_A_DIFFERENCE);
  await oneWrongRow('single','acceptance',right,finished(same),NOT_A_DIFFERENCE);
  await oneWrongRow('single','acceptance',right,finished(absent),NOT_A_DIFFERENCE);
  await oneWrongRow('single','acceptance',right,otherFinished(p3),OUTSIDE);
  for(const persona of ['single','group'] as const)await oneWrongRow(persona,'acceptance',right,otherFinished(p3,company),NOT_THIS_COMPANY);
 },120_000);
 it('adding lines: a finished check, another person\'s check, another company',async()=>{
  const right=[open(people[10]),open(people[11])];
  await oneWrongRow('single','line',right,finished(absent),KEEPS);
  await oneWrongRow('single','line',right,theirs(absent),KEEPS);
  await oneWrongRow('single','line',right,otherOpen(absent),OUTSIDE);
  await oneWrongRow('single','line',right,otherOpen(absent,company),NOT_THIS_COMPANY);
 },120_000);
 it('adding money: a finished check, another person\'s check, another company',async()=>{
  const right=[open(p1),open(p2)];
  await oneWrongRow('single','amount',right,finished(p3),KEEPS);
  await oneWrongRow('single','amount',right,theirs(p3),KEEPS);
  await oneWrongRow('single','amount',right,otherOpen(p3),OUTSIDE);
  await oneWrongRow('single','amount',right,otherOpen(p3,company),NOT_THIS_COMPANY);
 },120_000);
 it('a statement of right rows is kept whole; what is already accepted is skipped, and does not hide a wrong row beside it',async()=>{
  // Another Schedule Group administrator of the same company may accept what this one's check found.
  const ctx=session('group'),accept=(rows:readonly Row[])=>withTenant(ctx,tx=>tx.insert(acceptance).values(rows.map(row=>({...row,tenantId:ctx.tenantId,reason:'Fictional agreed change',acceptedByUserId:ctx.userId!})))
   .onConflictDoNothing().returning({id:acceptance.employmentId}));
  const before=await written();
  expect((await accept([finished(p1),finished(p2)])).map(row=>row.id).sort()).toEqual([p1,p2].sort());
  expect(await accept([finished(p1),finished(p2)])).toEqual([]);
  expect(await refusal(accept([finished(p1),finished(p3),finished(same)]))).toMatch(NOT_A_DIFFERENCE);
  expect(await accept([finished(p1),finished(p3)])).toEqual([{id:p3}]);
  expect(await written()).toEqual({...before,acceptance:before.acceptance+3});
 },60_000);
});

describe('10420: the guard costs the same for 200 rows as for 1',()=>{
 const target={} as Record<Persona,Record<Table,Check>>;
 beforeAll(async()=>{
  // The money waits for its lines, and only the person who started a check fills it: each persona has its own checks.
  for(const persona of PERSONAS)target[persona]={acceptance:await check(persona,{differ:people,finished:true}),line:await check(persona),amount:await check(persona,{differ:people})};
 },120_000);
 /** Adds `rows` rows in one statement as this administrator, in a transaction that is rolled back. */
 async function cost(persona:Persona,table:Table,rows:number,guard:'installed'|'previous'){
  const ctx=session(persona),values=people.slice(0,rows).map(id=>target[persona][table](id));
  const measured=must(await asApp(ctx,'1',async tx=>{
   if(guard==='previous')await withPreviousRowGuard(tx);
   const before=await accessCalls(tx),started=performance.now();
   await insert[table](tx,ctx,values);
   const ms=Math.round(performance.now()-started),after=await accessCalls(tx);
   return {companies:after.companies-before.companies,all:after.all-before.all,ms};
  }));
  console.log('OVERTIME_RULES_GUARD '+JSON.stringify({table,persona,rows,guard,...measured}));
  return measured;
 }
 for(const table of ['acceptance','line','amount'] as const)it(`${table}: works out the person's companies as often for ${MANY} rows as for 1`,async()=>{
  for(const persona of PERSONAS){
   const at=`${table} by ${persona}`,one=await cost(persona,table,1,'installed'),many=await cost(persona,table,MANY,'installed');
   expect(one.companies,at+': the measure sees the access rule').toBeGreaterThan(0);
   expect({companies:many.companies,all:many.all},at).toEqual({companies:one.companies,all:one.all});
   // The first draft of the guard fails the line above: it works them out at least once more for every further row.
   const drafted=await cost(persona,table,1,'previous'),draftedMany=await cost(persona,table,MANY,'previous');
   expect(draftedMany.companies-drafted.companies,at+': the previous guard').toBeGreaterThanOrEqual(MANY-1);
  }
 },300_000);
});
