/** Rendered, deterministic sentences over canonical owners. No salary, reason, peer record or model
 * context is transported. A failed owner fails this section; it never supplies a false calm state. */
import {withTenant,type SessionContext} from '../db/client';
import {settleReadGroup} from '../lib/settle-read-group';
import {readOwnEmployeeHomeConfiguration,type OwnHomeConfigurationRead} from './employee-home-configuration';
import {countEmployeeHomeTasks,type OwnHomeTaskSourceRead} from './employee-home-tasks';
import {isModuleEnabled} from './entitlements';
import {hasEligibleLeaveTypeForTx,hasEligibleLeaveTypeFrom} from './read';
import {sharedOwnLeaveInputsTx,type OwnLeaveInputs} from './own-leave-inputs';
import {calendarWindowInputsFor,stagedHomeReads,type CalendarWindowInputs} from './calendar-window-inputs';
import {nextApprovedLeavePresenceTx} from '../packs/leave/service';
import {readOwnPayrollHomeMetadata,type OwnHomePayrollRead} from '../packs/payroll/service';
import {ownClaimFormAvailable} from '../packs/claims/service';
import {readProfilePresentationSnapshotPolicy} from './profile-edit-policy';
import {originalHolidayCalendarFor} from './holidays';
import {replacementHolidayCalendarProjectionsTx} from './holiday-replacement-read';
import {todayInKualaLumpur} from '../lib/hr-date';
import {homeSummaryCandidates,renderHomeTemplate,type HomeSummaryCandidate,type HomeQuickAction} from '../lib/employee-home';
import type {EmployeeHomeSummary,HomeActionRefusal} from '../lib/employee-home-summary';
import type {Locale} from '../i18n/config';

import {HOME_SUMMARY_LOOKAHEAD_DAYS} from '../lib/employee-home-summary';
export {HOME_SUMMARY_LOOKAHEAD_DAYS};
export async function readEmployeeHomeSummary(ctx:SessionContext,employmentId:string,locale:Locale,replacementHolidayName:string,configurationRead?:OwnHomeConfigurationRead,taskSourceRead?:OwnHomeTaskSourceRead,payrollRead?:OwnHomePayrollRead):Promise<EmployeeHomeSummary>{
 // The configuration owner already proves the exact current own employment and its company role.
 const {configuration,employmentId:subjectId}=await (configurationRead?.read(ctx,employmentId)??readOwnEmployeeHomeConfiguration(ctx,employmentId));
 const signal=configurationRead?.signal;
 signal?.throwIfAborted();
 const now=new Date(),today=todayInKualaLumpur(now),through=new Date(Date.parse(today+'T00:00:00Z')+HOME_SUMMARY_LOOKAHEAD_DAYS*86400000).toISOString().slice(0,10);
 const leaveOn=isModuleEnabled(ctx,'leave'),payrollOn=isModuleEnabled(ctx,'payroll'),claimsOn=isModuleEnabled(ctx,'claims');
 const configured=new Set(configuration.quickActions);
 const [taskCount,[leave,holidays,replacements,leaveAvailable],payroll,claimAvailable,profile]=await settleReadGroup([
  ()=>taskSourceRead?.count(ctx,subjectId)??countEmployeeHomeTasks(ctx),
  ()=>withTenant(ctx,tx=>{
   // The next approved date and the Apply entry point are answered from the own leave inputs (core/own-leave-inputs.ts),
   // one read that Time Off shares inside a Home stream; the holidays and replacement days are the holiday owners' own
   // answers over one calendar window read (core/calendar-window-inputs.ts), which every card shares inside a stream.
   // Under withStagedHomeReads each owner reads exactly as before.
   const staged=stagedHomeReads();
   let own:Promise<OwnLeaveInputs>|undefined,calendar:Promise<CalendarWindowInputs|null>|undefined;
   const inputs=()=>own??=sharedOwnLeaveInputsTx(tx,subjectId,today);
   const window=()=>calendar??=calendarWindowInputsFor(tx,subjectId,today,through,{presence:false});
   return settleReadGroup([
    ()=>!leaveOn?null:staged?nextApprovedLeavePresenceTx(tx,subjectId,today):inputs().then(value=>structuredClone(value.nextApproved)),
    ()=>window().then(pre=>originalHolidayCalendarFor(tx,{employmentId:subjectId,startDate:today,endDate:through},pre)),
    ()=>window().then(pre=>replacementHolidayCalendarProjectionsTx(tx,{employmentIds:[subjectId],startDate:today,endDate:through},pre)),
    ()=>!(leaveOn&&configured.has('leave'))?false:staged?hasEligibleLeaveTypeForTx(tx,subjectId,ctx):inputs().then(value=>hasEligibleLeaveTypeFrom(tx,subjectId,value,ctx)),
   ]);
  },{readSignal:signal}),
  ()=>payrollOn?(payrollRead?payrollRead.homeMetadata(ctx,subjectId):readOwnPayrollHomeMetadata(ctx,subjectId,signal)):Promise.resolve(null),
  ()=>claimsOn&&configured.has('claim')?ownClaimFormAvailable(ctx,subjectId,signal):Promise.resolve(false),
  ()=>configured.has('profile')?readProfilePresentationSnapshotPolicy(ctx,signal):Promise.resolve(null),
 ]);
 const date=(day:string)=>new Intl.DateTimeFormat(locale,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(day+'T00:00:00Z'));
 const candidates:HomeSummaryCandidate[]=[];
 // Actionable work precedes informational reminders. This is presentation ranking, not an invented
 // due date or overdue assertion; the task owner alone supplies those facts in Waiting for You.
 if(taskCount>0)candidates.push({key:'tasks',templateKey:'tasksPending',importance:'urgent',destination:'tasks',values:{count:taskCount}});
 if(leave&&leave.date<=through)candidates.push({key:'leave:'+leave.requestId,templateKey:'leaveApproved',importance:'goodNews',destination:'leave',values:{dates:date(leave.date)}});
 const holiday=[...holidays.filter(row=>!row.tentative&&row.active).map(row=>({key:'holiday:'+row.id,date:row.date,name:row.name})),
  ...replacements.map(row=>({key:'replacement:'+row.id,date:row.replacementDate,name:replacementHolidayName}))]
  .sort((a,b)=>a.date.localeCompare(b.date)||a.key.localeCompare(b.key))[0];
 if(holiday)candidates.push({key:holiday.key,templateKey:'holidayComing',importance:'reminder',destination:'calendar',values:{name:holiday.name,date:date(holiday.date)}});
 if(payroll?.nextPayment&&payroll.nextPayment.date<=through)candidates.push({key:'payday',templateKey:'paydayComing',importance:'reminder',destination:'calendar',values:{date:date(payroll.nextPayment.date)}});
 // "Ready" means currently published, never a guess about unread/new or a bank payment. The payroll
 // owner refuses scheduled/unclosed slips and exposes no amount. No newness timestamp is invented.
 const slip=payroll?.payslips[0];
 if(slip)candidates.push({key:'payslip:'+slip.id,templateKey:'payslipReady',importance:'goodNews',destination:'payslip',values:{period:slip.period}});
 const templates=new Map(configuration.templates.map(row=>[row.key,row]));
 const calm=templates.get('calm');
 const reasons:Record<HomeQuickAction,HomeActionRefusal|null>={
  leave:!leaveOn?'moduleUnavailable':!leaveAvailable?'notConfigured':null,
  claim:!claimsOn?'moduleUnavailable':!claimAvailable?'notConfigured':null,
  payslip:!payrollOn?'moduleUnavailable':!slip?'noPayslip':null,
  profile:profile&&profile.editable.size>0?null:'detailsLocked',calendar:null,notices:null,
 };
 return {version:1,employmentId:subjectId,serverNow:now.toISOString(),
  items:homeSummaryCandidates(candidates,configuration.templates).map(row=>({key:row.key,destination:row.destination,message:renderHomeTemplate(templates.get(row.templateKey)!,locale,row.values)})),
  // Disabled positive templates do not establish an empty day; never satisfy a sentence quota with
  // an invented fact. All underlying reads must have succeeded to reach this branch.
  calm:candidates.length===0&&calm?.enabled?renderHomeTemplate(calm,locale,{}):null,
  quickActions:configuration.quickActions.map(key=>({key,reason:reasons[key]}))};
}
