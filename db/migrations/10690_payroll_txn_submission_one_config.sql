-- 10690 — Payroll > Transaction Submission: one configuration decides who submits, for whom, which Pay Items and until when
-- (board aa66fa72, plan revision 1, stage 1). Appends to 10180, 10210, 10480 and 10490 (applied; never edited).
--
-- A. A configuration gains its employee eligibility (criteria: the OrgCriteria shape of core/org-criteria.ts without the
--    company list and without gender, race, religion and nationality), its own monthly cut-off day (cutoff_day; NULL = none)
--    and what happens after it (after_cutoff: 'refuse' a new submission, or accept it 'late'). Its companies stay in
--    payroll_txn_submitter_grant, one row per Master Employee and company, which the row rules already read.
--    review_notes holds what this conversion wants a payroll administrator to look at; saving the configuration clears it.
-- B. A submission belongs to one configuration (config_id). Its employees, Pay Items and cut-off day come from that one:
--    two configurations never add up, for a Pay Item or for an employee.
-- C. Conversion. From now on every Master Employee of a configuration has every company of it. Where the submitters of one
--    configuration held different sets of companies, each other set becomes a configuration of its own, a copy with a
--    numbered name. A grant keeps its row, login, company and active flag and only changes configuration, so every login has
--    exactly the same (company, Pay Item) pairs before and after. Eligibility stays empty (every employee of the company) and
--    a late submission stays accepted and marked Late. The cut-off day is the company's own; companies with different days
--    get the earliest one, and the note says which days there were.
-- D. A Master Person (10480, "watch only") gains nothing: the role ends. The stored rows and the names kept with each sent
--    submission stay as history; the functions that let one follow submissions answer nothing, and a later release drops them.
-- E. One rule for "which employees": app.payroll_txn_criteria_employments, the database twin of orgCriteriaPredicate
--    (test/payroll-txn-submission-eligibility-aa66fa72.test.ts holds the two equal over every offered field). It runs with
--    the caller's own rights: a payroll administrator's preview is bounded by their row security; for a Master Employee, who
--    reads no employment row, app.payroll_txn_config_employees calls it as a definer for the caller's own configuration only
--    and returns the columns the 10480 lookup returned, nothing more.
--    As at which day: the employee's details on the last day of the payroll month, or on their last day of employment when
--    that is earlier. Employee Status turns to Resigned on that last day, so for someone who left within the month the day
--    before it counts as well: leaving does not take away an eligibility they had.
-- F. The status guard sends a submission only under its own configuration: the submitter is a Master Employee of it for the
--    company, it permits every Pay Item in it, and every employee in it is eligible for the month. The web version before this
--    one names no configuration; while exactly one gives the submitter the company, that is the one.
--
-- No access rule is changed and no function an access rule calls is replaced. Existing payroll tables are read, never
-- changed. Writers reviewed: core/payroll-txn-submission.ts, core/payroll-txn-submission-config.ts,
-- core/payroll-txn-submission-transfer.ts and core/payroll-txn-submission-retention.ts. Applies as the restricted owner.

-- ── A. The configuration ──
ALTER TABLE public.payroll_txn_submission_config
  ADD COLUMN criteria jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN cutoff_day smallint,
  ADD COLUMN after_cutoff text NOT NULL DEFAULT 'late',
  ADD COLUMN review_notes jsonb;
--> statement-breakpoint
-- Only the fields the database rule below reads: a field it did not know would restrict nobody without saying so.
ALTER TABLE public.payroll_txn_submission_config ADD CONSTRAINT payroll_txn_submission_config_criteria_check CHECK (
  jsonb_typeof(criteria) = 'object' AND criteria - ARRAY['departmentIds','employmentTypes','businessUnitIds','positionIds','costCenterIds',
    'workLocationIds','gradeIds','orgDivision','orgBranch','orgRegion','orgLine','orgSection','orgTeam','orgBase','employmentCategory',
    'employmentStatuses','confirmationStatuses','hiredFrom','hiredTo','minYearsOfService','maxYearsOfService']::text[] = '{}'::jsonb);
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission_config ADD CONSTRAINT payroll_txn_submission_config_cutoff_check CHECK (
  (cutoff_day IS NULL OR cutoff_day BETWEEN 1 AND 31) AND after_cutoff IN ('late','refuse'));
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission_config ADD CONSTRAINT payroll_txn_submission_config_notes_check CHECK (
  review_notes IS NULL OR jsonb_typeof(review_notes) = 'object');
--> statement-breakpoint

-- ── B. The submission's own configuration ──
ALTER TABLE public.payroll_txn_submission ADD COLUMN config_id uuid;
--> statement-breakpoint
-- NO ACTION: a configuration that a submission belongs to is switched off, not deleted.
ALTER TABLE public.payroll_txn_submission ADD CONSTRAINT payroll_txn_submission_config_fk FOREIGN KEY (config_id, tenant_id)
  REFERENCES public.payroll_txn_submission_config (id, tenant_id);
--> statement-breakpoint
CREATE INDEX payroll_txn_submission_config_idx ON public.payroll_txn_submission (config_id, tenant_id) WHERE config_id IS NOT NULL;
--> statement-breakpoint

-- ── C. Conversion ──
-- One configuration per set of companies. The set most submitters hold keeps the configuration; each other set moves to a
-- copy of it (same Pay Items, former Master Persons and on/off state). A login's switched-off rows give nothing and move with
-- the login. Logins with switched-off rows only stay where they are.
DO $split$
DECLARE g record; v_id uuid; v_name text; v_n integer;
BEGIN
 FOR g IN
   WITH people AS (
     SELECT x.config_id, x.app_user_id, array_agg(x.company_id ORDER BY x.company_id) AS companies
     FROM public.payroll_txn_submitter_grant x WHERE x.active GROUP BY x.config_id, x.app_user_id
   ), sets AS (
     SELECT p.config_id, p.companies, array_agg(p.app_user_id ORDER BY p.app_user_id) AS users,
       row_number() OVER (PARTITION BY p.config_id ORDER BY count(*) DESC, cardinality(p.companies) DESC, p.companies) AS place
     FROM people p GROUP BY p.config_id, p.companies
   )
   SELECT s.config_id, s.users, s.place, c.tenant_id, c.name FROM sets s JOIN public.payroll_txn_submission_config c ON c.id = s.config_id
   WHERE s.place > 1 ORDER BY c.tenant_id, lower(c.name), c.id, s.place
 LOOP
   v_id := gen_random_uuid();
   v_n := g.place;
   LOOP
     v_name := btrim(left(g.name, 110)) || ' (' || v_n || ')';
     EXIT WHEN NOT EXISTS (SELECT 1 FROM public.payroll_txn_submission_config c WHERE c.tenant_id = g.tenant_id AND lower(c.name) = lower(v_name));
     v_n := v_n + 1;
   END LOOP;
   INSERT INTO public.payroll_txn_submission_config (id, tenant_id, name, description, active, created_by, created_at, updated_by, updated_at, review_notes)
   SELECT v_id, c.tenant_id, v_name, c.description, c.active, c.created_by, c.created_at, c.updated_by, c.updated_at, jsonb_build_object('splitFrom', c.id)
   FROM public.payroll_txn_submission_config c WHERE c.id = g.config_id;
   INSERT INTO public.payroll_txn_submission_config_pay_item (config_id, tenant_id, component_id, created_by, created_at)
   SELECT v_id, i.tenant_id, i.component_id, i.created_by, i.created_at FROM public.payroll_txn_submission_config_pay_item i WHERE i.config_id = g.config_id;
   INSERT INTO public.payroll_txn_submission_config_master (config_id, tenant_id, app_user_id, created_by, created_at)
   SELECT v_id, m.tenant_id, m.app_user_id, m.created_by, m.created_at FROM public.payroll_txn_submission_config_master m WHERE m.config_id = g.config_id;
   UPDATE public.payroll_txn_submitter_grant x SET config_id = v_id WHERE x.config_id = g.config_id AND x.app_user_id = ANY (g.users);
 END LOOP;
END $split$;
--> statement-breakpoint
-- A settings page opened before the conversion is refused as changed.
UPDATE public.payroll_txn_submission_config c SET version = c.version + 1
WHERE c.id IN (SELECT (x.review_notes ->> 'splitFrom')::uuid FROM public.payroll_txn_submission_config x WHERE x.review_notes ? 'splitFrom');
--> statement-breakpoint
-- The company's cut-off day, or the earliest of them with a note. A company without a day counts as different.
UPDATE public.payroll_txn_submission_config c SET cutoff_day = d.earliest,
  review_notes = CASE WHEN d.days > 1 THEN coalesce(c.review_notes, '{}'::jsonb) || jsonb_build_object('cutoffDays', d.per_company) ELSE c.review_notes END
FROM (SELECT g.config_id, min(st.cutoff_day) AS earliest, count(DISTINCT coalesce(st.cutoff_day, 0)) AS days,
    jsonb_agg(jsonb_build_object('companyId', g.company_id, 'day', st.cutoff_day) ORDER BY st.cutoff_day NULLS LAST, g.company_id) AS per_company
  FROM (SELECT DISTINCT x.config_id, x.tenant_id, x.company_id FROM public.payroll_txn_submitter_grant x WHERE x.active) g
  LEFT JOIN public.payroll_txn_submission_setting st ON st.tenant_id = g.tenant_id AND st.company_id = g.company_id
  GROUP BY g.config_id) d
WHERE d.config_id = c.id AND d.earliest IS NOT NULL;
--> statement-breakpoint
UPDATE public.payroll_txn_submission_config c SET review_notes = coalesce(c.review_notes, '{}'::jsonb) || jsonb_build_object('formerMasters', true)
WHERE EXISTS (SELECT 1 FROM public.payroll_txn_submission_config_master m WHERE m.config_id = c.id);
--> statement-breakpoint
-- The status guard lets only the submitter and the company's payroll administrators change a submission. It is held off for
-- these two statements only, which set nothing but the new column.
ALTER TABLE public.payroll_txn_submission DISABLE TRIGGER payroll_txn_submission_guard;
--> statement-breakpoint
-- Sent before: the one configuration its latest round was sent under, or the copy of it that its submitter moved to. Sent
-- under more than one: left empty, and the submitter chooses before sending it again.
UPDATE public.payroll_txn_submission x SET config_id = coalesce(
  (SELECT g.config_id FROM public.payroll_txn_submitter_grant g JOIN public.payroll_txn_submission_config c ON c.id = g.config_id
    WHERE g.tenant_id = x.tenant_id AND g.app_user_id = x.submitted_by AND g.company_id = x.company_id
      AND (g.config_id = u.config_id OR c.review_notes ->> 'splitFrom' = u.config_id::text)
    ORDER BY g.active DESC, g.config_id LIMIT 1), u.config_id)
FROM (SELECT s.submission_id, s.round, (array_agg(s.config_id))[1] AS config_id FROM public.payroll_txn_submission_config_use s
  GROUP BY s.submission_id, s.round HAVING count(*) = 1) u
WHERE u.submission_id = x.id AND u.round = x.round;
--> statement-breakpoint
-- Not sent yet: the one active configuration that gives its submitter the company; none or several, the submitter chooses.
UPDATE public.payroll_txn_submission x SET config_id = d.config_id
FROM (SELECT g.tenant_id, g.app_user_id, g.company_id, (array_agg(g.config_id))[1] AS config_id
  FROM public.payroll_txn_submitter_grant g JOIN public.payroll_txn_submission_config c ON c.id = g.config_id AND c.active
  WHERE g.active GROUP BY g.tenant_id, g.app_user_id, g.company_id HAVING count(*) = 1) d
WHERE x.status = 'draft' AND x.config_id IS NULL AND d.tenant_id = x.tenant_id AND d.app_user_id = x.submitted_by AND d.company_id = x.company_id;
--> statement-breakpoint
ALTER TABLE public.payroll_txn_submission ENABLE TRIGGER payroll_txn_submission_guard;
--> statement-breakpoint

-- ── The caller's own configurations ──
-- What a Master Employee may know about them: the name, the company, the cut-off day and whether only some employees are in
-- it (never the criteria themselves).
CREATE FUNCTION app.payroll_txn_submit_configs() RETURNS TABLE(config_id uuid, name text, company_id uuid, cutoff_day smallint, after_cutoff text, limited boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT c.id, c.name, g.company_id, c.cutoff_day, c.after_cutoff, c.criteria <> '{}'::jsonb
 FROM public.payroll_txn_submitter_grant g
 JOIN public.payroll_txn_submission_config c ON c.id = g.config_id AND c.tenant_id = g.tenant_id AND c.active
 WHERE g.tenant_id = app.current_tenant_id() AND g.app_user_id = app.current_user_id() AND g.active
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_submit_configs() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_submit_configs() TO ai_hr_app;
--> statement-breakpoint
-- The Pay Items of one of the caller's own configurations, on a company of it. app.payroll_txn_submit_items (10480), which
-- joined several configurations, has no caller left in the new version; a later release drops it.
CREATE FUNCTION app.payroll_txn_config_items(p_config uuid, p_company uuid) RETURNS TABLE(component_id uuid)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT i.component_id FROM app.payroll_txn_submit_configs() c
 JOIN public.payroll_txn_submission_config_pay_item i ON i.config_id = c.config_id AND i.tenant_id = app.current_tenant_id()
 WHERE c.config_id = p_config AND c.company_id = p_company
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_config_items(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_config_items(uuid, uuid) TO ai_hr_app;
--> statement-breakpoint

-- ── E. Which employees ──
-- p_rules: [{"id", "companies": [ids], "criteria": {…}}]. For each rule, the employments of its companies that match its
-- criteria between p_first and p_last (a payroll month, or one day for a count of today), and whether each is employed in
-- that time. OR within a field, AND across fields, an empty field is no limit: orgCriteriaPredicate's reading. The dated
-- fields (department, type, position, …) must all hold on one assignment in force on the day. Runs with the caller's rights.
CREATE FUNCTION app.payroll_txn_criteria_employments(p_rules jsonb, p_first date, p_last date, p_ids uuid[])
 RETURNS TABLE(rule_id uuid, employment_id uuid, employed boolean)
 LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
 WITH rule AS MATERIALIZED (
   SELECT x.*, cardinality(x.departments) + cardinality(x.types) + cardinality(x.units) + cardinality(x.positions) + cardinality(x.centres)
       + cardinality(x.locations) > 0 AS dated
   FROM (SELECT (r ->> 'id')::uuid AS id, r -> 'companies' AS companies,
     ARRAY(SELECT v FROM jsonb_array_elements_text(r #> '{criteria,departmentIds}') v WHERE v <> '') AS departments,
     ARRAY(SELECT v FROM jsonb_array_elements_text(r #> '{criteria,employmentTypes}') v WHERE v <> '') AS types,
     ARRAY(SELECT v FROM jsonb_array_elements_text(r #> '{criteria,businessUnitIds}') v WHERE v <> '') AS units,
     ARRAY(SELECT v FROM jsonb_array_elements_text(r #> '{criteria,positionIds}') v WHERE v <> '') AS positions,
     ARRAY(SELECT v FROM jsonb_array_elements_text(r #> '{criteria,costCenterIds}') v WHERE v <> '') AS centres,
     ARRAY(SELECT v FROM jsonb_array_elements_text(r #> '{criteria,workLocationIds}') v WHERE v <> '') AS locations,
     ARRAY(SELECT v FROM jsonb_array_elements_text(r #> '{criteria,gradeIds}') v WHERE v <> '') AS grades,
     ARRAY(SELECT v FROM jsonb_array_elements_text(r #> '{criteria,orgDivision}') v WHERE v <> '') AS divisions,
     ARRAY(SELECT v FROM jsonb_array_elements_text(r #> '{criteria,orgBranch}') v WHERE v <> '') AS branches,
     ARRAY(SELECT v FROM jsonb_array_elements_text(r #> '{criteria,orgRegion}') v WHERE v <> '') AS regions,
     ARRAY(SELECT v FROM jsonb_array_elements_text(r #> '{criteria,orgLine}') v WHERE v <> '') AS lines,
     ARRAY(SELECT v FROM jsonb_array_elements_text(r #> '{criteria,orgSection}') v WHERE v <> '') AS sections,
     ARRAY(SELECT v FROM jsonb_array_elements_text(r #> '{criteria,orgTeam}') v WHERE v <> '') AS teams,
     ARRAY(SELECT v FROM jsonb_array_elements_text(r #> '{criteria,orgBase}') v WHERE v <> '') AS bases,
     ARRAY(SELECT v FROM jsonb_array_elements_text(r #> '{criteria,employmentCategory}') v WHERE v <> '') AS categories,
     ARRAY(SELECT v FROM jsonb_array_elements_text(r #> '{criteria,employmentStatuses}') v
       WHERE v IN ('probation','active','active_serving_notice','resigned','blacklisted')) AS statuses,
     ARRAY(SELECT DISTINCT v FROM jsonb_array_elements_text(r #> '{criteria,confirmationStatuses}') v WHERE v IN ('confirmed','probation')) AS confirmations,
     nullif(r #>> '{criteria,hiredFrom}', '')::date AS hired_from, nullif(r #>> '{criteria,hiredTo}', '')::date AS hired_to,
     (r #>> '{criteria,minYearsOfService}')::numeric AS min_years, (r #>> '{criteria,maxYearsOfService}')::numeric AS max_years
     FROM jsonb_array_elements(coalesce(p_rules, '[]'::jsonb)) r) x
 ), place AS MATERIALIZED (
   SELECT DISTINCT r.id, c::uuid AS company_id FROM rule r CROSS JOIN LATERAL jsonb_array_elements_text(r.companies) c
 ), who AS MATERIALIZED (
   SELECT r.id AS rule_id, e.id, e.hired_on, e.terminated_on, least(e.resignation_date, e.last_working_date, e.terminated_on) AS leaves_on,
     e.blacklisted_at, e.resignation_date, e.last_working_date, e.final_confirmation_date, e.confirmation_date, e.probation_end_date, e.provisional_end_on
   FROM place s JOIN rule r ON r.id = s.id
   JOIN public.employment e ON e.company_id = s.company_id AND e.tenant_id = app.current_tenant_id()
   WHERE (p_ids IS NULL OR e.id IN (SELECT unnest(p_ids))) AND e.voided_at IS NULL
     AND (e.import_pending_attempt_id IS NULL OR app.import_marker_released(e.import_pending_attempt_id))
     AND (cardinality(r.grades) = 0 OR e.grade_id::text = ANY (r.grades))
     AND (cardinality(r.divisions) = 0 OR e.org_division = ANY (r.divisions))
     AND (cardinality(r.branches) = 0 OR e.org_branch = ANY (r.branches))
     AND (cardinality(r.regions) = 0 OR e.org_region = ANY (r.regions))
     AND (cardinality(r.lines) = 0 OR e.org_line = ANY (r.lines))
     AND (cardinality(r.sections) = 0 OR e.org_section = ANY (r.sections))
     AND (cardinality(r.teams) = 0 OR e.org_team = ANY (r.teams))
     AND (cardinality(r.bases) = 0 OR e.org_base = ANY (r.bases))
     AND (cardinality(r.categories) = 0 OR e.employment_category = ANY (r.categories))
     AND (r.hired_from IS NULL OR e.hired_on >= r.hired_from) AND (r.hired_to IS NULL OR e.hired_on <= r.hired_to)
 ), day AS (
   -- The day each one is looked at. Someone who joins later is looked at on their first day and is not employed in the month.
   SELECT w.*, greatest(w.hired_on, least(p_last, w.leaves_on)) AS on_day FROM who w
   UNION ALL
   SELECT w.*, w.leaves_on - 1 FROM who w WHERE w.leaves_on BETWEEN p_first AND p_last AND w.leaves_on > w.hired_on
 )
 SELECT DISTINCT d.rule_id, d.id, d.hired_on <= p_last AND (d.terminated_on IS NULL OR d.terminated_on >= p_first)
 FROM day d JOIN rule r ON r.id = d.rule_id
 LEFT JOIN public.assignment a ON r.dated AND a.employment_id = d.id AND a.superseded_at IS NULL
   AND a.valid_from <= d.on_day AND (a.valid_to IS NULL OR a.valid_to >= d.on_day)
   AND (cardinality(r.departments) = 0 OR a.department_id::text = ANY (r.departments))
   AND (cardinality(r.types) = 0 OR a.employment_type::text = ANY (r.types))
   AND (cardinality(r.units) = 0 OR a.business_unit_id::text = ANY (r.units))
   AND (cardinality(r.positions) = 0 OR a.position_id::text = ANY (r.positions))
   AND (cardinality(r.centres) = 0 OR a.cost_center_id::text = ANY (r.centres))
   AND (cardinality(r.locations) = 0 OR a.location_id::text = ANY (r.locations))
 WHERE (NOT r.dated OR a.id IS NOT NULL)
   AND (cardinality(r.statuses) = 0 OR app.employment_status_on(d.blacklisted_at::timestamptz, d.resignation_date, d.last_working_date, d.terminated_on,
     d.final_confirmation_date, d.confirmation_date, d.probation_end_date, d.provisional_end_on, d.hired_on, d.on_day) = ANY (r.statuses))
   AND (cardinality(r.confirmations) <> 1 OR app.employment_status_probation_on(d.final_confirmation_date, d.confirmation_date, d.probation_end_date,
     d.provisional_end_on, d.hired_on, d.on_day) = ('probation' = ANY (r.confirmations)))
   AND (r.min_years IS NULL OR extract(year FROM age(d.on_day, d.hired_on)) >= r.min_years)
   AND (r.max_years IS NULL OR extract(year FROM age(d.on_day, d.hired_on)) <= r.max_years)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_criteria_employments(jsonb, date, date, uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_criteria_employments(jsonb, date, date, uuid[]) TO ai_hr_app;
--> statement-breakpoint
-- THE answer to "which employees may this login submit for under this configuration in this month": the employee choice, the
-- check of a row and the check before sending all ask it. 10480's lookup columns, for one of the caller's own active
-- configurations and one of its companies. By Employment ids, by Employee IDs, by a search term (2 characters or more, at
-- most 51), or, with none of them, those employed in the month in pages of at most 51 after p_after.
CREATE FUNCTION app.payroll_txn_config_employees(p_config uuid, p_company uuid, p_period text, p_term text, p_codes text[], p_ids uuid[],
   p_after uuid, p_limit integer)
 RETURNS TABLE(employment_id uuid, employee_code text, display_name text, employed_in_period boolean, person_id uuid, period_end text,
   period_order text, period_start text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 WITH caller AS MATERIALIZED (
   SELECT c.id, g.company_id, c.criteria FROM public.payroll_txn_submitter_grant g
   JOIN public.payroll_txn_submission_config c ON c.id = g.config_id AND c.tenant_id = g.tenant_id AND c.active
   WHERE g.tenant_id = app.current_tenant_id() AND g.app_user_id = app.current_user_id() AND g.active AND g.config_id = p_config AND g.company_id = p_company
 ), month AS MATERIALIZED (
   SELECT to_date(p_period || '-01', 'YYYY-MM-DD') AS first_day,
          (to_date(p_period || '-01', 'YYYY-MM-DD') + interval '1 month' - interval '1 day')::date AS last_day
   WHERE p_period ~ '^\d{4}-(0[1-9]|1[0-2])$'
 ), term AS (
   SELECT '%' || replace(replace(replace(btrim(p_term), '\', '\\'), '%', '\%'), '_', '\_') || '%' AS pattern
   WHERE p_ids IS NULL AND p_codes IS NULL AND length(btrim(p_term)) BETWEEN 2 AND 100
 ), asked AS MATERIALIZED (
   -- Never NULL: when nobody matches, the rule is asked about nobody, not about everybody.
   SELECT coalesce(array_agg(e.id), '{}'::uuid[]) AS ids
   FROM caller c JOIN public.employment e ON e.tenant_id = app.current_tenant_id() AND e.company_id = c.company_id
   JOIN public.person p ON p.id = e.person_id AND p.tenant_id = e.tenant_id
   LEFT JOIN term t ON true
   WHERE (p_ids IS NOT NULL AND e.id IN (SELECT unnest(p_ids)))
     OR (p_ids IS NULL AND p_codes IS NOT NULL AND e.employee_code IN (SELECT unnest(p_codes)))
     OR (t.pattern IS NOT NULL AND (e.employee_code ILIKE t.pattern OR p.full_name ILIKE t.pattern))
 ), eligible AS MATERIALIZED (
   SELECT f.employed, e.id, e.employee_code, e.person_id, e.resignation_date, e.last_working_date, e.terminated_on, e.created_at, e.hired_on, e.tenant_id
   FROM caller c CROSS JOIN month m CROSS JOIN asked a
   CROSS JOIN LATERAL app.payroll_txn_criteria_employments(jsonb_build_array(jsonb_build_object('id', c.id, 'companies', jsonb_build_array(c.company_id),
     'criteria', c.criteria)), m.first_day, m.last_day,
     CASE WHEN p_ids IS NULL AND p_codes IS NULL AND p_term IS NULL THEN NULL ELSE a.ids END) f
   JOIN public.employment e ON e.id = f.employment_id
   WHERE f.employed OR p_ids IS NOT NULL OR p_codes IS NOT NULL OR p_term IS NOT NULL
 )
 SELECT x.id, x.employee_code, p.full_name, x.employed, x.person_id, (least(x.resignation_date, x.last_working_date, x.terminated_on))::text,
   to_char(x.created_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS'), x.hired_on::text
 FROM eligible x JOIN public.person p ON p.id = x.person_id AND p.tenant_id = x.tenant_id
 LEFT JOIN eligible b ON b.id = p_after
 WHERE p_after IS NULL OR (x.employee_code IS NULL, coalesce(x.employee_code, '') COLLATE "C", x.id) > (b.employee_code IS NULL, coalesce(b.employee_code, '') COLLATE "C", b.id)
 ORDER BY x.employee_code COLLATE "C", x.id
 LIMIT CASE WHEN p_ids IS NULL AND p_codes IS NULL THEN least(greatest(coalesce(p_limit, 30), 1), 51) END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_config_employees(uuid, uuid, text, text, text[], uuid[], uuid, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_config_employees(uuid, uuid, text, text, text[], uuid[], uuid, integer) TO ai_hr_app;
--> statement-breakpoint

-- ── B. Recording what a submission was sent under ──
-- 10480's, for the submission's one configuration (it recorded every configuration that gave a Pay Item). Called only by the
-- status guard while the submitter sends; it writes nothing outside a trigger. No Master Persons any more.
DROP FUNCTION app.payroll_txn_submission_record_use(uuid);
--> statement-breakpoint
CREATE FUNCTION app.payroll_txn_submission_record_use(p_submission uuid, p_config uuid) RETURNS integer
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_row public.payroll_txn_submission; v_written integer;
BEGIN
 IF pg_trigger_depth() = 0 THEN RETURN 0; END IF;
 SELECT * INTO v_row FROM public.payroll_txn_submission x WHERE x.id = p_submission AND x.tenant_id = app.current_tenant_id()
   AND x.submitted_by = app.current_user_id() AND x.status IN ('draft','returned');
 IF NOT FOUND THEN RETURN 0; END IF;
 INSERT INTO public.payroll_txn_submission_config_use (submission_id, round, config_id, tenant_id, company_id, submitter_user_id, config_name, pay_items)
 SELECT v_row.id, v_row.round + 1, c.config_id, v_row.tenant_id, v_row.company_id, v_row.submitted_by, c.name,
   coalesce((SELECT jsonb_agg(jsonb_build_object('id', pc.id, 'code', pc.code, 'name', pc.name) ORDER BY pc.code, pc.id)
     FROM public.payroll_txn_submission_config_pay_item i JOIN public.pay_component pc ON pc.id = i.component_id WHERE i.config_id = c.config_id), '[]'::jsonb)
 FROM app.payroll_txn_submit_configs() c
 WHERE c.config_id = p_config AND c.company_id = v_row.company_id
   AND EXISTS (SELECT 1 FROM public.payroll_txn_submission_line l WHERE l.submission_id = v_row.id);
 GET DIAGNOSTICS v_written = ROW_COUNT;
 RETURN v_written;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_submission_record_use(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.payroll_txn_submission_record_use(uuid, uuid) TO ai_hr_app;
--> statement-breakpoint

-- ── F. The status machine ──
-- 10490's, plus: the configuration changes only by the submitter while the submission is a draft or returned, to one of
-- their own for the company; and it is sent under that one, with only its Pay Items and only its employees.
CREATE OR REPLACE FUNCTION app.payroll_txn_submission_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid := app.current_user_id(); v_ok boolean := false; v_leaves boolean;
BEGIN
 IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.company_id <> OLD.company_id OR NEW.submitted_by <> OLD.submitted_by
    OR NEW.reference <> OLD.reference OR NEW.ref_year <> OLD.ref_year OR NEW.ref_seq <> OLD.ref_seq OR NEW.created_at <> OLD.created_at THEN
   RAISE EXCEPTION 'A submission''s identity cannot change.' USING ERRCODE = '42501';
 END IF;
 IF (NEW.pay_period <> OLD.pay_period OR NEW.payroll_cycle_id IS DISTINCT FROM OLD.payroll_cycle_id)
    AND NOT coalesce(v_user = OLD.submitted_by AND OLD.status IN ('draft','returned') AND NEW.status = OLD.status, false) THEN
   RAISE EXCEPTION 'The payroll month and cycle cannot be changed now.' USING ERRCODE = '42501';
 END IF;
 IF NEW.config_id IS DISTINCT FROM OLD.config_id
    AND (NOT coalesce(v_user = OLD.submitted_by AND OLD.status IN ('draft','returned') AND NEW.status = OLD.status, false)
      OR NOT EXISTS (SELECT 1 FROM app.payroll_txn_submit_configs() c WHERE c.config_id = NEW.config_id AND c.company_id = OLD.company_id)) THEN
   RAISE EXCEPTION 'The configuration cannot be changed to this one now.' USING ERRCODE = '42501';
 END IF;
 IF v_user IS NULL AND OLD.purged_at IS NULL AND NEW.purged_at IS NOT NULL AND NEW.status = OLD.status
    AND pg_catalog.pg_has_role(session_user, (SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = 'public.payroll_txn_submission'::regclass), 'USAGE')
    AND pg_catalog.pg_has_role(current_user, (SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid = 'public.payroll_txn_submission'::regclass), 'USAGE') THEN
   RETURN NEW;
 END IF;
 IF OLD.purged_at IS NOT NULL OR NEW.purged_at IS NOT NULL THEN
   RAISE EXCEPTION 'This submission was removed under the retention rule.' USING ERRCODE = '42501';
 END IF;
 IF OLD.rest_closed_at IS NOT NULL THEN
   RAISE EXCEPTION 'The remaining rows of this submission were closed.' USING ERRCODE = '42501';
 END IF;
 IF NEW.version <> OLD.version + 1 THEN
   RAISE EXCEPTION 'This submission changed since it was opened.' USING ERRCODE = '40001';
 END IF;
 IF v_user = OLD.submitted_by THEN
   v_ok := (OLD.status, NEW.status) IN (('draft','draft'),('draft','submitted'),('draft','withdrawn'),('returned','returned'),
     ('returned','resubmitted'),('submitted','withdrawn'),('resubmitted','withdrawn'));
   IF v_ok AND (OLD.status, NEW.status) IN (('draft','submitted'),('returned','resubmitted')) THEN
     -- Sent by the web version before 10690, which names none: the one configuration that gives the submitter the company.
     IF NEW.config_id IS NULL THEN
       NEW.config_id := (SELECT (array_agg(c.config_id))[1] FROM app.payroll_txn_submit_configs() c WHERE c.company_id = OLD.company_id HAVING count(*) = 1);
     END IF;
     IF NEW.config_id IS NULL OR NEW.round <> OLD.round + 1 OR app.payroll_txn_submission_record_use(OLD.id, NEW.config_id) = 0
        OR EXISTS (SELECT 1 FROM public.payroll_txn_submission_line l WHERE l.submission_id = OLD.id
          AND l.component_id NOT IN (SELECT i.component_id FROM app.payroll_txn_config_items(NEW.config_id, OLD.company_id) i)) THEN
       RAISE EXCEPTION 'This submission holds a Pay Item that is not permitted by its configuration.' USING ERRCODE = '42501';
     END IF;
     IF EXISTS (SELECT 1 FROM public.payroll_txn_submission_line l WHERE l.submission_id = OLD.id
          AND l.employment_id NOT IN (SELECT e.employment_id FROM app.payroll_txn_config_employees(NEW.config_id, OLD.company_id, OLD.pay_period, NULL, NULL,
            (SELECT array_agg(DISTINCT n.employment_id) FROM public.payroll_txn_submission_line n WHERE n.submission_id = OLD.id), NULL, NULL) e
            WHERE e.employed_in_period)) THEN
       RAISE EXCEPTION 'This submission holds an employee who is not in its configuration.' USING ERRCODE = '42501';
     END IF;
   ELSIF NEW.late IS DISTINCT FROM OLD.late OR NEW.cutoff_on IS DISTINCT FROM OLD.cutoff_on THEN
     v_ok := false;
   END IF;
 ELSIF OLD.company_id = ANY (app.payroll_txn_review_company_ids()) THEN
   v_ok := (OLD.status, NEW.status) IN (('submitted','in_review'),('resubmitted','in_review'),('in_review','returned'),
     ('in_review','rejected'),('in_review','confirmed'),('returned','rejected'),('confirmed','confirmed'),('confirmed','transferred'),
     ('confirmed','partly_transferred'),('confirmed','transfer_failed'),('confirmed','returned'),('transfer_failed','transfer_failed'),
     ('transfer_failed','transferred'),('transfer_failed','partly_transferred'),('transfer_failed','returned'),
     ('partly_transferred','partly_transferred'),('partly_transferred','transferred'))
     AND NEW.late IS NOT DISTINCT FROM OLD.late AND NEW.cutoff_on IS NOT DISTINCT FROM OLD.cutoff_on;
   v_leaves := (NEW.status = 'returned' AND OLD.status IN ('confirmed','transfer_failed')) OR NEW.rest_closed_at IS NOT NULL;
   IF v_ok AND v_leaves AND coalesce((SELECT j.transfer_running FROM app.payroll_txn_submission_jobs(OLD.id) j), true) THEN
     RAISE EXCEPTION 'A transfer of this submission is running.' USING ERRCODE = '42501';
   END IF;
   IF v_ok AND NEW.status = 'returned' AND EXISTS (SELECT 1 FROM public.payroll_txn_submission_line l WHERE l.submission_id = OLD.id AND l.txn_id IS NOT NULL) THEN
     RAISE EXCEPTION 'Rows of this submission were already transferred.' USING ERRCODE = '42501';
   END IF;
   IF v_ok AND NEW.rest_closed_at IS NOT NULL AND EXISTS (SELECT 1 FROM public.payroll_txn_submission_line l WHERE l.submission_id = OLD.id
       AND l.txn_id IS NULL AND l.closed_at IS NULL) THEN
     RAISE EXCEPTION 'Every remaining row is closed with a reason first.' USING ERRCODE = '42501';
   END IF;
   IF v_ok AND app.payroll_txn_same_person(OLD.submitted_by) THEN
     RAISE EXCEPTION 'You sent this submission yourself.' USING ERRCODE = '42501';
   END IF;
   IF v_ok AND app.payroll_txn_submission_own_pay(OLD.id) THEN
     RAISE EXCEPTION 'This submission contains your own pay.' USING ERRCODE = '42501';
   END IF;
 END IF;
 IF NOT coalesce(v_ok, false) THEN
   RAISE EXCEPTION 'This change to the submission is not allowed.' USING ERRCODE = '42501';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
-- A new submission names one of its submitter's own configurations for the company, or none (the web version before this one).
CREATE FUNCTION app.payroll_txn_submission_new_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
 IF NEW.config_id IS NOT NULL AND app.current_user_id() IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM app.payroll_txn_submit_configs() c WHERE c.config_id = NEW.config_id AND c.company_id = NEW.company_id) THEN
   RAISE EXCEPTION 'This configuration does not give access to the company.' USING ERRCODE = '42501';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.payroll_txn_submission_new_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER payroll_txn_submission_new_guard BEFORE INSERT ON public.payroll_txn_submission
  FOR EACH ROW EXECUTE FUNCTION app.payroll_txn_submission_new_guard();
--> statement-breakpoint

-- ── D. Master Persons are history ──
-- The two reads answer nothing, so the web version before this one shows no coordinator page either. A later release drops them.
CREATE OR REPLACE FUNCTION app.payroll_txn_coordinates() RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT false
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.payroll_txn_master_submissions(p_submission uuid, p_company uuid, p_period text, p_term text, p_statuses text[], p_cursor uuid,
   p_backwards boolean, p_limit integer)
 RETURNS TABLE(id uuid, reference text, submitter_name text, company_id uuid, company_name text, pay_period text, cycle_name text, status text,
   submitted_at timestamptz, row_count integer, created_at timestamptz, matched integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT NULL::uuid, NULL::text, NULL::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::text, NULL::timestamptz, NULL::integer, NULL::timestamptz, NULL::integer
 WHERE false
$$;
--> statement-breakpoint
-- Payroll > My Payroll Transaction Submission: access to submit, or submissions of the caller's own.
CREATE OR REPLACE FUNCTION app.payroll_txn_my_page_available() RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT cardinality(app.payroll_txn_submit_company_ids()) > 0
   OR EXISTS (SELECT 1 FROM public.payroll_txn_submission x WHERE x.tenant_id = app.current_tenant_id() AND x.submitted_by = app.current_user_id())
$$;
--> statement-breakpoint
-- 10480's notice recipients. Returned, Rejected and a transfer that changed the status now go to the submitter only.
CREATE OR REPLACE FUNCTION app.payroll_txn_submission_notice_recipients(p_event uuid) RETURNS SETOF uuid
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
 WITH ev AS MATERIALIZED (
   SELECT e.event_type, x.id AS submission_id, x.tenant_id, x.company_id, x.submitted_by,
     e.event_type IN ('payroll.txn-submission.submitted', 'payroll.txn-submission.resubmitted') AS sent,
     e.event_type IN ('payroll.txn-submission.returned', 'payroll.txn-submission.rejected')
       OR (e.event_type IN ('payroll.txn-submission.transferred', 'payroll.txn-submission.partly-transferred') AND (e.payload ->> 'notify') = 'true') AS decided
   FROM public.domain_event e JOIN public.payroll_txn_submission x ON x.id = e.aggregate_id AND x.tenant_id = e.tenant_id
   WHERE e.id = p_event AND e.tenant_id = app.current_tenant_id() AND e.aggregate_type = 'payroll-txn-submission'
 ), who AS (
   SELECT a.id AS user_id, EXISTS (SELECT 1 FROM public.payroll_txn_submission_reviewer r
       WHERE r.tenant_id = ev.tenant_id AND r.company_id = ev.company_id AND r.app_user_id = a.id) AS chosen, true AS reviewing
   FROM ev CROSS JOIN LATERAL app.payroll_txn_payroll_admin_users(ev.tenant_id, ev.company_id) a(id) WHERE ev.sent AND a.id <> ev.submitted_by
     AND NOT EXISTS (SELECT 1 FROM public.app_user other JOIN public.app_user sender ON sender.person_id = other.person_id
       WHERE other.id = a.id AND sender.id = ev.submitted_by)
   UNION ALL
   SELECT ev.submitted_by, true, false FROM ev WHERE ev.decided
 ), reached AS MATERIALIZED (
   SELECT w.chosen, w.reviewing AND NOT EXISTS (SELECT 1 FROM ev JOIN public.payroll_txn_submission_line l ON l.submission_id = ev.submission_id
       JOIN public.employment own ON own.id = l.employment_id WHERE own.person_id = u.person_id) AS can_review, target.id AS employment_id FROM who w
   JOIN public.app_user u ON u.id = w.user_id AND u.tenant_id = app.current_tenant_id() AND u.person_id IS NOT NULL
   CROSS JOIN LATERAL (SELECT e.id FROM public.employment e WHERE e.person_id = u.person_id AND e.tenant_id = u.tenant_id
     AND e.voided_at IS NULL AND e.import_pending_attempt_id IS NULL
    ORDER BY (e.terminated_on IS NULL) DESC, e.hired_on DESC, e.id LIMIT 1) target
   WHERE NOT app.login_blocked(u.id)
 )
 SELECT DISTINCT r.employment_id FROM reached r
 WHERE r.chosen OR NOT EXISTS (SELECT 1 FROM reached c WHERE c.chosen AND c.can_review)
$$;
