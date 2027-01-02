/** Board 77cc26d7, step 2 — what the digest of a closed date is made of (app.attendance_source_digests, migration 11230).
 *
 * The digest tells changed attendance from a changed setting, so it names its columns. Each column of the ten tables has a decision here:
 *   counted  its value is in the digest, because another value can give the day another result;
 *   finds    it only says which row belongs to the date, or whether the row counts at all;
 *   left     it gives no other result: a note, who did it and when, where a clocking was made, what Payroll or Leave keeps for itself.
 * A new column fails the first test until somebody decides on it. All names are invented. */
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant} from '../db/client';
import {closeAll,migrateTestDb,owner} from './harness';
import {approvedLeave,clocked,deductionBase,may,worker,type Deductions} from './helpers/attendance-deduction-fixture';

const geo=['lat','lng','clocking_location_id','distance_m','geofence_status','radius_m','method'];
const AGENT=['agent_action_id','agent_asked_by_user_id','agent_worker_id','agent_principal_id','agent_sponsor_user_id','agent_asked_by'];
type Decision={counted:string[];finds:string[];left:string[]};
const DECIDED:Record<string,Decision>={
 attendance:{counted:['status','absence_reason','day_type','check_in_at','check_out_at','worked_minutes','ot_minutes','late_minutes','early_out_minutes','under_minutes','late_deduct_minutes','early_out_deduct_minutes','ot_flat_minutes','ot00_minutes','ot10_minutes','ot15_minutes','ot20_minutes','ot30_minutes','calc_trace','attested_work_correction_id','attested_work_context'],
  finds:['id','tenant_id','employment_id','attendance_date'],left:['created_at','remarks',...geo.flatMap(name=>[`check_in_${name}`,`check_out_${name}`])]},
 attendance_punch:{counted:['punch_at','direction'],finds:['id','tenant_id','employment_id','attendance_date','voided_at'],left:['created_at','attendance_id','clock_capture_id','voided_by','void_reason',...geo]},
 attendance_correction:{counted:['status','request_kind','admin_amendment','proposed_check_in','proposed_check_out','requested_ot_minutes','approved_ot_minutes','ot_approval_method','planned_start_time','planned_end_time','applied_at','decided_at','cancelled_at','cancellation_kind','removal_punch_id','clock_changes','auto_preplanned_shift_id','overtime_application_id'],
  finds:['id','tenant_id','employment_id','attendance_date'],left:['created_at','reason','ot_reason_category','remark','cancelled_by_user_id','cancellation_reason','reject_reason','original_clock_snapshot','decided_by_employment_id','submitted_by_user_id','submitted_by_person_id','submitted_by_name',...AGENT]},
 attendance_day_adjustment:{counted:['shift_id','day_kind','manual_ot_rows'],finds:['id','tenant_id','employment_id','attendance_date'],left:['version','reason','updated_by','updated_at']},
 attendance_overtime_source:{counted:['company_id','attendance_id','current_calculation_id','revision'],finds:['id','tenant_id','employment_id','attendance_date'],left:['created_at']},
 roster_assignment:{counted:['shift_id','is_rest_day'],finds:['id','tenant_id','employment_id','shift_date'],left:['created_at','note','updated_at']},
 toil_accrual:{counted:[],finds:['id','tenant_id','employment_id','worked_date','status'],left:['created_at','day_type','ot_minutes','days_credited','days_taken','accrual_basis','requested_on','approved_on','expires_on','expiry_rule','carry_forward_at_year_end','expiry_action','first_schedule_consent','source','worked_day_kind','dated_credit','note','remarks','reversed_at','reversal_reason',
  'reversal_ledger_entry_id','settled_ledger_entry_id','policy_id','ledger_entry_id','taken_by_request_id','updated_at']},
 leave_request:{counted:['leave_type_id','start_date','end_date','days','duration_type','half_day_edge','half_shift_full_deduction','hours','from_time','to_time'],finds:['id','tenant_id','employment_id','status'],left:['created_at','reason','employee_remark','parent_group_id','unpaid_consent_at','unpaid_consent_by','surviving_children','confinement_date','allowance_eligible',
  'event_date','unpaid_days','decided_by_employment_id','decided_at','external_reference','entitlement_year','submitted_on','imported_history','approval_cc','leave_reason_id','resubmitted_from_id','submitted_by_user_id','submitted_by_employment_id','decided_acting_mode','decided_on_behalf_of_employment_id','decided_by_user_id',
  // 11220: only a cancelled application carries it (leave_request_replaced_by_cancelled), and cancelled leave is not in the digest. The date is
  // told by what it lost, the approved leave, and by what it got, the leave that took it; the test below replaces one.
  'replaced_by_request_id']},
 leave_request_date:{counted:['leave_request_id','days'],finds:['id','tenant_id','subject_employment_id','leave_date','status'],left:['created_at','reject_reason','decided_by_employment_id','decided_at']},
 employment_shift_arrangement:{counted:['shift_type','shift_id'],finds:['id','tenant_id','employment_id','valid_from','superseded_at'],left:['created_at','valid_to','created_by']},
};
const TABLES=Object.keys(DECIDED);
let f:Deductions,id:string;
beforeAll(migrateTestDb);
beforeEach(async()=>{f=await deductionBase();id=(await worker(f,{ruleId:null,name:'Fictional digest'})).employmentId;await clocked(f,id,may(4),'09:10','18:00');},120_000);
afterAll(closeAll);

const DAYS=[may(4),may(5)];
const digests=()=>withTenant(f.ctx,async tx=>Array.from(await tx.execute<{date:string;digest:string}>(sql`select attendance_date::text as date,digest from app.attendance_source_digests(array[${id}::uuid,${id}::uuid],array[${DAYS[0]}::date,${DAYS[1]}::date]) order by 1`)).map(found=>found.digest));

describe('77cc26d7 · the digest of a closed date names its columns',()=>{
 it('every column of the ten tables has a decision, and the function counts exactly the ones that were decided',async()=>{
  const columns=await owner.client<{table:string;column:string}[]>`select table_name::text as "table",column_name::text as "column" from information_schema.columns where table_schema='public' and table_name::text=any(${TABLES}::text[])`;
  const [{source}]=await owner.client<{source:string}[]>`select prosrc as source from pg_proc where oid='app.attendance_source_digests(uuid[],date[])'::regprocedure`,branches=source.slice(source.indexOf('fact AS (')).split('UNION ALL');
  expect(source,'no whole row, which would change with the table').not.toMatch(/to_jsonb|row_to_json/);
  for(const table of TABLES){
   const {counted,finds,left}=DECIDED[table],all=[...counted,...finds,...left];expect(new Set(all).size,`${table}: one decision for each column`).toBe(all.length);
   expect([...all].sort(),`${table}: decide whether the new column gives the day another result (app.attendance_source_digests)`).toEqual(columns.filter(found=>found.table===table).map(found=>found.column).sort());
   const branch=branches.filter(text=>new RegExp(`\\b(?:FROM|JOIN) public\\.${table} `).test(text));expect(branch,table).toHaveLength(1);
   const alias=new RegExp(`public\\.${table} (\\w+)`).exec(branch[0])![1],used=new Set([...branch[0].matchAll(new RegExp(`\\b${alias}\\.(\\w+)`,'g'))].map(match=>match[1]));
   expect([...used].sort(),table).toEqual([...counted,...finds].sort());
   const value=branch[0].slice(branch[0].indexOf('jsonb_build_array('),branch[0].search(/\n\s*FROM /));
   for(const column of counted)expect(value,`${table}.${column}`).toMatch(new RegExp(`\\b${alias}\\.${column}\\b`));
  }
 });

 it('a column that a later release adds changes no digest',async()=>{
  await approvedLeave(f,id,{from:may(5),type:'full_day'});const before=await digests(),TAKEN_BACK=new Error('taken back on purpose');let after:string[]=[];
  await owner.client.begin(async tx=>{
   await tx`select set_config('app.tenant_id',${f.b.tenantId},true)`;
   for(const table of TABLES)await tx.unsafe(`alter table ${table} add column fictional_later text not null default 'Fictional'`);
   after=(await tx<{digest:string}[]>`select digest from app.attendance_source_digests(array[${id}::uuid,${id}::uuid],array[${DAYS[0]}::date,${DAYS[1]}::date]) order by attendance_date`).map(found=>found.digest);
   throw TAKEN_BACK;
  }).catch(error=>{if(error!==TAKEN_BACK)throw error;});
  expect(new Set(before).size).toBe(2);expect(after).toEqual(before);
 });

 it('leave that other leave replaced is told by the dates it lost; which leave took them changes nothing more',async()=>{
  const annual=await approvedLeave(f,id,{from:may(5),type:'full_day'}),taker=await approvedLeave(f,id,{from:may(20),type:'full_day'}),[monday,tuesday]=await digests();
  await owner.client`update leave_request set status='cancelled' where id=${annual}::uuid`;const lost=await digests();expect(lost[0]).toBe(monday);expect(lost[1]).not.toBe(tuesday);
  await owner.client`update leave_request set replaced_by_request_id=${taker}::uuid where id=${annual}::uuid`;expect(await digests()).toEqual(lost);
 });

 it('a note, a place or who decided changes nothing; a time, a minute or the length of leave does, and only for its own date',async()=>{
  const leave=await approvedLeave(f,id,{from:may(5),type:'full_day'}),[monday,tuesday]=await digests();
  await owner.client`update attendance set remarks='Fictional note',check_in_lat=3.1,check_in_lng=101.6,check_in_method='web' where employment_id=${id}::uuid`;
  await owner.client`update attendance_punch set lat=3.1,lng=101.6 where employment_id=${id}::uuid`;
  await owner.client`update leave_request set reason='Fictional reason',decided_at=now(),external_reference='FICT/1' where id=${leave}::uuid`;
  expect(await digests()).toEqual([monday,tuesday]);
  await owner.client`update leave_request set duration_type='half_day_am',days=0.5 where id=${leave}::uuid`;const shorter=await digests();expect(shorter[0]).toBe(monday);expect(shorter[1]).not.toBe(tuesday);
  await owner.client`update attendance set late_minutes=late_minutes+1 where employment_id=${id}::uuid`;const later=await digests();expect(later[0]).not.toBe(monday);expect(later[1]).toBe(shorter[1]);
 });
});
