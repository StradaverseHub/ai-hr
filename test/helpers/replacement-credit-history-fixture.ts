/** 939767d3 — a fictional Replacement Credit history holding every kind of movement, written straight into the tables with fixed
 * dates, so what each line must say can be stated in the test. All names are invented. */
import {randomUUID} from 'node:crypto';
import * as schema from '../../db/schema';
import type {ToilAccrualSource,ToilAccrualStatus,ToilWorkedDayKind} from '../../db/schema';
import type {SessionContext} from '../../db/client';
import {adminCtx,createAppUser,owner,type Base} from '../harness';

/** The HR day every reader is asked about. */
export const HISTORY_TODAY='2026-12-15';

export type HistoryPerson={personId:string;employmentId:string;companyId:string;name:string;code:string};
export async function historyPerson(b:Base,companyId:string,name:string,code:string):Promise<HistoryPerson>{
 const [person]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:name,primaryEmail:`rc-${randomUUID().slice(0,8)}@fixture.test`}).returning({id:schema.person.id});
 const [employment]=await owner.db.insert(schema.employment).values({tenantId:b.tenantId,personId:person.id,companyId,employeeCode:code,hiredOn:'2024-01-01'}).returning({id:schema.employment.id});
 return {personId:person.id,employmentId:employment.id,companyId,name,code};
}

type Actor=string|'system'|null;
/** One line of the ledger, with the event written in its transaction. `at` is its instant: 'HH:MM' on `on`, or a full instant. */
export type HistoryLine={on:string;at?:string;days:number;requestId?:string;reason?:string|null;actor?:Actor;type?:string;id?:string};
export type HistoryLot={worked:string;expires:string;source:ToilAccrualSource|null;credit?:HistoryLine;taken?:number;state?:ToilAccrualStatus;days?:number;
 kind?:ToilWorkedDayKind;dayType?:'workday'|'rest_day'|'holiday';note?:string;claimReason?:string;reversed?:HistoryLine&{why:string};settled?:HistoryLine};

export async function replacementTypes(b:Base){
 const rows=await owner.db.insert(schema.leaveType).values([
  {tenantId:b.tenantId,code:'RL',name:'Replacement Leave',role:'replacement'},
  // The type a tenant had before leave types were given a role: found by its code.
  {tenantId:b.tenantId,code:'REPLACEMENT',name:'Replacement Leave (old)',role:null},
 ]).returning({id:schema.leaveType.id});
 return {replacement:rows[0].id,older:rows[1].id};
}

export function historyWriter(b:Base,typeId:string){
 const instant=(line:HistoryLine)=>line.at?.includes('T')?line.at:`${line.on}T${line.at??'09:00'}:00.000Z`;
 async function line(who:HistoryPerson,entry:HistoryLine,subject:{type:string;id:string;event:string}={type:'leave-ledger',id:randomUUID(),event:'leave.recorded'}):Promise<string>{
  // The instant is sent as text: a JavaScript date holds milliseconds, the ledger holds microseconds.
  const [row]=Array.from(await owner.client<{id:string}[]>`insert into leave_ledger (id,tenant_id,employment_id,leave_type_id,entry_type,days,source_request_id,effective_on,reason,created_at)
   values (${entry.id??randomUUID()},${b.tenantId},${who.employmentId},${entry.type??typeId},${entry.days<0?'debit':'accrual'},${entry.days},${entry.requestId??null},${entry.on},${entry.reason??null},${instant(entry)}::text::timestamptz)
   returning id`);
  if(entry.actor)await event(who,entry.actor,instant(entry),subject);
  return row.id;
 }
 async function event(who:HistoryPerson,actor:string,at:string,subject:{type:string;id:string;event:string}){
  await owner.client`insert into domain_event (tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,subject_employment_id,payload,occurred_at)
   values (${b.tenantId},${subject.type},${subject.id},${subject.event},${actor==='system'?'system':'user'},${actor==='system'?null:actor},${who.employmentId},'{}'::jsonb,${at}::text::timestamptz)`;
 }
 async function lot(who:HistoryPerson,p:HistoryLot):Promise<string>{
  const id=randomUUID(),about=(event:string)=>({type:'toil-accrual',id,event});
  const credit=p.credit?await line(who,p.credit,about('toil.accrued')):null;
  const reversed=p.reversed?await line(who,p.reversed,about('toil.reversed')):null;
  const settled=p.settled?await line(who,p.settled,about('toil.expired')):null;
  await owner.db.insert(schema.toilAccrual).values({id,tenantId:b.tenantId,employmentId:who.employmentId,workedDate:p.worked,expiresOn:p.expires,otMinutes:0,accrualBasis:'hours_worked',
   daysCredited:String(p.days??p.credit?.days??1),daysTaken:String(p.taken??0),status:p.state??'active',source:p.source,workedDayKind:p.kind??null,dayType:p.dayType??null,note:p.note??null,
   ledgerEntryId:credit,reversalLedgerEntryId:reversed,reversalReason:p.reversed?.why??null,settledLedgerEntryId:settled,
   ...(p.credit?{createdAt:new Date(instant(p.credit))}:{})});
  if(p.claimReason!==undefined){
   const [request]=await owner.db.insert(schema.replacementLeaveRequest).values({tenantId:b.tenantId,employmentId:who.employmentId,unit:'day',totalDays:'1',reason:p.claimReason,submittedOn:p.worked,status:'approved'}).returning({id:schema.replacementLeaveRequest.id});
   await owner.db.insert(schema.replacementLeaveRequestDate).values({tenantId:b.tenantId,requestId:request.id,subjectEmploymentId:who.employmentId,workedDate:p.worked,days:'1',accrualId:id});
  }
  return id;
 }
 async function leave(who:HistoryPerson,on:string,reason:string|null,status:'approved'|'cancelled'='approved'):Promise<string>{
  const [row]=await owner.db.insert(schema.leaveRequest).values({tenantId:b.tenantId,employmentId:who.employmentId,leaveTypeId:typeId,startDate:on,endDate:on,days:'1',status,reason}).returning({id:schema.leaveRequest.id});
  return row.id;
 }
 return {line,lot,leave,event};
}

export type MixedHistory={types:{replacement:string;older:string};other:string;aina:HistoryPerson;daniel:HistoryPerson;nur:HistoryPerson;hr:HistoryPerson;hrUser:string;ainaUser:string};
/** Aina: one line of every kind, twice over where two sources share a kind. Daniel: the same company. Nur: another company. */
export async function mixedHistory(b:Base):Promise<MixedHistory>{
 const [other]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Sister Sdn Bhd'}).returning({id:schema.company.id});
 const types=await replacementTypes(b),w=historyWriter(b,types.replacement);
 const aina=await historyPerson(b,b.companyId,'Aina Rahman','RC-0067'),daniel=await historyPerson(b,b.companyId,'Daniel Wong','RC-0071');
 const nur=await historyPerson(b,other.id,'Nur Ainaa','RC-0080'),hr=await historyPerson(b,b.companyId,'Farid Osman','RC-0001');
 const hrUser=await createAppUser(b.tenantId,hr.personId,'hr_admin'),ainaUser=await createAppUser(b.tenantId,aina.personId,'employee');
 // Earned, by each source.
 await w.lot(aina,{worked:'2026-01-03',expires:'2026-04-06',source:'employee_request',taken:1,state:'taken',kind:'rest_day',claimReason:'Stock count',credit:{on:'2026-01-06',days:1,actor:hrUser}});
 await w.lot(aina,{worked:'2026-01-31',expires:'2026-12-10',source:'roster',dayType:'workday',credit:{on:'2026-02-02',days:.5,actor:'system'}});
 const attendance=await w.lot(aina,{worked:'2026-02-08',expires:'2027-02-10',source:'auto_approval',taken:.5,kind:'holiday',credit:{on:'2026-02-10',days:1.5,actor:ainaUser}});
 // Two events in one instant: the first written is the one that names who did it.
 await w.event(aina,hrUser,'2026-02-10T09:00:00.000Z',{type:'toil-accrual',id:attendance,event:'toil.noted'});
 // From before a credit recorded its source; reversed since.
 await w.lot(aina,{worked:'2026-02-28',expires:'2026-05-31',source:null,state:'reversed',kind:'off_day',credit:{on:'2026-03-01',days:1,actor:hrUser},reversed:{on:'2026-03-10',days:-1,actor:hrUser,why:'Entered twice'}});
 // Added by HR: one expired, one paid out, one written months later for an earlier date.
 await w.lot(aina,{worked:'2026-03-04',expires:'2026-06-04',source:'hr_manual_grant',state:'lapsed',kind:'rest_day',note:'Event duty',credit:{on:'2026-03-05',days:1,actor:hrUser},settled:{on:'2026-06-05',days:-1,actor:'system'}});
 await w.lot(aina,{worked:'2026-03-05',expires:'2026-06-05',source:'hr_manual_grant',state:'converted_to_pay',kind:'rest_day',note:'System move',credit:{on:'2026-03-06',days:2,actor:hrUser},settled:{on:'2026-06-06',days:-2,actor:'system'}});
 await w.lot(aina,{worked:'2025-12-31',expires:'2027-01-01',source:'hr_manual_grant',kind:'workday',note:'Found on an old form',credit:{on:'2026-01-01',at:'2026-07-01T09:00:00.000Z',days:.5,actor:hrUser}});
 // Used, and used then returned.
 const family=await w.leave(aina,'2026-04-01','Family matter'),noReason=await w.leave(aina,'2026-04-02',null),trip=await w.leave(aina,'2026-04-20','Trip','cancelled');
 await w.line(aina,{on:'2026-04-01',days:-1,requestId:family,actor:ainaUser});
 await w.line(aina,{on:'2026-04-02',days:-.5,requestId:noReason,actor:ainaUser});
 await w.line(aina,{on:'2026-04-20',days:-1,requestId:trip,actor:ainaUser});
 await w.line(aina,{on:'2026-04-20',at:'11:00',days:1,requestId:trip,actor:hrUser});
 // Adjustments from before this screen: a person's words, a machine's code, and nothing at all. Same day, same instant: the id decides.
 await w.line(aina,{id:'00000000-0000-4000-8000-0000000000a1',on:'2026-05-01',days:3,reason:'CNY 2026'});
 await w.line(aina,{id:'00000000-0000-4000-8000-0000000000a2',on:'2026-05-01',days:-.25,reason:'sys:carry_forward_cap',actor:'system'});
 await w.line(aina,{id:'00000000-0000-4000-8000-0000000000a3',on:'2026-05-02',days:.33,reason:''});
 // The older type counts on its own; Annual Leave is no part of this at all.
 await w.line(aina,{type:types.older,on:'2026-02-01',days:2,reason:'Brought forward',actor:hrUser});
 await w.line(aina,{type:b.annualLeaveTypeId,on:'2026-02-01',days:16,actor:hrUser});
 // Daniel's credit is his first; Nur belongs to the other company.
 await w.lot(daniel,{worked:'2026-12-06',expires:'2027-03-06',source:'hr_manual_grant',taken:.5,kind:'off_day',note:'Store opening',credit:{on:'2026-12-08',days:1,actor:hrUser}});
 await w.line(daniel,{on:'2026-12-14',days:-.5,requestId:await w.leave(daniel,'2026-12-14','Errand'),actor:hrUser});
 await w.lot(nur,{worked:'2026-08-31',expires:'2027-08-30',source:'hr_manual_grant',kind:'holiday',note:'Holiday duty',credit:{on:'2026-09-01',days:1,actor:hrUser}});
 await w.lot(nur,{worked:'2026-09-16',expires:'2027-09-15',source:'employee_request',kind:'holiday',claimReason:'Launch day',credit:{on:'2026-09-18',days:2,actor:hrUser}});
 return {types,other:other.id,aina,daniel,nur,hr,hrUser,ainaUser};
}

/** An HR administrator of one company only, who has no other tie to anyone. */
export async function companyAdmin(b:Base,companyId:string):Promise<SessionContext>{
 const userId=await createAppUser(b.tenantId,null,'hr_admin');
 return {...adminCtx(b),userId,personId:null,roles:['hr_admin'],grants:[{role:'hr_admin',companyId}]};
}
