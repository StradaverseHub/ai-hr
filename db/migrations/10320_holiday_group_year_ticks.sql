-- 10320 — System Configuration > Holidays: a Holiday Group becomes the holidays ticked for each year (board 66b9acc6,
-- stage 2; owner decisions D1–D3 of 21 December 2026; ADR-0067 / ADR-0086 addendum).
-- Before this, a group's staff got the group's automatic holidays (its Member States, Kind and Parent Group) PLUS its
-- ticks. From this release, a year in which the group has ticked holidays is exactly those ticks plus the group's own
-- extra days (core/holidays.ts). So that nobody's holidays change on the day of the switch, this writes every group's
-- CURRENT calendar in as ticks, year by year, for every year whose public holidays are loaded (or that the group
-- already ticks into): the group's and its parent's extra days, the group's and its parent's ticks, and — unless the
-- effective Kind is Custom — the National and effective Member State gazette rows. A linked group gets its parent's
-- holidays as its own ticks (D2). The rows are core/holiday-group-year-ticks.ts HOLIDAY_GROUP_YEAR_TICKS_SELECT,
-- verbatim; the read-only rehearsal
-- (scripts/rehearse-holiday-group-year-ticks.ts) compares every employment and loaded year against the same rows first.
-- A year with no public holiday loaded, and a group whose calendar is empty in a year, stay unsaved and keep the
-- automatic rule (D1).
-- Data only: one set-based INSERT … SELECT … ON CONFLICT DO NOTHING into the existing holiday_group_holiday. No column,
-- constraint, grant, policy, function or trigger definition changes; holiday_group.archetype, states and
-- parent_group_id are kept. The replacement-holiday re-queue trigger (0547, replacement_holiday_dirty, FOR EACH ROW)
-- would re-queue every employment of the tenant once per inserted row although no calendar changes, so that one trigger
-- is held for the insert only (the 10230 precedent). The table lock taken by DISABLE TRIGGER holds other tick writes
-- until the migration commits, so none is missed.
ALTER TABLE "holiday_group_holiday" DISABLE TRIGGER "replacement_holiday_dirty";--> statement-breakpoint
INSERT INTO "holiday_group_holiday" ("tenant_id", "holiday_group_id", "holiday_id")
SELECT g.tenant_id, g.id AS holiday_group_id, h.id AS holiday_id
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
  )
ON CONFLICT ("holiday_group_id", "holiday_id") DO NOTHING;--> statement-breakpoint
ALTER TABLE "holiday_group_holiday" ENABLE TRIGGER "replacement_holiday_dirty";
