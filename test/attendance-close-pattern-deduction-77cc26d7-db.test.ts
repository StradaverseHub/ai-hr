/** Boards 77cc26d7 and 67038202 together — a closed date keeps the overtime it was closed with when the rules of its Overtime Pattern change.
 *
 * The shift ends at 18:00 and the employee works until 21:00: 180 minutes at 30 sen, RM 54.00. After the date was closed the pattern gets a
 * deduction that reaches the day, a deduction it had is changed, or the company is switched over to the rules of its patterns. Everything that
 * works a day out again then runs. The minutes, the amount, the reason and the request stay as they were closed, and once the date is open
 * again the rule of that day counts.
 *
 * A day whose overtime request still waits is never closed: the close names it and leaves it open. It is tested as well, with the lock put on
 * it by hand.
 *
 * NOT DAILY USE. In use a new rule reaches no day that is over: a version of a pattern starts today at the earliest and a switch-over tomorrow,
 * so an unlocked earlier day is normally counted by the rule it always had, and that is right. The one real case is a version saved on the
 * evening of the day itself. To leave the day to the lock alone, these tests do what nobody can do in use:
 *  - both deduction cases and the waiting request set the clock back to the day itself and start the new version there, after the close;
 *  - the switch-over case moves the saved dates of the switch and of the group's setting back to the day.
 * The group's first setting is dated back as well, so that the day is over for the database too. Each of these is first saved for a date the
 * guards accept, and only its date is moved. All names are invented. */
import {eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {checkOut,requestAttendanceCorrection} from '../core/attendance';
import {recomputeAttendance} from '../core/attendance-recompute';
import type {OvertimeMinuteDeduction} from '../lib/overtime-pattern-calculation-rules';
import {activateOvertimePatternWithEligibility,calculateOvertimePatternDay,forkOvertimePatternDraft,isAttendanceClosedRefusal,readOvertimeCalculationTx,refreshOvertimePatternDaysTx,saveOvertimePatternDraft,storedCloseDays,unlockAttendance} from '../packs/attendance/service';
import {closeAll,migrateTestDb,owner,type Base} from './harness';
import {closeNow,lockDates,openDates,statesOf,storedRows} from './helpers/attendance-close-fixture';
import {deductionBase} from './helpers/attendance-deduction-fixture';
import {configureAttendanceSubmissionFixtures} from './helpers/attendance-submission-fixture';
import {employeeCtx,participantApprover,type Approver} from './helpers/auto-preplanned-fixture';
import {approveBy} from './helpers/auto-preplanned-journey';
import {PLAIN_RULES,assignPattern,attendanceAndPayDigest,clock,insertRevision,insertSwitch,moveTo,overtimeEarning,planGroup,rulesPattern,rulesWorker,scheduleGroup,storedDay,switchCheck,versionOne,versionTwo,type FixtureScope} from './helpers/overtime-rules-fixture';
import {createPinnedHrDay} from './helpers/pinned-hr-day';

/** The setting begins on day 1 and the overtime is worked on day 3; day 40 is today, so the day is over for the database as well. */
const DAY=3,TODAY=40,REASON='Fictional reason';
type UpTo=Extract<OvertimeMinuteDeduction,{condition:'upTo'}>;
const THIRTY:UpTo={condition:'upTo',minutes:30,upToMinutes:180,breakConfirmed:true},SIXTY:UpTo={condition:'upTo',minutes:60,upToMinutes:240,breakConfirmed:true};
/** What the day says about its deduction: 180 minutes worked, and no break clocked out. */
const reasonOf=(p:UpTo,result:number)=>({condition:'upTo',configured:p.minutes,upTo:p.upToMinutes,actual:180,eligible:180,breakAlreadyOut:0,deducted:p.minutes,result});
const rules=(minuteDeduction?:OvertimeMinuteDeduction)=>({...PLAIN_RULES,...(minuteDeduction&&{minuteDeduction})});

let b:Base,ctx:SessionContext,f:FixtureScope,approver:Approver,date:string,next:string;
const hrDay=createPinnedHrDay(),day=hrDay.day;
beforeAll(migrateTestDb);afterAll(closeAll);afterEach(()=>hrDay.release());
beforeEach(async()=>{
 hrDay.pin(new Date(Date.now()-TODAY*86_400_000));({b,ctx}=await deductionBase());f={b,ctx,day};date=day(DAY);next=day(DAY+1);
 await configureAttendanceSubmissionFixtures(b);approver=await participantApprover(b);
},120_000);

const withoutGuards=(work:(tx:typeof owner.client)=>Promise<unknown>)=>owner.client.begin(async tx=>{await tx`set local session_replication_role = replica`;await work(tx as unknown as typeof owner.client);});
/** A group's setting that began on `from`. */
async function setting(p:{ruleId:string;ordinal:number;from:string;policy:unknown}):Promise<string>{
 const id=await insertRevision(f,{ruleId:p.ruleId,ordinal:p.ordinal,effectiveFrom:day(TODAY+5),policy:p.policy});
 await withoutGuards(tx=>tx`update attendance_group_policy_revision set effective_from=${p.from}::date where id=${id}::uuid`);return id;
}
type Worked={employmentId:string;versionId:string;ruleId:string;revisionId:string;requestId:string};
/** Overtime of 18:00 to 21:00 asked for ahead, and then worked. */
async function worked(p:{deduction?:UpTo;version?:1|2;until?:string}={}):Promise<Worked>{
 const earningId=await overtimeEarning(f),ruleId=await scheduleGroup(f,'Fictional closing group'),versionId=await rulesPattern(f,{earningId,name:'Fictional closing pattern',rules:rules(p.deduction)});
 const revisionId=await setting({ruleId,ordinal:1,from:day(1),policy:p.version===1?versionOne(versionId):versionTwo()});
 const employmentId=await rulesWorker(f,ruleId,'Fictional closing worker');await assignPattern(f,versionId,[employmentId]);
 const [{personId}]=await owner.db.select({personId:s.employment.personId}).from(s.employment).where(eq(s.employment.id,employmentId));
 const requestId=(await requestAttendanceCorrection(await employeeCtx(b,personId),{employmentId,date,requestedOtMinutes:180,plannedStartTime:'18:00',plannedEndTime:'21:00',reason:'Fictional overtime',requestKind:'self_overtime'})).correctionId;
 moveTo(f,DAY);await clock(f,employmentId,date,'in','09:00:00');await clock(f,employmentId,date,'out',p.until??'21:00:00');
 return {employmentId,versionId,ruleId,revisionId,requestId};
}
/** A new version of the pattern with this deduction, from the day itself on. */
async function patternGets(of:Worked,deduction:UpTo){
 moveTo(f,DAY);
 const [old]=await owner.db.select().from(s.overtimePatternVersion).where(eq(s.overtimePatternVersion.id,of.versionId)),[pattern]=await owner.db.select().from(s.overtimePattern).where(eq(s.overtimePattern.id,old.patternId));
 const fork=await forkOvertimePatternDraft(ctx,{versionId:of.versionId,expectedPatternRevision:pattern.revision});
 const saved=await saveOvertimePatternDraft(ctx,{patternId:pattern.id,versionId:fork.versionId,expectedRevision:fork.revision,draft:{code:pattern.code!,name:old.name,creationCompanyId:pattern.creationCompanyId!,companyIds:[b.companyId],
  definition:{...old.definition,calculationRules:rules(deduction)} as never,plannedEligibility:{v:1,criteria:{},employmentIds:[of.employmentId],priority:100,from:date}}});
 await activateOvertimePatternWithEligibility(ctx,{versionId:saved.versionId,expectedRevision:saved.revision});
 moveTo(f,TODAY);
}
/** The company is switched over ahead, and the group takes its rules from its pattern from then on. */
async function switchedOver(of:Worked):Promise<{reachesTheDay:()=>Promise<unknown>}>{
 const ahead=day(TODAY+5);
 await insertSwitch(f,{comparisonId:await switchCheck(f,{effectiveFrom:ahead,groups:[planGroup(of.ruleId,of.revisionId)]}),effectiveFrom:ahead});
 const id=await insertRevision(f,{ruleId:of.ruleId,ordinal:2,effectiveFrom:ahead,policy:versionTwo()});
 return {reachesTheDay:()=>withoutGuards(async tx=>{
  for(const table of ['overtime_rules_comparison','overtime_rules_switch'])await tx`update ${tx(table)} set effective_from=${date}::date where company_id=${b.companyId}::uuid`;
  await tx`update attendance_group_policy_revision set effective_from=${date}::date where id=${id}::uuid`;
 })};
}
/** The day as it is recorded: its minutes, its amount in sen and its reason. */
async function recorded(employmentId:string){
 const at=await storedDay(f,employmentId,date,next);
 return {...at.result,reason:(at.attendance.calcTrace as {overtimePattern?:{minuteDeduction?:unknown}}).overtimePattern?.minuteDeduction};
}
const counted=(minutes:number,sen:number,reason?:object,workedMinutes=180)=>({outcome:'ready',minutes:String(minutes),parts:[[0,workedMinutes]],amounts:[[0,String(sen)]],reason});
const requests=async()=>JSON.stringify(await owner.db.select().from(s.attendanceCorrection).where(eq(s.attendanceCorrection.tenantId,b.tenantId)).orderBy(s.attendanceCorrection.id));
/** The whole day in every table that holds a part of it, the requests, and everything that was stored by closing. */
async function everything(){
 const digest=await attendanceAndPayDigest(),tables=['attendance','attendance_punch','attendance_overtime_source','attendance_overtime_calculation','attendance_overtime_line','attendance_overtime_policy_part','attendance_overtime_calculation_evidence'];
 return {day:tables.map(table=>[table,digest[table]]),requests:await requests(),closing:await storedRows(b.tenantId)};
}
/** What the close stored: the minutes and the amount in ringgit. */
const closedWith=async(employmentId:string)=>(await storedCloseDays(ctx,{employmentIds:[employmentId],from:date,to:date})).map(stored=>({revision:stored.revision,overtime:stored.overtime,
 lines:stored.lines.map(line=>[line.category,line.amount?.state==='shown'?Number(line.amount.amount):line.amount?.state])}));
const closing=(revision:number,minutes:number,ringgit:number)=>[{revision,overtime:[{kind:'pattern',minutes:{numerator:String(minutes),denominator:'1'},state:'counted'}],lines:[['overtime',ringgit]]}];
const close=(employmentId:string)=>closeNow(ctx,{companyIds:[b.companyId],employmentIds:[employmentId],from:date,to:date});
const calculate=async(employmentId:string)=>{
 const read=await withTenant(ctx,tx=>readOvertimeCalculationTx(tx,ctx,{employmentId,date}));if(!read)throw Error('Expected a recorded day');
 return calculateOvertimePatternDay(ctx,{employmentId,date,expectedCurrentRevision:read.source.revision,reason:REASON});
};
const recalculate=(employmentId:string)=>recomputeAttendance(ctx,{companyId:b.companyId,employmentIds:[employmentId],from:date,to:date,dryRun:false});
const closedRefusal=()=>({name:'AttendanceClosedError',dates:[date]});
/** HR works the day out again, an import does, and a later clock-out would. */
async function refusedEverywhere(employmentId:string){
 await expect(calculate(employmentId)).rejects.toMatchObject(closedRefusal());
 await expect(withTenant(ctx,tx=>refreshOvertimePatternDaysTx(tx,ctx,[{employmentId,date,reason:REASON}]))).rejects.toSatisfy(isAttendanceClosedRefusal);
 await expect(checkOut(ctx,{employmentId,date,time:'22:00'})).rejects.toMatchObject(closedRefusal());
}

describe('77cc26d7 and 67038202 · a closed date and a new rule of its Overtime Pattern',()=>{
 it.each([
  {name:'the pattern gets a deduction: 180 minutes stay, and 150 count once the date is open',before:undefined,after:THIRTY,closed:[180,5400] as const,opened:[150,4500] as const},
  {name:'the pattern takes off 60 minutes and no longer 30: 150 minutes and their reason stay, and 120 count once the date is open',before:THIRTY,after:SIXTY,closed:[150,4500] as const,opened:[120,3600] as const},
 ])('$name',async({before,after,closed,opened})=>{
  const of=await worked({deduction:before}),{employmentId}=of;expect((await approveBy(approver,of.requestId)).status).toBe('approved');
  const asClosed=counted(...closed,before&&reasonOf(before,closed[0]));expect(await recorded(employmentId)).toEqual(asClosed);
  moveTo(f,TODAY);expect(await close(employmentId)).toMatchObject({employees:1,days:1,open:0,changed:[]});
  expect(await closedWith(employmentId)).toEqual(closing(1,closed[0],closed[1]/100));const kept=await everything();

  await patternGets(of,after);expect(await everything(),'the new version alone').toEqual(kept);
  await refusedEverywhere(employmentId);
  // Recompute Attendance looks at the clock times, which are as they were, so it has nothing to write.
  expect(await recalculate(employmentId)).toMatchObject({checked:1,updated:0,unchanged:1});
  expect(await everything(),'after everything that counts a day again').toEqual(kept);expect(await recorded(employmentId)).toEqual(asClosed);

  const asked=await requests();expect(await unlockAttendance(ctx,{employmentIds:[employmentId],from:date,to:date,reason:REASON})).toMatchObject({employees:1,days:1});
  expect(await recorded(employmentId),'opening alone counts nothing again').toEqual(asClosed);
  await calculate(employmentId);expect(await recorded(employmentId)).toEqual(counted(...opened,reasonOf(after,opened[0])));expect(await requests()).toBe(asked);
  // Closed once more, the date holds the new result, and the first one is still there.
  expect(await close(employmentId)).toMatchObject({employees:1,days:1,open:0});expect(await closedWith(employmentId)).toEqual(closing(2,opened[0],opened[1]/100));
  expect((await storedRows(b.tenantId)).attendance_close_result).toHaveLength(2);
 },300_000);

 it('the company is switched over to the rules of its patterns: the day keeps the 150 minutes of its group, also where the switch reaches it, and the pattern counts only a new clocking of the open date',async()=>{
  const of=await worked({deduction:THIRTY,version:1,until:'20:30:00'}),{employmentId}=of;expect((await approveBy(approver,of.requestId)).status).toBe('approved');
  // The group has rules of its own, and they take nothing off.
  const asClosed=counted(150,4500,undefined,150);expect(await recorded(employmentId)).toEqual(asClosed);
  moveTo(f,TODAY);expect(await close(employmentId)).toMatchObject({employees:1,days:1,open:0,changed:[]});expect(await closedWith(employmentId)).toEqual(closing(1,150,45));const kept=await everything();

  const {reachesTheDay}=await switchedOver(of);
  for(const [what,first] of [['switched over from a date ahead',async()=>{}],['switched over from the day itself',reachesTheDay]] as const){
   await first();await refusedEverywhere(employmentId);expect(await recalculate(employmentId),what).toMatchObject({checked:1,updated:0,unchanged:1});
   expect(await everything(),what).toEqual(kept);expect(await recorded(employmentId),what).toEqual(asClosed);
  }

  const asked=await requests();await unlockAttendance(ctx,{employmentIds:[employmentId],from:date,to:date,reason:REASON});
  // Back from 20:40 to 21:10: 30 minutes more, and 10 of the break are already out, so 20 come off 180.
  await clock(f,employmentId,date,'in','20:40:00');await clock(f,employmentId,date,'out','21:10:00');
  expect(await recorded(employmentId)).toEqual(counted(160,4800,{...reasonOf(THIRTY,160),breakAlreadyOut:10,deducted:20}));expect(await requests()).toBe(asked);
 },300_000);

 it('a day whose request still waits is left open by the close; locked all the same, it keeps its minutes, and the approval after that counts by the new rule',async()=>{
  const of=await worked(),{employmentId}=of,waiting=counted(180,5400);expect(await recorded(employmentId)).toEqual(waiting);
  moveTo(f,TODAY);expect(await close(employmentId)).toMatchObject({employees:0,days:0,open:1});expect(await statesOf(b.tenantId)).toEqual({});

  await lockDates(f,employmentId,[date]);const kept=await everything();await patternGets(of,THIRTY);
  await refusedEverywhere(employmentId);await expect(approveBy(approver,of.requestId)).rejects.toMatchObject(closedRefusal());
  expect(await everything()).toEqual(kept);expect(await recorded(employmentId)).toEqual(waiting);

  await openDates(employmentId);expect((await approveBy(approver,of.requestId)).status).toBe('approved');
  expect(await recorded(employmentId)).toEqual(counted(150,4500,reasonOf(THIRTY,150)));
 },300_000);
});
