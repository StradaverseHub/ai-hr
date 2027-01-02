/** Canonical recipe binding models only; actual audience/RLS proof remains native. */
import {expect,it} from 'vitest';
import {createNotificationRegistry,assertNotificationRecipeAudience,type NotificationRecipientReaders,type NotificationPayload,type NotificationSpec,type EventRef} from '../core/notification-registry';
import {OWN_LEAVE_LIST_PATH} from '../lib/own-leave-list';
import {nativeNotificationReaderSupport,nativeNotificationRecipeImplemented,notificationWorkerProjectionContract,notificationWorkerAssessmentContract,notificationWorkerProjection,UnsupportedNotificationFacts} from '../lib/notification-worker/projection';
type Probe={calls:Array<{port:string;selector?:string}>};
const subject='00000000-0000-4000-8000-000000000001',resolved='00000000-0000-4000-8000-000000000002';
const event={id:'00000000-0000-4000-8000-000000000003',aggregateId:'00000000-0000-4000-8000-000000000004',subjectEmploymentId:subject};
const port=(name:string)=>(state:Probe)=>{state.calls.push({port:name});return Promise.resolve([resolved]);};
const readers:NotificationRecipientReaders<Probe>={
 probation:port('probation'),contract:port('contract'),onboardingDigest:port('onboardingDigest'),assessmentReminder:port('assessmentReminder'),
 rewardSuspension:port('rewardSuspension'),rewardUploadChecker:port('rewardUploadChecker'),rewardUploadReady:port('rewardUploadReady'),rewardRouted:port('rewardRouted'),rewardReviewCancelled:port('rewardReviewCancelled'),rewardPreparationReleased:port('rewardPreparationReleased'),rewardPreparationChanged:port('rewardPreparationChanged'),rewardPreparationInvalidated:port('rewardPreparationInvalidated'),rewardPoolChanged:port('rewardPoolChanged'),rewardApproved:port('rewardApproved'),rewardPlanRebound:port('rewardPlanRebound'),rewardPlanCompanyAdded:port('rewardPlanCompanyAdded'),rewardConfigChanged:port('rewardConfigChanged'),rewardLimitsReapplied:port('rewardLimitsReapplied'),rewardBranchInputsChanged:port('rewardBranchInputsChanged'),rewardOffcycleOpened:port('rewardOffcycleOpened'),rewardDataUpdated:port('rewardDataUpdated'),rewardDataFinal:port('rewardDataFinal'),rewardDataSyncFailed:port('rewardDataSyncFailed'),rewardEligibilityChanged:port('rewardEligibilityChanged'),
 leaveSubmitted:port('leaveSubmitted'),leaveCancellationSubmitted:port('leaveCancellationSubmitted'),leaveHr:port('leaveHr'),overtimeSubmitted:port('overtimeSubmitted'),readinessNudge:port('readinessNudge'),peerFeedback:port('peerFeedback'),
 assessmentReviewTask:(state,_event,phase)=>{state.calls.push({port:'assessmentReviewTask',selector:phase});return Promise.resolve([resolved]);},
 assessmentKpiApproval:port('assessmentKpiApproval'),legacyReviewStarted:port('legacyReviewStarted'),legacyReviewEvaluated:port('legacyReviewEvaluated'),legacyReviewDecidedLetter:port('legacyReviewDecidedLetter'),legacyReviewReminder:port('legacyReviewReminder'),
 delegationStarted:port('delegationStarted'),delegationEnded:port('delegationEnded'),leaveEscalation:port('leaveEscalation'),attendanceEscalation:port('attendanceEscalation'),automaticReviewChase:port('automaticReviewChase'),
 missingClockFollowup:port('missingClockFollowup'),passportFollowup:port('passportFollowup'),lifecycleFollowup:port('lifecycleFollowup'),employeeLoopDigest:port('employeeLoopDigest'),noticePublished:port('noticePublished'),payrollClosed:port('payrollClosed'),bulkJobInitiator:port('bulkJobInitiator'),supportDesk:port('supportDesk'),payrollSubmissionNotice:port('payrollSubmissionNotice'),
 approvalChase:source=>state=>{state.calls.push({port:'approvalChase',selector:source});return Promise.resolve([resolved]);},
};
const registry=createNotificationRegistry(readers),recipes=Object.entries(registry).flatMap(([eventType,value])=>(Array.isArray(value)?value:[value]).map(spec=>({eventType,spec})));
const eligible=(spec:NotificationSpec<Probe>):NotificationPayload=>spec.recipientGuard?{[spec.recipientGuard.field]:spec.recipientGuard.not?false:true}:{};
const unsupported=new Set(['attendanceEscalation','bulkJobInitiator','supportDesk','payrollSubmissionNotice','rewardPlanCompanyAdded','rewardPlanRebound','rewardReviewCancelled','rewardConfigChanged','rewardLimitsReapplied','rewardBranchInputsChanged','rewardOffcycleOpened','rewardDataUpdated','rewardDataFinal','rewardDataSyncFailed','rewardPreparationReleased','rewardPreparationChanged','rewardPreparationInvalidated','probation','leaveSubmitted','leaveCancellationSubmitted','leaveHr','overtimeSubmitted','readinessNudge','peerFeedback','assessmentReviewTask','assessmentKpiApproval','legacyReviewStarted','legacyReviewEvaluated','legacyReviewDecidedLetter','legacyReviewReminder','leaveEscalation','automaticReviewChase','missingClockFollowup','passportFollowup','lifecycleFollowup','employeeLoopDigest','approvalChase','rewardEligibilityChanged']);

// Reviewed domain identities, independent of the registry's runtime count/factory expansion.
const expectedRecipeKeys=[
 'assessment.reminder-queued|performance.reminder',
 'attendance-correction.approved|attendance.ot-approved',
 'attendance-correction.rejected|attendance.ot-rejected',
 'attendance-correction.requested|attendance.ot-requested',
 'attendance-workflow.stage.escalated|attendance.escalated',
 'automatic-chase.approval-raised|attendance.approval-overdue',
 'automatic-chase.approval-raised|claim.approval-overdue',
 'automatic-chase.approval-raised|toil.approval-overdue',
 'automatic-chase.followup-raised|attendance.missing-clock',
 'automatic-chase.followup-raised|lifecycle.step-waiting',
 'automatic-chase.followup-raised|profile.passport-expiry',
 'automatic-chase.review-raised|review.overdue',
 'bulk-job.finished|bulk-job.finished',
 'claim-request.approved|claim.approved',
 'claim-request.rejected|claim.rejected',
 'claim-request.triage-queried|claim.triageQueried',
 'contract.notification-due|contract.notification-due',
 'delegation.ended|delegation.ended',
 'delegation.started|delegation.started',
 'employee-home.greeting.sent|employee-home.greeting',
 'employment-review.decided|review.decided',
 'employment-review.decided|review.issue-letter',
 'employment-review.manager-evaluated|review.manager-evaluated',
 'employment-review.reminder-due|review.reminder',
 'employment-review.started|review.started',
 'leave-cancellation.approved|leave.cancellation-approved',
 'leave-cancellation.on-behalf-decided|leave.cancellation-on-behalf-decided',
 'leave-cancellation.rejected|leave.cancellation-rejected',
 'leave-cancellation.requested|leave.cancellation-requested',
 'leave-request.admin-cancelled|leave.admin-cancelled',
 'leave-request.approved|leave.approved',
 'leave-request.escalation-due|leave.escalation',
 'leave-request.on-behalf-decided|leave.on-behalf-decided',
 'leave-request.rejected|leave.rejected',
 // a57a182b: approved Sick Leave replaces approved Annual Leave (the employee), and days back in a past leave year (HR).
 'leave-request.replaced|leave.replaced',
 'leave-request.returned-to-closed-year|leave.returned-to-closed-year',
 'leave-request.self-cancelled|leave.self-cancelled',
 'letter-request.declined|letter-request.declined',
 'notice.published|notice.published',
 'onboarding.digest|onboarding.digest',
 'onehr.competencies-submitted|performance.review-task',
 'onehr.kpi-approval-needed|performance.review-task',
 'onehr.plan-closed|performance.update',
 'onehr.plan-reviewed|performance.update',
 'onehr.plan-shared|performance.review-task',
 'onehr.results-submitted|performance.review-task',
 'onehr.results-to-leader|performance.update',
 'onehr.results-to-person|performance.update',
 'onehr.scorecard-approved|performance.update',
 'onehr.scorecard-returned|performance.update',
 'payroll-batch.closed|payslip.ready',
 // 6e7d2d2f plan point 7: Transaction Submission notices (reviewers on submit/resubmit, the submitter on the outcome).
 'payroll.txn-submission.partly-transferred|payroll.txn-submission.partly-transferred',
 'payroll.txn-submission.rejected|payroll.txn-submission.rejected',
 'payroll.txn-submission.resubmitted|payroll.txn-submission.resubmitted',
 'payroll.txn-submission.returned|payroll.txn-submission.returned',
 'payroll.txn-submission.submitted|payroll.txn-submission.submitted',
 'payroll.txn-submission.transferred|payroll.txn-submission.transferred',
 'peer-feedback-request.created|performance.feedback-request',
 'performance-review.closed|performance.closed',
 'probation.notification-due|probation.notification',
 'profile-change.approved|profile.approved',
 'profile-change.rejected|profile.rejected',
 'readiness.nudge-raised|readiness.nudge',
 'resignation.accepted|resignation.accepted',
 'resignation.rejected|resignation.rejected',
 'reward-access.suspended|rewards.access-suspended',
 'reward-data.final-taken|rewards.data-final',
 'reward-data.sync-failed|rewards.data-sync-failed',
 'reward-unit.data-updated|rewards.data-updated',
 'reward-offcycle.opened|rewards.offcycle-opened',
 'reward-plan.company-added|rewards.plan-company-added',
 'reward-unit.plan-rebound|rewards.plan-rebound',
 'reward-unit.cancelled|rewards.review-cancelled',
 'reward-unit.approved|rewards.approved',
 'reward-unit.final-pool-changed|rewards.final-pool-changed',
 'reward-unit.limits-reapplied|rewards.limits-reapplied',
 'reward-unit.branch-inputs-changed|rewards.branch-inputs-changed',
 'reward-unit.eligibility-changed|rewards.eligibility-changed',
 'reward-unit.preparation-released|rewards.preparation-released',
 'reward-unit.preparation-changed|rewards.preparation-changed',
 'reward-unit.preparation-invalidated|rewards.preparation-invalidated',
 'reward-unit.routed|rewards.review',
 'reward-unit.upload-confirmed|rewards.upload-ready',
 'reward-unit.upload-replaced|rewards.upload-check',
 'rewards-config.changed|rewards.config-changed',
 'teras-loop.action.applied|teras-loop.clock-out-set',
 'teras-loop.cut-off-reminder|teras-loop.cut-off-reminder',
 'teras-loop.employee-digest-queued|teras-loop.employee-digest',
 'teras-loop.request.sent|teras-loop.details-requested',
 'teras-loop.request.withdrawn|teras-loop.details-request-withdrawn',
 'toil.accrued|toil.accrued',
 'toil.converted|toil.converted',
 'toil.lapsed|toil.lapsed',
 // 773bab8f Support Tickets: three desk notices (reader supportDesk) and five to the ticket's writer (subject).
 'support-ticket.submitted|support.desk-new',
 'support-ticket.writer-replied|support.desk-reply',
 'support-ticket.reopened|support.desk-reopened',
 'support-ticket.replied|support.ticket-replied',
 'support-ticket.info-requested|support.ticket-info-requested',
 'support-ticket.resolved|support.ticket-resolved',
 'support-ticket.closed|support.ticket-closed',
 'support-ticket.desk-reopened|support.ticket-reopened',
];

it('executes every actual canonical recipe and independently observes its declared audience/reader binding',async()=>{
 const actualKeys=recipes.map(({eventType,spec})=>eventType+'|'+spec.kind);
 expect(actualKeys.slice().sort()).toEqual(expectedRecipeKeys.slice().sort());expect(new Set(actualKeys).size).toBe(expectedRecipeKeys.length);
 const observed=new Set<string>();
 for(const {eventType,spec}of recipes){
  const state:Probe={calls:[]},value=spec.recipients?await spec.recipients(state,event,eligible(spec)):[subject];
  if(spec.recipientAudience==='reader'){
   expect(value,eventType+':'+spec.kind).toEqual([resolved]);expect(state.calls.map(call=>call.port)).toEqual([spec.recipientPort]);observed.add(spec.recipientPort);
   if(spec.recipientPort==='assessmentReviewTask')expect(state.calls[0].selector).toBe(eventType==='onehr.results-submitted'?'results':eventType==='onehr.competencies-submitted'?'competencies':'plan');
   if(spec.recipientPort==='approvalChase')expect(state.calls[0].selector).toBe(spec.kind==='claim.approval-overdue'?'claim':spec.kind==='attendance.approval-overdue'?'attendance_correction':'replacement_leave');
  }else{expect(state.calls).toEqual([]);expect(value).toEqual(spec.recipientAudience==='none'?[]:[subject]);}
  if(spec.recipientGuard){const denied:Probe={calls:[]};expect(await spec.recipients!(denied,event,{[spec.recipientGuard.field]:spec.recipientGuard.not?true:false})).toEqual([]);expect(denied.calls).toEqual([]);}
 }
 expect([...observed].sort()).toEqual(Object.keys(readers).sort());
});
it('retains exact shared native contract metadata while refusing every unsupported reader in both versions',()=>{
 for(const [version,contract]of [[2,notificationWorkerProjectionContract],[3,notificationWorkerAssessmentContract]]as const){
  expect(contract).toHaveLength(recipes.length);expect(new Set(contract.map(row=>row.eventType+'\0'+row.kind)).size).toBe(recipes.length);
  for(const {eventType,spec}of recipes){
   const expected=spec.recipientAudience!=='reader'||!unsupported.has(spec.recipientPort)&&!(spec.recipientPort==='assessmentReminder'&&version===2);
   expect(contract.find(row=>row.eventType===eventType&&row.kind===spec.kind)).toEqual({eventType,kind:spec.kind,category:spec.category,recipientPort:spec.recipientPort??null,audience:spec.recipientAudience,guard:spec.recipientGuard??null,implemented:expected});
   expect(nativeNotificationRecipeImplemented(spec,version)).toBe(expected);
  }
 }
 expect(Object.keys(nativeNotificationReaderSupport).sort()).toEqual(Object.keys(readers).sort());
 for(const [name,enabled]of Object.entries(nativeNotificationReaderSupport))expect(enabled).toBe(!unsupported.has(name));
});
it('makes all3 follow-ups explicit unsupported readers and preserves command-owned greeting none behavior',async()=>{
 const followups=recipes.filter(row=>row.eventType==='automatic-chase.followup-raised');expect(followups.map(row=>row.spec.kind)).toEqual(['attendance.missing-clock','profile.passport-expiry','lifecycle.step-waiting']);
 for(const {spec}of followups){expect(spec.recipientAudience).toBe('reader');expect(nativeNotificationRecipeImplemented(spec,3)).toBe(false);}
 const greeting=recipes.filter(row=>row.eventType==='employee-home.greeting.sent');expect(greeting).toHaveLength(1);expect(greeting[0].spec.recipientAudience).toBe('none');const state:Probe={calls:[]};expect(await greeting[0].spec.recipients!(state,event,{})).toEqual([]);expect(state.calls).toEqual([]);
});
it('refuses missing/unknown/inconsistent metadata rather than guessing subject or accepting a forged none resolver',()=>{
 for(const value of [{},null,[],{recipientAudience:'other'},{recipientAudience:'reader'},{recipientAudience:'reader',recipientPort:'caller',recipients:port('caller')},{recipientAudience:'reader',recipientPort:'probation'},
  {recipientAudience:'subject',recipientPort:'probation'},{recipientAudience:'subject',recipients:port('caller')},{recipientAudience:'none',recipients:async()=>[]}])expect(()=>assertNotificationRecipeAudience(value,readers)).toThrow();
 expect(()=>assertNotificationRecipeAudience({recipientAudience:'subject'},readers)).not.toThrow();
});

it('says the Rewards data sync is still failing when the night before failed too (88e26a6f, one notice a night)',()=>{
 const selected=createNotificationRegistry(readers)['reward-data.sync-failed'];
 if(!selected||Array.isArray(selected))throw Error('One explicit sync-failed recipe required');
 expect(selected.render({year:2026,klDay:'2026-12-04',attempt:1,stillFailing:false},event)).toMatchObject({severity:'action',title:'Rewards data sync failed',linkPath:'/admin/rewards/data-centre'});
 const again=selected.render({year:2026,klDay:'2026-12-05',attempt:1,stillFailing:true},event);
 expect(again).toMatchObject({severity:'action',title:'Rewards data sync still failing',linkPath:'/admin/rewards/data-centre'});
 expect(again.body).toContain('2026-12-05');
});

it('names the Leave helper that withdrew a request, and only for the database\'s own mandate stamp',()=>{
 const selected=createNotificationRegistry(readers)['leave-request.self-cancelled'];
 if(!selected||Array.isArray(selected))throw Error('One explicit self-cancelled recipe required');
 const facts={leaveTypeName:'Fictional Leave',startDate:'2026-12-21',endDate:'2026-12-22'};
 const person='An employee withdrew their Fictional Leave application (2026-12-21 → 2026-12-22).';
 expect(selected.render(facts,event).body).toBe(person);
 expect(selected.render({...facts,agentAttribution:{v:1,kind:'mandate',agentKey:'leave'}},event).body)
  .toBe("An employee's Leave helper withdrew their Fictional Leave application (2026-12-21 → 2026-12-22).");
 for(const agentAttribution of [null,'leave',{kind:'loop',agentKey:'leave'},{kind:'mandate',agentKey:'other'}])
  expect(selected.render({...facts,agentAttribution},event).body).toBe(person);
});

it('tells the employee which Annual Leave dates an approved sick leave replaced, and HR only of days back in a past leave year (a57a182b)',()=>{
 const registry=createNotificationRegistry(readers),employee=registry['leave-request.replaced'],hr=registry['leave-request.returned-to-closed-year'];
 if(!employee||Array.isArray(employee)||!hr||Array.isArray(hr))throw Error('One explicit recipe each required');
 const facts={leaveTypeName:'Annual Leave',replacedByTypeName:'Medical Leave',dates:['2027-01-12','2027-01-13'],returnedDays:2,unpaidDays:0};
 expect(employee.render(facts,event)).toEqual({severity:'info',title:'Annual Leave replaced',linkPath:`${OWN_LEAVE_LIST_PATH}?request=${event.aggregateId}`,
  body:'Your Medical Leave was approved, so 12-Jan-2027, 13-Jan-2027 were taken out of your Annual Leave. 2 days went back to your balance.'});
 expect(employee.render({...facts,dates:['2027-01-12'],returnedDays:0,unpaidDays:1},event).body).toBe('Your Medical Leave was approved, so 12-Jan-2027 was taken out of your Annual Leave.');
 expect(employee.render({...facts,closedYearDays:1,closedYearEndedOn:'2026-12-31',withdrawnCancellationDates:['2027-01-13','2027-01-14']},event).body)
  .toBe('Your Medical Leave was approved, so 12-Jan-2027, 13-Jan-2027 were taken out of your Annual Leave. 2 days went back to your balance. Of these, 1 day belongs to the leave year that ended on 31-Dec-2026, and the carry forward rule may take it away again. Your request to cancel 13-Jan-2027, 14-Jan-2027 was withdrawn, because some of its dates are no longer in this leave. Ask again for the other dates if you still need to.');
 // Annual Leave that still waits has no type name in the event: its approved dates were taken out, and nothing had been charged yet.
 expect(employee.render({...facts,leaveTypeName:null,returnedDays:0},event).title).toBe('Annual Leave replaced');
 expect(hr.render({...facts,closedYearDays:3,closedYearEndedOn:'2026-12-31'},event)).toEqual({severity:'action',title:'Leave days returned to a past leave year',
  body:"An approved Medical Leave replaced Annual Leave, and 3 day(s) went back to the leave year that ended on 31-Dec-2026. The carry forward rule may take them away again. Check the employee's balance.",
  linkPath:`/admin/leave-config/leave-management?tab=history&emp=${subject}`});
});

const preparationRecipes=[
 {eventType:'reward-unit.preparation-released',port:'rewardPreparationReleased',kind:'rewards.preparation-released',copy:'release'},
 {eventType:'reward-unit.preparation-changed',port:'rewardPreparationChanged',kind:'rewards.preparation-changed',copy:'change'},
 {eventType:'reward-unit.preparation-invalidated',port:'rewardPreparationInvalidated',kind:'rewards.preparation-invalidated',copy:'change'},
] as const;
it('keeps preparation notifications on their exact reader ports and renders no submitted private facts',async()=>{
 const privatePayload={to:'gr',salary:'PRIVATE_SALARY',budget:'PRIVATE_BUDGET',reason:'PRIVATE_REASON'};
 for(const expected of preparationRecipes){
  const calls:unknown[]=[];
  const selected=createNotificationRegistry({...readers,[expected.port]:async(state:Probe,ref:EventRef,p:NotificationPayload)=>{
   calls.push({state,ref,p});return [resolved];
  }})[expected.eventType];
  if(!selected||Array.isArray(selected))throw Error('One explicit preparation recipe required');
  const state:Probe={calls:[]};
  expect(await selected.recipients!(state,event,privatePayload)).toEqual([resolved]);
  expect(calls).toEqual([{state,ref:event,p:privatePayload}]);expect(state.calls).toEqual([]);
  expect(selected.recipientPort).toBe(expected.port);expect(selected.kind).toBe(expected.kind);expect(selected.category).toBe('rewards');
  expect(selected.render(privatePayload,event)).toEqual({severity:'action',title:`rewardsPreparation.${expected.copy}NotificationTitle`,body:`rewardsPreparation.${expected.copy}NotificationBody`,linkPath:`/rewards/${event.aggregateId}`});
  for(const value of ['PRIVATE_SALARY','PRIVATE_BUDGET','PRIVATE_REASON'])expect(JSON.stringify(selected.render(privatePayload,event))).not.toContain(value);
  for(const version of [2,3]as const)expect(nativeNotificationRecipeImplemented(selected,version)).toBe(false);
 }
});
it('does not acknowledge any preparation event when native facts are unimplemented or wrongly claim support',async()=>{
 for(const expected of preparationRecipes)for(const implemented of [false,true]){
  const statements:string[]=[],families:unknown[]=[];let rejectedTransaction=false;
  const transaction=async(strings:TemplateStringsArray,...values:unknown[])=>{
   const query=strings.join('?');statements.push(query);
   if(query.includes('notification_worker.open_batch('))return [{id:event.aggregateId}];
   if(query.includes('notification_worker.events('))return [{event_id:event.id,event_type:expected.eventType,aggregate_id:event.aggregateId,subject_employment_id:subject,payload:{to:'gr'}}];
   if(query.includes('notification_worker.facts(')){families.push(values[2]);return [{value:{known:true,implemented,obsolete:false}}];}
   throw Error('Unexpected native operation before refusal');
  };
  const connection={options:{max:1},begin:async(run:(tx:typeof transaction)=>Promise<unknown>)=>{
   try{return await run(transaction);}catch(error){rejectedTransaction=true;throw error;}
  }} as unknown as Parameters<typeof notificationWorkerProjection>[0];
  await expect(notificationWorkerProjection(connection).projectBatch(event.id,event.aggregateId)).rejects.toBeInstanceOf(UnsupportedNotificationFacts);
  expect(rejectedTransaction).toBe(true);expect(families).toEqual(['meta']);
  expect(statements.some(query=>query.includes('notification_worker.finish_event(')||query.includes('notification_worker.finish_batch(')||query.includes('notification_worker.project('))).toBe(false);
 }
});
it('retains one employee digest recipe and refuses native completion before unsupported digest facts',async()=>{
 const digest=recipes.filter(row=>row.eventType==='teras-loop.employee-digest-queued');
 expect(digest).toHaveLength(1);
 expect(digest[0].spec).toMatchObject({kind:'teras-loop.employee-digest',category:'readiness',recipientAudience:'reader',recipientPort:'employeeLoopDigest'});
 expect(digest[0].spec.render({caseIds:['private-case'],person:'private-person'},event)).toEqual({severity:'action',title:'Your daily action digest',
  body:'Open Today to review the items that need your attention.',linkPath:'/#today-needs-you'});
 for(const version of [2,3]as const)expect(nativeNotificationRecipeImplemented(digest[0].spec,version)).toBe(false);
 const statements:string[]=[];
 const transaction=async(strings:TemplateStringsArray)=>{
  const query=strings.join('?');statements.push(query);
  if(query.includes('notification_worker.open_batch('))return [{id:event.aggregateId}];
  if(query.includes('notification_worker.events('))return [{event_id:event.id,event_type:digest[0].eventType,aggregate_id:subject,subject_employment_id:subject,payload:{}}];
  throw Error('Unsupported digest must refuse before requesting or settling facts');
 };
 const begin=async(run:(tx:typeof transaction)=>Promise<unknown>)=>run(transaction);
 const connection={options:{max:1},begin} as unknown as Parameters<typeof notificationWorkerProjection>[0];
 await expect(notificationWorkerProjection(connection).projectBatch(event.id,event.aggregateId)).rejects.toBeInstanceOf(UnsupportedNotificationFacts);
 expect(statements).toHaveLength(2);
});
