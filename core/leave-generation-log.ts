/**
 * fed8129b — WHY EACH LINE OF A GENERATION IS WHAT IT IS, READ BACK FROM WHAT WAS STORED: for View Results and for the log, so the
 * two cannot give the same employee two reasons. The words of the screen are its own, in six languages; the log's are here, in
 * English like the rest of that file. The rule is `generationPersonStatus`; nothing here decides a status or an entitlement.
 */
import { and, between, sql, type SQL } from 'drizzle-orm';

import type { Tx } from '../db/client';
import { anyUuid } from '../db/sql-arrays';
import { leaveLedger } from '../db/schema';
import { todayInKualaLumpur } from '../lib/hr-date';
import { INFORMATION_LEAVE_FIELDS } from '../lib/information-correction';
import { untilMonthAsOf } from '../lib/leave-generation-month';
import {
  isNotIncluded,
  leftOutWhy,
  storedDays,
  storedVerdict,
  whySentence,
  whyValues,
  type GenerationWhy,
  type GenerationWhyFacts,
  type GenerationWhySentence,
} from '../lib/leave-generation-people';
import { readReasonDetail, statusOfLetter, type GenerationPersonStatus } from '../lib/leave-generation-status';
import { entitlementGrantedRowCond, informationLeaveCorrectionsTx } from './leave';

/** Who has a line in a run, each with the letter the run stored for them; nobody, when the two are no longer as many. Read as bytes:
 *  the letter in a place is found at once, and not by counting to it for each of thousands of employees. */
export const runLettersSql = (run: { id: string; tenantId: string }): SQL => sql`
  with kept as materialized (select convert_to(g.summary #>> '{people,statuses}', 'UTF8') as letters
    from leave_generation_run g where g.tenant_id = ${run.tenantId}::uuid and g.id = ${run.id}::uuid)
  select logged.employment_id, chr(get_byte(kept.letters, logged.place::int - 1)) as status
  from kept join (select x.employment_id, row_number() over (order by x.employment_id) as place, count(*) over () as people
    from (select distinct i.employment_id from leave_generation_run_item i where i.tenant_id = ${run.tenantId}::uuid and i.run_id = ${run.id}::uuid) x) logged
    on octet_length(kept.letters) = logged.people`;

/** Those of these pairs of an employee and a leave type that hold days of the year's entitlement, as `employment|leave type`. */
export async function pairsHoldingDays(tx: Tx, year: number, pairs: readonly { employmentId: string; leaveTypeId: string }[]): Promise<ReadonlySet<string>> {
  const held = await tx
    .select({ employmentId: leaveLedger.employmentId, leaveTypeId: leaveLedger.leaveTypeId })
    .from(leaveLedger)
    .where(
      and(
        anyUuid(leaveLedger.employmentId, [...new Set(pairs.map((r) => r.employmentId))]),
        anyUuid(leaveLedger.leaveTypeId, [...new Set(pairs.map((r) => r.leaveTypeId))]),
        entitlementGrantedRowCond(),
        between(leaveLedger.effectiveOn, `${year}-01-01`, `${year}-12-31`),
      ),
    )
    .groupBy(leaveLedger.employmentId, leaveLedger.leaveTypeId)
    .having(sql`sum(${leaveLedger.days}) <> 0`);
  return new Set(held.map((h) => `${h.employmentId}|${h.leaveTypeId}`));
}

/** What the ledger and the audit log say about these employees, for the sentences of their reasons. `before`: the moment a past run
 *  was recorded, which is after its last grant, and by the same clock as the rows. */
export async function whyFacts(
  tx: Tx,
  p: { year: number; held: readonly { employmentId: string; leaveTypeId: string }[]; leftOut: readonly string[]; before?: string },
): Promise<GenerationWhyFacts> {
  const held = p.held.length === 0 ? [] : await tx
    .select({
      employmentId: leaveLedger.employmentId,
      leaveTypeId: leaveLedger.leaveTypeId,
      days: sql<string>`sum(${leaveLedger.days})`,
      parts: sql<number>`count(*)::int`,
      last: sql<string>`max(${leaveLedger.createdAt})::text`,
    })
    .from(leaveLedger)
    .where(
      and(
        anyUuid(leaveLedger.employmentId, [...new Set(p.held.map((h) => h.employmentId))]),
        anyUuid(leaveLedger.leaveTypeId, [...new Set(p.held.map((h) => h.leaveTypeId))]),
        entitlementGrantedRowCond(),
        between(leaveLedger.effectiveOn, `${p.year}-01-01`, `${p.year}-12-31`),
        sql`${leaveLedger.days} <> 0`,
        p.before ? sql`${leaveLedger.createdAt} <= ${p.before}::timestamptz` : undefined,
      ),
    )
    .groupBy(leaveLedger.employmentId, leaveLedger.leaveTypeId);
  const corrected = await informationLeaveCorrectionsTx(tx, `${p.year}-01-01`, p.leftOut, p.before);
  return {
    held: new Map(held.map((h) => [`${h.employmentId}|${h.leaveTypeId}`, { days: Number(h.days), on: todayInKualaLumpur(new Date(h.last)), parts: h.parts > 1 }])),
    corrected: new Map(corrected.map((c) => [c.employmentId, { on: c.on, fields: c.fields }])),
  };
}

/** One stored line, with what it takes to say why. */
export type StoredRunLine = {
  employmentId: string;
  leaveTypeId: string;
  leaveTypeName: string;
  outcome: string;
  days: string;
  earnedDays: string | null;
  failureReason: string | null;
  /** 470dbc9d — which cause a 'no_entitlement' had. A run made before it has none, and keeps its general sentence. */
  reasonDetail?: unknown;
  /** The leave type's earning method when the run was made. */
  earningMethod: string | null;
  hiredOn: string;
  terminatedOn: string | null;
};

/** The stored lines of a manual run, each with its reason in the same place, and the status the run stored for an employee. */
export async function explainStoredLines(
  tx: Tx,
  run: { id: string; tenantId: string; leaveYear: number; untilMonth: number | null; createdAt: string },
  lines: readonly StoredRunLine[],
): Promise<{ why: GenerationWhy[]; statusOf: (employmentId: string) => GenerationPersonStatus | null }> {
  const letters = new Map([...(await tx.execute<{ employment_id: string; status: string }>(runLettersSql(run)))].map((l) => [l.employment_id, l.status]));
  const codes = lines.map((i) => storedVerdict({ outcome: i.outcome, days: i.days, earnedDays: i.earnedDays, failure: i.failureReason }));
  const facts = await whyFacts(tx, {
    year: run.leaveYear,
    held: lines.filter((_, at) => codes[at] === 'up_to_date'),
    leftOut: [...new Set(lines.filter((i) => i.outcome === 'information_correction_review').map((i) => i.employmentId))],
    before: run.createdAt,
  });
  // An earned line without days, of somebody who joined after the month the run was made until.
  const monthEnd = run.untilMonth === null ? null : untilMonthAsOf(run.leaveYear, run.untilMonth, todayInKualaLumpur(new Date(run.createdAt)));
  const why = lines.map((i, at): GenerationWhy => {
    if (isNotIncluded(i.outcome)) return leftOutWhy(i.outcome, i, facts.corrected);
    const code = codes[at];
    const about = { leaveTypeId: i.leaveTypeId, leaveTypeName: i.leaveTypeName };
    if (code === 'earned_method' && i.earningMethod === 'earned_monthly' && monthEnd !== null && i.hiredOn > monthEnd) {
      return { ...about, code: 'joined_after_month', on: i.hiredOn };
    }
    if (code === 'added') return { ...about, code, days: Math.round(storedDays(i) * 100) / 100 };
    const detail = code === 'no_entitlement' ? readReasonDetail(i.reasonDetail) : null;
    if (detail) return { ...about, code: detail.kind, on: detail.on, detail };
    return { ...about, code, ...(code === 'up_to_date' ? facts.held?.get(`${i.employmentId}|${i.leaveTypeId}`) : {}) };
  });
  return { why, statusOf: (id) => statusOfLetter(letters.get(id) ?? '') };
}

// ── The log's words ──────────────────────────────────────────────────────────────────────────────────

const SENTENCES: Readonly<Record<GenerationWhySentence, string>> = {
  no_tables: '{type} has no entitlement table',
  no_table: 'Not in any {type} table',
  table_later: 'In the table {table} now, but not on {date}, the day this entitlement is worked out for',
  no_tier: 'Completed years of service: {years}. The table {table} starts at year {start}.',
  zero_days: 'The table {table} gives 0 days of {type}',
  added: '{days} days of {type} added by this run',
  grantedOn: '{days} days granted on {date}',
  grantedLast: '{days} days granted, the last on {date}',
  upToDate: 'Nothing new since the last run',
  no_band: 'No {type} entitlement table covers this employee',
  prorated_to_zero: 'The days of {type} for {year} work out to 0',
  joined_after_month: 'Joined on {date}, after the chosen month',
  unconfigured_method: 'The earning method of {type} is not in use',
  earned_method: 'No days of {type} earned yet',
  frozen: '{type} is frozen for this employee',
  pack_blocked: "The country's leave rules are not active",
  not_eligible: '{type} is not for this employee',
  follows_replacement_credit: '{type} is given from approved replacement work',
  no_balance: '{type} keeps no balance',
  corrected: '{fields} corrected from {date}. Check the days, then add them in Leave Adjustments.',
  correctedNoField: 'The employment record was corrected from {date}. Check the days, then add them in Leave Adjustments.',
  correctedUnknown: 'The employment record was corrected. Check the days, then add them in Leave Adjustments.',
  timeout: 'Took too long, so this employee was not processed',
  access_lost: 'The person who started the run no longer had access',
  engine_error: 'An error stopped this employee from being processed',
  joined_after_year: 'Joined on {date}, after {year}',
  left_before_year: 'Left on {date}, before {year}',
  not_started_yet: 'Joins on {date}',
  joined_and_left_in_year: 'Joined on {from} and left on {to}',
  no_leave_type: 'No leave type was left to generate',
  not_reached: 'Not processed by this run',
};

/** The names of the corrected fields as the log says them: "Job Grade", from the field's own name. */
const FIELD_IN_LOG: Readonly<Partial<Record<(typeof INFORMATION_LEAVE_FIELDS)[number], string>>> = {
  companyId: 'Company', hiredOn: 'Group Join Date', gradeId: 'Job Grade', businessUnitId: 'Business Unit', orgDivision: 'Division', orgBranch: 'Branch',
  orgRegion: 'Region', orgLine: 'Line', orgSection: 'Section', orgTeam: 'Team', orgBase: 'Base', employmentCategory: 'Category',
};
const fieldInLog = (field: string): string =>
  FIELD_IN_LOG[field as keyof typeof FIELD_IN_LOG] ?? field.replace(/Id$/, '').replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());

export function whyInLog(why: GenerationWhy, year: number): string {
  const values = whyValues(why, { year, fields: (why.fields ?? []).map(fieldInLog) });
  return SENTENCES[whySentence(why).key].replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ''));
}
