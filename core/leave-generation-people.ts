/**
 * fed8129b — THE FOUR COUNTS OF A GENERATE ENTITLEMENT RUN, as its record keeps them and as a reader is shown them. Who has which
 * status is decided once, by `generationPersonStatus` (lib/leave-generation-status.ts); nothing here decides it again.
 */
import { sql, type SQL } from 'drizzle-orm';

import type { SessionContext } from '../db/client';
import {
  GENERATION_CORRECTABLE,
  GENERATION_FAILURE_REASONS,
  GENERATION_REASON_DETAILS,
  NOT_SET_UP,
  countPeople,
  countResults,
  employeesProcessed,
  readGenerationPeople,
  readGenerationResults,
  statusLetter,
  type GenerationCompanyCounts,
  type GenerationEmployeeCounts,
  type GenerationPeople,
  type GenerationPersonStatus,
  type GenerationResults,
  type GenerationStoredPeople,
} from '../lib/leave-generation-status';
import { administersCompanyWhere, administersEveryCompany, callerAdministeredCompaniesSql } from './approvals';

export type RunPerson = {
  employmentId: string;
  companyId: string;
  status: GenerationPersonStatus;
  /** What the record's own three counts say of them; null for somebody the run left out before processing. */
  ended: keyof GenerationEmployeeCounts | null;
  /** 470dbc9d — which of the four results they are counted under (`resultCountOf`). */
  result: keyof GenerationResults;
  /** They have a line in the run's log. */
  logged: boolean;
};

const PLACE = { ready: 0, granted: 1, not_eligible: 2, needs_review: 3 } as const satisfies Record<GenerationPersonStatus, number>;
const ENDED = { successful: 4, notGranted: 5, failed: 6 } as const satisfies Record<keyof GenerationEmployeeCounts, number>;
const RESULT = { given: 7, already: 8, failed: 9, notApplicable: 10 } as const satisfies Record<keyof GenerationResults, number>;

/** What a manual run keeps: see `GenerationStoredPeople`. */
export function storedPeople(people: readonly RunPerson[]): GenerationStoredPeople {
  const companies: Record<string, GenerationCompanyCounts> = {};
  for (const p of people) {
    const counts = (companies[p.companyId] ??= [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    counts[PLACE[p.status]] += 1;
    counts[RESULT[p.result]] += 1;
    if (p.ended) counts[ENDED[p.ended]] += 1;
  }
  const logged = people.filter((p) => p.logged).sort((a, b) => (a.employmentId < b.employmentId ? -1 : 1));
  return { ...countPeople(people.map((p) => p.status)), results: countResults(people.map((p) => p.result)), companies, statuses: logged.map((p) => statusLetter(p.status)).join('') };
}

export const textArray = (values: readonly string[]): SQL => sql`array[${sql.join(values.map((value) => sql`${value}`), sql`, `)}]::text[]`;

/** 470dbc9d — what a stored line `i` came to, as `generationResultGroup` reads it: `storedVerdict` (lib/leave-generation-people.ts) in
 *  SQL, for the reads that count or look for lines. test/470dbc9d-generation-results-db.test.ts holds the two against each other. */
export const storedVerdictSql: SQL = sql`(case
    when i.failure_reason is not null then case when i.failure_reason = any(${textArray(GENERATION_FAILURE_REASONS)}) then i.failure_reason else 'engine_error' end
    when (i.outcome = 'granted' and i.days > 0) or i.earned_days > 0 then 'added'
    when i.outcome in ('granted', 'already_open') or i.earned_days is not null then 'up_to_date'
    when i.outcome = 'no_entitlement' and i.reason_detail ->> 'kind' = any(${textArray(GENERATION_REASON_DETAILS)}) then i.reason_detail ->> 'kind'
    else i.outcome end)`;

/** The columns `shownCounts` reads, for the rows `r` of leave_generation_run. A run made before the counts were kept has none of
 *  them; the employees it gave leave to are in its own log, and are counted there. Its log holding none of them, while the record says
 *  leave was given, is not nobody: it is not known. 470dbc9d — a run that kept everybody and not yet its results has them in its lines:
 *  `counted`, of the employees this reader may see: for an administrator of some companies the employees of those are looked up once for
 *  the whole page, by company, never one by one for every line of every run. */
export const peopleColumns = (ctx: SessionContext): SQL => sql`,
    (r.summary -> 'people') - 'statuses' - 'companies' as people, r.actor_user_id is not distinct from ${ctx.userId ?? null}::uuid as mine,
    ${
      administersEveryCompany(ctx)
        ? sql`null::jsonb as own, 0 as others`
        : sql`(select jsonb_agg(s.n order by s.place) from (
        select v.place, sum(v.n::int) as n from jsonb_each(r.summary #> '{people,companies}') c, jsonb_array_elements_text(c.value) with ordinality v(n, place)
        where ${administersCompanyWhere(ctx, sql`c.key::uuid`)} group by v.place) s) as own,
      (select count(*)::int from jsonb_object_keys(r.summary #> '{people,companies}') c(id) where not ${administersCompanyWhere(ctx, sql`c.id::uuid`)}) as others`
    },
    case when r.execution_type = 'manual' and r.summary -> 'people' is null then nullif((select count(distinct i.employment_id)::int from leave_generation_run_item i
      where i.tenant_id = r.tenant_id and i.run_id = r.id and ((i.outcome = 'granted' and i.days > 0) or i.earned_days > 0)), case when r.granted > 0 then 0 end) end as given,
    case when r.execution_type = 'manual' and r.summary -> 'people' is not null and r.summary #> '{people,results}' is null then (
      select jsonb_build_object('given', count(*) filter (where not e.failed and e.given), 'already', count(*) filter (where not e.failed and not e.given and e.has), 'failed', count(*) filter (where e.failed))
      from (select x.employment_id, bool_or(x.code = any(${textArray(GENERATION_CORRECTABLE)}) and not (r.leave_type_ids = '[]'::jsonb and x.code = any(${textArray(NOT_SET_UP)}))) as failed, bool_or(x.code = 'added') as given, bool_or(x.code = 'up_to_date') as has
        from (select i.employment_id, ${storedVerdictSql} as code from leave_generation_run_item i ${
          administersEveryCompany(ctx) ? sql`` : sql`join unnest(array(select ie.id from employment ie where ie.company_id = any(${callerAdministeredCompaniesSql(ctx) ?? sql`array[]::uuid[]`}))) own_employee(id) on own_employee.id = i.employment_id`
        } where i.tenant_id = r.tenant_id and i.run_id = r.id) x group by x.employment_id) e) end as counted`;
export type PeopleRow = { people: unknown; mine: boolean; own: number[] | null; others: number; given: number | null; counted: Omit<GenerationResults, 'notApplicable'> | null };

/** The counts one reader is shown of one run. */
export type ShownCounts = {
  /** False: the run covers companies this reader does not have, and the counts are of their own companies' employees. What the run
   *  came to for each leave type, and its records, cannot be told apart by company and are not shown. */
  whole: boolean;
  selected: number;
  counts: GenerationEmployeeCounts;
  /** Null: the run was made before they were kept. */
  people: GenerationPeople | null;
  /** 470dbc9d — successful, failed and not applicable. Null: the run was made before they were kept. */
  results: GenerationResults | null;
  /** Employees who got leave. Null: a run made before the counts were kept, and nothing says it. */
  given: number | null;
};

/**
 * What this reader may be told of a run. Null: nothing. An administrator of some companies gets the counts of those companies: a
 * manual run keeps them apart (since fed8129b), and a run they made themselves held nobody else. An automatic run covers every
 * company, and its totals would tell them about the others.
 */
export function shownCounts(
  ctx: SessionContext,
  run: PeopleRow & { automatic: boolean; selected: number; counts: GenerationEmployeeCounts },
): ShownCounts | null {
  const people = readGenerationPeople(run.people);
  const stored = people && readGenerationResults((run.people as { results?: unknown }).results);
  const fromLines = (total: number) => run.counted && { ...run.counted, notApplicable: Math.max(total - run.counted.given - run.counted.already - run.counted.failed, 0) };
  const results = stored ?? (people && fromLines(people.total));
  const every = { whole: true, selected: people?.total ?? run.selected, counts: run.counts, people, results, given: people?.ready ?? run.given };
  if (administersEveryCompany(ctx)) return every;
  if (run.automatic) return null;
  if (!people) return run.mine ? every : null;
  if (run.others === 0) return every;
  const [ready, granted, notEligible, needsReview, successful, notGranted, failed, given, already, resultFailed, notApplicable] = run.own ?? [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const own = { ready, granted, notEligible, needsReview, total: ready + granted + notEligible + needsReview };
  const ownResults = stored ? { given: given ?? 0, already: already ?? 0, failed: resultFailed ?? 0, notApplicable: notApplicable ?? 0 } : fromLines(own.total);
  return { whole: false, selected: own.total, counts: { successful, notGranted, failed }, people: own, results: ownResults, given: ready };
}

/** Employees chosen and left out before processing. */
export const leftOut = (shown: ShownCounts): number => Math.max(shown.selected - employeesProcessed(shown.counts), 0);
