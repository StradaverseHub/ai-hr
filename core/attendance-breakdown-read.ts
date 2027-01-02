/**
 * Board 383bf151 — ATTENDANCE › ATTENDANCE BREAKDOWN: the daily review of how attendance turns into payroll.
 *
 * A READ-ONLY PROJECTION THAT NEVER RECOMPUTES. Every figure is read from the owner that recorded it:
 *   · the day (clocking, hours, lateness, grace, short hours, status) — the Attendance range reader the screen already
 *     used, and the day's stored trace read through `explainAttendanceDay`;
 *   · pattern overtime — the stored overtime source, its current calculation (payable minutes, approval, outcome),
 *     its duration evidence (actual / eligible / approved minutes), its payment lines (Pay Item, quantity or amount)
 *     and its settlement (the payroll run it was sent to);
 *   · legacy overtime — the stored minutes by rate (`otByRate`); its ringgit amount is worked out by Payroll for the
 *     whole month, so none is shown per day ("Priced when payroll runs");
 *   · attendance allowance — the stored per-period result, its counted days and the payroll run it was sent to;
 *   · absence deduction — the payroll policy switch (`deductAbsentDaysByEmployment`) and the processed payslip's own
 *     `absent` stamp; no per-day ringgit is ever worked out, because Payroll never works one out;
 *   · other attendance deductions — the stored Attendance Formula results and the run they were sent to.
 *
 * MONEY. Ringgit amounts are shown only for companies where the caller holds payroll rights
 * (`app.payroll_admin_company_ids()`, migration 8210: the companies whose payroll the caller administers, read once per
 * statement), never per row. Everyone else gets `{state:'hidden'}` ("Amount hidden"). Hours, days and Pay Items stay visible where
 * the database lets the caller read them; a payroll-protected Pay Item (the overtime line) is hidden with the money.
 *
 * BOUNDED. One set-based read per kind of fact for the whole page of days (or export chunk): never a query per day,
 * per employee or per company. Plain reads under the caller's row security; no lock is taken.
 */
import {sql} from 'drizzle-orm';
import type {SessionContext, Tx} from '../db/client';
import {uuidArrayParam} from '../db/sql-arrays';
import {withAttendanceTenant} from './module-gate';
import {deductAbsentDaysByEmployment} from './absence-days';
import {explainAttendanceDay, otByRate, statusOf, flagOf, type AttendanceRangeRow, type AttendanceStatus, type OtByRate} from '../packs/attendance/service';
import {exactOvertimeMinutesText, recordedMinorUnitsText} from '../lib/overtime-records';
import type {OvertimeDeductionFigures} from '../lib/overtime-minute-deduction';
import type {DayUsed} from '../lib/day-type';

/** A ringgit figure: shown, hidden from a caller without payroll rights, or decided by Payroll from a quantity. */
export type BreakdownMoney = {state: 'shown'; amount: string} | {state: 'hidden'} | {state: 'priced_at_payroll'};
/** Where a result stands with Payroll: not sent yet, or sent to a run of `payMonth` (Final once that run is closed). Without payroll
 * rights for the run's company (77cc26d7): `sent_unseen`, it was sent, and neither the month nor Final is said; `no_access`, only the
 * payroll itself says whether it was sent. */
export type BreakdownPosting = {state: 'not_sent'} | {state: 'sent'; payMonth: string; final: boolean} | {state: 'sent_unseen'} | {state: 'no_access'};
/** The day type that counts on the date (lib/day-type.ts decides it; recorded days keep theirs). */
export type BreakdownDayType = 'normal' | 'off' | 'rest' | 'holiday' | 'replacement';
const BREAKDOWN_DAY = {workday: 'normal', off_day: 'off', rest_day: 'rest', public_holiday: 'holiday', replacement_holiday: 'replacement'} as const satisfies Record<DayUsed, BreakdownDayType>;
/** What is also true of the date and changes nothing (274894d1). `movedTo`: where its public holiday is paid. */
export type BreakdownDayAlso = {dayType: BreakdownDayType; movedTo: string | null};
/** Minutes recorded by the overtime owner, or hidden (payroll-protected evidence), or not recorded at all. */
export type BreakdownMinutes = {state: 'known'; text: string} | {state: 'hidden'} | {state: 'not_recorded'};
export type BreakdownOvertimeLine = {
  payItemCode: string; payItemName: string; quantity: {value: string; unit: 'minutes' | 'hours' | 'days'} | null; amount: BreakdownMoney;
};
export type BreakdownOvertime =
  | {kind: 'none'}
  | {kind: 'not_recorded'}
  | {kind: 'legacy'; actualMinutes: number | null; byRate: OtByRate}
  | {
      kind: 'pattern'; actualMinutes: number | null; eligible: BreakdownMinutes; approved: BreakdownMinutes; payable: BreakdownMinutes;
      outcome: 'ready' | 'ineligible' | 'refused'; approvalStatus: string; patternName: string | null; patternVersion: number | null;
      /** 67038202: the day's Overtime Minute Deduction as its own mark recorded it; null when the day had none. */
      minuteDeduction: OvertimeDeductionFigures | null;
      lines: BreakdownOvertimeLine[] | 'hidden'; posting: BreakdownPosting; settlement: 'cash' | 'toil' | null;
    };
export type BreakdownDay = {
  employmentId: string; companyId: string | null; employeeCode: string | null; name: string; date: string;
  /** The row the screen already rendered; kept so the trace and punches are read exactly as before. */
  row: AttendanceRangeRow;
  traced: boolean;
  dayType: BreakdownDayType; dayAlso: BreakdownDayAlso | null;
  shiftCode: string | null; checkIn: string | null; checkOut: string | null;
  workedMinutes: number | null; normalMinutes: number | null; breakMinutes: number | null;
  lateMinutes: number | null; earlyOutMinutes: number | null;
  /** Q3: the grace setting the day's stored trace recorded (late / early out); null when the trace does not record one. */
  lateGraceMinutes: number | null; earlyOutGraceMinutes: number | null;
  shortMinutes: number | null; incomplete: boolean; absent: boolean; status: AttendanceStatus;
  overtime: BreakdownOvertime;
  allowances: {code: string; name: string; counted: boolean; periodFrom: string; periodTo: string}[];
  absence: {absent: boolean; policyDeducts: boolean};
};
export type BreakdownPeriodKind = 'allowance' | 'absence' | 'formula';
export type BreakdownPeriod = {
  employmentId: string; employeeCode: string | null; name: string; kind: BreakdownPeriodKind;
  /** Allowance policy or formula code and name; empty for absence. */
  code: string; description: string;
  periodFrom: string; periodTo: string;
  payItemCode: string | null; payItemName: string | null;
  /** Allowance: whether the period qualified. Absence and formula: null. */
  qualified: boolean | null;
  /** Counted or deducted quantity with its unit, as recorded. */
  quantity: {value: string; unit: 'days' | 'hours' | 'minutes' | 'amount'} | null;
  amount: BreakdownMoney | {state: 'at_payroll'};
  /** Allowance only: the period's recorded reasons when it did not qualify (evidence keys, untranslated). */
  reasons: string[];
  posting: BreakdownPosting;
};
export type BreakdownProjection = {days: BreakdownDay[]; periods: BreakdownPeriod[]; amountVisible: ReadonlyMap<string, boolean>};

/** Facts as read; the pure assembly below turns them into the screen and export model. */
export type PatternFact = {
  employmentId: string; date: string; companyId: string; sourceId: string; transferable: boolean | null; calculationId: string | null; outcome: 'ready' | 'ineligible' | 'refused' | null;
  durationOutcome: 'ready' | 'ineligible' | 'refused' | null; approvalStatus: string | null; payableNumerator: string | null; payableDenominator: string | null;
  currency: string | null; minorScale: number | null; patternName: string | null; patternVersion: number | null;
  settlementMode: 'cash' | 'toil' | null; batchPeriod: string | null; batchStatus: string | null;
};
/** `policy`: a day of a Schedule Group switched over to Overtime Patterns keeps its figures in the policy's own duration, as whole
 * minutes after each step, and its pattern with each dated part; `raw`, `eligible` and `approved` are then null (67038202). */
type EvidenceFact = {calculationId: string; raw: unknown; eligible: unknown; approved: unknown;
  policy?: {eligible: unknown; approved: unknown; patternName: string | null; patternVersion: number | null}};
export type LineFact = {calculationId: string; componentId: string; code: string; name: string; amountMinorUnits: string; quantityUnit: string | null; quantityNumerator: string | null; quantityDenominator: string | null};
export type AllowanceFact = {
  id: string; payMonth: string; policyType: string; payItemId: string | null;
  employmentId: string; companyId: string; code: string; name: string; periodFrom: string; periodTo: string; qualified: boolean; amount: string;
  evidence: unknown; payItemCode: string | null; payItemName: string | null; batchPeriod: string | null; batchStatus: string | null;
};
export type FormulaFact = {
  id: string; payItemId: string | null; payItemKind: string | null;
  employmentId: string; companyId: string; code: string; description: string; periodFrom: string; periodTo: string; quantity: string; unit: string;
  amount: string; payItemCode: string | null; payItemName: string | null; batchPeriod: string | null; batchStatus: string | null;
};
type PayslipFact = {employmentId: string; companyId: string; payPeriod: string; batchStatus: string; statutory: unknown};
export type BreakdownFacts = {
  companyOf: ReadonlyMap<string, string>; amountVisible: ReadonlyMap<string, boolean>;
  patterns: PatternFact[]; evidence: EvidenceFact[]; lines: LineFact[]; allowances: AllowanceFact[]; formulas: FormulaFact[];
  deducting: ReadonlySet<string>; payslips: PayslipFact[];
};

const ids = (values: Iterable<string>) => JSON.stringify([...new Set(values)]);
const uuidList = (json: string) => sql`(select value::uuid from jsonb_array_elements_text(${json}::jsonb))`;
const posting = (period: string | null, status: string | null): BreakdownPosting =>
  period ? {state: 'sent', payMonth: period, final: status === 'closed'} : {state: 'not_sent'};
const dateText = (value: unknown) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value);

/**
 * Every fact the page of days (or export chunk) needs, in a fixed number of set-based reads. `days` maps each
 * employment to its rows as the Attendance range owner returned them.
 */
export async function readAttendanceBreakdownFactsTx(
  tx: Tx, days: ReadonlyMap<string, readonly AttendanceRangeRow[]>, from: string, to: string,
  /** The background export's captured payroll set: an amount is shown only where the live check AND this set agree, so
   *  a right gained mid-export never puts a company's money in a file whose receipt does not name it. */
  amountCap?: ReadonlySet<string>,
  /** Board 77cc26d7: companies an employee belonged to inside the dates, whose payroll rights are asked as well. */
  earlierCompanies: readonly string[] = [],
): Promise<BreakdownFacts> {
  const employmentIds = [...days.keys()];
  const empty: BreakdownFacts = {companyOf: new Map(), amountVisible: new Map(), patterns: [], evidence: [], lines: [], allowances: [], formulas: [], deducting: new Set(), payslips: []};
  if (!employmentIds.length) return empty;
  const employments = ids(employmentIds);
  // 1. Each employment's company, and 2. payroll rights for each of those companies, resolved once per company.
  const companies = await tx.execute<{id: string; company_id: string}>(sql`select id, company_id from employment where id = any(${uuidArrayParam(employmentIds)})`);
  const companyOf = new Map(companies.map((row) => [row.id, row.company_id]));
  const companyIds = [...new Set([...companyOf.values(), ...earlierCompanies])];
  const rights = companyIds.length ? await tx.execute<{id: string; visible: boolean}>(sql`
    select c.id::text as id, c.id = any((select app.payroll_admin_company_ids())::uuid[]) as visible from ${uuidList(ids(companyIds))} as c(id)`) : [];
  const amountVisible = new Map(rights.map((row) => [row.id, row.visible === true && (!amountCap || amountCap.has(row.id))]));
  const moneyEmployments = employmentIds.filter((id) => amountVisible.get(companyOf.get(id) ?? '') === true);
  // 3. Pattern overtime: the stored source's current calculation, its pattern version and its settlement's payroll run.
  const patterns = (await tx.execute<{
    employment_id: string; attendance_date: string | Date; company_id: string; source_id: string; transferable: boolean | null; calculation_id: string | null; outcome: PatternFact['outcome'];
    duration_outcome: PatternFact['durationOutcome']; approval_status: string | null; payable_numerator: string | null; payable_denominator: string | null;
    currency: string | null; minor_scale: number | null; pattern_name: string | null; pattern_version: number | null;
    settlement_mode: 'cash' | 'toil' | null; batch_period: string | null; batch_status: string | null;
  }>(sql`
    select src.employment_id, src.attendance_date, src.company_id, src.id as source_id, calc.transferable, calc.id as calculation_id, calc.outcome, calc.duration_outcome,
      calc.approval_status, calc.payable_numerator, calc.payable_denominator, calc.currency, calc.minor_scale,
      ver.name as pattern_name, ver.ordinal as pattern_version,
      -- 08baa4ba: a credit whose days HR entered reserves nothing, and takes the place of the day's overtime pay all the same.
      coalesce(st.mode, case when exists (select 1 from toil_accrual credit where credit.employment_id = src.employment_id
        and credit.worked_date = src.attendance_date and credit.status <> 'reversed') then 'toil' end) as settlement_mode, pb.pay_period as batch_period, pb.status::text as batch_status
    from attendance_overtime_source src
    left join attendance_overtime_calculation calc on calc.id = src.current_calculation_id
    left join overtime_pattern_version ver on ver.id = calc.version_id
    left join overtime_source_settlement st on st.source_id = src.id and st.released_at is null
    left join payroll_batch pb on pb.id = st.payroll_batch_id
    where src.tenant_id = app.current_tenant_id() and src.employment_id = any(${uuidArrayParam(employmentIds)}) and src.attendance_date between ${from}::date and ${to}::date`)).map((row) => ({
    employmentId: row.employment_id, date: dateText(row.attendance_date), companyId: row.company_id, sourceId: row.source_id, transferable: row.transferable, calculationId: row.calculation_id,
    outcome: row.outcome, durationOutcome: row.duration_outcome, approvalStatus: row.approval_status,
    payableNumerator: row.payable_numerator, payableDenominator: row.payable_denominator, currency: row.currency,
    minorScale: row.minor_scale === null ? null : Number(row.minor_scale), patternName: row.pattern_name,
    patternVersion: row.pattern_version === null ? null : Number(row.pattern_version),
    settlementMode: row.settlement_mode, batchPeriod: row.batch_period, batchStatus: row.batch_status,
  }));
  // 4–5. Payroll-protected overtime evidence and lines, read only for companies the caller holds payroll rights for.
  const visibleCalculations = patterns.filter((p) => p.calculationId && amountVisible.get(p.companyId) === true).map((p) => p.calculationId!);
  // 67038202: on a switched-over day the first selection step is the break (what was eligible) and the last one what was approved.
  const evidence = visibleCalculations.length ? (await tx.execute<{calculation_id: string; raw: unknown; eligible: unknown; approved: unknown;
    policy_eligible: unknown; policy_approved: unknown; pattern_name: string | null; pattern_version: number | null}>(sql`
    with stored as materialized (select calculation_id, evidence->'duration' as duration, evidence->'policyExecutionProposal' as policy
      from attendance_overtime_calculation_evidence where calculation_id = any(${uuidArrayParam(visibleCalculations)}))
    select stored.calculation_id, stored.duration->'rawMinutes' as raw, stored.duration->'eligibleMinutes' as eligible,
      stored.duration->'approvedMinutes' as approved, stored.policy->'duration'->'selectionSteps'->0->'after' as policy_eligible,
      stored.policy->'duration'->'selectionSteps'->-1->'after' as policy_approved, ver.name as pattern_name, ver.ordinal as pattern_version
    from stored left join overtime_pattern_version ver on ver.id = (stored.policy->'formulaParts'->0->>'versionId')::uuid`))
    .map((row) => ({calculationId: row.calculation_id, raw: row.raw, eligible: row.eligible, approved: row.approved,
      ...(row.policy_eligible === null || row.policy_eligible === undefined ? {} : {policy: {eligible: row.policy_eligible, approved: row.policy_approved,
        patternName: row.pattern_name, patternVersion: row.pattern_version === null ? null : Number(row.pattern_version)}})})) : [];
  const lines = visibleCalculations.length ? (await tx.execute<{
    calculation_id: string; component_id: string; code: string; name: string; amount_minor_units: string; quantity_unit: string | null; quantity_numerator: string | null; quantity_denominator: string | null;
  }>(sql`
    select l.calculation_id, l.component_id, pc.code, pc.name, l.amount_minor_units, l.quantity_unit, l.quantity_numerator, l.quantity_denominator
    from attendance_overtime_line l join pay_component pc on pc.id = l.component_id
    where l.calculation_id = any(${uuidArrayParam(visibleCalculations)}) order by l.calculation_id, l.sequence, l.id`)).map((row) => ({
    calculationId: row.calculation_id, componentId: row.component_id, code: row.code, name: row.name, amountMinorUnits: row.amount_minor_units,
    quantityUnit: row.quantity_unit, quantityNumerator: row.quantity_numerator, quantityDenominator: row.quantity_denominator,
  })) : [];
  // 6. Attendance allowance: per period, the result Payroll used (its contribution row) else the latest calculated one.
  const allowances = (await tx.execute<{
    id: string; pay_month: string; policy_type: string; pay_item_id: string | null;
    employment_id: string; company_id: string; code: string; name: string; period_from: string | Date; period_to: string | Date; qualified: boolean;
    amount: string; evidence: unknown; pay_item_code: string | null; pay_item_name: string | null; batch_period: string | null; batch_status: string | null;
  }>(sql`
    select distinct on (r.policy_id, r.employment_id, r.period_key)
      r.id, r.pay_month, p.policy_type, p.pay_component_id as pay_item_id, r.employment_id, r.company_id, p.code, p.name, r.period_from, r.period_to, r.qualified, r.amount::text as amount, r.evidence,
      pc.code as pay_item_code, pc.name as pay_item_name, pb.pay_period as batch_period, pb.status::text as batch_status
    from attendance_allowance_result r
    join attendance_allowance_policy p on p.id = r.policy_id
    left join pay_component pc on pc.id = p.pay_component_id
    left join payroll_attendance_allowance_source src on src.result_id = r.id
    left join payroll_batch pb on pb.id = src.batch_id
    where r.employment_id in ${uuidList(employments)} and r.period_from <= ${to}::date and r.period_to >= ${from}::date
    order by r.policy_id, r.employment_id, r.period_key, (src.id is not null) desc, r.calculated_at desc`)).map((row) => ({
    id: row.id, payMonth: row.pay_month, policyType: row.policy_type, payItemId: row.pay_item_id,
    employmentId: row.employment_id, companyId: row.company_id, code: row.code, name: row.name, periodFrom: dateText(row.period_from),
    periodTo: dateText(row.period_to), qualified: row.qualified, amount: row.amount, evidence: row.evidence, payItemCode: row.pay_item_code,
    payItemName: row.pay_item_name, batchPeriod: row.batch_period, batchStatus: row.batch_status,
  }));
  // 7. Other attendance deductions: the latest Attendance Formula result per formula and period that was not superseded.
  const formulas = (await tx.execute<{
    id: string; pay_item_id: string | null; pay_item_kind: string | null;
    employment_id: string; company_id: string; code: string; description: string | null; period_from: string | Date; period_to: string | Date;
    quantity: string; unit: string; amount: string; pay_item_code: string | null; pay_item_name: string | null; batch_period: string | null; batch_status: string | null;
  }>(sql`
    select distinct on (r.formula_id, r.employment_id, r.period_from, r.period_to)
      r.id, r.pay_component_id as pay_item_id, pc.kind::text as pay_item_kind, r.employment_id, r.company_id, f.code, rev.definition->>'description' as description, r.period_from, r.period_to, r.quantity, r.unit,
      r.amount::text as amount, pc.code as pay_item_code, pc.name as pay_item_name, pb.pay_period as batch_period, pb.status::text as batch_status
    from attendance_formula_result r
    join attendance_formula f on f.id = r.formula_id
    left join attendance_formula_revision rev on rev.id = r.revision_id
    left join pay_component pc on pc.id = r.pay_component_id
    left join payroll_attendance_allowance_source src on src.formula_result_id = r.id
    left join payroll_batch pb on pb.id = src.batch_id
    where r.employment_id in ${uuidList(employments)} and r.period_from <= ${to}::date and r.period_to >= ${from}::date
      and not exists (select 1 from attendance_formula_result_event ev where ev.result_id = r.id and ev.kind = 'superseded')
    order by r.formula_id, r.employment_id, r.period_from, r.period_to, (src.id is not null) desc, r.created_at desc`)).map((row) => ({
    id: row.id, payItemId: row.pay_item_id, payItemKind: row.pay_item_kind,
    employmentId: row.employment_id, companyId: row.company_id, code: row.code, description: row.description ?? '', periodFrom: dateText(row.period_from),
    periodTo: dateText(row.period_to), quantity: row.quantity, unit: row.unit, amount: row.amount, payItemCode: row.pay_item_code,
    payItemName: row.pay_item_name, batchPeriod: row.batch_period, batchStatus: row.batch_status,
  }));
  // 8. Absence: the payroll policy switch (at most three reads for every employment), and 9. the processed regular
  // payslips of the months the range touches, read only where the caller holds payroll rights.
  const deducting = await deductAbsentDaysByEmployment(tx, employmentIds);
  const payslips = moneyEmployments.length ? (await tx.execute<{employment_id: string; company_id: string; pay_period: string; batch_status: string; statutory: unknown}>(sql`
    select distinct on (ps.employment_id, pb.pay_period) ps.employment_id, pb.company_id, pb.pay_period, pb.status::text as batch_status, ps.statutory
    from payslip ps join payroll_batch pb on pb.id = ps.batch_id
    where ps.employment_id in ${uuidList(ids(moneyEmployments))} and pb.run_type = 'regular' and pb.status in ('processed', 'closed')
      and pb.pay_period between ${from.slice(0, 7)} and ${to.slice(0, 7)}
    order by ps.employment_id, pb.pay_period, pb.run_seq desc`)).map((row) => ({
    employmentId: row.employment_id, companyId: row.company_id, payPeriod: row.pay_period, batchStatus: row.batch_status, statutory: row.statutory,
  })) : [];
  return {companyOf, amountVisible, patterns, evidence, lines, allowances, formulas, deducting, payslips};
}

/** The day's facts for the screen and export, assembled without any database access or arithmetic on recorded figures. */
export function assembleAttendanceBreakdown(days: ReadonlyMap<string, readonly AttendanceRangeRow[]>, facts: BreakdownFacts, from: string, to: string): BreakdownProjection {
  const visible = (companyId: string | null | undefined) => companyId ? facts.amountVisible.get(companyId) === true : false;
  const patternBy = new Map(facts.patterns.map((p) => [p.employmentId + '|' + p.date, p]));
  const evidenceBy = new Map(facts.evidence.map((e) => [e.calculationId, e]));
  const linesBy = new Map<string, LineFact[]>();
  for (const line of facts.lines) linesBy.set(line.calculationId, [...(linesBy.get(line.calculationId) ?? []), line]);
  const allowancesBy = new Map<string, AllowanceFact[]>();
  for (const a of facts.allowances) allowancesBy.set(a.employmentId, [...(allowancesBy.get(a.employmentId) ?? []), a]);
  const out: BreakdownDay[] = [];
  const periods: BreakdownPeriod[] = [];
  const identity = new Map<string, {employeeCode: string | null; name: string}>();
  for (const [employmentId, rows] of days) {
    const companyId = facts.companyOf.get(employmentId) ?? null;
    for (const row of rows) {
      identity.set(employmentId, {employeeCode: row.employeeCode, name: row.name});
      const ex = explainAttendanceDay(row.calcTrace);
      const sched = ex.kind === 'explained' ? ex.schedule : null;
      const status = statusOf(row);
      const grace = (key: string) => {
        if (ex.kind !== 'explained') return null;
        const step = [...ex.lateness.steps, ...ex.earlyOut.steps].find((s) => s.key === key);
        const value = step?.args?.grace;
        return typeof value === 'number' ? value : null;
      };
      const use = row.dayUse;
      const dayType: BreakdownDayType = use ? BREAKDOWN_DAY[use.used] : sched?.dayType === 'holiday' || status === 'ph' ? 'holiday'
        : status === 'off' ? 'off' : sched?.dayType === 'rest_day' || status === 'rest' ? 'rest' : 'normal';
      out.push({
        employmentId, companyId, employeeCode: row.employeeCode, name: row.name, date: row.date, row, traced: ex.kind === 'explained',
        dayType, dayAlso: use ? {dayType: BREAKDOWN_DAY[use.also.kind], movedTo: use.also.kind === 'public_holiday' ? use.also.movedTo : null} : null, shiftCode: row.shiftCode, checkIn: row.checkInAt?.slice(0, 5) ?? null, checkOut: row.checkOutAt?.slice(0, 5) ?? null,
        workedMinutes: row.workedMinutes, normalMinutes: row.scheduledMinutes, breakMinutes: sched ? sched.breakMinutes : null,
        lateMinutes: row.lateMinutes, earlyOutMinutes: row.earlyOutMinutes, lateGraceMinutes: grace('lateGrace'), earlyOutGraceMinutes: grace('earlyGrace'),
        shortMinutes: row.underMinutes, incomplete: flagOf(row) === 'odd', absent: status === 'absent', status,
        overtime: overtimeOf(row, patternBy.get(employmentId + '|' + row.date), evidenceBy, linesBy, visible(companyId)),
        allowances: (allowancesBy.get(employmentId) ?? []).filter((a) => a.periodFrom <= row.date && row.date <= a.periodTo)
          .map((a) => ({code: a.code, name: a.name, counted: a.qualified && eligibleDates(a.evidence).has(row.date), periodFrom: a.periodFrom, periodTo: a.periodTo})),
        absence: {absent: status === 'absent', policyDeducts: facts.deducting.has(employmentId)},
      });
    }
  }
  const who = (employmentId: string) => identity.get(employmentId) ?? {employeeCode: null, name: ''};
  for (const a of facts.allowances) {
    if (!days.has(a.employmentId)) continue;
    periods.push({
      employmentId: a.employmentId, ...who(a.employmentId), kind: 'allowance', code: a.code, description: a.name, periodFrom: a.periodFrom, periodTo: a.periodTo,
      payItemCode: a.payItemCode, payItemName: a.payItemName, qualified: a.qualified, quantity: null,
      amount: visible(a.companyId) ? {state: 'shown', amount: a.amount} : {state: 'hidden'},
      reasons: a.qualified ? [] : recordedReasons(a.evidence), posting: posting(a.batchPeriod, a.batchStatus),
    });
  }
  for (const f of facts.formulas) {
    if (!days.has(f.employmentId)) continue;
    const unit = f.unit === 'days' || f.unit === 'hours' || f.unit === 'minutes' || f.unit === 'amount' ? f.unit : null;
    periods.push({
      employmentId: f.employmentId, ...who(f.employmentId), kind: 'formula', code: f.code, description: f.description, periodFrom: f.periodFrom, periodTo: f.periodTo,
      payItemCode: f.payItemCode, payItemName: f.payItemName, qualified: null,
      quantity: unit && unit !== 'amount' ? {value: f.quantity, unit} : null,
      amount: visible(f.companyId) ? {state: 'shown', amount: f.amount} : {state: 'hidden'}, reasons: [], posting: posting(f.batchPeriod, f.batchStatus),
    });
  }
  // Absence: one row per month the range touches, for an employment whose payroll policy deducts absent days or whose
  // processed payslip carries an absence stamp. The figure is the payslip's own; before payroll runs there is none.
  const slipBy = new Map(facts.payslips.map((p) => [p.employmentId + '|' + p.payPeriod, p]));
  for (const employmentId of days.keys()) {
    const companyId = facts.companyOf.get(employmentId) ?? null;
    for (const month of monthsBetween(from, to)) {
      const slip = slipBy.get(employmentId + '|' + month);
      const stamp = slip ? absentStamp(slip.statutory) : null;
      if (!facts.deducting.has(employmentId) && !stamp) continue;
      const monthFrom = month + '-01', monthTo = lastDayOf(month);
      const base = {employmentId, ...who(employmentId), kind: 'absence' as const, code: '', description: '', periodFrom: monthFrom, periodTo: monthTo,
        payItemCode: null, payItemName: null, qualified: null, reasons: []};
      if (!visible(companyId)) periods.push({...base, quantity: null, amount: {state: 'hidden'}, posting: {state: 'no_access'}});
      else if (!slip) periods.push({...base, quantity: null, amount: {state: 'at_payroll'}, posting: {state: 'not_sent'}});
      else periods.push({...base, quantity: {value: String(stamp?.days ?? 0), unit: 'days'}, amount: {state: 'shown', amount: stamp ? stamp.amount : '0.00'},
        posting: {state: 'sent', payMonth: month, final: slip.batchStatus === 'closed'}});
    }
  }
  periods.sort((a, b) => (a.employeeCode ?? '').localeCompare(b.employeeCode ?? '') || a.employmentId.localeCompare(b.employmentId)
    || a.periodFrom.localeCompare(b.periodFrom) || a.kind.localeCompare(b.kind) || a.code.localeCompare(b.code));
  return {days: out, periods, amountVisible: facts.amountVisible};
}

/** A recorded overtime line as it is shown: its exact quantity, and its amount or that the Pay Item's own rate prices it. */
export function overtimeLineOf(line: LineFact, minorScale: number | null): BreakdownOvertimeLine {
  const unit: 'minutes' | 'hours' | 'days' | null = line.quantityUnit === 'minutes' || line.quantityUnit === 'hours' || line.quantityUnit === 'days' ? line.quantityUnit : null;
  const quantity: BreakdownOvertimeLine['quantity'] = unit && line.quantityNumerator !== null && line.quantityDenominator !== null
    ? {value: exactOvertimeMinutesText({unit: 'minutes', numerator: line.quantityNumerator, denominator: line.quantityDenominator}), unit} : null;
  return {payItemCode: line.code, payItemName: line.name, quantity,
    // A quantity-priced line records no money: the Pay Item's own rate prices it when it reaches Payroll.
    amount: quantity && line.amountMinorUnits === '0' ? {state: 'priced_at_payroll'}
      : {state: 'shown', amount: recordedMinorUnitsText(line.amountMinorUnits, minorScale ?? 2)}};
}

function overtimeOf(row: AttendanceRangeRow, fact: PatternFact | undefined, evidenceBy: ReadonlyMap<string, EvidenceFact>,
  linesBy: ReadonlyMap<string, LineFact[]>, moneyVisible: boolean): BreakdownOvertime {
  if (row.formulaOvertime || fact) {
    if (!fact?.calculationId || !fact.outcome) return {kind: 'not_recorded'};
    const ev = evidenceBy.get(fact.calculationId);
    // WHY PAYABLE IS VISIBLE AND ELIGIBLE / APPROVED ARE NOT. The final payable minutes are columns of
    // attendance_overtime_calculation itself, which every administrator of the company may read. Eligible and approved
    // minutes live only in attendance_overtime_calculation_evidence, whose existing row security admits payroll
    // administrators of the company (and the employee themself), exactly like the Pay Item lines; for anyone else the
    // read returns no row, so they are shown as "Amount hidden" rather than as a misleading "Not recorded". This screen
    // changes no row security; test/383bf151-attendance-breakdown-review.test.ts pins the rule.
    const minutes = (value: unknown, policy: unknown): BreakdownMinutes => !moneyVisible ? {state: 'hidden'} : ev?.policy ? wholeMinutesOf(policy) : minutesOf(value);
    const payable: BreakdownMinutes = fact.payableNumerator !== null && fact.payableDenominator !== null && fact.durationOutcome !== 'refused'
      ? {state: 'known', text: exactOvertimeMinutesText({unit: 'minutes', numerator: fact.payableNumerator, denominator: fact.payableDenominator})}
      : {state: 'not_recorded'};
    const lines = moneyVisible ? (linesBy.get(fact.calculationId) ?? []).map((line) => overtimeLineOf(line, fact.minorScale)) : 'hidden' as const;
    return {
      // 67038202: a switched-over day stores its actual overtime only with the figures of its Overtime Minute Deduction.
      kind: 'pattern', actualMinutes: row.otMinutes ?? row.formulaOvertime?.minuteDeduction?.actual ?? null, eligible: ev ? minutes(ev.eligible, ev.policy?.eligible) : moneyVisible ? {state: 'not_recorded'} : {state: 'hidden'},
      approved: ev ? minutes(ev.approved, ev.policy?.approved) : moneyVisible ? {state: 'not_recorded'} : {state: 'hidden'}, payable, outcome: fact.outcome,
      approvalStatus: fact.approvalStatus ?? 'unknown', patternName: fact.patternName ?? ev?.policy?.patternName ?? null,
      patternVersion: fact.patternName !== null ? fact.patternVersion : ev?.policy?.patternVersion ?? null, minuteDeduction: row.formulaOvertime?.minuteDeduction ?? null, lines,
      // The settlement says that it was sent. Its run may be another company's: the one the employee has left, or one where the reader only manages people.
      posting: fact.settlementMode !== 'cash' ? {state: 'not_sent'} : fact.batchPeriod ? posting(fact.batchPeriod, fact.batchStatus) : {state: 'sent_unseen'}, settlement: fact.settlementMode,
    };
  }
  if (!row.attendanceId) return {kind: 'none'};
  if (!row.otMinutes) return {kind: 'none'};
  return {kind: 'legacy', actualMinutes: row.otMinutes, byRate: otByRate(row, {separateOtherRate: true})};
}

/** Whole minutes as a policy's duration step records them; anything else is "not recorded". */
const wholeMinutesOf = (value: unknown): BreakdownMinutes =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? {state: 'known', text: String(value)} : {state: 'not_recorded'};

/** An OvertimeValue as recorded ({state:'known', value:{unit:'minutes', numerator, denominator}}); anything else is "not recorded". */
function minutesOf(value: unknown): BreakdownMinutes {
  const v = value as {state?: unknown; value?: {unit?: unknown; numerator?: unknown; denominator?: unknown}} | null;
  if (!v || v.state !== 'known' || !v.value || v.value.unit !== 'minutes' || typeof v.value.numerator !== 'string' || typeof v.value.denominator !== 'string') return {state: 'not_recorded'};
  try {
    return {state: 'known', text: exactOvertimeMinutesText({unit: 'minutes', numerator: v.value.numerator, denominator: v.value.denominator})};
  } catch {
    return {state: 'not_recorded'};
  }
}

export function eligibleDates(evidence: unknown): Set<string> {
  const dates = (evidence as {period?: {eligibleDates?: unknown}} | null)?.period?.eligibleDates;
  return new Set(Array.isArray(dates) ? dates.filter((d): d is string => typeof d === 'string') : []);
}
function recordedReasons(evidence: unknown): string[] {
  const reasons = (evidence as {period?: {reasons?: unknown}} | null)?.period?.reasons;
  return Array.isArray(reasons) ? reasons.filter((r): r is string => typeof r === 'string').slice(0, 20) : [];
}
/** The payslip's own absence stamp (core/payroll.ts e2632276: `statutory.absent = {days, amount}`), only when positive. */
export function absentStamp(statutory: unknown): {days: number; amount: string} | null {
  const absent = (statutory as {absent?: {days?: unknown; amount?: unknown}} | null)?.absent;
  const amount = Number(absent?.amount), days = Number(absent?.days);
  if (!absent || !Number.isFinite(amount) || amount <= 0) return null;
  return {days: Number.isFinite(days) ? days : 0, amount: String(absent.amount)};
}
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split('-').map(Number);
  const [ty, tm] = to.slice(0, 7).split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
}
function lastDayOf(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}

/** The screen's read: the facts for one employee's page of days, in one read-only transaction. */
export async function readAttendanceBreakdown(
  ctx: SessionContext, employmentId: string, dayPage: readonly AttendanceRangeRow[], from: string, to: string,
): Promise<BreakdownProjection> {
  const days = new Map([[employmentId, dayPage]]);
  if (!dayPage.length) return {days: [], periods: [], amountVisible: new Map()};
  // Day facts are keyed by date, so the whole range is read once: the period strip covers the range, not the page.
  const facts = await withAttendanceTenant(ctx, (tx) => readAttendanceBreakdownFactsTx(tx, days, from, to), {readOnlySnapshot: true});
  return assembleAttendanceBreakdown(days, facts, from, to);
}

/**
 * The companies whose ringgit amounts actually appear in `projection` (an overtime line or a period result in the
 * `shown` state). The background export records exactly these on its receipt, so the download refuses once payroll
 * rights to any of them end, and names no company whose money the file does not carry.
 */
export function shownAmountCompanies(projection: BreakdownProjection, companyOf: ReadonlyMap<string, string>): Set<string> {
  const out = new Set<string>();
  for (const day of projection.days) {
    const ot = day.overtime;
    if (ot.kind === 'pattern' && ot.lines !== 'hidden' && ot.lines.some((line) => line.amount.state === 'shown') && day.companyId) out.add(day.companyId);
  }
  for (const period of projection.periods) {
    const company = companyOf.get(period.employmentId);
    if (period.amount.state === 'shown' && company) out.add(company);
  }
  return out;
}

const NO_FACTS: BreakdownFacts = {companyOf: new Map(), amountVisible: new Map(), patterns: [], evidence: [], lines: [], allowances: [], formulas: [], deducting: new Set(), payslips: []};
/** The day itself (its type, shift and clock times) as the day-by-day review shows it, for a screen that has the results of the day
 * from another reader (77cc26d7). Reads nothing more than the rows it is given. */
export function breakdownDayOf(row: AttendanceRangeRow, employmentId: string): Pick<BreakdownDay, 'date' | 'dayType' | 'shiftCode' | 'checkIn' | 'checkOut'> {
  return assembleAttendanceBreakdown(new Map([[employmentId, [row]]]), NO_FACTS, row.date, row.date).days[0];
}
