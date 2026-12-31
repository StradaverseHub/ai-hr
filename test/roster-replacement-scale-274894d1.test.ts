/** Board 274894d1, stage 2 — the question about replacement public holidays for 1,000 employees at once, on the fictional 71-company
 * fixture with 5,000 employments (buildScaleFixture). A roster change of a whole department has to be answered inside one request:
 *  - the number of statements depends neither on the number of employees nor on the number of companies, but for one statement for every
 *    fifty different calendars;
 *  - nothing is locked and nothing is written;
 *  - the answer for 1,000 employees and one month arrives in about two seconds on the CI runner.
 * Every figure is printed as `ROSTER_QUESTION_274894D1 {json}`. */
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import * as schema from '../db/schema';
import {rosterBrushDays,rosterReplacementAnswer,type RosterDaysInput} from '../core/roster-replacement-holidays';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {saveRule,scaleAssignments,weekShift} from './helpers/replacement-holiday-fixture';
import {on} from './helpers/replacement-holiday-dates';
import {observeStatements} from './helpers/statement-observer';

let b:Base,fixture:ScaleFixture,seven:string,five:string,thousand:string[],largest:string[],companies:number;
beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();fixture=await buildScaleFixture(b,{employments:5000,events:200});
 seven=await weekShift(b,[1,2,3,4,5,6,7]);five=await weekShift(b,[1,2,3,4,5]);
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  await scaleAssignments(tx,b.tenantId);
  await tx`update employment set default_shift_id = ${seven}::uuid where tenant_id = ${b.tenantId}::uuid`;
  for(const day of [on('2026-11-01'),on('2026-11-08'),on('2026-11-09'),on('2026-11-22'),on('2026-12-25')])await tx`insert into holiday (tenant_id, country, company_id, holiday_date, name) values (${b.tenantId}::uuid, 'MY', ${b.companyId}::uuid, ${day}, 'Fictional Holiday')`;
  await tx`insert into payslip (tenant_id, batch_id, employment_id, basic_salary, gross_pay, total_deductions, net_pay, employer_cost, statutory)
   select b.tenant_id, b.id, e.id, 5000, 5000, 500, 4500, 5600, '{"epfEmployee":500,"epfEmployer":600}'::jsonb from payroll_batch b join employment e on e.company_id = b.company_id where b.tenant_id = ${b.tenantId}::uuid`;
 });
 await saveRule(b);await owner.client.unsafe('analyze');
 const active=new Set(fixture.activeEmploymentIds);
 const staff=(await owner.db.select({id:schema.employment.id,companyId:schema.employment.companyId}).from(schema.employment).where(eq(schema.employment.tenantId,b.tenantId)).orderBy(sql`md5(${schema.employment.employeeCode})`)).filter(row=>active.has(row.id));
 // One department's worth of every company, and the largest company alone.
 thousand=staff.slice(0,1000).map(row=>row.id);companies=new Set(staff.slice(0,1000).map(row=>row.companyId)).size;
 const sizes=new Map<string,number>();for(const row of staff)sizes.set(row.companyId,(sizes.get(row.companyId)??0)+1);
 const [most]=[...sizes].sort((x,y)=>y[1]-x[1])[0];largest=staff.filter(row=>row.companyId===most).map(row=>row.id).slice(0,400);
 expect(thousand).toHaveLength(1000);expect(companies).toBeGreaterThan(40);expect(largest).toHaveLength(400);
},600_000);
afterAll(closeAll);

const month=Array.from({length:30},(_,n)=>on(`2026-11-${String(n+1).padStart(2,'0')}`));
/** What Generate asks: the days of the week pattern worked, the others rest days. */
const generated=(ids:readonly string[],from:string,to:string):RosterDaysInput=>({employmentIds:ids,span:new Map(ids.map(id=>[id,[from,to] as const])),
 changes:{shiftIds:[five],on:(_id,date)=>date<from||date>to?undefined:[0,6].includes(new Date(date+'T00:00:00Z').getUTCDay())?{kind:'rest'}:{kind:'shift',shiftId:five}}});
async function measure(label:string,input:RosterDaysInput){
 await rosterReplacementAnswer(adminCtx(b),input);
 const observed=await observeStatements(()=>rosterReplacementAnswer(adminCtx(b),input)),question=observed.result!.question;
 console.log('ROSTER_QUESTION_274894D1 '+JSON.stringify({label,employees:input.employmentIds.length,ms:Math.round(observed.ms),statements:observed.statements.length,rows:question.rows.length,notes:question.notes.length,answerKb:Math.round(JSON.stringify(question).length/1024)}));
 expect(observed.statements.map(s=>s.sql).join('\n')).not.toMatch(/for (update|share)|pg_advisory|insert into |attendance_payroll_protection\(/i);
 return {ms:observed.ms,statements:observed.statements.length,question};
}
describe('the question about many employees',()=>{
 it('one rest day, a generated month and a generated year cost the same statements for 100 and for 400 employees, and 1,000 of every company stay inside a request',async()=>{
  const measured=[];
  for(const [label,make,limit] of [
   ['one public holiday becomes a rest day',(ids:string[])=>rosterBrushDays({employmentIds:ids,shiftDates:[on('2026-11-22')],brush:'rest'}),2_000],
   ['a generated month',(ids:string[])=>generated(ids,month[0],month[29]),3_500],
   ['a generated year',(ids:string[])=>generated(ids,on('2026-01-01'),on('2026-12-31')),4_500],
  ] as const)measured.push({label,limit,small:await measure(`${label}, one company`,make(largest.slice(0,100))),same:await measure(`${label}, one company`,make(largest)),large:await measure(`${label}, ${companies} companies`,make(thousand))});
  for(const {label,limit,small,same,large} of measured){
   expect(same.question.rows.length+same.question.notes.length,label).toBeGreaterThanOrEqual(400);
   expect(same.statements,`${label}: statements do not grow with the employees`).toBeLessThanOrEqual(small.statements+2);
   expect(large.question.rows.length+large.question.notes.length,label).toBeGreaterThanOrEqual(1000);
   expect(large.statements,`${label}: statements do not grow with the companies`).toBeLessThanOrEqual(small.statements+2);
   expect(large.ms,`${label}: ms`).toBeLessThanOrEqual(limit);
  }
 },600_000);
});
