/**
 * Board b0cdd1da — OT Claimable Condition: what one employee may claim for some dates
 * (docs/adr/2026-12-28-ot-claimable-condition.md).
 *
 * THE ONE MATCHER. HR's templates stand in one ordered list; the first active one that matches the employee on the overtime
 * date decides, and no match leaves both Overtime Pay and Replacement Leave allowed. The employee filters are the shared ones
 * (core/org-criteria.ts), asked as at each date; nothing here is a second reading of them.
 *
 * WHO ASKS. The submission owner (core/attendance.ts) for every overtime request, and core/replacement-request.ts for a
 * Replacement Credit request. The person who submits may not read a template, so the candidates, the salary range and the
 * right to Overtime Pay are answered by database functions (migration 10780), which refuse with an error whoever may not ask.
 *
 * FAILS CLOSED. Hidden or missing records never read as "no template matched": a date without a proven company, an employment
 * or an assignment the caller cannot see, or a template that changed between the two reads raises OvertimeClaimUnavailableError.
 *
 * STATEMENTS. One when no template can apply; two for any number of dates when some can. Only when a date's answer is Replacement
 * Leave Only is the overtime law asked: the country pack's own reads of its rulesets (four for Malaysia) and one function, once for
 * all those dates.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../../db/client';
import { uuidArrayParam } from '../../db/sql-arrays';
import { company, employment, overtimeClaimDecision } from '../../db/schema';
import { orgCriteriaPredicate, type OrgCriteria } from '../../core/org-criteria';
import { packFor } from '../../localization/registry';
import { OvertimeClaimUnavailableError, type OvertimeClaim, type OvertimeClaimEntitlement } from '../../lib/overtime-claim';

/** The shift and the Schedule Group of a date. On a rest or off day the shift is the usual one. */
export type OvertimeClaimSchedule = { shiftId: string | null; scheduleGroupId: string | null };
/** `companyId` null: no employer is proven for the date. */
export type OvertimeClaimDay = { date: string; companyId: string | null };
type Candidate = {
  versionId: string; entitlement: OvertimeClaimEntitlement; criteria: OrgCriteria; shiftIds: string[]; scheduleGroupIds: string[]; hasSalaryRange: boolean;
};

const NOTHING_MATCHED = { entitlement: 'both', payKept: false, versionId: null } as const;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const dateArrayParam = (dates: readonly string[]): SQL => {
  if (dates.some((date) => !ISO.test(date))) throw new RangeError('Invalid date list');
  return sql`${'{' + dates.join(',') + '}'}::date[]`;
};
/** The database refuses whoever may not ask about this employee (42501). To every door that is "could not be checked". */
function unreadable(error: unknown): never {
  let cause: unknown = error;
  for (let depth = 0; cause && typeof cause === 'object' && depth < 5; depth++) {
    if ((cause as { code?: string }).code === '42501') throw new OvertimeClaimUnavailableError({ cause: error });
    cause = (cause as { cause?: unknown }).cause;
  }
  throw error;
}

/**
 * The answer for each of `days` (1 or more dates of one employee, each with the company proven for it). A date without a proven
 * company has NO answer as soon as any template is switched on, and whoever files must refuse it.
 *
 * `schedules` is called once, and only when a template asks for a shift or a Schedule Group; it answers every date.
 */
export async function overtimeClaimTx(tx: Tx, p: {
  employmentId: string;
  days: readonly OvertimeClaimDay[];
  schedules: (dates: readonly string[]) => Promise<ReadonlyMap<string, OvertimeClaimSchedule>>;
}): Promise<Map<string, OvertimeClaim>> {
  const out = new Map<string, OvertimeClaim>();
  if (p.days.length === 0) return out;
  const { candidates, unproven } = await candidatesTx(tx, p.employmentId, [...new Set(p.days.map((day) => day.companyId))]);
  const noSchedule: OvertimeClaimSchedule = { shiftId: null, scheduleGroupId: null };
  const days = p.days.filter((day): day is { date: string; companyId: string } => day.companyId !== null || !unproven);
  if (candidates.length === 0 || days.length === 0) {
    for (const { date } of days) out.set(date, { ...NOTHING_MATCHED, ...noSchedule });
    return out;
  }
  const dates = days.map((day) => day.date);
  const asksSchedule = candidates.some(({ candidate }) => candidate.shiftIds.length > 0 || candidate.scheduleGroupIds.length > 0);
  const schedules = asksSchedule ? await p.schedules(dates) : null;
  const scheduleOf = (date: string): OvertimeClaimSchedule => {
    if (!schedules) return noSchedule;
    const schedule = schedules.get(date);
    if (!schedule) throw new OvertimeClaimUnavailableError();
    return schedule;
  };

  // The company, the shift and the Schedule Group are compared here; what is left of each template goes into the statement.
  const asked: { candidate: Candidate; dates: string[] }[] = [];
  for (const { candidate, companyIds } of candidates) {
    const own = days.filter(({ date, companyId }) => {
      const { shiftId, scheduleGroupId } = scheduleOf(date);
      return companyIds.has(companyId)
        && (candidate.shiftIds.length === 0 || (shiftId !== null && candidate.shiftIds.includes(shiftId)))
        && (candidate.scheduleGroupIds.length === 0 || (scheduleGroupId !== null && candidate.scheduleGroupIds.includes(scheduleGroupId)));
    }).map(({ date }) => date);
    if (own.length > 0) asked.push({ candidate, dates: own });
  }
  const matched = await firstMatchesTx(tx, { employmentId: p.employmentId, days }, asked);

  const leaveOnly: { date: string; country: string | null }[] = [];
  for (const date of dates) {
    const { index, country } = matched.get(date)!;
    const decided = index === null ? null : asked[index].candidate;
    if (decided?.entitlement === 'leave') leaveOnly.push({ date, country });
    out.set(date, { ...(decided ? { entitlement: decided.entitlement, payKept: false, versionId: decided.versionId } : NOTHING_MATCHED), ...scheduleOf(date) });
  }
  for (const date of await keepsPayDatesTx(tx, p.employmentId, leaveOnly)) out.set(date, { ...out.get(date)!, payKept: true });
  return out;
}

/** The active templates of the companies, in HR's order, each with the companies it was offered for. `unproven`: a date has no
 *  proven company, and some template is on. */
async function candidatesTx(tx: Tx, employmentId: string, companyIds: readonly (string | null)[]): Promise<{ candidates: { candidate: Candidate; companyIds: Set<string> }[]; unproven: boolean }> {
  const known = companyIds.filter((id): id is string => id !== null);
  const rows = await tx.execute<{
    company_id: string | null; version_id: string; place: number; entitlement: OvertimeClaimEntitlement; criteria: OrgCriteria; shift_ids: string[]; schedule_group_ids: string[]; has_salary_range: boolean;
  }>(sql`select c.id::text as company_id,t.version_id::text,t.place,t.entitlement,t.criteria,to_jsonb(t.shift_ids) as shift_ids,
      to_jsonb(t.schedule_group_ids) as schedule_group_ids,t.has_salary_range
    from (select u.id from unnest(${uuidArrayParam(known)}) u(id)${known.length < companyIds.length ? sql` union all select null::uuid` : sql``}) c cross join lateral app.overtime_claim_candidates(${employmentId}::uuid,c.id) t
    order by t.place,t.version_id`).catch(unreadable);
  const byVersion = new Map<string, { candidate: Candidate; companyIds: Set<string> }>();
  let unproven = false;
  for (const row of rows) {
    if (row.company_id === null) { unproven = true; continue; }
    const seen = byVersion.get(row.version_id);
    if (seen) seen.companyIds.add(row.company_id);
    else byVersion.set(row.version_id, {
      candidate: { versionId: row.version_id, entitlement: row.entitlement, criteria: row.criteria, shiftIds: row.shift_ids, scheduleGroupIds: row.schedule_group_ids, hasSalaryRange: row.has_salary_range },
      companyIds: new Set([row.company_id]),
    });
  }
  return { candidates: [...byVersion.values()], unproven };
}

/**
 * For each date the place in `asked` of the first template that matches, or null; and the country of the date's company.
 *
 * ONE READ OF THE EMPLOYEE'S ASSIGNMENTS. The shared predicate names the table `assignment`, so the statement's own `assignment`, this
 * employee's rows as row security shows them, answers for it. Read once per template instead, the table's row security is planned
 * once per template too: with 100 templates that alone was about 100 ms of every submission, whatever the number of dates.
 */
async function firstMatchesTx(tx: Tx, p: { employmentId: string; days: readonly { date: string; companyId: string }[] }, asked: readonly { candidate: Candidate; dates: string[] }[]) {
  const dates = p.days.map((day) => day.date), onDate = sql`d.on_date`;
  const ranged = asked.filter(({ candidate }) => candidate.hasSalaryRange).map(({ candidate }) => candidate.versionId);
  const branches = asked.map(({ candidate, dates: own }, index) => sql`when ${sql.join([
    ...(own.length < dates.length ? [sql`${onDate} = any(${dateArrayParam(own)})`] : []),
    sql`(${orgCriteriaPredicate({ criteria: candidate.criteria, asOf: onDate, endedOnDateExcluded: true })})`,
    ...(candidate.hasSalaryRange ? [sql`${candidate.versionId}::uuid = any(paid.versions)`] : []),
  ], sql` and `)} then ${sql.raw(String(index))}`);
  const rows = await tx.execute<{ on_date: string; country: string | null; employed: boolean; assigned: boolean; salary_rows: number; first_match: number | null }>(sql`
    with assignment as materialized (select a.* from public.assignment a where a.employment_id=${p.employmentId}::uuid and a.superseded_at is null),
    salary as materialized (${ranged.length > 0
      ? sql`select s.version_id,s.on_date,s.matches from app.overtime_claim_salary_matches(${p.employmentId}::uuid,${uuidArrayParam(ranged)},${dateArrayParam(dates)}) s`
      : sql`select null::uuid as version_id,null::date as on_date,false as matches where false`})
    select d.on_date::text as on_date,(select ${company.country} from ${company} where ${company.id}=d.company_id) as country,
      ${employment.id} is not null as employed,
      exists(select 1 from assignment dated where dated.employment_id=${employment.id}
        and dated.valid_from<=d.on_date and (dated.valid_to is null or dated.valid_to>d.on_date)) as assigned,
      (select count(*)::int from salary) as salary_rows,
      ${branches.length > 0 ? sql`case ${sql.join(branches, sql` `)} end` : sql`null`}::int as first_match
    from unnest(${dateArrayParam(dates)},${uuidArrayParam(p.days.map((day) => day.companyId))}) d(on_date,company_id)
    left join (select s.on_date,array_agg(s.version_id) as versions from salary s where s.matches group by s.on_date) paid on paid.on_date=d.on_date
    left join ${employment} on ${employment.id}=${p.employmentId}::uuid`).catch(unreadable);
  const out = new Map(rows.map((row) => [row.on_date, { index: row.first_match, country: row.country }]));
  // A hidden employment or assignment would answer "no filter matches"; a missing salary answer means that a template was
  // changed or switched off since the first read.
  if (rows.length !== dates.length || dates.some((date) => !out.has(date))
    || rows.some((row) => !row.employed || !row.assigned || row.salary_rows !== ranged.length * dates.length)) throw new OvertimeClaimUnavailableError();
  return out;
}

/**
 * D3 — the dates on which Replacement Leave Only leaves Overtime Pay open: the overtime law protects the employee, or nobody can
 * tell because no salary or no published ceiling is on record. The ceiling is the country pack's for the date
 * (core/first-schedule-protection.ts); the wages stay in the database, which answers yes or no.
 */
async function keepsPayDatesTx(tx: Tx, employmentId: string, days: readonly { date: string; country: string | null }[]): Promise<string[]> {
  if (days.length === 0) return [];
  const keeps = new Set(days.map((day) => day.date)), asked: { date: string; ceiling: number }[] = [];
  for (const country of new Set(days.map((day) => day.country))) {
    const own = days.filter((day) => day.country === country).map((day) => day.date);
    const rules = await packFor(country)?.payroll.loadRulesets(tx, own);
    for (const date of own) {
      const ceiling = rules?.get(date)?.ot?.wageCeiling;
      if (typeof ceiling === 'number' && Number.isFinite(ceiling)) asked.push({ date, ceiling });
    }
  }
  if (asked.length > 0) {
    const rows = await tx.execute<{ on_date: string; keeps: boolean }>(sql`select k.on_date::text as on_date,k.keeps
      from app.overtime_claim_keeps_pay(${employmentId}::uuid,${'{' + asked.map((day) => String(day.ceiling)).join(',') + '}'}::numeric[],${dateArrayParam(asked.map((day) => day.date))}) k`).catch(unreadable);
    for (const row of rows) if (row.keeps === false) keeps.delete(row.on_date);
  }
  return [...keeps];
}

/** Records what decided each filed request, in the transaction that filed it. Without RETURNING: the person who submits may not
 *  read it. The database refuses a row that does not belong to a request of this very transaction. */
export async function recordOvertimeClaimsTx(tx: Tx, tenantId: string, employmentId: string,
  rows: readonly { date: string; claim: OvertimeClaim; request: { correctionId: string } | { replacementRequestId: string } }[]): Promise<void> {
  if (rows.length === 0) return;
  await tx.insert(overtimeClaimDecision).values(rows.map(({ date, claim, request }) => ({
    tenantId, employmentId, workedDate: date,
    attendanceCorrectionId: 'correctionId' in request ? request.correctionId : null,
    replacementRequestId: 'replacementRequestId' in request ? request.replacementRequestId : null,
    versionId: claim.versionId, entitlement: claim.entitlement,
    result: claim.payKept && 'correctionId' in request ? 'pay_kept' as const : 'allowed' as const,
    shiftId: claim.shiftId, scheduleGroupId: claim.scheduleGroupId,
  })));
}
