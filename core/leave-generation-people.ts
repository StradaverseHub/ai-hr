/**
 * fed8129b — THE FOUR COUNTS OF A GENERATE ENTITLEMENT RUN, as its record keeps them and as a reader is shown them. Who has which
 * status is decided once, by `generationPersonStatus` (lib/leave-generation-status.ts); nothing here decides it again.
 */
import { sql, type SQL } from 'drizzle-orm';

import type { SessionContext } from '../db/client';
import {
  countPeople,
  employeesProcessed,
  readGenerationPeople,
  statusLetter,
  type GenerationCompanyCounts,
  type GenerationEmployeeCounts,
  type GenerationPeople,
  type GenerationPersonStatus,
  type GenerationStoredPeople,
} from '../lib/leave-generation-status';
import { administersCompanyWhere, administersEveryCompany } from './approvals';

export type RunPerson = {
  employmentId: string;
  companyId: string;
  status: GenerationPersonStatus;
  /** What the record's own three counts say of them; null for somebody the run left out before processing. */
  ended: keyof GenerationEmployeeCounts | null;
  /** They have a line in the run's log. */
  logged: boolean;
};

const PLACE = { ready: 0, granted: 1, not_eligible: 2, needs_review: 3 } as const satisfies Record<GenerationPersonStatus, number>;
const ENDED = { successful: 4, notGranted: 5, failed: 6 } as const satisfies Record<keyof GenerationEmployeeCounts, number>;

/** What a manual run keeps: see `GenerationStoredPeople`. */
export function storedPeople(people: readonly RunPerson[]): GenerationStoredPeople {
  const companies: Record<string, GenerationCompanyCounts> = {};
  for (const p of people) {
    const counts = (companies[p.companyId] ??= [0, 0, 0, 0, 0, 0, 0]);
    counts[PLACE[p.status]] += 1;
    if (p.ended) counts[ENDED[p.ended]] += 1;
  }
  const logged = people.filter((p) => p.logged).sort((a, b) => (a.employmentId < b.employmentId ? -1 : 1));
  return { ...countPeople(people.map((p) => p.status)), companies, statuses: logged.map((p) => statusLetter(p.status)).join('') };
}

/** The columns `shownCounts` reads, for the rows `r` of leave_generation_run. A run made before the counts were kept has none of
 *  them; the employees it gave leave to are in its own log, and are counted there. Its log holding none of them, while the record says
 *  leave was given, is not nobody: it is not known. */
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
      where i.tenant_id = r.tenant_id and i.run_id = r.id and ((i.outcome = 'granted' and i.days > 0) or i.earned_days > 0)), case when r.granted > 0 then 0 end) end as given`;
export type PeopleRow = { people: unknown; mine: boolean; own: number[] | null; others: number; given: number | null };

/** The counts one reader is shown of one run. */
export type ShownCounts = {
  /** False: the run covers companies this reader does not have, and the counts are of their own companies' employees. What the run
   *  came to for each leave type, and its records, cannot be told apart by company and are not shown. */
  whole: boolean;
  selected: number;
  counts: GenerationEmployeeCounts;
  /** Null: the run was made before they were kept. */
  people: GenerationPeople | null;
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
  const every = { whole: true, selected: people?.total ?? run.selected, counts: run.counts, people, given: people?.ready ?? run.given };
  if (administersEveryCompany(ctx)) return every;
  if (run.automatic) return null;
  if (!people) return run.mine ? every : null;
  if (run.others === 0) return every;
  const [ready, granted, notEligible, needsReview, successful, notGranted, failed] = run.own ?? [0, 0, 0, 0, 0, 0, 0];
  const own = { ready, granted, notEligible, needsReview, total: ready + granted + notEligible + needsReview };
  return { whole: false, selected: own.total, counts: { successful, notGranted, failed }, people: own, given: ready };
}

/** Employees chosen and left out before processing. */
export const leftOut = (shown: ShownCounts): number => Math.max(shown.selected - employeesProcessed(shown.counts), 0);
