/** ADR-0120. One repeat-safe write owner; effective calendar reads never call this allocator. */
import {and,asc,eq,inArray,isNull,or,sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {lockAccessConfigurationTx,lockAccessConfigurationWriteTx} from './access-configuration-lock';
import {lockLeaveDependenciesWaitTx,lockLeaveDependencyConfigurationTx} from '../packs/leave/service';
import {actorOf,appendEvent} from '../db/events';
import {attendance,company,employment,holiday,replacementHoliday,replacementHolidayPolicy,replacementHolidayRevision,replacementHolidayQueue} from '../db/schema';
import {isAdmin} from '../lib/authz-model';
import {todayInKualaLumpur} from '../lib/hr-date';
import {policyOn,type ReplacementPolicy} from '../lib/holiday-replacement';
import {rawScheduleDaysTx} from '../packs/attendance/service';
import {originalHolidayCalendarFor} from './holidays';
import {lockPayrollForAttendanceChange} from '../packs/payroll/service';
import {provenCompanyDatesTx} from './employment-company';
import {replacementHolidayDatesByEmployment} from './holiday-replacement-read';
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
/** Recorded days whose type is not what the calendar says now. Attendance and pay are not rewritten; HR reads them on the page. */
async function calendarConflictsTx(tx:Tx,employmentId:string,plan:ReplacementPlan,hiredOn:string){
 const recorded=await tx.select({date:attendance.attendanceDate,dayType:attendance.dayType}).from(attendance).where(eq(attendance.employmentId,employmentId));
 const from=recorded.reduce((date,row)=>row.date<date?row.date:date,plan.window.from),start=from<hiredOn?hiredOn:from,to=plan.window.to;
 if(!recorded.some(row=>row.date>=start&&row.date<=to))return [];
 const originals=start<plan.window.from?await originalHolidayCalendarFor(tx,{employmentId,startDate:start,endDate:to}):plan.calendar;
 const effective=new Set(originals.map(h=>h.date));
 for(const date of (await replacementHolidayDatesByEmployment(tx,{employmentIds:[employmentId],startDate:start,endDate:to})).get(employmentId)??[])effective.add(date);
 return recorded.filter(row=>row.date>=start&&row.date<=to&&(row.dayType==='holiday')!==effective.has(row.date)).map(row=>({date:row.date,recorded:row.dayType,holiday:effective.has(row.date)}));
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
 if(!plan)return {changed:0,review:0,calendarConflicts:[] as {date:string;recorded:string|null;holiday:boolean}[],plan:null};
 const changed=await writeReplacementPlanTx(tx,ctx,plan),review=plan.outcomes.filter(outcome=>outcome.values.status==='review').length;
 return {changed,review,calendarConflicts:rosterDates?[]:await calendarConflictsTx(tx,employmentId,plan,emp.hiredOn),plan};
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
   if(kind!=='full'&&!(kind==='half'&&policy.halfEligible))throw new ReplacementAdjustmentRefused('workingDay',adjustmentDate,'Choose an eligible scheduled working day.');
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
