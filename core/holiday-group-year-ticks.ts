/**
 * Board 66b9acc6, stage 2 — the ticks that make every Holiday Group's CURRENT calendar explicit, year by year.
 *
 * ONE SELECT, two users, so they cannot drift:
 *  - migration 10320 (db/migrations/10320_holiday_group_year_ticks.sql) inserts exactly these rows into
 *    holiday_group_holiday (ON CONFLICT DO NOTHING) — test/holiday-group-year-ticks-66b9acc6.test.ts asserts the
 *    migration holds this text verbatim;
 *  - the read-only switch rehearsal (core/holiday-group-year-rehearsal.ts) reads the same rows as an overlay and
 *    compares every employment's calendar before and after, without writing them.
 *
 * WHAT A GROUP GIVES TODAY (the pre-Stage-2 resolver, core/holidays.ts originalCalendarForYear, for an employee whose
 * company has no company-wide calendar that year), per holiday row h:
 *  - h is a group-scoped extra day of the group or of its parent (h.holiday_group_id in the chain), or
 *  - h is ticked into the group or into its parent (holiday_group_holiday), or
 *  - the EFFECTIVE Kind (the parent's when the group has one) is not Custom, and h is a public gazette row
 *    (no company, no group) that is National or of one of the EFFECTIVE Member States (the parent's when it has one).
 * A Custom calendar's company ad-hoc days are not listed: they only exist in a year whose company-wide calendar wins
 * first (Step 1), so they never reach the per-group path. None of this depends on the employee, so it is a property of
 * (group, holiday) — and holiday_group_holiday filters by the employee's country at read time.
 *
 * ONLY LOADED YEARS: a row counts only when its country has public gazette rows in its calendar year, or when the
 * group already ticks something of that country in that year (such a year is saved by the new resolver whatever this
 * writes, so it must receive the whole current calendar). Any other year (only a group's extra day, say) is left unsaved,
 * so it keeps the automatic rule (owner decision D1) and picks up the gazette when it is loaded.
 *
 * Set-based: one statement for every tenant (the migration) or one tenant under row security (the rehearsal). The
 * EXISTS on the gazette uses holiday's (tenant, country, date) uniqueness index range.
 */
export const HOLIDAY_GROUP_YEAR_TICKS_SELECT = `SELECT g.tenant_id, g.id AS holiday_group_id, h.id AS holiday_id
FROM holiday_group g
LEFT JOIN holiday_group p ON p.id = g.parent_group_id
JOIN holiday h ON h.tenant_id = g.tenant_id
WHERE (
    h.holiday_group_id = g.id
    OR (p.id IS NOT NULL AND h.holiday_group_id = p.id)
    OR EXISTS (
      SELECT 1 FROM holiday_group_holiday j
      WHERE j.holiday_id = h.id AND (j.holiday_group_id = g.id OR (p.id IS NOT NULL AND j.holiday_group_id = p.id))
    )
    OR (
      (CASE WHEN g.parent_group_id IS NOT NULL THEN p.archetype ELSE g.archetype END) <> 'custom'
      AND h.company_id IS NULL AND h.holiday_group_id IS NULL
      AND (
        h.state IS NULL
        OR coalesce(
          (SELECT bool_or(s.value = h.state::text)
           FROM jsonb_array_elements_text(
             CASE WHEN jsonb_typeof(CASE WHEN g.parent_group_id IS NOT NULL THEN p.states ELSE g.states END) = 'array'
                  THEN (CASE WHEN g.parent_group_id IS NOT NULL THEN p.states ELSE g.states END)
                  ELSE '[]'::jsonb END) AS s(value)),
          false)
      )
    )
  )
  AND (
    EXISTS (
      SELECT 1 FROM holiday gz
      WHERE gz.tenant_id = h.tenant_id AND gz.country = h.country
        AND gz.company_id IS NULL AND gz.holiday_group_id IS NULL
        AND gz.holiday_date >= date_trunc('year', h.holiday_date)::date
        AND gz.holiday_date < (date_trunc('year', h.holiday_date) + interval '1 year')::date
    )
    OR EXISTS (
      SELECT 1 FROM holiday_group_holiday oj JOIN holiday oh ON oh.id = oj.holiday_id
      WHERE oj.holiday_group_id = g.id AND oh.country = h.country
        AND oh.holiday_date >= date_trunc('year', h.holiday_date)::date
        AND oh.holiday_date < (date_trunc('year', h.holiday_date) + interval '1 year')::date
    )
  )`;
