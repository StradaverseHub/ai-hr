/** Board 9f7e15ef, stage 2 — how one overtime application for several dates is approved, told and withdrawn.
 *
 *  - ONE CARD, made only of the dates the approvals list already gave this reader; every date is decided by itself, so some can
 *    be approved and others rejected, through every level.
 *  - ONE NOTICE for the application and level: on submission, on escalation and for an overdue reminder.
 *  - A PERSON WHO MAY NOT SEE a date learns nothing of it, and one who may see none learns nothing of the application.
 *  - THE FILE belongs to the application and opens from each date the reader may see. */
import {and,eq,inArray} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {agentContext,agentSwitchStatesTx,attributedEnablements,ensureAgentPrincipal} from '../core/agent-principal';
import {cancelPlannedOvertime,decideAttendanceCorrection,getAttendanceCorrectionAttachment,listAttendanceCorrections,myAttendanceCorrections,requestAttendanceCorrection} from '../core/attendance';
import {attendanceApplicationDetail} from '../core/attendance-application-history';
import {saveAttendanceWorkflow} from '../core/attendance-workflow';
import {sweepAttendanceWorkflowEscalations} from '../core/attendance-workflow-escalation';
import {engineWorkingDayCalendar,runApprovalChasers} from '../core/automatic-chasers';
import {resolveEntitlementsTx} from '../core/entitlements';
import {dispatchNotifications} from '../core/notifications';
import {withdrawOvertimeApplication} from '../packs/attendance/service';
import {formatDmy} from '../lib/date-display';
import type {AttendanceV4Level} from '../lib/attendance-workflow-v4';
import {overtimeApplicationGroups} from '../app/approvals/overtime-application-card';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';
import {configureAttendanceSubmissionFixtures} from './helpers/attendance-submission-fixture';
import {actor,applications,applied,corrections,day,level,named,overtimeWorkflow,reports,shifts,superior,worker,workflowRequestOf,type Actor} from './helpers/overtime-application-fixture';

let b:Base;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();await configureAttendanceSubmissionFixtures(b);await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'notifications','active');});

const PDF={fileName:'fictional.pdf',mimeType:'application/pdf',content:Buffer.from('%PDF-1.4 fictional evidence')};
/** An employee, their superior and two levels: the superior, then a named HR administrator. */
async function twoLevels(first:Partial<AttendanceV4Level>={}){
 const kit=await shifts(b),me=await worker(b,'Fictional applicant',kit.day.id),boss=await actor(b,'Fictional superior',{role:'manager'}),hr=await actor(b,'Fictional deciding HR',{role:'hr_admin'}),stranger=await actor(b,'Fictional other manager',{role:'manager'});
 await reports(b,me,boss);
 await saveAttendanceWorkflow(adminCtx(b),overtimeWorkflow(b,[me],[level([superior(1)],first),level([named(hr)])]));
 return{kit,me,boss,hr,stranger};
}
/** One request whose second level is given to somebody else. */
async function secondApproverOf(correctionId:string,to:Actor){
 const request=await workflowRequestOf(correctionId),previous=request.stages[1].approvers[0];
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  await tx`insert into attendance_workflow_participant_reassignment(tenant_id,request_id,stage_index,participant_slot,previous_assigned,assigned,reason,actual_user_id,actual_person_id,actual_actor_name)
   values(${b.tenantId}::uuid,${request.id}::uuid,1,'1:0',${JSON.stringify(previous)}::text::jsonb,${JSON.stringify({...previous,employmentId:to.employmentId,personId:to.personId,userId:to.userId,name:to.name})}::text::jsonb,'Fictional change of approver',${b.adminUserId}::uuid,${to.personId}::uuid,'Fictional administrator')`;
 });
}
const decide=(who:Actor,correctionId:string,stage:number,decision:'approved'|'rejected'='approved')=>decideAttendanceCorrection(who.ctx,{correctionId,decision,expectedStageIndex:stage,expectedParticipantSlot:`${stage}:0`,...(decision==='rejected'?{rejectReason:'Fictional rejection'}:{})});
/** What the approvals page builds its cards from. */
const queue=async(who:Actor)=>overtimeApplicationGroups(await listAttendanceCorrections(who.ctx,{status:'pending'}));
const datesOf=(rows:readonly {attendanceDate:string}[])=>rows.map(row=>row.attendanceDate);
const notices=async(who:Actor,kinds:readonly string[])=>(await owner.db.select().from(s.notification).where(and(eq(s.notification.recipientEmploymentId,who.employmentId),inArray(s.notification.kind,[...kinds])))).map(row=>({title:row.title,body:row.body,linkPath:row.linkPath}));

describe('one card, one decision per date',()=>{
 it('the superior approves two dates and rejects one; the next level sees only what reached it and decides the same way',async()=>{
  const {me,boss,hr}=await twoLevels(),dates=[day(10),day(11),day(12)];
  const {applicationId,correctionIds}=await applied(me,dates[0],dates[2],dates);
  const card=await queue(boss);
  expect(card.applications).toHaveLength(1);expect(card.others).toEqual([]);
  expect(datesOf(card.applications[0])).toEqual(dates);
  expect(new Set(card.applications[0].map(row=>row.overtimeApplicationId))).toEqual(new Set([applicationId]));
  await decide(boss,correctionIds[0],0);await decide(boss,correctionIds[2],0);await decide(boss,correctionIds[1],0,'rejected');
  expect((await queue(boss)).applications.flat().filter(row=>row.canDecide)).toEqual([]);
  const next=await queue(hr);
  expect(next.applications.map(datesOf)).toEqual([[dates[0],dates[2]]]);
  await decide(hr,correctionIds[0],1);
  // One date left of the card is an ordinary row again.
  const last=await queue(hr);
  expect(last.applications).toEqual([]);expect(datesOf(last.others)).toEqual([dates[2]]);
  await decide(hr,correctionIds[2],1,'rejected');
  expect((await corrections(me.employmentId)).map(row=>[row.attendanceDate,row.status])).toEqual([[dates[0],'approved'],[dates[1],'rejected'],[dates[2],'rejected']]);
 },90_000);

 it('groups rows by application in date order and leaves every other row as it was',()=>{
  const row=(id:string,overtimeApplicationId:string|null,attendanceDate:string)=>({id,overtimeApplicationId,attendanceDate});
  const rows=[row('5',null,'2026-06-09'),row('2','a','2026-06-02'),row('4','b','2026-06-04'),row('1','a','2026-06-01'),row('3',null,'2026-06-03')];
  const grouped=overtimeApplicationGroups(rows);
  expect(grouped.applications.map(list=>list.map(r=>r.id))).toEqual([['1','2']]);
  expect(grouped.others.map(r=>r.id)).toEqual(['5','4','3']);
 });
});

describe('a long list of requests',()=>{
 it('shows an application whole when the newest 100 requests end inside it, and only then reads more',async()=>{
  const {me,boss,stranger}=await twoLevels(),dates=[10,11,12,13,14].map(day),{applicationId}=await applied(me,dates[0],dates[4],dates);
  await owner.client.begin(async tx=>{
   // Plain rows, newer than the application: what is under test is the list, not how a request is filed.
   await tx`set local session_replication_role = replica`;
   await tx`insert into attendance_correction(tenant_id,employment_id,attendance_date,requested_ot_minutes,planned_start_time,planned_end_time,reason,request_kind,created_at)
    select ${b.tenantId}::uuid,${me.employmentId}::uuid,${day(30)}::date+n,60,'17:30','18:30','Fictional newer request','self_overtime',now()+interval '1 minute' from generate_series(0,97) n`;
  });
  const rows=await listAttendanceCorrections(boss.ctx,{status:'pending'}),of=rows.filter(row=>row.overtimeApplicationId===applicationId);
  expect([rows.length,new Set(rows.map(row=>row.id)).size,datesOf(of).sort()]).toEqual([103,103,dates]);
  expect(datesOf(overtimeApplicationGroups(rows).applications[0])).toEqual(dates);
  // Only what the reader may see is ever read more of.
  expect(await listAttendanceCorrections(stranger.ctx,{status:'pending'})).toEqual([]);
 },90_000);
});

describe('who learns what',()=>{
 it('another manager sees no date, no card and no application, and cannot decide or open the file',async()=>{
  const {me,stranger}=await twoLevels(),dates=[day(10),day(11)];
  const {correctionIds}=await applied(me,dates[0],dates[1],dates,{attachment:PDF});
  expect(await listAttendanceCorrections(stranger.ctx,{status:'pending'})).toEqual([]);
  expect(await withTenant(stranger.ctx,tx=>tx.select().from(s.overtimeApplication))).toEqual([]);
  expect(await withTenant(stranger.ctx,tx=>tx.select({id:s.attendanceCorrectionAttachment.id}).from(s.attendanceCorrectionAttachment))).toEqual([]);
  for(const id of correctionIds)expect(await getAttendanceCorrectionAttachment(stranger.ctx,id)).toBeNull();
  await expect(decide(stranger,correctionIds[0],0)).rejects.toThrow();
 },60_000);

 it('an approver named on a later level is shown what three separate requests show today, and no more',async()=>{
  const kit=await shifts(b),me=await worker(b,'Fictional applicant',kit.day.id),single=await worker(b,'Fictional other applicant',kit.day.id);
  const boss=await actor(b,'Fictional superior',{role:'manager'}),head=await actor(b,'Fictional department head'),hr=await actor(b,'Fictional last HR',{role:'hr_admin'});
  await reports(b,me,boss);await reports(b,single,boss);
  await saveAttendanceWorkflow(adminCtx(b),overtimeWorkflow(b,[me,single],[level([superior(1)]),level([named(head)]),level([named(hr)])]));
  const dates=[day(10),day(11),day(12)],{applicationId,correctionIds}=await applied(me,dates[0],dates[2],dates,{attachment:PDF});
  const separate:string[]=[];
  for(const date of dates)separate.push((await requestAttendanceCorrection(single.ctx,{employmentId:single.employmentId,date,requestedOtMinutes:120,plannedStartTime:'17:30',plannedEndTime:'19:30',reason:'Fictional overtime',requestKind:'self_overtime'})).correctionId);
  await decide(boss,correctionIds[1],0);await decide(boss,separate[1],0);
  const rows=await listAttendanceCorrections(head.ctx,{status:'pending'}),of=(who:Actor)=>rows.filter(row=>row.employmentId===who.employmentId).map(row=>[row.attendanceDate,row.canDecide]).sort();
  // The route names this person from the start, so the existing read rule shows them each request before their turn. One
  // application adds nothing to that: the same dates, and only the one that has reached them is theirs to decide.
  expect(of(single)).toEqual([[dates[0],false],[dates[1],true],[dates[2],false]]);
  expect(of(me)).toEqual(of(single));
  const {applications:cards,others}=overtimeApplicationGroups(rows);
  expect(cards.map(datesOf)).toEqual([dates]);expect(datesOf(others).sort()).toEqual(dates);
  // The application row holds the whole period, so it is not theirs to read.
  expect(await withTenant(head.ctx,tx=>tx.select().from(s.overtimeApplication).where(eq(s.overtimeApplication.id,applicationId)))).toEqual([]);
  // Their notice names their own date only.
  await dispatchNotifications(adminCtx(b),{});
  const told=await owner.db.select().from(s.notification).where(eq(s.notification.recipientEmploymentId,head.employmentId));
  for(const n of told)for(const other of [dates[0],dates[2]]){expect(n.body).not.toContain(formatDmy(other));expect(n.body).not.toContain(other);}
 },90_000);

 it('an approver outside the reporting line, reached by one date only, sees that date and nothing of the others',async()=>{
  const kit=await shifts(b),me=await worker(b,'Fictional applicant',kit.day.id),boss=await actor(b,'Fictional superior',{role:'manager'}),head=await actor(b,'Fictional department head'),other=await actor(b,'Fictional other head');
  await reports(b,me,boss);
  await saveAttendanceWorkflow(adminCtx(b),overtimeWorkflow(b,[me],[level([superior(1)]),level([named(other)])]));
  const dates=[day(10),day(11),day(12)],{applicationId,correctionIds}=await applied(me,dates[0],dates[2],dates,{attachment:PDF});
  // Every date starts on the same route. Here one date has another second approver than the rest, which is the only way the
  // people who may read its dates can differ.
  await secondApproverOf(correctionIds[1],head);
  await decide(boss,correctionIds[1],0);
  const rows=await listAttendanceCorrections(head.ctx,{status:'pending'}),mine=rows.filter(row=>row.canDecide);
  expect(datesOf(mine)).toEqual([dates[1]]);
  // Whatever this approver is shown is built from these rows: neither the other dates nor how many there are is in them.
  const grouped=overtimeApplicationGroups(rows);
  expect(grouped.applications).toEqual([]);
  expect(JSON.stringify(grouped)).not.toContain(dates[0]);expect(JSON.stringify(grouped)).not.toContain(dates[2]);
  // The application row holds the whole period, so it is not theirs to read.
  expect(await withTenant(head.ctx,tx=>tx.select().from(s.overtimeApplication).where(eq(s.overtimeApplication.id,applicationId)))).toEqual([]);
  // The file was sent with the first date; it opens from the date that is theirs, and from no other.
  expect((await getAttendanceCorrectionAttachment(head.ctx,correctionIds[1]))?.fileName).toBe('fictional.pdf');
  for(const id of [correctionIds[0],correctionIds[2]])expect(await getAttendanceCorrectionAttachment(head.ctx,id)).toBeNull();
  expect(mine[0].hasAttachment).toBe(true);
  // Their notice names their own date only.
  await dispatchNotifications(adminCtx(b),{});
  const told=await owner.db.select().from(s.notification).where(eq(s.notification.recipientEmploymentId,head.employmentId));
  for(const n of told)for(const other of [dates[0],dates[2]]){expect(n.body).not.toContain(formatDmy(other));expect(n.body).not.toContain(other);}
 },90_000);

 it('the file opens from every date for the employee and their superior, and is stored once',async()=>{
  const {me,boss,hr}=await twoLevels(),dates=[day(10),day(11),day(12)];
  const {correctionIds}=await applied(me,dates[0],dates[2],dates,{attachment:PDF});await applied(me,day(20),day(20),[day(20)]);
  expect(await owner.db.select({id:s.attendanceCorrectionAttachment.id}).from(s.attendanceCorrectionAttachment)).toHaveLength(1);
  for(const who of [me,boss])for(const id of correctionIds)expect((await getAttendanceCorrectionAttachment(who.ctx,id))?.content).toEqual(PDF.content);
  // Every list says so for each of the dates, and for no other request.
  const shown=(rows:readonly {attendanceDate:string;hasAttachment:boolean}[])=>rows.map(row=>[row.attendanceDate,row.hasAttachment]).sort(),expected=[...dates.map(date=>[date,true]),[day(20),false]];
  expect(shown(await listAttendanceCorrections(boss.ctx,{status:'pending'}))).toEqual(expected);
  expect(shown(await myAttendanceCorrections(me.ctx,me.employmentId))).toEqual(expected);
  for(const id of correctionIds)expect((await attendanceApplicationDetail(hr.ctx,[b.companyId],id))?.hasAttachment).toBe(true);
 },60_000);
});

describe('one notice for the application and level',()=>{
 it('on submission: one notice names the dates and the total; a single request keeps its own words',async()=>{
  const {me,boss,hr,stranger}=await twoLevels(),dates=[day(10),day(12),day(13)];
  await applied(me,day(10),day(14),dates);
  await dispatchNotifications(adminCtx(b),{});
  expect(await notices(boss,['attendance.ot-requested'])).toEqual([{title:'Overtime plan awaiting approval',linkPath:'/approvals',
   body:`An overtime application for 3 dates, ${formatDmy(day(10))} to ${formatDmy(day(13))} (6.0 hours in total), is waiting for your approval.`}]);
  for(const who of [hr,stranger,me])expect(await notices(who,['attendance.ot-requested'])).toEqual([]);
  await applied(me,day(20),day(20),[day(20)]);
  await dispatchNotifications(adminCtx(b),{});
  const both=await notices(boss,['attendance.ot-requested']);
  expect(both).toHaveLength(2);
  expect(both.filter(n=>!/3 dates/.test(n.body))[0].body).not.toMatch(/dates/);
 },90_000);

 async function backdate(ids:readonly string[],days:number){
  await owner.client.begin(async tx=>{await tx`set local session_replication_role = replica`;
   for(const id of ids)await tx`update attendance_workflow_request set escalate_on=escalate_on-${days}::integer,stage_reached_at=stage_reached_at-make_interval(days=>${days}::integer) where correction_id=${id}::uuid and escalate_on is not null`;});
 }
 const system=():SessionContext=>({...adminCtx(b),userId:undefined});
 it('on escalation: every date moves on, the next level is told once, and again only for a date that is alone by then',async()=>{
  const {me,hr}=await twoLevels({escalateAfterDays:3}),dates=[day(10),day(11),day(12)];
  const {correctionIds}=await applied(me,dates[0],dates[2],dates);
  await backdate(correctionIds,4);
  expect(await sweepAttendanceWorkflowEscalations(system(),{})).toMatchObject({escalated:3});
  await dispatchNotifications(adminCtx(b),{});
  const kinds=(await owner.db.select({kind:s.notification.kind}).from(s.notification).where(eq(s.notification.recipientEmploymentId,hr.employmentId))).map(row=>row.kind);
  expect(kinds).toHaveLength(1);
 },90_000);
 it('an escalation whose first date was decided before it was told still tells about the others, once',async()=>{
  const {me,hr}=await twoLevels({escalateAfterDays:3}),dates=[day(10),day(11),day(12)];
  const {correctionIds}=await applied(me,dates[0],dates[2],dates);
  await backdate(correctionIds,4);await sweepAttendanceWorkflowEscalations(system(),{});
  const events=await owner.db.select({id:s.domainEvent.aggregateId}).from(s.domainEvent).where(eq(s.domainEvent.eventType,'attendance-workflow.stage.escalated')).orderBy(s.domainEvent.sequence);
  expect(events).toHaveLength(3);
  await decide(hr,events[0].id,1);
  await dispatchNotifications(adminCtx(b),{});
  expect(await owner.db.select({id:s.notification.id}).from(s.notification).where(eq(s.notification.recipientEmploymentId,hr.employmentId))).toHaveLength(1);
 },90_000);

 /** Ten days pass, and the reminders of overdue approvals are written. */
 async function remind(){
  await owner.client.begin(async tx=>{await tx`set local session_replication_role = replica`;
   await tx`update attendance_correction set created_at=created_at-interval '10 days'`;await tx`update attendance_workflow_request set stage_reached_at=stage_reached_at-interval '10 days'`;
   await tx`update attendance_workflow_participant_decision set decided_at=decided_at-interval '10 days'`;});
  const key='notifications.approval_chasers_enabled';
  await owner.db.insert(s.domainEvent).values({tenantId:b.tenantId,aggregateType:'tenant-setting',aggregateId:b.tenantId,eventType:'tenant-setting.changed',actorType:'user',actorId:b.adminUserId,payload:{key,value:true}});
  await setSetting(b.tenantId,key,true);
  const principal=await ensureAgentPrincipal(owner.db,b.tenantId),entitlements=await owner.db.transaction(tx=>resolveEntitlementsTx(tx,b.tenantId)),bare=agentContext(b.tenantId,principal,entitlements);
  const agent=agentContext(b.tenantId,principal,entitlements,attributedEnablements(await withTenant(bare,tx=>agentSwitchStatesTx(tx,bare))));
  return(await runApprovalChasers(agent,{calendar:engineWorkingDayCalendar(adminCtx(b))})).byAction['approvals.attendance.chase'];
 }
 it('an overdue reminder leaves nobody out: two people must approve, and each has approved another date',async()=>{
  const kit=await shifts(b),me=await worker(b,'Fictional applicant',kit.day.id),one=await actor(b,'Fictional first approver'),two=await actor(b,'Fictional second approver');
  await saveAttendanceWorkflow(adminCtx(b),overtimeWorkflow(b,[me],[level([named(one,two)],{mode:'all_required'})]));
  const dates=[day(10),day(11)],{correctionIds}=await applied(me,dates[0],dates[1],dates);
  const slots=(await workflowRequestOf(correctionIds[0])).stages[0].approvers as {slot:string;employmentId:string}[],slotOf=(who:Actor)=>slots.find(a=>a.employmentId===who.employmentId)!.slot;
  await decideAttendanceCorrection(one.ctx,{correctionId:correctionIds[0],decision:'approved',expectedStageIndex:0,expectedParticipantSlot:slotOf(one)});
  await decideAttendanceCorrection(two.ctx,{correctionId:correctionIds[1],decision:'approved',expectedStageIndex:0,expectedParticipantSlot:slotOf(two)});
  expect((await corrections(me.employmentId)).map(row=>row.status)).toEqual(['pending','pending']);
  expect(await remind()).toMatchObject({sent:2});
  await dispatchNotifications(adminCtx(b),{});
  // The first date waits for the second person and the second date for the first: each is told once.
  for(const who of [one,two])expect(await notices(who,['attendance.approval-overdue']),who.name).toHaveLength(1);
 },90_000);
 it('for an overdue reminder: one notice for the application, and the reminders of other requests are not touched',async()=>{
  const {me,boss,kit}=await twoLevels(),other=await worker(b,'Fictional second applicant',kit.day.id),dates=[day(10),day(11),day(12)];
  await reports(b,other,boss);
  await saveAttendanceWorkflow(adminCtx(b),overtimeWorkflow(b,[other],[level([superior(1)])]));
  await applied(me,dates[0],dates[2],dates);await applied(other,dates[0],dates[0],[dates[0]]);await applied(other,dates[1],dates[1],[dates[1]]);
  expect(await remind()).toMatchObject({sent:5});
  await dispatchNotifications(adminCtx(b),{});
  // One for the application of three dates, one for each of the two applications with one date.
  expect(await notices(boss,['attendance.approval-overdue'])).toHaveLength(3);
 },90_000);
});

describe('withdrawing the application',()=>{
 it('withdraws every date that still can be and says how many stay; decided dates keep their decision',async()=>{
  const {me,boss,hr}=await twoLevels(),dates=[day(10),day(11),day(12),day(13)];
  const {applicationId,correctionIds}=await applied(me,dates[0],dates[3],dates);
  await decide(boss,correctionIds[0],0,'rejected');
  await decide(boss,correctionIds[1],0);await decide(hr,correctionIds[1],1);
  expect(await withdrawOvertimeApplication(me.ctx,{applicationId})).toEqual({withdrawn:3,kept:0});
  expect((await corrections(me.employmentId)).map(row=>row.status)).toEqual(['rejected','cancelled','cancelled','cancelled']);
  await expect(withdrawOvertimeApplication(me.ctx,{applicationId})).rejects.toThrow();
  // The dates are free again.
  await applied(me,dates[0],dates[3],dates);
  expect(await applications(me.employmentId)).toHaveLength(2);
 },90_000);
 it('an approved date that has passed stays, and is counted',async()=>{
  const {me,boss,hr}=await twoLevels(),dates=[day(10),day(11)];
  const {applicationId,correctionIds}=await applied(me,dates[0],dates[1],dates);
  await decide(boss,correctionIds[0],0);await decide(hr,correctionIds[0],1);
  expect(await withdrawOvertimeApplication(me.ctx,{applicationId,today:day(11)})).toEqual({withdrawn:1,kept:1});
  expect((await corrections(me.employmentId)).map(row=>row.status)).toEqual(['approved','cancelled']);
 },90_000);
 it('only the employee withdraws, date by date as before or all together; HR and the superior are refused',async()=>{
  const {me,boss,hr}=await twoLevels(),dates=[day(10),day(11),day(12)];
  const {applicationId,correctionIds}=await applied(me,dates[0],dates[2],dates);
  for(const who of [boss,hr])await expect(withdrawOvertimeApplication(who.ctx,{applicationId})).rejects.toThrow();
  await expect(withdrawOvertimeApplication(me.ctx,{applicationId:'not-an-id'})).rejects.toThrow();
  expect((await corrections(me.employmentId)).map(row=>row.status)).toEqual(['pending','pending','pending']);
  await cancelPlannedOvertime(me.ctx,{correctionId:correctionIds[1]});
  expect((await corrections(me.employmentId)).map(row=>row.status)).toEqual(['pending','cancelled','pending']);
  expect((await queue(boss)).applications.map(datesOf)).toEqual([[dates[0],dates[2]]]);
  expect(await withdrawOvertimeApplication(me.ctx,{applicationId})).toEqual({withdrawn:2,kept:0});
  // Each date left its own history.
  const events=await owner.db.select({id:s.domainEvent.aggregateId}).from(s.domainEvent).where(eq(s.domainEvent.eventType,'attendance-correction.cancelled'));
  expect(events.map(event=>event.id).sort()).toEqual([...correctionIds].sort());
  expect(await workflowRequestOf(correctionIds[0])).toBeTruthy();
 },90_000);
});
