import {nativePayrollPayslip} from './payroll-history-native-baseline';
import { lockOvertimeDayForAttendanceWriteTx } from '../packs/attendance/service';
import { actorOf, appendEvent, appendEvents } from '../db/events';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { type Tx, type SessionContext } from '../db/client';
import { anyUuid, uuidArrayParam } from '../db/sql-arrays';
import { companyPayrollConfig, payrollBatch } from '../db/schema';
import { resolveAssignedPoliciesTx } from './payroll-policy';
import { anchorWindowFor, calendarWindowFor, cutOffWindowFor, type CompanyCutOffConfig, type PayrollPolicyConfig } from './payroll-policy-config';

/**
 * r424 (50ed39e1) — the CLOSED sibling of `batchesCoveringAttendanceDates` (core/payroll.ts), with the same
 * ownership test: a payslip on the run AND the date inside that employment's attendance cut-off window. A
 * clocking import must not add to a day a closed run has already paid — a closed run cannot be written or
 * marked — so the import refuses that day and lists its lines instead. Read-only; no DomainEvent.
 *
 * A separate module rather than a parameter on the processed read: core/payroll.ts is pinned byte-identical
 * by the r415 EA guard, and only the company cut-off DAYS are needed here (the attendance window reads the
 * employment's assigned policy, then those days), so the private loadBatchCutOffSchedule is not required.
 * `entries` names the exact (employment, date) pairs each run owns, because the import refuses per DAY.
 *
 * 94b2edd0 — `cutOff` says which of the customer's two cut-offs places a day in a pay month. The default is the
 * attendance cut-off, as every caller above needs it. Overtime is paid by its own cut-off (core/payroll.ts
 * resolveEmploymentOvertimeWindowTx), so a caller that asks which overtime a closed month paid passes 'overtime'.
 * Only the payslips and policies of the employees asked about are read, in one statement each.
 */
export async function closedBatchesCoveringAttendanceDates(
  tx: Tx,
  p: { companyId: string; entries: { employmentId: string; date: string }[]; cutOff?: 'attendance' | 'overtime' },
): Promise<{ batchId: string; payPeriod: string; batchDate: string; employmentIds: string[]; entries: { employmentId: string; date: string }[] }[]> {
  if (p.entries.length === 0) return [];
  const closedBatches = await tx
    .select({ id: payrollBatch.id, payPeriod: payrollBatch.payPeriod, batchDate: payrollBatch.batchDate })
    .from(payrollBatch)
    .where(and(eq(payrollBatch.companyId, p.companyId), eq(payrollBatch.status, 'closed')))
    .orderBy(payrollBatch.payPeriod);
  let firstDate = p.entries[0].date, lastDate = firstDate;
  for (const { date } of p.entries) {
    if (date < firstDate) firstDate = date;
    if (date > lastDate) lastDate = date;
  }
  // Every cutoff for a canonical payroll month fits between the start of the
  // prior month and the end of this one. Keep the exact policy check for overlaps
  // and preserve the existing path for historical noncanonical period strings.
  const batches = closedBatches.filter(({ payPeriod }) => {
    if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(payPeriod) || payPeriod === '1000-01') return true;
    return lastDate >= anchorWindowFor(payPeriod, 1).start && firstDate <= calendarWindowFor(payPeriod).end;
  });
  if (batches.length === 0) return [];
  const slips = await tx
    .select({ batchId: nativePayrollPayslip.batchId, employmentId: nativePayrollPayslip.employmentId })
    .from(nativePayrollPayslip)
    .where(and(inArray(nativePayrollPayslip.batchId, batches.map((b) => b.id)),
      anyUuid(nativePayrollPayslip.employmentId, [...new Set(p.entries.map((e) => e.employmentId))])));
  if (slips.length === 0) return [];
  const onRun = new Set(slips.map((s) => `${s.batchId}|${s.employmentId}`));
  const [cpc] = await tx
    .select({
      cutOffDay: companyPayrollConfig.cutOffDay,
      overtimeCutOffDay: companyPayrollConfig.overtimeCutOffDay,
      claimCutOffDay: companyPayrollConfig.claimCutOffDay,
      unpaidLeaveCutOffDay: companyPayrollConfig.unpaidLeaveCutOffDay,
      attendanceCutOffDay: companyPayrollConfig.attendanceCutOffDay,
    })
    .from(companyPayrollConfig)
    .where(eq(companyPayrollConfig.companyId, p.companyId))
    .limit(1);
  const companyCfg: CompanyCutOffConfig | null = cpc ?? null;
  const policies = await resolveAssignedPoliciesTx(tx, slips.map((s) => s.employmentId));
  const windows = new Map<string, { start: string; end: string }>();
  const windowFor = (employmentId: string, payPeriod: string) => {
    const key = `${employmentId}|${payPeriod}`;
    const hit = windows.get(key);
    if (hit) return hit;
    const w = cutOffWindowFor(p.cutOff ?? 'attendance', policies.get(employmentId)?.config ?? null, companyCfg, payPeriod);
    windows.set(key, w);
    return w;
  };
  const out: { batchId: string; payPeriod: string; batchDate: string; employmentIds: string[]; entries: { employmentId: string; date: string }[] }[] = [];
  for (const b of batches) {
    const hit = new Set<string>();
    const entries: { employmentId: string; date: string }[] = [];
    for (const e of p.entries) {
      if (!onRun.has(`${b.id}|${e.employmentId}`)) continue;
      const w = windowFor(e.employmentId, b.payPeriod);
      if (e.date >= w.start && e.date <= w.end) {
        hit.add(e.employmentId);
        entries.push(e);
      }
    }
    if (hit.size > 0) out.push({ batchId: b.id, payPeriod: b.payPeriod, batchDate: b.batchDate, employmentIds: [...hit].sort(), entries });
  }
  return out;
}

/** 9f7e15ef — which of these dates of one employee a closed payroll run already covers, by the overtime cut-off (overtime is paid
 *  by its own cut-off, as in closedBatchesCoveringAttendanceDates above). Yes or no per date for a warning: the reader needs
 *  no access to payslips and learns no run, month or amount from it. One statement, no lock. */
export async function closedOvertimeDatesTx(tx: Tx, employmentId: string, dates: readonly string[]): Promise<Set<string>> {
  if (dates.length === 0) return new Set();
  const sorted = [...dates].sort();
  const rows = await tx.execute(sql`select pay_period,policy_config,cut_off_day,overtime_cut_off_day
    from app.overtime_closed_pay_months(${employmentId}::uuid,${sorted[0]}::date,${sorted[sorted.length - 1]}::date)`) as unknown as {
    pay_period: string; policy_config: PayrollPolicyConfig | null; cut_off_day: number | null; overtime_cut_off_day: number | null;
  }[];
  const windows = rows.map((row) => cutOffWindowFor('overtime', row.policy_config, { cutOffDay: row.cut_off_day, overtimeCutOffDay: row.overtime_cut_off_day }, row.pay_period));
  return new Set(sorted.filter((date) => windows.some((window) => date >= window.start && date <= window.end)));
}

/** Scoped operational facts only: managers cannot read the payslips that establish coverage. */
export async function lockPayrollForAttendanceChange(tx: Tx, employmentId: string, date: string|readonly string[]) {
  const dates=[...new Set(typeof date==='string'?[date]:date)].sort();
  // Match raw Attendance trigger/factory order: Attendance day -> source -> Payroll batch.
  for(const date of dates)await lockOvertimeDayForAttendanceWriteTx(tx, { employmentId, date });
  const rows = await tx.execute(sql`select * from app.attendance_payroll_protection(${employmentId}::uuid)`) as unknown as {
    batch_id: string; status: 'processed' | 'closed'; pay_period: string;
    policy_config: PayrollPolicyConfig | null; attendance_cutoff_day: number | null;
  }[];
  return attendanceCoverage(rows,dates);
}

/** Future-effective recurring schedules affect every later covered attendance window. */
export async function lockPayrollForScheduleChange(tx: Tx, employmentId: string, effectiveFrom: string) {
  const rows = await tx.execute(sql`select * from app.attendance_payroll_protection(${employmentId}::uuid)`) as unknown as {
    batch_id: string; status: 'processed' | 'closed'; pay_period: string;
    policy_config: PayrollPolicyConfig | null; attendance_cutoff_day: number | null;
  }[];
  return rows.filter(row => cutOffWindowFor('attendance', row.policy_config,
    { attendanceCutOffDay: row.attendance_cutoff_day }, row.pay_period).end >= effectiveFrom)
    .map(row => ({ batchId: row.batch_id, status: row.status }));
}

export async function markPayrollForAttendanceChange(tx: Tx, ctx: SessionContext, batches: Awaited<ReturnType<typeof lockPayrollForAttendanceChange>>, employmentId: string) {
  for (const batch of batches.filter(row => row.status === 'processed')) {
    const [result] = await tx.execute(sql`select app.mark_attendance_payroll_recalc(${employmentId}::uuid, ${batch.batchId}::uuid) as marked`) as unknown as { marked: boolean }[];
    if (result?.marked) await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'payroll-batch', aggregateId: batch.batchId,
      eventType: 'payroll-batch.recalc-required', actor: actorOf(ctx), subjectEmploymentId: employmentId,
      payload: { addedEmploymentIds: [employmentId] },
    });
  }
}

type AttendanceProtectionRow={batch_id:string;status:'processed'|'closed';pay_period:string;policy_config:PayrollPolicyConfig|null;attendance_cutoff_day:number|null};
/** The attendance days one run pays: the one calculation behind the lock and behind the read below. */
const attendanceWindowOf=(row:Omit<AttendanceProtectionRow,'batch_id'|'status'>)=>cutOffWindowFor('attendance',row.policy_config,{attendanceCutOffDay:row.attendance_cutoff_day},row.pay_period);
function attendanceCoverage(rows:AttendanceProtectionRow[],date:string|readonly string[]){
  const dates=typeof date==='string'?[date]:date;
  return rows.filter(row => {
    const window = attendanceWindowOf(row);
    return dates.some(date=>date >= window.start && date <= window.end);
  }).map(row => ({ batchId: row.batch_id, status: row.status }));
}
/** 274894d1 — the ANSWER of lockPayrollForAttendanceChange for many employees, from a read: which of their days a processed or closed
 * run already paid. Nothing is locked, so it serves a question on screen; a writer locks and asks again. Only employees the caller
 * administers are answered (migration 11180). */
export async function attendancePayrollHeldReaderTx(tx:Tx,p:{employmentIds:readonly string[];from:string;to:string}):Promise<(employmentId:string,date:string)=>boolean>{
  const windows=new Map<string,{start:string;end:string}[]>(),known=new Map<string,{start:string;end:string}>();
  if(p.employmentIds.length&&p.from<=p.to){
    const rows=await tx.execute(sql`select employment_id,pay_period,policy_config,attendance_cutoff_day
      from app.attendance_payroll_protection_read(${`{${[...new Set(p.employmentIds)].join(',')}}`}::uuid[],${p.from}::date,${p.to}::date)`) as unknown as (Omit<AttendanceProtectionRow,'batch_id'|'status'>&{employment_id:string})[];
    for(const row of rows){
      const key=JSON.stringify([row.pay_period,row.policy_config,row.attendance_cutoff_day]);
      let window=known.get(key);if(!window){window=attendanceWindowOf(row);known.set(key,window);}
      const own=windows.get(row.employment_id);if(own)own.push(window);else windows.set(row.employment_id,[window]);
    }
  }
  return (employmentId,date)=>(windows.get(employmentId)??[]).some(window=>date>=window.start&&date<=window.end);
}
/** Employee removal may inspect only their own coverage facts, never payslips or other employees. */
export async function lockPayrollForOwnAttendanceRemoval(tx:Tx,employmentId:string,date:string){
  const rows=await tx.execute(sql`select * from app.own_attendance_removal_payroll_protection(${employmentId}::uuid)`) as unknown as Parameters<typeof attendanceCoverage>[0];
  return attendanceCoverage(rows,date);
}

/** Calendar changes protect implicit absence days as well as stored Attendance rows. */
export async function lockPayrollForHolidayCalendarTx(tx:Tx,employmentId:string) {
  const rows=await tx.execute(sql`select * from app.attendance_payroll_protection(${employmentId}::uuid)`) as unknown as Parameters<typeof attendanceCoverage>[0];
  return rows.map(row=>({batchId:row.batch_id,status:row.status,...cutOffWindowFor('attendance',row.policy_config,{attendanceCutOffDay:row.attendance_cutoff_day},row.pay_period)}));
}

/** 77cc26d7 — which of these dates a processed or closed run already pays, for many employees, before HR opens their closed attendance
 * again. A run pays a date by its attendance cut-off or, for overtime, by its overtime cut-off. The runs of the companies are locked first
 * and in id order, then each employee's own, so two administrators never hold them in a different order. Three statements, whatever the
 * number of employees; refuses (by the database) for an employee whose attendance the caller may not correct. */
export async function lockPayrollForAttendanceUnlockTx(tx:Tx,ctx:SessionContext,p:{companyIds:readonly string[];employees:ReadonlyMap<string,readonly string[]>}):Promise<{employmentId:string;batchId:string;status:'processed'|'closed';dates:string[]}[]>{
  const ids=[...p.employees.keys()].sort();
  if(!ids.length)return [];
  await tx.execute(sql`select id from payroll_batch where tenant_id=${ctx.tenantId}::uuid and company_id=any(${uuidArrayParam([...new Set(p.companyIds)])}) order by id for update`);
  const rows=await tx.execute(sql`select e.id::text as employment_id,run.* from unnest(${uuidArrayParam(ids)}) with ordinality e(id,n) cross join lateral app.attendance_payroll_protection(e.id) run order by e.n,run.batch_id`) as unknown as (AttendanceProtectionRow&{employment_id:string})[];
  if(!rows.length)return [];
  const days=new Map(Array.from(await tx.execute<{id:string;cut_off_day:number|null;overtime_cut_off_day:number|null}>(sql`select b.id::text as id,cfg.cut_off_day,cfg.overtime_cut_off_day from payroll_batch b
    left join company_payroll_config cfg on cfg.company_id=b.company_id and cfg.tenant_id=b.tenant_id where b.tenant_id=${ctx.tenantId}::uuid and b.id=any(${uuidArrayParam([...new Set(rows.map(row=>row.batch_id))])})`),row=>[row.id,row] as const));
  return rows.flatMap(row=>{
    const company=days.get(row.batch_id),windows=[attendanceWindowOf(row),cutOffWindowFor('overtime',row.policy_config,{cutOffDay:company?.cut_off_day??null,overtimeCutOffDay:company?.overtime_cut_off_day??null},row.pay_period)];
    const dates=(p.employees.get(row.employment_id)??[]).filter(date=>windows.some(window=>date>=window.start&&date<=window.end));
    return dates.length?[{employmentId:row.employment_id,batchId:row.batch_id,status:row.status,dates}]:[];
  });
}
/** Marks processed runs Reprocess Required for these employees, as markPayrollForAttendanceChange does for one. */
export async function markPayrollForAttendanceUnlockTx(tx:Tx,ctx:SessionContext,rows:readonly {employmentId:string;batchId:string}[]){
  if(!rows.length)return;
  const wanted=[...rows].sort((a,b)=>a.batchId<b.batchId?-1:a.batchId>b.batchId?1:a.employmentId<b.employmentId?-1:1);
  const marked=await tx.execute<{employment_id:string;batch_id:string;marked:boolean}>(sql`with x as materialized (select u.e,u.b from unnest(${uuidArrayParam(wanted.map(row=>row.employmentId))},${uuidArrayParam(wanted.map(row=>row.batchId))}) with ordinality as u(e,b,n) order by u.n)
    select x.e::text as employment_id,x.b::text as batch_id,app.mark_attendance_payroll_recalc(x.e,x.b) as marked from x`);
  await appendEvents(tx,Array.from(marked).filter(row=>row.marked).map(row=>({tenantId:ctx.tenantId,aggregateType:'payroll-batch',aggregateId:row.batch_id,
    eventType:'payroll-batch.recalc-required',actor:actorOf(ctx),subjectEmploymentId:row.employment_id,payload:{addedEmploymentIds:[row.employment_id]}})));
}
