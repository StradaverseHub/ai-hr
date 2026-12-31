/** Board 274894d1, stage 2 — the question about replacement public holidays for 1,000 employees at once, on the fictional 71-company
 * fixture with 5,000 employments (buildScaleFixture). A roster change of a whole department has to be answered inside one request:
 *  - the number of statements does not depend on the number of employees;
 *  - nothing is locked and nothing is written;
 *  - the answer for 1,000 employees and one month arrives in about two seconds on the CI runner.
 * Every figure is printed as `ROSTER_QUESTION_274894D1 {json}`. */
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import * as schema from '../db/schema';
import {rosterBrushDays,rosterReplacementAnswer,type RosterDaysInput} from '../core/roster-replacement-holidays';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {saveRule,weekShift} from './helpers/replacement-holiday-fixture';
import {observeStatements} from './helpers/statement-observer';

let b:Base,fixture:ScaleFixture,seven:string,five:string,thousand:string[];
beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();fixture=await buildScaleFixture(b,{employments:5000,events:200});
 seven=await weekShift(b,[1,2,3,4,5,6,7]);five=await weekShift(b,[1,2,3,4,5]);
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  await tx`insert into assignment (tenant_id, employment_id, company_id, employment_type, valid_from) select tenant_id, id, company_id, 'full_time', hired_on from employment e
   where tenant_id = ${b.tenantId}::uuid and not exists (select 1 from assignment a where a.employment_id = e.id)`;
  await tx`update employment set default_shift_id = ${seven}::uuid where tenant_id = ${b.tenantId}::uuid`;
  for(const day of ['2026-11-01','2026-11-08','2026-11-09','2026-11-22','2026-12-25'])await tx`insert into holiday (tenant_id, country, company_id, holiday_date, name) select tenant_id, 'MY', id, ${day}, 'Fictional Holiday' from company where tenant_id = ${b.tenantId}::uuid`;
  await tx`insert into payslip (tenant_id, batch_id, employment_id, basic_salary, gross_pay, total_deductions, net_pay, employer_cost, statutory)
   select b.tenant_id, b.id, e.id, 5000, 5000, 500, 4500, 5600, '{"epfEmployee":500,"epfEmployer":600}'::jsonb from payroll_batch b join employment e on e.company_id = b.company_id where b.tenant_id = ${b.tenantId}::uuid`;
 });
 await saveRule(b);await owner.client.unsafe('analyze');
 const active=new Set(fixture.activeEmploymentIds);
 thousand=(await owner.db.select({id:schema.employment.id}).from(schema.employment).where(eq(schema.employment.tenantId,b.tenantId)).orderBy(sql`${schema.employment.employeeCode}`)).map(row=>row.id).filter(id=>active.has(id)).slice(0,1000);
 expect(thousand).toHaveLength(1000);
},600_000);
afterAll(closeAll);

const month=Array.from({length:30},(_,n)=>`2026-11-${String(n+1).padStart(2,'0')}`);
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
 it('one rest day, a month of rest days and a generated year cost the same statements for 100 and for 1,000 employees',async()=>{
  const hundred=thousand.slice(0,100);
  for(const [label,make,limit] of [
   ['one public holiday becomes a rest day',(ids:string[])=>rosterBrushDays({employmentIds:ids,shiftDates:['2026-11-22'],brush:'rest'}),2_500],
   ['a generated month',(ids:string[])=>generated(ids,month[0],month[29]),3_500],
   ['a generated year',(ids:string[])=>generated(ids,'2026-01-01','2026-12-31'),4_500],
  ] as const){
   const small=await measure(label,make(hundred)),large=await measure(label,make(thousand));
   expect(large.question.rows.length+large.question.notes.length,label).toBeGreaterThanOrEqual(1000);
   expect(large.statements,`${label}: statements do not grow with the employees`).toBeLessThanOrEqual(small.statements+4);
   expect(large.ms,`${label}: ms`).toBeLessThanOrEqual(limit);
  }
 },600_000);
});
