/**
 * ONE PERSON PER EMPLOYEE ID — which employment period an Employee ID names (board a1412a3d, migration 9690,
 * docs/adr/2026-12-16-rehire-keep-employee-id.md).
 *
 * An Employee ID used to name exactly one employment (`employment_employee_code_uq`). Since a1412a3d a returning
 * employee may keep their previous ID, so one ID can name several employment PERIODS of ONE person (the database
 * refuses two different people sharing an ID: `employment_employee_code_person_ex`). Every place that turns an
 * Employee ID into an employment asks THIS module which period is meant, so all of them answer the same way:
 *
 *   - a row that carries a date belongs to the period that was current on that date (its end, the earliest of
 *     Resignation Date, Last Working Date and termination, is on or after the date, or it has none);
 *   - a date between two periods belongs to the period that followed it; a date after the last period ended,
 *     and a row without a date, belong to the person's NEWEST period;
 *   - candidates that belong to two different people (only possible for keys folded by the caller, e.g. a
 *     lower-cased file value matching "abc" and "ABC") are AMBIGUOUS: never a silent pick.
 *
 * Periods of one person sharing an Employee ID never overlap (Rehired keeps an ID only when every other period
 * holding it has ended, migration 9690's claim, and admits an effective date only after the latest end of the
 * person's periods, core/rehire.ts), so at most one of them is open and ordering by end date (open last) is their
 * order in time; two open candidates are ambiguous. The rule is for EMPLOYEE ID matches only: a person's
 * employments found by email or IC may run side by side, and such matches must not be resolved here. Only the end date is used: a period's start can move (an internal transfer moves join_date, an earlier
 * Group Join Date moves hired_on), its end cannot be earlier than the next period's start.
 *
 * It resolves among the rows the CALLER read, under the caller's own visibility (row security, company and
 * Workforce predicates). It never widens what a reader may see. Pure: no database import, so the screens' pasted
 * lists (lib/employment-selection.ts) and the server matchers share it. Set-based by construction: the caller reads
 * all candidates in one statement and indexes them here; nothing here issues a query.
 *
 * The ratchet test/employee-code-resolver-ratchet.test.ts fails when a new Employee-ID-keyed lookup is built
 * outside this module.
 */

/** What the resolver needs to know about one candidate employment period. */
export type EmployeeCodePeriodFacts = {
  /** The employment id. */
  id: string;
  /** The person; candidates of two different people are ambiguous. Omit only where the source has no person. */
  personId?: string | null;
  /** 'YYYY-MM-DD': least(resignation_date, last_working_date, terminated_on); null while the period is open. */
  end: string | null;
  /** A tie-break that sorts in time (created_at, or hired_on where the source has nothing better). */
  order?: string | null;
  /**
   * For RANGE questions only (chooseEmployeeCodePeriodForRange): a day on or before which the period had begun,
   * typically hired_on. It may be earlier than the real start (an earlier Group Join Date moves hired_on), which
   * only makes a range look covered by more periods, and that is refused, never guessed.
   */
  start?: string | null;
};

/** The outcome of resolving one Employee ID. */
export type EmployeeCodeResolution<T> = T | 'ambiguous' | undefined;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}/;

function day(value: string | null | undefined): string | null {
  const text = value == null ? '' : String(value);
  return ISO_DAY.test(text) ? text.slice(0, 10) : null;
}

/** Chronological order of one person's periods: by end date, open last; then the tie-break; then id. */
function chronological(a: EmployeeCodePeriodFacts, b: EmployeeCodePeriodFacts): number {
  const ae = day(a.end), be = day(b.end);
  if (ae !== be) {
    if (ae === null) return 1;
    if (be === null) return -1;
    return ae < be ? -1 : 1;
  }
  const ao = a.order == null ? '' : String(a.order), bo = b.order == null ? '' : String(b.order);
  if (ao !== bo) return ao < bo ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * The period an Employee ID names, among `candidates` (all rows the caller read for that one ID).
 * `asOf` is the row's date ('YYYY-MM-DD'), or null/undefined for an undated row.
 */
export function chooseEmployeeCodePeriod<T>(
  candidates: readonly T[],
  asOf: string | null | undefined,
  facts: (row: T) => EmployeeCodePeriodFacts,
): EmployeeCodeResolution<T> {
  if (!candidates.length) return undefined;
  const byId = new Map<string, { row: T; f: EmployeeCodePeriodFacts }>();
  for (const row of candidates) {
    const f = facts(row);
    if (!byId.has(f.id)) byId.set(f.id, { row, f });
  }
  const rows = [...byId.values()];
  if (rows.length === 1) return rows[0].row;
  const people = new Set(rows.map(({ f }) => f.personId ?? null));
  if (people.size !== 1 || people.has(null)) return 'ambiguous';
  // Two OPEN periods of one person run side by side, which a kept Employee ID never produces (Rehired needs every
  // other period ended): nothing here can say which one is meant.
  if (rows.filter(({ f }) => day(f.end) === null).length > 1) return 'ambiguous';
  rows.sort((a, b) => chronological(a.f, b.f));
  const date = day(asOf ?? null);
  if (date) {
    const current = rows.find(({ f }) => {
      const end = day(f.end);
      return end === null || end >= date;
    });
    if (current) return current.row;
  }
  return rows[rows.length - 1].row;
}

/**
 * The period an Employee ID names for a RANGE of days (a payroll month, a span): the one period that overlaps
 * [from, to]. Two overlapping periods (a rehire inside the range, or a start that cannot be trusted) are
 * 'ambiguous', so the caller refuses the row; no overlapping period falls back to the single-date rule on `from`
 * (the caller's own coverage checks then speak about the gap). Without a range it is the undated rule.
 */
export function chooseEmployeeCodePeriodForRange<T>(
  candidates: readonly T[],
  from: string | null | undefined,
  to: string | null | undefined,
  facts: (row: T) => EmployeeCodePeriodFacts,
): EmployeeCodeResolution<T> {
  const first = day(from ?? null), last = day(to ?? null);
  if (!first || !last) return chooseEmployeeCodePeriod(candidates, null, facts);
  const unique = new Map<string, T>();
  for (const row of candidates) { const id = facts(row).id; if (!unique.has(id)) unique.set(id, row); }
  const rows = [...unique.values()];
  if (rows.length <= 1) return rows[0];
  const people = new Set(rows.map((row) => facts(row).personId ?? null));
  if (people.size !== 1 || people.has(null)) return 'ambiguous';
  if (rows.filter((row) => day(facts(row).end) === null).length > 1) return 'ambiguous';
  const covering = rows.filter((row) => {
    const f = facts(row), start = day(f.start ?? null), end = day(f.end);
    return (start === null || start <= last) && (end === null || end >= first);
  });
  if (covering.length === 1) return covering[0];
  if (covering.length > 1) return 'ambiguous';
  return chooseEmployeeCodePeriod(rows, first, facts);
}

/**
 * An index of employment periods by Employee ID: build it once from one set-based read, then resolve each file
 * row (with its own date) without another statement. `keyOf` folds the stored code the same way the caller folds
 * the file's value (for example `normalizeEmployeeCode`, or `toLowerCase()` where the importer always has).
 */
export class EmployeeCodeIndex<T> {
  private readonly byKey = new Map<string, T[]>();

  constructor(
    rows: Iterable<T>,
    private readonly keyOf: (row: T) => string | null | undefined,
    private readonly facts: (row: T) => EmployeeCodePeriodFacts,
  ) {
    for (const row of rows) {
      const key = keyOf(row);
      if (!key) continue;
      const list = this.byKey.get(key);
      if (list) list.push(row);
      else this.byKey.set(key, [row]);
    }
  }

  /** Whether any period carries this key. */
  has(key: string): boolean {
    return this.byKey.has(key);
  }

  /** Every period carrying this key (for callers that report what a key matched). */
  candidates(key: string): readonly T[] {
    return this.byKey.get(key) ?? [];
  }

  /** The keys present. */
  keys(): IterableIterator<string> {
    return this.byKey.keys();
  }

  /** The one period `key` names on `asOf` (or its newest period when undated), 'ambiguous', or undefined. */
  resolve(key: string, asOf?: string | null): EmployeeCodeResolution<T> {
    return chooseEmployeeCodePeriod(this.byKey.get(key) ?? [], asOf ?? null, this.facts);
  }

  /** As resolve, for callers whose only refusal is "not found": an ambiguous key resolves to nothing. */
  resolveOne(key: string, asOf?: string | null): T | undefined {
    const found = this.resolve(key, asOf);
    return found === 'ambiguous' ? undefined : found;
  }
}

/** The facts of a row shaped like the SQL helpers in core/employee-code-subject.ts select them. */
export function periodFactsOf(row: { id: string; personId?: string | null; periodEnd: string | null; periodOrder?: string | null; periodStart?: string | null }): EmployeeCodePeriodFacts {
  return { id: row.id, personId: row.personId ?? null, end: row.periodEnd, order: row.periodOrder ?? null, start: row.periodStart ?? null };
}

/**
 * The facts of an employment row that carries its exit dates (a listing row) rather than the SQL columns of
 * core/employee-code-subject.ts. The end is the earliest of the exit dates it carries; the hire date only breaks a
 * tie. Without a person id, the exact stored Employee ID stands in for the person: since migration 9690 two
 * employments with the SAME stored Employee ID (before any case folding) always belong to one person, while
 * case-folded twins of two people stay ambiguous.
 */
export function periodFactsOfEmploymentRow(row: {
  employmentId: string;
  personId?: string | null;
  employeeCode: string | null;
  resignationDate?: string | null;
  lastWorkingDate?: string | null;
  terminatedOn?: string | null;
  hiredOn?: string | null;
}): EmployeeCodePeriodFacts {
  const ends = [row.resignationDate, row.lastWorkingDate, row.terminatedOn].map((value) => day(value)).filter((value): value is string => value !== null);
  return {
    id: row.employmentId,
    personId: row.personId ?? (row.employeeCode ? `code:${row.employeeCode}` : null),
    end: ends.length ? ends.sort()[0] : null,
    order: day(row.hiredOn ?? null),
    start: day(row.hiredOn ?? null),
  };
}
