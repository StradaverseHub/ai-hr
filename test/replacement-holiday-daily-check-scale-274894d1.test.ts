/** Board 274894d1, revision 2 — what the daily check of the replacement public holidays costs, on the fictional 71-company group fixture
 * with 5,000 employments (buildScaleFixture).
 *
 * Until revision 2 every employee was worked out again every day, one by one. Now a claim of 25 employees is planned in one call, and an
 * employee whose records agree is not looked at again before the next 1 January, or before the day of a public holiday HR still decides
 * about; every change of a roster, a shift, a public holiday or an employment asks for that employee by itself, as before.
 *
 * MEASURED, by the clock on the CI runner, and printed as DAILY_CHECK_274894D1 and json: the first pass after the release, one check of
 * everybody in which nothing changes (what 1 January costs), one claim of it in statements, and a day on which nobody is due. All names
 * are invented. */
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import * as schema from '../db/schema';
import {todayInKualaLumpur} from '../lib/hr-date';
import {REPLACEMENT_SWEEP_BUDGET_MS,sweepReplacementHolidayQueue} from '../scripts/replacement-holiday-sweep';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture} from './helpers/ai-centre-scale-fixture';
import {on} from './helpers/replacement-holiday-dates';
import {alwaysOn,scaleAssignments,weekShift} from './helpers/replacement-holiday-fixture';
import {observeStatements} from './helpers/statement-observer';

const HOLIDAYS=[on('2026-11-08'),on('2026-12-06')];
let b:Base;
beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await buildScaleFixture(b,{employments:5000,events:200});
 const shiftId=await weekShift(b);await alwaysOn(b.tenantId);
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  await scaleAssignments(tx,b.tenantId);
  await tx`update employment set default_shift_id = ${shiftId}::uuid where tenant_id = ${b.tenantId}::uuid`;
  // The group company's calendar, which every company below it takes over.
  for(const day of HOLIDAYS)await tx`insert into holiday (tenant_id, country, company_id, holiday_date, name) values (${b.tenantId}::uuid, 'MY', ${b.companyId}::uuid, ${day}, 'Fictional Holiday')`;
  await tx`insert into replacement_holiday_queue (tenant_id, employment_id) select tenant_id, id from employment where tenant_id = ${b.tenantId}::uuid on conflict do nothing`;
 });
 await owner.client.unsafe('analyze');
},600_000);
afterAll(closeAll);

const print=(label:string,figures:Record<string,number>)=>console.log('DAILY_CHECK_274894D1 '+JSON.stringify({label,...figures}));
async function timed(options?:Parameters<typeof sweepReplacementHolidayQueue>[1]){
 const started=performance.now(),pass=await sweepReplacementHolidayQueue(owner,options);return {pass,ms:Math.round(performance.now()-started)};
}
/** Everybody, and those who still work there in November: the fixture has one in fifty who left in June and is given nothing. */
const everybody=async()=>{const [row]=await owner.client`select count(*)::int as people, count(*) filter (where terminated_on is null)::int as working from employment where tenant_id = ${b.tenantId}::uuid`;return {people:Number(row.people),working:Number(row.working)};};
const casesOf=async()=>Number((await owner.client`select count(*)::int as n from replacement_holiday where tenant_id = ${b.tenantId}::uuid and status = 'allocated'`)[0].n);
/** The queue as the database leaves it when somebody changes something that reaches everybody. */
const askForEverybody=()=>owner.client`update replacement_holiday_queue set requested_at = now() - interval '1 minute', generation = generation + 1, claimed_at = null, claimed_generation = null where tenant_id = ${b.tenantId}::uuid`;

describe('the daily check at group scale (5,000 employments)',()=>{
 it('works out everybody once, and after that a day without a change costs one look at the queue',async()=>{
  const {people,working}=await everybody();expect(people).toBeGreaterThanOrEqual(5_000);

  // After the release: every employee has two days to get. One pass of the minute runner, inside its time.
  const first=await timed();
  print('first pass after the release',{...first.pass,ms:first.ms,msPerEmployee:Math.round(first.ms/first.pass.processed*10)/10});
  expect(first.pass).toMatchObject({failed:0,review:0,changed:await casesOf()});expect(first.pass.processed).toBeGreaterThan(50);expect(first.pass.changed).toBeGreaterThan(first.pass.processed);
  expect(first.ms).toBeLessThanOrEqual(REPLACEMENT_SWEEP_BUDGET_MS+5_000);

  // The days of everybody else, in one statement as the following passes would leave them.
  await owner.client.begin(async tx=>{
   await tx`set local session_replication_role = replica`;
   await tx`insert into replacement_holiday (tenant_id, employment_id, company_id, source_holiday_id, source_date, source_name, policy_id, input_digest, status, replacement_date, reason)
     select e.tenant_id, e.id, e.company_id, h.id, h.holiday_date, h.name, (select p.id from replacement_holiday_policy p where p.tenant_id = e.tenant_id and p.company_id is null), 'fixture', 'allocated', h.holiday_date + 1, 'public_holiday_on_rest'
     from employment e join holiday h on h.tenant_id = e.tenant_id and h.company_id = ${b.companyId}::uuid where e.tenant_id = ${b.tenantId}::uuid and e.terminated_on is null
      and not exists (select 1 from replacement_holiday r where r.employment_id = e.id and r.source_holiday_id = h.id)`;
  });
  await owner.client.unsafe('analyze public.replacement_holiday, public.replacement_holiday_queue');
  const before=await owner.db.select({id:schema.replacementHoliday.id,updatedAt:schema.replacementHoliday.updatedAt}).from(schema.replacementHoliday).where(eq(schema.replacementHoliday.tenantId,b.tenantId)).orderBy(schema.replacementHoliday.id);
  expect(before).toHaveLength(working*HOLIDAYS.length);

  // One claim, statement by statement: what 25 employees cost together.
  await askForEverybody();
  const claim=await observeStatements(()=>sweepReplacementHolidayQueue(owner,{limitPerTenant:25}));
  print('one claim without a change',{employees:claim.result.processed,statements:claim.statements.length,ms:Math.round(claim.ms)});
  expect(claim.result).toMatchObject({processed:25,changed:0,failed:0});
  expect(claim.statements.length,'the same number of statements for 25 employees as for one, not 25 times as many').toBeLessThanOrEqual(60);

  // Everybody, and nothing changed: what the turn of the year costs, in as many passes as it takes.
  await askForEverybody();
  const all=await timed({budgetMs:400_000});
  print('a check of everybody without a change',{...all.pass,ms:all.ms,msPerEmployee:Math.round(all.ms/all.pass.processed*10)/10,passesOfTheMinuteRunner:Math.ceil(all.ms/REPLACEMENT_SWEEP_BUDGET_MS)});
  expect(all.pass).toMatchObject({processed:people,changed:0,failed:0});expect(all.ms).toBeLessThanOrEqual(200_000);
  expect(await owner.db.select({id:schema.replacementHoliday.id,updatedAt:schema.replacementHoliday.updatedAt}).from(schema.replacementHoliday).where(eq(schema.replacementHoliday.tenantId,b.tenantId)).orderBy(schema.replacementHoliday.id),'nothing is written again').toEqual(before);

  // Nobody is asked about again before the next 1 January in Kuala Lumpur.
  const next=await owner.client`select distinct to_char(requested_at at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD HH24:MI') as at, calendar_conflicts::text as conflicts from replacement_holiday_queue where tenant_id = ${b.tenantId}::uuid`;
  expect(next.map(row=>({...row}))).toEqual([{at:`${Number(todayInKualaLumpur().slice(0,4))+1}-01-01 00:00`,conflicts:'[]'}]);

  // A day on which nothing happened: the minute runner finds nobody, whatever the size of the organisation.
  const quiet=await observeStatements(()=>sweepReplacementHolidayQueue(owner)),again=await timed();
  print('a pass with nobody due',{statements:quiet.statements.length,ms:again.ms,msOfADay:again.ms*1440});
  expect(quiet.result).toMatchObject({processed:0,changed:0,failed:0});expect(quiet.statements.length).toBeLessThanOrEqual(15);expect(again.ms).toBeLessThanOrEqual(250);
 },600_000);
});
