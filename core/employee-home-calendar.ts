/** Own calendar metadata plus the separate, purpose-bound shared-team projection. No attendance
 * pricing, private leave reasons or payroll amounts are fetched. Every fact retains its owner. */
import {withTenant,type SessionContext} from '../db/client';
import {settleReadGroup} from '../lib/settle-read-group';
import {HomeAccessError} from './employee-home';
import {isCurrentOwnHomeEmploymentTx,isOwnProfileEditEmploymentTx,hasEligibleLeaveTypeForTx,hasEligibleLeaveTypeFrom} from './read';
import {sharedOwnLeaveInputsTx} from './own-leave-inputs';
import {calendarWindowInputsFor,stagedHomeReads,type CalendarWindowInputs} from './calendar-window-inputs';
import {todayInKualaLumpur} from '../lib/hr-date';
import {getEmployeeHomeDisplayPreferences} from './dashboard-prefs';
import {homeDisplayClock} from '../lib/employee-home';
import {homeCalendarGrid,type EmployeeHomeCalendar,type HomeCalendarEntry} from '../lib/employee-home-calendar';
import {leaveCalendarPresenceByEmploymentTx} from '../packs/leave/service';
import {readOwnPayrollCalendarPayments,type OwnHomePayrollRead} from '../packs/payroll/service';
import {isModuleEnabled} from './entitlements';
import {originalHolidayCalendarFor} from './holidays';
import {replacementHolidayCalendarProjectionsTx} from './holiday-replacement-read';
import {provenCompanyDatesTx} from './employment-company';
import {readHomeTeamCalendar} from './employee-home-sharing';

export async function readEmployeeHomeCalendar(ctx:SessionContext,employmentId:string,requestedMonth?:string,now=new Date(),signal?:AbortSignal,payrollRead?:OwnHomePayrollRead):Promise<EmployeeHomeCalendar>{
 if (!ctx.userId) throw new HomeAccessError('authentication');
 const subjectId = employmentId;
 const {preferences,display,month,dates,from,to,facts,team}=await withTenant(ctx,async tx=>{
  if (!await isCurrentOwnHomeEmploymentTx(tx, ctx, subjectId)) throw new HomeAccessError('employmentUnavailable');
  const preferences=await getEmployeeHomeDisplayPreferences(ctx,tx);
  const display=homeDisplayClock(now,preferences.timeZone??'Asia/Kuala_Lumpur');
  const month=requestedMonth??display.date.slice(0,7),dates=homeCalendarGrid(month,preferences.weekStartsOn);
  const from=dates[0],to=dates[dates.length-1];
  signal?.throwIfAborted();
  // Leave presence, holidays, replacement days and the grid's dated company proof are each owner's own answer over one
  // calendar window read of the grid (core/calendar-window-inputs.ts; inside a Home stream, the stream's one read), and
  // the Apply entry point is answered from the own leave inputs Time Off shares. Under withStagedHomeReads each owner
  // reads exactly as before.
  const staged=stagedHomeReads();
  let calendar:Promise<CalendarWindowInputs|null>|undefined;
  const window=()=>calendar??=calendarWindowInputsFor(tx,subjectId,from,to,{presence:true});
  const [leave,holidays,replacements,coverage,eligible,active,team]=await settleReadGroup([
   ()=>window().then(pre=>leaveCalendarPresenceByEmploymentTx(tx,[subjectId],from,to,pre)),
   ()=>window().then(pre=>originalHolidayCalendarFor(tx,{employmentId:subjectId,startDate:from,endDate:to},pre)),
   ()=>window().then(pre=>replacementHolidayCalendarProjectionsTx(tx,{employmentIds:[subjectId],startDate:from,endDate:to},pre)),
   ()=>window().then(pre=>provenCompanyDatesTx(tx,dates.map(date=>({employmentId:subjectId,date})),pre)),
   ()=>staged?hasEligibleLeaveTypeForTx(tx,subjectId,ctx):sharedOwnLeaveInputsTx(tx,subjectId,todayInKualaLumpur()).then(inputs=>hasEligibleLeaveTypeFrom(tx,subjectId,inputs,ctx)),
   ()=>isOwnProfileEditEmploymentTx(tx,ctx,subjectId),
   // The native team projection keeps its own authority check on the same snapshot.
   ()=>readHomeTeamCalendar(ctx,subjectId,from,to,signal,tx),
  ]);
  return {preferences,display,month,dates,from,to,facts:{leave,holidays,replacements,coverage,eligible,active},team};
 },{readOnlySnapshot:true,readSignal:signal});
 signal?.throwIfAborted();
 // Payroll owns a separate history barrier and must read after acquiring it.
 const payrollEnabled=isModuleEnabled(ctx,'payroll');
 const paymentDates=payrollEnabled?await (payrollRead?payrollRead.calendarPayments(ctx,subjectId,from,to):readOwnPayrollCalendarPayments(ctx,subjectId,from,to,signal)):[];
 signal?.throwIfAborted();
 const canApply=facts.active&&facts.eligible;
 const payments=new Set(paymentDates);
 return {version:1,employmentId:subjectId,month,today:display.date,weekStartsOn:preferences.weekStartsOn,payrollEnabled,team,
  days:dates.map(date=>{
   const entries:HomeCalendarEntry[]=[];
   for(const status of ['approved','pending'] as const){
    const duration=facts.leave[status].get(subjectId)?.get(date);
    if(duration)entries.push({kind:'leave',date,status,duration});
   }
   for(const holiday of facts.holidays)if(holiday.date===date)entries.push({kind:'holiday',date,name:holiday.name,replacement:false,tentative:holiday.tentative});
   if(facts.replacements.some(row=>row.replacementDate===date))entries.push({kind:'holiday',date,name:null,replacement:true,tentative:false});
   if(payments.has(date))entries.push({kind:'payday',date});
   const proof=facts.coverage.get(subjectId+'|'+date);
   // This opens the existing form; only its owner can decide date/notice/blackout policy. In
   // particular, Home must not override a company's configurable backdated-leave permission.
   return {date,entries,canRequestLeave:canApply&&Boolean(proof?.companyId&&!proof.reason)&&!entries.some(entry=>entry.kind==='leave')};
  })};
}
