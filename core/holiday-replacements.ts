/** ADR-0120. One repeat-safe write owner; effective calendar reads never call this allocator. */
import {and,asc,eq,inArray,isNull,or,sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {lockAccessConfigurationTx,lockAccessConfigurationWriteTx} from './access-configuration-lock';
import {lockLeaveDependenciesWaitTx,lockLeaveDependencyConfigurationTx} from '../packs/leave/service';
import {actorOf,appendEvent} from '../db/events';
import {attendance,company,employment,holiday,replacementHoliday,replacementHolidayPolicy,replacementHolidayRevision,replacementHolidayQueue} from '../db/schema';
import {isAdmin} from '../lib/authz-model';
import {todayInKualaLumpur} from '../lib/hr-date';
import {ALWAYS_ON_FROM,addHolidayDays,policyOn,type ReplacementPolicy} from '../lib/holiday-replacement';
import {allHolidayDates,decideDay,holidayDaysFrom,holidayOnDay,scheduledDayOf} from '../lib/day-type';
import {rawScheduleDaysTx} from '../packs/attendance/service';
import {originalHolidayCalendarFor,originalHolidayCalendarsTx} from './holidays';
import {lockPayrollForAttendanceChange} from '../packs/payroll/service';
import {provenCompanyDatesTx} from './employment-company';
import {replacementHolidayMovesTx} from './holiday-replacement-read';
import {openReplacementPlannerTx,replacementDigest,type ReplacementPlan} from './holiday-replacement-plan';
const isoDate=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const uuidText=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function administersTx(tx:Tx,employmentId:string){const [row]=await tx.execute(sql`select app.can_admin_employment(${employmentId}::uuid) as allowed`) as unknown as {allowed:boolean}[];return row?.allowed===true;}
async function authority(tx:Tx,employmentId:string){if(!await administersTx(tx,employmentId))throw new Error('You cannot administer this employee.');}
/** The versions of these companies, and the organisation's own (company_id NULL). */
export function listReplacementHolidayPolicies(ctx:SessionContext,companyIds:readonly string[]){return withTenant(ctx,tx=>tx.select().from(replacementHolidayPolicy).where(or(isNull(replacementHolidayPolicy.companyId),inArray(replacementHolidayPolicy.companyId,[...companyIds]))).orderBy(asc(replacementHolidayPolicy.companyId),asc(replacementHolidayPolicy.effectiveFrom)));}
/** The first day a rule may start on: 1 January of last year (274894d1, D4). The database refuses an earlier one too. */
export const earliestReplacementRuleStart=(today=todayInKualaLumpur())=>`${Number(today.slice(0,4))-1}-01-01`;
export type ReplacementPolicyInput={
 /** null = the organisation's rule, for every company without a rule of its own. Only an administrator of every company saves it. */
 companyId:string|null;effectiveFrom:string;regime:ReplacementPolicy['regime'];confirmed:boolean;restMode:ReplacementPolicy['restMode'];halfEligible:boolean;searchDays:number;reason:string;
 /** The company gives its own rule up from this date and follows the organisation's. */
 followsOrganisation?:boolean};
export function saveReplacementHolidayPolicy(ctx:SessionContext,p:ReplacementPolicyInput){
 p={...p};
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
 assertPolicyInput(ctx,p);
 return withTenant(ctx,tx=>saveReplacementHolidayPolicyTx(tx,ctx,p));
}
function assertPolicyInput(ctx:SessionContext,p:ReplacementPolicyInput){
 if(!isAdmin(ctx))throw new Error('Only an HR administrator can set replacement holiday policy.');
 if(!isoDate(p.effectiveFrom)||p.effectiveFrom<earliestReplacementRuleStart())throw new Error('Choose a start date from 1 January of last year onwards.');
 if(!['MY_EA_60D','MY_SABAH_103','company_confirmed'].includes(p.regime)||!['scheduled_rest','last_weekly_rest'].includes(p.restMode))throw new Error('Choose a supported, confirmed policy definition.');
 if(!Number.isInteger(p.searchDays)||p.searchDays<1||p.searchDays>366)throw new Error('Search limit must be between 1 and 366 days.');
 if(p.reason.trim().length<3||p.reason.trim().length>2000)throw new Error('Record the policy basis in 3 to 2000 characters.');
 if(p.regime==='MY_EA_60D'&&(p.restMode!=='last_weekly_rest'||!p.halfEligible))throw new Error('The Employment Act policy uses the designated last weekly rest day and includes half working days. Use an explicitly confirmed company rule for a different policy.');
 if(p.companyId!==null&&!uuidText.test(p.companyId))throw new Error('Company unavailable.');
 if(p.followsOrganisation&&(p.companyId===null||p.confirmed))throw new Error('Only a company can follow the rule for all companies.');
}
export async function saveReplacementHolidayPolicyTx(tx:Tx,ctx:SessionContext,p:ReplacementPolicyInput){
 assertPolicyInput(ctx,p);
 await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
 // app.is_admin_for(NULL): a grant that covers every company. A company administrator is refused here and by the table's own rule.
 const [permission]=await tx.execute(sql`select app.is_admin_for(${p.companyId}::uuid) as allowed`) as unknown as {allowed:boolean}[];
 if(!permission?.allowed)throw new Error(p.companyId===null?'Only an administrator of every company can set the rule for all companies.':'You cannot administer this company.');
 await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
 if(p.companyId!==null){const [c]=await tx.select({id:company.id}).from(company).where(eq(company.id,p.companyId)).for('update');if(!c)throw new Error('Company unavailable.');}
 const versions=await tx.select({effectiveFrom:replacementHolidayPolicy.effectiveFrom}).from(replacementHolidayPolicy).where(p.companyId===null?isNull(replacementHolidayPolicy.companyId):eq(replacementHolidayPolicy.companyId,p.companyId)).orderBy(asc(replacementHolidayPolicy.effectiveFrom));
 if(versions.some(v=>v.effectiveFrom>=p.effectiveFrom))throw new Error('Choose a date later than every saved policy version. Published policy history is retained.');
 const values={companyId:p.companyId,effectiveFrom:p.effectiveFrom,regime:p.regime,confirmed:p.confirmed,restMode:p.restMode,halfEligible:p.halfEligible,searchDays:p.searchDays,reason:p.reason.trim(),followsOrganisation:p.followsOrganisation===true};
 const [row]=await tx.insert(replacementHolidayPolicy).values({...values,tenantId:ctx.tenantId,createdBy:ctx.userId??'system'}).returning({id:replacementHolidayPolicy.id});
 await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:p.companyId===null?'tenant':'company',aggregateId:p.companyId??ctx.tenantId,eventType:'holiday.replacement-policy.published',actor:actorOf(ctx),payload:{policyId:row.id,...values}});return row;
}
/** The version every organisation has (274894d1, revision 2): a new one gets it with its first catalogues (db/provision.ts), those that
 *  existed got it from migration 11200. The owner runs this, without a person who signs in: the table asks for an administrator of every
 *  company also from its owner, so this one insert says so, for this transaction only, and puts back what was set. */
export async function addAlwaysOnReplacementPolicyTx(tx:Tx,tenantId:string):Promise<void>{
 const earliest=earliestReplacementRuleStart(),from=earliest>ALWAYS_ON_FROM?earliest:ALWAYS_ON_FROM;
 const [was]=await tx.execute<{tenant:string;grants:string}>(sql`select coalesce(current_setting('app.tenant_id',true),'') tenant,coalesce(current_setting('app.grants',true),'') grants`);
 const act=(tenant:string,grants:string)=>tx.execute(sql`select set_config('app.tenant_id',${tenant},true),set_config('app.grants',${grants},true)`);
 await act(tenantId,JSON.stringify([{role:'hr_admin',companyId:null}]));
 await tx.insert(replacementHolidayPolicy).values({tenantId,companyId:null,effectiveFrom:from,regime:'company_confirmed',confirmed:true,restMode:'scheduled_rest',halfEligible:true,searchDays:366,reason:'Always on, for every company. Every rest day counts.',createdBy:'system'}).onConflictDoNothing();
 await act(was.tenant,was.grants);
}
async function saveRevision(tx:Tx,ctx:SessionContext,row:typeof replacementHoliday.$inferSelect,before:typeof replacementHoliday.$inferSelect|null,basis?:Record<string,unknown>){
 await tx.insert(replacementHolidayRevision).values({tenantId:ctx.tenantId,allocationId:row.id,employmentId:row.employmentId,companyId:row.companyId,snapshot:{before,after:row,basis},createdBy:ctx.userId??'system'});
 await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'holiday-replacement',aggregateId:row.id,eventType:row.manual?'holiday.replacement.manually-adjusted':'holiday.replacement.reconciled',subjectEmploymentId:row.employmentId,actor:actorOf(ctx),payload:{sourceHolidayId:row.sourceHolidayId,sourceDate:row.sourceDate,policyId:row.policyId,before:before?{date:before.replacementDate,status:before.status,reason:before.reason}:null,after:{date:row.replacementDate,proposedDate:row.proposedDate,status:row.status,reason:row.reason},manualReason:row.manualReason}});
}
/** Which holidays a reconcile answers for: every one the daily check covers (none given), those inside a window, or those the given
 *  roster days can move. */
export type ReplacementReconcileScope={sourceWindow:{from:string;to:string}}|{rosterDates:readonly string[]};
/** A plan under the locks a change of date needs. The first plan reads; only when a date would change are its days and payroll runs
 *  locked (attendance day, then payroll, as every writer of a day takes them) and the plan made again with the answers as they are then. */
export async function settledReplacementPlanTx(tx:Tx,planner:Awaited<ReturnType<typeof openReplacementPlannerTx>>,employmentId:string,/** Days the caller writes itself: locked with the first ones. */alsoLock:readonly string[]=[]):Promise<ReplacementPlan|undefined>{
 const locked=new Set<string>();
 for(;;){
  const plan=(await planner.plan()).get(employmentId),missing=[...new Set([...plan?.involved??[],...plan?.involved.length?alsoLock:[]])].filter(date=>!locked.has(date)).sort();
  if(!missing.length)return plan;
  await lockPayrollForAttendanceChange(tx,employmentId,missing);for(const date of missing)locked.add(date);
  planner.refresh();
 }
}
/** Store what a plan changes: the row, its immutable revision and its event. Returns how many cases were written. */
export async function writeReplacementPlanTx(tx:Tx,ctx:SessionContext,plan:ReplacementPlan){
 const writes=plan.outcomes.filter(outcome=>outcome.changed).map(outcome=>({before:outcome.old,basis:{source:outcome.source,policyId:outcome.values.policyId,...(outcome.skipped.length&&outcome.values.replacementDate?{skipped:outcome.skipped.slice(0,14)}:{})},
  values:{...outcome.values,tenantId:ctx.tenantId,employmentId:plan.employmentId,sourceHolidayId:outcome.source.id,inputDigest:replacementDigest({source:outcome.source,...outcome.values}),manual:false,manualReason:null,updatedAt:new Date()}}));
 // Several sources can move forward together: A's new date may still be held by B's old projection.
 // Vacate only dates that this same transaction will change, after every payroll/attendance guard has
 // decided the final result. Intermediate review rows are invisible outside this transaction; revisions
 // retain the original before snapshot, and rollback restores the whole allocation if any write fails.
 for(const write of writes)if(write.before?.replacementDate&&write.before.replacementDate!==write.values.replacementDate)
  await tx.update(replacementHoliday).set({replacementDate:null,status:'review'}).where(eq(replacementHoliday.id,write.before.id));
 for(const write of writes){
  const [row]=write.before?await tx.update(replacementHoliday).set(write.values).where(eq(replacementHoliday.id,write.before.id)).returning():await tx.insert(replacementHoliday).values(write.values).returning();
  await saveRevision(tx,ctx,row,write.before,{...write.basis,inputDigest:write.values.inputDigest});
 }
 return writes.length;
}
/** A recorded day whose type is not what counts on the date now. `expected`: that type; null when the calendar has no holiday there. */
export type RecordedDayConflict={date:string;recorded:string|null;expected:'rest_day'|'holiday'|'workday'|null};
type Planner=Awaited<ReturnType<typeof openReplacementPlannerTx>>;
/** The recorded days of these employees that do not follow what counts on them now (lib/day-type.ts): a public holiday that moved to
 *  another date is a rest day there. Attendance and pay are not rewritten; HR reads the days on the page. A day HR corrected is HR's own
 *  statement and never listed. Every read is for all of them together. */
async function calendarConflictsTx(tx:Tx,planner:Planner,plans:readonly ReplacementPlan[]):Promise<Map<string,RecordedDayConflict[]>>{
 const out=new Map<string,RecordedDayConflict[]>();if(!plans.length)return out;
 const hired=new Map(planner.people.map(person=>[person.id,person.hiredOn])),idList=(ids:readonly string[])=>`{${ids.join(',')}}`;
 const first=new Map((await tx.execute<{id:string;first:string}>(sql`select a.employment_id as id,min(a.attendance_date)::text as first from attendance a where a.employment_id=any(${idList(plans.map(plan=>plan.employmentId))}::uuid[]) group by 1`)).map(row=>[row.id,row.first]));
 const asked=plans.flatMap(plan=>{
  const recorded=first.get(plan.employmentId),hiredOn=hired.get(plan.employmentId)??plan.window.from,to=plan.window.to;if(!recorded)return [];
  const earliest=recorded<plan.window.from?recorded:plan.window.from,from=earliest<hiredOn?hiredOn:earliest;
  return recorded>to||from>to?[]:[{plan,from,to}];
 });
 if(!asked.length)return out;
 const ids=asked.map(one=>one.plan.employmentId),window={startDate:asked.map(one=>one.from).reduce((a,b)=>a<b?a:b),endDate:asked.map(one=>one.to).reduce((a,b)=>a>b?a:b)};
 // The plan read the calendar from its own window on; recorded days can be older.
 const older=asked.filter(one=>one.from<one.plan.window.from).map(one=>one.plan.employmentId);
 const calendars=older.length?await originalHolidayCalendarsTx(tx,{employmentIds:older,...window}):new Map<string,ReplacementPlan['calendar']>();
 const moves=new Map<string,Awaited<ReturnType<typeof replacementHolidayMovesTx>>>();
 for(const move of await replacementHolidayMovesTx(tx,{employmentIds:ids,...window}))moves.set(move.employmentId,[...moves.get(move.employmentId)??[],move]);
 const days=new Map(asked.map(({plan,from,to})=>{const inside=(date:string)=>date>=from&&date<=to;
  return [plan.employmentId,holidayDaysFrom((calendars.get(plan.employmentId)??plan.calendar).filter(h=>inside(h.date)),(moves.get(plan.employmentId)??[]).filter(move=>inside(move.sourceDate)||inside(move.replacementDate)),{startDate:from,endDate:to})];}));
 // Only a day recorded as a holiday, or recorded on a date the calendar knows, can differ.
 const points=asked.flatMap(({plan})=>[...allHolidayDates(days.get(plan.employmentId)!)].map(date=>({employmentId:plan.employmentId,date})));
 const recorded=(await tx.execute<{id:string;date:string;type:string|null}>(sql`select a.employment_id as id,a.attendance_date::text as date,a.day_type::text as type from attendance a
  where a.employment_id=any(${idList(ids)}::uuid[]) and a.attendance_date between ${window.startDate}::date and ${window.endDate}::date
   and (a.day_type='holiday' or (a.employment_id,a.attendance_date) in (select * from unnest(${idList(points.map(point=>point.employmentId))}::uuid[],${idList(points.map(point=>point.date))}::date[])))
   and not exists(select 1 from attendance_day_adjustment hr where hr.employment_id=a.employment_id and hr.attendance_date=a.attendance_date and hr.day_kind is not null)
  order by 1,2`)).filter(row=>asked.some(one=>one.plan.employmentId===row.id&&row.date>=one.from&&row.date<=one.to));
 const scheduleOn=await planner.scheduleOn(recorded.filter(row=>days.get(row.id)!.movedTo.has(row.date)).map(row=>({employmentId:row.id,date:row.date})));
 for(const row of recorded){
  const own=days.get(row.id)!,holiday=holidayOnDay(own,row.date),schedule=holiday.movedTo?scheduleOn(row.id,row.date):'full';
  // Nobody can say what a day without a known schedule should be.
  if(schedule==='unknown')continue;
  const expected=holiday.original||holiday.replacementFor?decideDay(scheduledDayOf(schedule),holiday).dayType:null;
  if(row.type!==expected)out.set(row.id,[...out.get(row.id)??[],{date:row.date,recorded:row.type,expected}]);
 }
 return out;
}
/** A case that recorded attendance or processed payroll holds open. Nothing tells the queue when that changes, so it is asked about again
 *  every day while the days are recent: after that only HR, or a run that is reopened and recalculated, moves it. */
const WAITING=new Set(['payroll_protected','recorded_attendance']),RECENT_DAYS=62;
/** When an employee whose records agree has to be looked at again without anybody changing anything (every change of a roster, holiday,
 *  shift or employment queues the employee itself): at the turn of the year, which brings a new calendar year; on the day of a holiday
 *  HR still decides about; tomorrow while a recent day waits for attendance or payroll. */
export function nextReplacementCheck(plan:ReplacementPlan|null|undefined,conflicts:readonly RecordedDayConflict[],today=todayInKualaLumpur()):string{
 const tomorrow=addHolidayDays(today,1),recent=addHolidayDays(today,-RECENT_DAYS),dates=[`${Number(today.slice(0,4))+1}-01-01`];
 if(conflicts.some(row=>row.date>=recent))dates.push(tomorrow);
 for(const {values} of plan?.outcomes??[])if(values.status==='review'){
  if(WAITING.has(values.reason)&&[values.sourceDate,values.replacementDate,values.proposedDate].some(date=>!!date&&date>=recent))dates.push(tomorrow);
  else if(values.sourceDate>today)dates.push(values.sourceDate);
 }
 return dates.reduce((a,b)=>a<b?a:b);
}
/** The check of many employees in one plan (the minute runner). It reads only: an employee whose records agree needs nothing else, one with
 *  a change is absent from the answer and takes reconcileReplacementHolidaysTx, which locks and asks again. */
export async function checkReplacementHolidaysTx(tx:Tx,employmentIds:readonly string[]):Promise<Map<string,{conflicts:RecordedDayConflict[];review:number;next:string}>>{
 const planner=await openReplacementPlannerTx(tx,{employmentIds}),plans=await planner.plan(),today=todayInKualaLumpur();
 const settled=planner.people.filter(person=>!plans.get(person.id)?.outcomes.some(outcome=>outcome.changed));
 const conflicts=await calendarConflictsTx(tx,planner,settled.flatMap(person=>plans.get(person.id)??[]));
 return new Map(settled.map(person=>{const plan=plans.get(person.id),own=conflicts.get(person.id)??[];
  return [person.id,{conflicts:own,review:plan?.outcomes.filter(outcome=>outcome.values.status==='review').length??0,next:nextReplacementCheck(plan,own,today)}];}));
}
/** Recalculate recorded another type for a day of these employees: the list of days that differ is worked out again in the next pass.
 *  Attendance itself queues nobody, so a clocking costs nothing here. */
export async function recheckRecordedDaysTx(tx:Tx,employmentIds:readonly string[]){
 if(employmentIds.length)await tx.update(replacementHolidayQueue).set({requestedAt:new Date(),generation:sql`${replacementHolidayQueue.generation}+1`,claimedAt:null,claimedGeneration:null,individual:true}).where(inArray(replacementHolidayQueue.employmentId,[...new Set(employmentIds)]));
}
export async function reconcileReplacementHolidaysTx(tx:Tx,ctx:SessionContext,employmentId:string,options?:ReplacementReconcileScope){
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
 const sourceWindow=options&&'sourceWindow' in options&&options.sourceWindow?{...options.sourceWindow}:undefined,rosterDates=options&&'rosterDates' in options?[...options.rosterDates]:undefined;
 // One employment's replacement days. Its employment lock and row lock serialise the allocation with every
 // other writer of this person's days; policy and calendar definitions stay fixed under the shared Access lock.
 await lockAccessConfigurationTx(tx,ctx.tenantId);
 await authority(tx,employmentId);
 await lockLeaveDependenciesWaitTx(tx,ctx.tenantId,[employmentId]);
 const [emp]=await tx.select({id:employment.id,hiredOn:employment.hiredOn}).from(employment).where(eq(employment.id,employmentId)).for('update');if(!emp)throw new Error('Employee unavailable.');
 if(sourceWindow&&(!isoDate(sourceWindow.from)||!isoDate(sourceWindow.to)||sourceWindow.to<sourceWindow.from))throw new Error('Choose a valid replacement reconciliation window.');
 if(sourceWindow&&(Date.parse(sourceWindow.to+'T00:00:00Z')-Date.parse((sourceWindow.from<emp.hiredOn?emp.hiredOn:sourceWindow.from)+'T00:00:00Z'))/86400000>36600)throw new Error('Replacement reconciliation exceeds the 100-year window limit. Narrow the assignment dates.');
 const planner=await openReplacementPlannerTx(tx,{employmentIds:[employmentId],sourceWindow,rosterDates:rosterDates?new Map([[employmentId,rosterDates]]):undefined});
 const plan=await settledReplacementPlanTx(tx,planner,employmentId);
 if(!plan)return {changed:0,review:0,calendarConflicts:[] as RecordedDayConflict[],plan:null};
 const changed=await writeReplacementPlanTx(tx,ctx,plan),review=plan.outcomes.filter(outcome=>outcome.values.status==='review').length;
 return {changed,review,calendarConflicts:rosterDates?[]:(await calendarConflictsTx(tx,planner,[plan])).get(employmentId)??[],plan};
}
export function reconcileReplacementHolidays(ctx:SessionContext,employmentId:string){ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};if(!isAdmin(ctx))throw new Error('Only an HR administrator can reconcile replacement holidays.');return withTenant(ctx,tx=>reconcileReplacementHolidaysTx(tx,ctx,employmentId));}
export type ReplacementAdjustmentRefusal='payroll'|'paid'|'attendance'|'notAllowed'|'gone'|'reason'|'date'|'order'|'coverage'|'noRule'|'workingDay'|'publicHoliday'|'taken';
/** A decision HR cannot take, with the day it is about. The page says each one in words, and what to do next. */
export class ReplacementAdjustmentRefused extends Error{constructor(readonly reason:ReplacementAdjustmentRefusal,readonly day:string|null,message:string,readonly employmentId:string|null=null){super(message);this.name='ReplacementAdjustmentRefused';}}
/** HR's own decision on one case: another day, no replacement public holiday, or back to the rule. A decision that changes no date
 *  (none stays none, the same day is kept) needs no open payroll: nothing of it reaches pay. */
export function adjustReplacementHoliday(ctx:SessionContext,p:{allocationId:string;date:string|null;reason:string;policyId?:string|null;releaseToAutomatic?:boolean}){
 p={...p};
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
 if(!isAdmin(ctx))throw new ReplacementAdjustmentRefused('notAllowed',null,'Only an HR administrator can adjust replacement holidays.');
 if(p.reason.trim().length<3||p.reason.trim().length>2000)throw new ReplacementAdjustmentRefused('reason',null,'Record an adjustment reason in 3 to 2000 characters.');
 if(p.date&&!isoDate(p.date))throw new ReplacementAdjustmentRefused('date',null,'Choose a valid replacement date.');
 return withTenant(ctx,async tx=>{
  // Same shared course and employment serialisation as reconcileReplacementHolidaysTx.
  await lockAccessConfigurationTx(tx,ctx.tenantId);
  const [found]=await tx.select().from(replacementHoliday).where(eq(replacementHoliday.id,p.allocationId));if(!found||!await administersTx(tx,found.employmentId))throw new ReplacementAdjustmentRefused('gone',null,'Replacement unavailable.');
  await lockLeaveDependenciesWaitTx(tx,ctx.tenantId,[found.employmentId]);
  const [emp]=await tx.select().from(employment).where(eq(employment.id,found.employmentId)).for('update');if(!emp)throw new ReplacementAdjustmentRefused('gone',null,'Employee unavailable.');
  const [old]=await tx.select().from(replacementHoliday).where(eq(replacementHoliday.id,p.allocationId)).for('update');
  if(!old||old.employmentId!==found.employmentId||old.employmentId!==emp.id)throw new ReplacementAdjustmentRefused('gone',null,'Replacement unavailable.');
  const adjustmentDate=p.releaseToAutomatic?old.replacementDate:p.date;
  const [original]=await tx.select().from(holiday).where(eq(holiday.id,old.sourceHolidayId));if(!original)throw new ReplacementAdjustmentRefused('gone',null,'Original holiday unavailable.');
  if(adjustmentDate&&!p.releaseToAutomatic){const proof=await provenCompanyDatesTx(tx,[{employmentId:emp.id,date:original.holidayDate},{employmentId:emp.id,date:adjustmentDate}]);for(const date of [original.holidayDate,adjustmentDate]){const coverage=proof.get(`${emp.id}|${date}`);if(!coverage||coverage.reason||coverage.companyId!==old.companyId)throw new ReplacementAdjustmentRefused('coverage',date,'The original and replacement dates must have proven assignment coverage in their recorded company and employment tenure.');}}
  let policyId=p.policyId??old.policyId;
  if(adjustmentDate&&!p.releaseToAutomatic){
   if(adjustmentDate<=original.holidayDate||adjustmentDate<emp.hiredOn||emp.terminatedOn&&adjustmentDate>emp.terminatedOn)throw new ReplacementAdjustmentRefused('order',adjustmentDate,'The replacement must follow its source within this employment’s tenure.');
   // The company's own versions and the organisation's: the one named (by HR, or by the case), otherwise the confirmed one on the
   // holiday, otherwise the latest confirmed one that has started.
   const today=todayInKualaLumpur(),rules=(await tx.select().from(replacementHolidayPolicy).where(or(isNull(replacementHolidayPolicy.companyId),eq(replacementHolidayPolicy.companyId,old.companyId)))).filter(rule=>rule.confirmed&&rule.effectiveFrom<=today);
   const policy=p.policyId?rules.find(rule=>rule.id===p.policyId):rules.find(rule=>rule.id===old.policyId)??policyOn(rules,original.holidayDate,old.companyId)??policyOn(rules,today,old.companyId);
   if(!policy)throw new ReplacementAdjustmentRefused('noRule',null,'Choose a confirmed policy in effect for this company before assigning a manual replacement.');
   policyId=policy.id;
   const raw=await rawScheduleDaysTx(tx,emp.id,adjustmentDate,adjustmentDate),kind=raw.get(adjustmentDate);
   if(kind!=='full'&&!(kind==='half'&&(policy.halfEligible||original.holidayDate>=ALWAYS_ON_FROM)))throw new ReplacementAdjustmentRefused('workingDay',adjustmentDate,'Choose an eligible scheduled working day.');
   const originals=await originalHolidayCalendarFor(tx,{employmentId:emp.id,startDate:adjustmentDate,endDate:adjustmentDate});if(originals.length)throw new ReplacementAdjustmentRefused('publicHoliday',adjustmentDate,'That date is already an original holiday.');
   const [occupied]=await tx.select({id:replacementHoliday.id}).from(replacementHoliday).where(and(eq(replacementHoliday.employmentId,emp.id),eq(replacementHoliday.replacementDate,adjustmentDate)));
   if(occupied&&occupied.id!==old.id)throw new ReplacementAdjustmentRefused('taken',adjustmentDate,'That date already replaces another public holiday.');
  }
  if(old.replacementDate!==adjustmentDate){
   const involved=[old.replacementDate,adjustmentDate].filter((d):d is string=>!!d).sort();
   for(const date of involved)if((await lockPayrollForAttendanceChange(tx,emp.id,date)).length)throw new ReplacementAdjustmentRefused(date===old.replacementDate?'paid':'payroll',date,'This day is in a payroll run that is already processed. Choose a day in a later pay period, or record that no replacement is required.');
   const rows=involved.length?await tx.select().from(attendance).where(and(eq(attendance.employmentId,emp.id),inArray(attendance.attendanceDate,involved))).orderBy(asc(attendance.attendanceDate)):[];
   const recorded=rows.find(row=>row.attendanceDate===adjustmentDate?row.dayType!=='holiday':row.dayType==='holiday');
   if(recorded)throw new ReplacementAdjustmentRefused('attendance',recorded.attendanceDate,'Attendance is recorded on this day. Correct the type of the day in Attendance first, then come back to this case.',emp.id);
  }
  if(old.replacementDate===adjustmentDate&&old.manual===!p.releaseToAutomatic&&old.manualReason===p.reason.trim()&&(!p.policyId||p.policyId===old.policyId))return {id:old.id};
  const [row]=await tx.update(replacementHoliday).set({sourceDate:p.releaseToAutomatic?old.sourceDate:original.holidayDate,sourceName:p.releaseToAutomatic?old.sourceName:original.name,policyId:p.releaseToAutomatic?null:policyId,replacementDate:adjustmentDate,proposedDate:null,status:p.releaseToAutomatic?'review':adjustmentDate?'allocated':'not_required',manual:!p.releaseToAutomatic,manualReason:p.reason.trim(),reason:p.releaseToAutomatic?'automatic_released':'manual_adjustment',inputDigest:replacementDigest({previous:old.inputDigest,date:adjustmentDate,reason:p.reason.trim(),release:!!p.releaseToAutomatic}),updatedAt:new Date()}).where(eq(replacementHoliday.id,old.id)).returning();
  await saveRevision(tx,ctx,row,old);
  if(p.releaseToAutomatic)await tx.insert(replacementHolidayQueue).values({tenantId:ctx.tenantId,employmentId:emp.id,individual:true}).onConflictDoUpdate({target:[replacementHolidayQueue.tenantId,replacementHolidayQueue.employmentId],set:{requestedAt:new Date(),generation:sql`${replacementHolidayQueue.generation}+1`,claimedAt:null,claimedGeneration:null,individual:true}});
  return {id:row.id};
 });
}
