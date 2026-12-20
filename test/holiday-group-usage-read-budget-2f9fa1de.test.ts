/** Board 2f9fa1de, stage 1 — the Holiday Group list's counts (core/holiday-group-usage.ts) at group scale (ADR 0181 read
 * budgets; FUTURE-BUILD-CONTRACT "Database read cost"; docs/SCALE-AND-RELEASE-RULES.md: no per-group loop in a request).
 *
 * Measured on the fictional 71-company group fixture (test/helpers/ai-centre-scale-fixture.ts) with 3,000 employments
 * and 40 Holiday Groups, for the group administrator, an administrator granted all 71 companies one by one, and a
 * one-company administrator:
 *  - one transaction, and statements within BUDGET that do not grow with the persona's company count or with the
 *    number of groups (10 groups and 40 groups read the same number of statements);
 *  - the counts are right (independent expected values built from what this test assigned):
 *      holidays  = ticked days + the group's own extra days, a multi-state holiday counted once;
 *      employees = the current calendar period's group, else the undated legacy employment.holiday_group_id; a
 *                  period of another kind overrides the legacy group; a superseded or future period does not count;
 *                  an employment that ended before the date does not count, nor does a voided one.
 * Database time is printed as `HOLIDAY_GROUP_USAGE_BUDGET {json}` lines.
 *
 * BUDGET is the CI-measured value (20 Dec 2026, 71-company fixture: 1 transaction, 2 statements for every persona,
 * including 40 and 240 groups). Budgets only go down; raising one needs an ADR note. All names are invented. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {holidayGroupUsage} from '../core/holiday-group-usage';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements} from './helpers/statement-observer';

/** First CI measurement pending: one withTenant setup plus the one counting statement, with room. Budgets only go down. */
const BUDGET={transactions:1,statements:2};
const ON='2027-03-01';
type Persona='group'|'multi'|'single';
let b:Base,fixture:ScaleFixture;
let groupIds:string[]=[];
const expected=new Map<string,{holidays:number;employees:number}>();
/** Each counted employment's group on ON, kept beside `expected` so a narrower reader's counts can be derived. */
const assigned=new Map<string,string>();
const measured:Record<string,unknown>={};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:3000,events:200});
 const groups=await owner.db.insert(schema.holidayGroup).values(Array.from({length:40},(_,i)=>({tenantId:b.tenantId,name:`Fictional Office ${String(i+1).padStart(2,'0')}`,
  code:`FO${String(i+1).padStart(2,'0')}`,states:['Selangor']}))).returning({id:schema.holidayGroup.id});
 groupIds=groups.map(g=>g.id);
 for(const id of groupIds)expected.set(id,{holidays:0,employees:0});
 const bump=(id:string,k:'holidays'|'employees',n=1)=>{const e=expected.get(id)!;e[k]+=n;};

 // Holidays. A three-state set ticked into group 0 (all three rows ticked) counts once; a single national day ticked
 // into groups 0 and 1; group 2 holds two own extra days; group 3 holds one own day that is also ticked (counts once).
 const setId=randomUUID();
 const set=await owner.db.insert(schema.holiday).values(['Sabah','Sarawak','Kedah'].map(state=>({tenantId:b.tenantId,country:'MY',state,holidayDate:'2027-02-11',
  name:'Fictional Harvest Day',holidaySetId:setId}))).returning({id:schema.holiday.id});
 const [national]=await owner.db.insert(schema.holiday).values({tenantId:b.tenantId,country:'MY',state:null,holidayDate:'2027-05-01',name:'Fictional Workers Day'}).returning({id:schema.holiday.id});
 const own=await owner.db.insert(schema.holiday).values([
  {tenantId:b.tenantId,country:'MY',holidayDate:'2027-06-01',name:'Fictional Family Day',holidayType:'company',holidayGroupId:groupIds[2]},
  {tenantId:b.tenantId,country:'MY',holidayDate:'2027-06-02',name:'Fictional Sports Day',holidayType:'company',holidayGroupId:groupIds[2]},
  {tenantId:b.tenantId,country:'MY',holidayDate:'2027-06-03',name:'Fictional Founders Day',holidayType:'company',holidayGroupId:groupIds[3]},
 ]).returning({id:schema.holiday.id});
 await owner.db.insert(schema.holidayGroupHoliday).values([
  ...set.map(h=>({tenantId:b.tenantId,holidayGroupId:groupIds[0],holidayId:h.id})),
  {tenantId:b.tenantId,holidayGroupId:groupIds[0],holidayId:national.id},
  {tenantId:b.tenantId,holidayGroupId:groupIds[1],holidayId:national.id},
  {tenantId:b.tenantId,holidayGroupId:groupIds[3],holidayId:own[2].id},
 ]);
 bump(groupIds[0],'holidays',2);bump(groupIds[1],'holidays',1);bump(groupIds[2],'holidays',2);bump(groupIds[3],'holidays',1);

 // Employees. Active employments 0..1199: legacy group i%40. Of those, 0..199 also get a current period: even ones
 // a 'group' period for group (i+1)%40 (overrides the legacy group), odd ones a 'none' period (no group at all).
 // 200..249 get a FUTURE group period (starts after ON) that must not count: their legacy group stands.
 // 250..259 get a superseded group period that must not count. One more employment (an ended one) gets a legacy group.
 // The one-company administrator's company leads the list, so its staff fall under every rule below and the narrowed
 // count is checked against real numbers, not zero against zero.
 const singleIds=(await owner.client<{id:string}[]>`select id from employment where company_id=${fixture.singleCompanyId}::uuid
   and id = any(${[...fixture.activeEmploymentIds]}::uuid[]) order by id limit 80`).map(r=>r.id);
 expect(singleIds.length,'the one-company administrator has active staff').toBeGreaterThan(3);
 const singleSet=new Set(singleIds);
 const active=[...singleIds,...fixture.activeEmploymentIds.filter(id=>!singleSet.has(id))].slice(0,1200);
 expect(active).toHaveLength(1200);
 for(let g=0;g<40;g++){
  const ids=active.filter((_,i)=>i%40===g);
  await owner.client`update employment set work_state=null, holiday_group_id=${groupIds[g]}::uuid where id = any(${ids}::uuid[])`;
 }
 const periods:{tenantId:string;employmentId:string;validFrom:string;validTo:string|null;kind:'none'|'group';holidayGroupId:string|null;recordedBy:string;supersededAt?:Date}[]=[];
 active.forEach((employmentId,i)=>{
  if(i<200){
   if(i%2===0){periods.push({tenantId:b.tenantId,employmentId,validFrom:'2027-01-01',validTo:null,kind:'group',holidayGroupId:groupIds[(i+1)%40],recordedBy:b.adminUserId});bump(groupIds[(i+1)%40],'employees');assigned.set(employmentId,groupIds[(i+1)%40]);}
   else periods.push({tenantId:b.tenantId,employmentId,validFrom:'2026-01-01',validTo:null,kind:'none',holidayGroupId:null,recordedBy:b.adminUserId});
  }else{
   if(i<250)periods.push({tenantId:b.tenantId,employmentId,validFrom:'2027-04-01',validTo:null,kind:'group',holidayGroupId:groupIds[(i+7)%40],recordedBy:b.adminUserId});
   bump(groupIds[i%40],'employees');assigned.set(employmentId,groupIds[i%40]);
  }
 });
 await owner.db.insert(schema.employmentHolidayCalendar).values(periods);
 // Superseded periods: inserted active, then superseded (the guard only lets an active row be superseded).
 const superseded=active.slice(250,260);
 const rows=await owner.db.insert(schema.employmentHolidayCalendar).values(superseded.map(employmentId=>({tenantId:b.tenantId,employmentId,validFrom:'2027-01-01',validTo:null,
  kind:'group' as const,holidayGroupId:groupIds[39],recordedBy:b.adminUserId}))).returning({id:schema.employmentHolidayCalendar.id});
 await owner.client`update employment_holiday_calendar set superseded_at=now() where id = any(${rows.map(r=>r.id)}::uuid[])`;
 // An employment that ended before ON keeps its legacy group but is not using it.
 const ended=fixture.employmentIds.find(id=>!fixture.activeEmploymentIds.includes(id))!;
 await owner.client`update employment set work_state=null, holiday_group_id=${groupIds[5]}::uuid where id=${ended}::uuid`;
 const [{t}]=await owner.client<{t:string|null}[]>`select terminated_on::text as t from employment where id=${ended}::uuid`;
 expect(t!<ON).toBe(true);
 // Voided employments (ADR-0157: a reverted import) that still hold a legacy group and have not ended: row security
 // drops them, and the count skips them before row security runs (staging, 20 Dec 2026: 1,000 of one company's 1,061
 // rows were voided). The one-company administrator's company leads, so its rule sees voided rows too.
 const activeSet=new Set(active);
 const spare=(await owner.client<{id:string}[]>`select id from employment where id = any(${fixture.activeEmploymentIds.filter(id=>!activeSet.has(id))}::uuid[])
   order by (company_id=${fixture.singleCompanyId}::uuid) desc, id limit 40`).map(r=>r.id);
 expect(spare.length,'spare active employments to void').toBeGreaterThan(10);
 await owner.client`update employment set work_state=null, holiday_group_id=${groupIds[7]}::uuid, voided_at=now(), voided_by=${b.adminUserId}::uuid,
   void_reason='Fictional import error', voided_import_attempt_id=gen_random_uuid(), voided_employee_code=employee_code, employee_code=null
   where id = any(${spare}::uuid[])`;
},600_000);
afterAll(async()=>{console.log('HOLIDAY_GROUP_USAGE_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

async function measure(persona:Persona,label:string=persona){
 const ctx={...fixture.personas[persona]} as SessionContext;
 const observed=await observeStatements(()=>holidayGroupUsage(ctx,ON));
 let dbMs=0;
 for(const e of await explainStatements(observed.statements))if(e.executionMs!==null)dbMs+=e.executionMs+(e.planningMs??0);
 const row={persona:label,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms),dbMs:Math.round(dbMs*100)/100};
 console.log('HOLIDAY_GROUP_USAGE_BUDGET '+JSON.stringify(row));
 measured[label]=row;
 expect(row.transactions,`${label} transactions`).toBe(BUDGET.transactions);
 expect(row.statements,`${label} statements`).toBeLessThanOrEqual(BUDGET.statements);
 return {result:observed.result as Map<string,{holidays:number;employees:number}>,row};
}

describe('2f9fa1de: Holiday Group list counts at group scale',()=>{
 it('reads every group in one transaction within budget, with the right counts',async()=>{
  // Warm the connection first: the driver's one-time array-type lookup must not be counted against the first persona.
  await holidayGroupUsage({...fixture.personas.single} as SessionContext,ON);
  const group=await measure('group');
  expect(group.result.size).toBe(40);
  for(const id of groupIds)expect(group.result.get(id),`group ${groupIds.indexOf(id)}`).toEqual(expected.get(id));
  // Non-vacuous: the fixture really exercises each rule.
  expect(expected.get(groupIds[0])!.holidays).toBe(2);
  expect([...expected.values()].reduce((a,e)=>a+e.employees,0)).toBe(1200-100);
  const multi=await measure('multi');const single=await measure('single');
  expect(multi.row.statements,'statements do not grow with scope').toBe(group.row.statements);
  expect(single.row.statements,'statements do not grow with scope').toBe(group.row.statements);
  // A one-company administrator sees only that company's employments (row security), never more than the group.
  const sum=(m:Map<string,{employees:number}>)=>[...m.values()].reduce((a,e)=>a+e.employees,0);
  expect(sum(single.result)).toBeLessThanOrEqual(sum(group.result));
  // Exact, not just bounded: the narrowed count equals what row security alone shows this administrator, derived
  // independently from the fixture's own assignment of each employment to a group.
  const visible=await withTenant({...fixture.personas.single} as SessionContext,async tx=>
   (await tx.execute<{id:string}>(sql`select id from employment`)).map(r=>r.id));
  const fromRls=new Map(groupIds.map(id=>[id,0]));
  for(const id of visible){const g=assigned.get(id);if(g)fromRls.set(g,fromRls.get(g)!+1);}
  const rlsTotal=[...fromRls.values()].reduce((a,n)=>a+n,0);
  expect(rlsTotal,'the one-company administrator sees some counted staff').toBeGreaterThan(0);
  expect(rlsTotal,'and fewer than the group administrator').toBeLessThan(sum(group.result));
  for(const id of groupIds)expect(single.result.get(id)!.employees,`single, group ${groupIds.indexOf(id)}`).toBe(fromRls.get(id));
  // The holiday counts are tenant configuration and the same for every administrator.
  for(const id of groupIds)expect(single.result.get(id)!.holidays).toBe(expected.get(id)!.holidays);
 },600_000);

 it('statements do not grow with the number of groups',async()=>{
  const before=await measure('group','group-40');
  // 200 more groups (no holidays, no staff): the same one statement reads them all.
  await owner.db.insert(schema.holidayGroup).values(Array.from({length:200},(_,i)=>({tenantId:b.tenantId,name:`Fictional Branch ${i+1}`,states:['Johor']})));
  const after=await measure('group','group-240');
  expect(after.result.size).toBe(240);
  expect(after.row.statements).toBe(before.row.statements);
  expect([...after.result.values()].filter(u=>u.holidays===0&&u.employees===0).length).toBeGreaterThanOrEqual(200);
 },600_000);
});
