-- Board 02b53b36 (docs/MIGRATION-ALLOCATION.md): 7770_personnel_leaver_display_day, idx 11170, when 1795495007770.
-- People > Personnel Management shows a resigned employee's last Department, Position and other job details.
--
-- Completing a termination closes the employment's open assignment version and its administrative reporting lines at
-- the termination date (core/org.ts terminateEmploymentTx). The Personnel readers below read only the version and line
-- in force on the list day, so from the termination date onward a leaver's row, filters, sorts, choices, data-quality
-- flags and export had no Department, Position, Employment Type, Business Unit (legacy company), Cost Centre, Work
-- Location or Reporting To, although the Employment and Movement tabs still show them.
--
-- One rule, app.personnel_display_day(day, terminated_on, hired_on): the list day for an employment that has not
-- ended on it; otherwise its last employed day, the day before the termination date (never before the hire date, never
-- after the list day). It is the rule core/employee-master-projection.ts already applies to an ended report subject.
--   * Assignment details: the version in force on the list day, exactly as before; when there is none and the
--     employment has ended, the latest non-superseded version starting on or before its display day (latest start,
--     then highest id), as the Employment tab shows a leaver's last version. Every row that shows a version today
--     shows the same one, and future-dated movements stay hidden.
--   * Administrative reporting line (reporting-to name, direct superior's code, the missing-direct-superior flag and
--     its org-chart root test): the line in force on the row's display day, so the lines a termination closed show,
--     and a line that ended before the last employed day stays blank. Manager-company permissions are unchanged.
--   * Unchanged: the dated company and its organisation tags, mapping runs and retained classifications, the
--     employment status, confirmation state, headcount, permissions and the future information-correction lookup.
-- For an employment that has not ended, the display day is the list day and every predicate is the previous one, so
-- active and notice-serving rows are byte-identical. Filters, sorts, choices, counts and the export read these
-- readers, so they follow; app.personnel_list_rows' filterRevision changes once for the rows whose values change.
--
-- The display day is an IMMUTABLE SQL helper the planner inlines (no SET clause, invoker, one expression), computed
-- once per candidate inside each statement; the ended rows' last version is one DISTINCT ON over the assignments of
-- the ended candidates (hash-joined, as the 5121 bodies read every relation), or a bound on the existing per-row
-- indexed lateral. No per-row function call, loop or extra statement is added.
-- Functions only: same signatures, owners, SECURITY DEFINER, search paths, planner settings and grants; each body is
-- its installed body with only the dated assignment and reporting-line predicates changed. No table, column,
-- constraint, policy, grant or row changes, so no lock on an application table and no backfill.
DO $personnel_leaver_predecessors$
DECLARE previous record;
BEGIN
 FOR previous IN SELECT x.signature,x.digest,x.replacement,x.config,p.oid,p.prosrc,p.prosecdef,p.proowner,p.proconfig
   FROM (VALUES
     ('app._personnel_employment_tags(uuid[],date)','f4745de4241ea3259555ee8471c23fbd','aac3fe52d0a5beeb6320ab8b74029209','search_path=pg_catalog, public, app|enable_nestloop=off|jit=off'),
     ('app.personnel_overview_facts(date,uuid[])','365e461726870ec4aa2a6e69c97f5bef','a6e5839a314489fd86d064ad63f406b5','search_path=pg_catalog, public, app|enable_nestloop=off'),
     ('app.personnel_overview_filter_fields(date,uuid[])','d2b0fd7b1ee6198f43e280992900e0b8','845717f670702ae1b3676fae6254ac66','search_path=pg_catalog, public, app|enable_nestloop=off'),
     ('app.personnel_filter_rows(date,uuid[])','1245b5eeacfa6f39db4c1be0a64c64e2','5599208ddc0ba630fb4ee0661bc4a656','search_path=pg_catalog, public, app'),
     ('app.personnel_overview_page_rows_typed(date,uuid[],uuid[])','af76e54f1d6e2bce1e974646c2fd5e0d','9b6c6d2911c4ce93d873833a91e7d519','search_path=pg_catalog, public, app'),
     ('app.personnel_overview_page_rows(date,uuid[],uuid[])','a669beabb72dde2f672fb4fd2aae52f4','b055743360120f63e3f8cf065fd92eda','search_path=pg_catalog, public, app'),
     ('app.personnel_list_rows(date,uuid[])','447f93fb1ee51871c3cb697ebfdf489b','5310aa17b4d6e7d5ffafae5f380c43dd','search_path=pg_catalog, public, app'),
     ('app.personnel_list_rows_for_ids(date,uuid[],uuid[])','777d12cb71e81ab83bfd8543640bf078','9e2cc02cf546f12920d2c7a7cc1c6a5d','search_path=pg_catalog, public, app')
   ) AS x(signature,digest,replacement,config)
   LEFT JOIN pg_catalog.pg_proc p ON p.oid=pg_catalog.to_regprocedure(x.signature)
 LOOP
  -- The reviewed installed body, or this migration's own (a replay after a test oracle restored it).
  IF previous.oid IS NULL OR pg_catalog.md5(previous.prosrc) NOT IN (previous.digest,previous.replacement)
     OR NOT previous.prosecdef OR pg_catalog.pg_get_userbyid(previous.proowner)<>current_user
     OR previous.proconfig IS DISTINCT FROM pg_catalog.string_to_array(previous.config,'|')
  THEN
   RAISE EXCEPTION 'Unexpected Personnel leaver display predecessor % (md5 %)',previous.signature,pg_catalog.md5(previous.prosrc)
     USING ERRCODE='55000';
  END IF;
 END LOOP;
END;
$personnel_leaver_predecessors$;
--> statement-breakpoint
-- The display day of an employment on a list day (see above). Inlined into its callers: SQL, invoker, IMMUTABLE,
-- no SET clause, one expression over its arguments.
CREATE OR REPLACE FUNCTION app.personnel_display_day(p_as_of date,p_terminated_on date,p_hired_on date) RETURNS date
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT CASE WHEN p_as_of IS NULL OR p_terminated_on IS NULL OR p_terminated_on>p_as_of THEN p_as_of
   ELSE LEAST(p_as_of,GREATEST(p_terminated_on-1,p_hired_on)) END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.personnel_display_day(date,date,date) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Same signature, owner and grants: 5121 (with 5696's in-force bound): an ended subject with no version in force carries its last employed
-- day's business unit (a legacy company's tag); the dated company, the mapped tags and the retained classification are unchanged.
CREATE OR REPLACE FUNCTION app._personnel_employment_tags(p_employments uuid[],p_day date) RETURNS TABLE(employment_id uuid,tags jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app SET enable_nestloop=off SET jit=off AS $$
 -- A join, not id = ANY(array): a runtime array parameter is not hashed, and a per-row scan of a
 -- whole-tenant subject array is quadratic.
 WITH subjects AS MATERIALIZED (
   SELECT DISTINCT e.id,e.tenant_id,e.company_id,coalesce(e.terminated_on<=p_day,false) AS ended,app.personnel_display_day(p_day,e.terminated_on,e.hired_on) AS display_day
   FROM unnest(p_employments) AS requested(id)
   JOIN public.employment e ON e.id=requested.id
   WHERE e.tenant_id=app.current_tenant_id()
 ),
 future_correction_presence AS MATERIALIZED (
   SELECT EXISTS (
     SELECT 1 FROM public.domain_event ev
     WHERE ev.tenant_id=app.current_tenant_id() AND ev.event_type='employment.information.corrected'
       AND ev.payload->>'effectiveOn'>p_day::text
   ) AS present
 ),
 -- app.company_org_employment_company, row for row, as sets: each subject's first future correction by sequence
 -- (its "before" company is read from that event only), else its dated assignment (latest start, then lowest id;
 -- the reviewed exclusion constraint leaves at most one), else its employment company.
 corrections AS MATERIALIZED (
   SELECT f.employment_id,nullif(f.before_company,'')::uuid AS previous_company FROM (
     SELECT DISTINCT ON (ev.subject_employment_id) ev.subject_employment_id AS employment_id,
       ev.payload->'before'->>'companyId' AS before_company
     FROM public.domain_event ev JOIN subjects s ON s.id=ev.subject_employment_id AND s.tenant_id=ev.tenant_id
     WHERE (SELECT present FROM future_correction_presence)
       AND ev.event_type='employment.information.corrected' AND ev.payload->>'effectiveOn'>p_day::text AND ev.sequence>coalesce((SELECT max(in_force.sequence) FROM public.domain_event in_force WHERE in_force.tenant_id=ev.tenant_id AND in_force.subject_employment_id=ev.subject_employment_id AND in_force.event_type='employment.information.corrected' AND in_force.payload->>'effectiveOn'<=p_day::text AND CASE WHEN jsonb_typeof(in_force.payload->'fields')='array' THEN in_force.payload->'fields' @> '["companyId"]'::jsonb ELSE (in_force.payload->'before'->>'companyId') IS DISTINCT FROM (in_force.payload->'after'->>'companyId') END),0)
     ORDER BY ev.subject_employment_id,ev.sequence
   ) f
 ),
 assignments AS MATERIALIZED (
   SELECT DISTINCT ON (x.employment_id) x.employment_id,x.company_id,x.business_unit_id
   FROM public.assignment x JOIN subjects s ON s.id=x.employment_id AND s.tenant_id=x.tenant_id
   WHERE x.superseded_at IS NULL AND x.valid_from<=p_day AND (x.valid_to IS NULL OR x.valid_to>p_day)
   ORDER BY x.employment_id,x.valid_from DESC,x.id
 ),
 -- Board 02b53b36: an ended subject (terminated on or before the day) with no version in force on the day carries
 -- the business unit of its last employed day (app.personnel_display_day); its company is resolved as before.
 last_assignments AS MATERIALIZED (
   SELECT DISTINCT ON (x.employment_id) x.employment_id,x.business_unit_id
   FROM public.assignment x JOIN subjects s ON s.id=x.employment_id AND s.tenant_id=x.tenant_id
   WHERE s.ended AND x.superseded_at IS NULL AND x.valid_from<=s.display_day
   ORDER BY x.employment_id,x.valid_from DESC,x.id DESC
 ),
 dated AS MATERIALIZED (
   SELECT s.id,s.tenant_id,CASE WHEN a.employment_id IS NULL THEN la.business_unit_id ELSE a.business_unit_id END AS business_unit_id,
     coalesce(c.previous_company,a.company_id,s.company_id) AS co
   FROM subjects s
   LEFT JOIN corrections c ON c.employment_id=s.id
   LEFT JOIN assignments a ON a.employment_id=s.id
   LEFT JOIN last_assignments la ON la.employment_id=s.id
 ),
 shortcut_companies AS MATERIALIZED (
   SELECT c.id
   FROM public.company c
   WHERE c.tenant_id=app.current_tenant_id() AND c.id IN (SELECT co FROM dated)
     AND p_day IS NOT NULL AND isfinite(p_day) AND app.principal_snapshot_current()
     AND app.access_workforce_projection_company(c.id)
 ),
 -- A retained classification yields to a published mapping of its company dated after it and on or before the day:
 -- the per-subject NOT EXISTS, as the latest such mapping date per shortcut company (none newer than the
 -- classification exactly when that latest date is not after it).
 superseding AS MATERIALIZED (
   SELECT m.company_id,max(newer.effective_on) AS effective_on
   FROM public.company_organisation_mapping m
   JOIN public.company_organisation_run newer ON newer.id=m.run_id AND newer.tenant_id=m.tenant_id
   WHERE m.tenant_id=app.current_tenant_id() AND newer.state='published' AND newer.effective_on<=p_day
     AND m.company_id IN (SELECT id FROM shortcut_companies)
   GROUP BY m.company_id
 ),
 shortcut AS MATERIALIZED (
   SELECT t.company_id AS id,t.tags,t.tags->>'status' IS DISTINCT FROM 'legacy' AS classified,n.effective_on AS superseded_on
   FROM app._personnel_company_tags(ARRAY(SELECT id FROM shortcut_companies),p_day) t
   LEFT JOIN superseding n ON n.company_id=t.company_id
 ),
 -- The retained classification of every shortcut subject at its dated company: the row the per-subject lookup took
 -- (latest effective date, then latest creation, then highest id).
 recorded AS MATERIALIZED (
   SELECT DISTINCT ON (c.employment_id) c.employment_id,c.tags
   FROM public.employment_organisation_classification c
   JOIN public.company_organisation_run r ON r.id=c.mapping_version_id AND r.tenant_id=c.tenant_id
   JOIN dated d ON d.id=c.employment_id AND d.co=c.company_id
   JOIN shortcut k ON k.id=d.co AND k.classified
   WHERE c.tenant_id=app.current_tenant_id() AND c.effective_on<=p_day AND r.state='published'
     AND (k.superseded_on IS NULL OR k.superseded_on<=c.effective_on)
   ORDER BY c.employment_id,c.effective_on DESC,c.created_at DESC,c.id DESC
 )
 SELECT d.id,
   CASE WHEN k.id IS NULL THEN app.employment_organisation_tags(d.id,p_day)
     WHEN k.tags->>'status'='legacy' THEN k.tags||jsonb_build_object('businessUnitId',d.business_unit_id)
     ELSE coalesce(recorded.tags,k.tags) END
 FROM dated d
 LEFT JOIN shortcut k ON k.id=d.co
 LEFT JOIN recorded ON recorded.employment_id=d.id
$$;
--> statement-breakpoint
-- Same signature, owner and grants: 5121 (with 5696's in-force bound): department, position, employment type, legacy business unit, cost
-- centre and work location fall back to the last employed day's version; the administrative line, the reporting-to name and
-- the direct-superior quality flag (with the org-chart root) are read on each row's display day.
CREATE OR REPLACE FUNCTION app.personnel_overview_facts(p_as_of date,p_scope uuid[]) RETURNS TABLE (
 "employmentId" uuid,name text,email text,"employeeCode" text,
 "finalConfirmationDate" date,"confirmationDate" date,"probationEndDate" date,"provisionalEndOn" date,
 "resignationDate" date,"lastWorkingDate" date,"terminatedOn" date,"blacklistedAt" date,
 "companyId" uuid,company text,"departmentId" uuid,department text,"employmentType" text,
 "businessUnitId" uuid,"businessUnit" text,"positionId" uuid,"position" text,
 "parentCompanyId" uuid,"businessGroupId" uuid,"jobGrade" text,"jobGradeCode" text,
 "hiredOn" date,"joinDate" date,"costCenter" text,"workLocation" text,"reportingTo" text,
 "confirmationState" text,"qualityMissingBusinessUnit" boolean,"qualityMissingJobGrade" boolean,
 "qualityMissingDirectSuperior" boolean,"qualityCompanyNotInStructure" boolean
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app SET enable_nestloop=off AS $$
 WITH permitted_companies AS MATERIALIZED (
   SELECT c.id FROM public.company c
   WHERE c.tenant_id=app.current_tenant_id() AND app.access_workforce_projection_company(c.id)
 ),
 permitted AS MATERIALIZED (
   SELECT coalesce(array_agg(pc.id),'{}'::uuid[]) AS ids FROM permitted_companies pc
 ),
 candidates AS MATERIALIZED (
   SELECT p.full_name AS name,p.primary_email AS email,e.employee_code,
      e.probation_end_date,e.provisional_end_on,e.resignation_date,e.last_working_date,e.terminated_on,e.blacklisted_at,
      e.id,e.tenant_id,e.company_id,e.hired_on,e.join_date,e.grade_id,e.confirmation_date,e.final_confirmation_date,
      coalesce(e.terminated_on<=p_as_of,false) AS ended,app.personnel_display_day(p_as_of,e.terminated_on,e.hired_on) AS display_day
   FROM public.employment e
   JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
   WHERE e.tenant_id=app.current_tenant_id() AND e.voided_at IS NULL AND app.import_marker_visible(e.import_pending_attempt_id)
     AND e.company_id=ANY(p_scope) AND e.company_id=ANY((SELECT ids FROM permitted)::uuid[])
 ),
 future_correction_presence AS MATERIALIZED (
   SELECT EXISTS (
     SELECT 1 FROM public.domain_event ev
     WHERE ev.tenant_id=app.current_tenant_id() AND ev.event_type='employment.information.corrected'
       AND ev.payload->>'effectiveOn'>p_as_of::text
   ) AS present
 ),
 -- Each candidate's first future correction (by sequence), read only when one exists at all.
 corrections AS MATERIALIZED (
   SELECT f.employment_id,nullif(f.before_company,'')::uuid AS previous_company FROM (
     SELECT DISTINCT ON (ev.subject_employment_id) ev.subject_employment_id AS employment_id,
       ev.payload->'before'->>'companyId' AS before_company
     FROM public.domain_event ev
     WHERE (SELECT present FROM future_correction_presence) AND ev.tenant_id=app.current_tenant_id()
       AND ev.event_type='employment.information.corrected' AND ev.payload->>'effectiveOn'>p_as_of::text AND ev.sequence>coalesce((SELECT max(in_force.sequence) FROM public.domain_event in_force WHERE in_force.tenant_id=ev.tenant_id AND in_force.subject_employment_id=ev.subject_employment_id AND in_force.event_type='employment.information.corrected' AND in_force.payload->>'effectiveOn'<=p_as_of::text AND CASE WHEN jsonb_typeof(in_force.payload->'fields')='array' THEN in_force.payload->'fields' @> '["companyId"]'::jsonb ELSE (in_force.payload->'before'->>'companyId') IS DISTINCT FROM (in_force.payload->'after'->>'companyId') END),0)
       AND ev.subject_employment_id IN (SELECT c.id FROM candidates c)
     ORDER BY ev.subject_employment_id,ev.sequence
   ) f
 ),
 -- Board 02b53b36: an ended employment (terminated on or before the day) with no version in force on the day
 -- shows the version of its last employed day, app.personnel_display_day: the latest one starting on or before it.
 last_assignments AS MATERIALIZED (
   SELECT DISTINCT ON (x.employment_id) x.employment_id,x.business_unit_id,x.department_id,x.position_id,x.employment_type,x.cost_center_id,x.location_id
   FROM public.assignment x JOIN candidates b ON b.id=x.employment_id AND b.tenant_id=x.tenant_id
   WHERE b.ended AND x.superseded_at IS NULL AND x.valid_from<=b.display_day
   ORDER BY x.employment_id,x.valid_from DESC,x.id DESC
 ),
 dated AS MATERIALIZED (
   SELECT b.*,CASE WHEN a.id IS NULL THEN la.business_unit_id ELSE a.business_unit_id END AS legacy_business_unit_id,
          CASE WHEN a.id IS NULL THEN la.department_id ELSE a.department_id END AS department_id,CASE WHEN a.id IS NULL THEN la.position_id ELSE a.position_id END AS position_id,
          CASE WHEN a.id IS NULL THEN la.employment_type ELSE a.employment_type END AS employment_type,CASE WHEN a.id IS NULL THEN la.cost_center_id ELSE a.cost_center_id END AS cost_center_id,
          CASE WHEN a.id IS NULL THEN la.location_id ELSE a.location_id END AS location_id,
          coalesce(c.previous_company,a.company_id,b.company_id) AS dated_company
   FROM candidates b
   LEFT JOIN corrections c ON c.employment_id=b.id
   LEFT JOIN public.assignment a ON a.tenant_id=b.tenant_id AND a.employment_id=b.id
     AND a.superseded_at IS NULL AND a.valid_from<=p_as_of AND (a.valid_to IS NULL OR a.valid_to>p_as_of)
   LEFT JOIN last_assignments la ON la.employment_id=b.id
 ),
 current_principal AS MATERIALIZED (
   SELECT app.principal_snapshot_current() AS allowed
 ),
 -- The same companies' tags from one organisation read (app._personnel_company_tags), instead of one
 -- app.company_org_tags_unchecked call, which reads the whole tenant mapping twice, per company.
 company_tags AS MATERIALIZED (
   SELECT t.company_id AS id,t.tags FROM app._personnel_company_tags(ARRAY(
     SELECT pc.id FROM permitted_companies pc
     WHERE p_as_of IS NOT NULL AND isfinite(p_as_of)
       AND (SELECT allowed FROM current_principal)
       AND EXISTS (SELECT 1 FROM dated d WHERE d.dated_company=pc.id)),p_as_of) t
 ),
 -- The retained classification of each candidate at its dated company: the same row the per-row
 -- lookup took (latest effective, then created, then id), for every candidate at once.
 recorded AS MATERIALIZED (
   SELECT DISTINCT ON (c.employment_id,c.company_id) c.employment_id,c.company_id,c.tags
   FROM public.employment_organisation_classification c
   JOIN public.company_organisation_run r ON r.id=c.mapping_version_id AND r.tenant_id=c.tenant_id
   JOIN dated d ON d.id=c.employment_id AND d.dated_company=c.company_id
   WHERE c.tenant_id=app.current_tenant_id() AND c.effective_on<=p_as_of AND r.state='published' AND NOT EXISTS (
       SELECT 1 FROM public.company_organisation_mapping m
       JOIN public.company_organisation_run newer ON newer.id=m.run_id AND newer.tenant_id=m.tenant_id
       WHERE m.tenant_id=c.tenant_id AND m.company_id=c.company_id AND newer.state='published'
         AND newer.effective_on>c.effective_on AND newer.effective_on<=p_as_of
     )
   ORDER BY c.employment_id,c.company_id,c.effective_on DESC,c.created_at DESC,c.id DESC
 ),
 -- Fence the scoped candidates before the raising resolver; evaluate it once per row (OFFSET 0 keeps
 -- the tag expression from being repeated for each field read from it).
 tagged AS MATERIALIZED (
   SELECT d.*,x.tags->>'companyId' AS tag_company,x.tags->>'status' AS tag_status,
     x.tags->>'businessUnitId' AS tag_business_unit,x.tags->>'parentCompanyId' AS tag_parent,
     x.tags->>'businessGroupId' AS tag_group
   FROM dated d
   LEFT JOIN company_tags t ON t.id=d.dated_company
   LEFT JOIN recorded ON recorded.employment_id=d.id AND recorded.company_id=d.dated_company
   CROSS JOIN LATERAL (
     SELECT CASE
       WHEN t.tags->>'companyId' IS DISTINCT FROM d.dated_company::text OR t.tags IS NULL
         THEN app.employment_organisation_tags(d.id,p_as_of)
       WHEN t.tags->>'status'='legacy' THEN t.tags
       ELSE coalesce(recorded.tags,t.tags)
     END AS tags
     OFFSET 0
   ) x
 ),
 visible AS (
   SELECT b.*,COALESCE(b.tag_company::uuid,b.company_id) AS dated_company_id,
          CASE WHEN b.tag_status IN ('ready','pending') THEN b.tag_business_unit::uuid
            ELSE b.legacy_business_unit_id END AS dated_bu_id
   FROM tagged b
   WHERE COALESCE(b.tag_company::uuid,b.company_id)=ANY((SELECT ids FROM permitted)::uuid[])
 ),
 -- The dated administrative lines of the candidates, once: each on its display day (an ended employment's last
 -- employed day, else the day).
 current_lines AS MATERIALIZED (
   SELECT r.id,r.subordinate_employment_id,r.manager_employment_id,r.valid_from
   FROM public.reporting_line r JOIN candidates c ON c.id=r.subordinate_employment_id AND c.tenant_id=r.tenant_id
   WHERE r.tenant_id=app.current_tenant_id() AND r.line_type='administrative'
     AND r.superseded_at IS NULL AND r.valid_from<=c.display_day AND (r.valid_to IS NULL OR r.valid_to>c.display_day)
 ),
 -- The JSON owner's reportingTo: the first such line (latest valid_from, then id) whose manager is a
 -- current employment of a permitted company.
 superiors AS MATERIALIZED (
   SELECT DISTINCT ON (l.subordinate_employment_id) l.subordinate_employment_id AS employment_id,mp.full_name
   FROM current_lines l
   JOIN public.employment me ON me.id=l.manager_employment_id AND me.tenant_id=app.current_tenant_id() AND me.voided_at IS NULL AND app.import_marker_visible(me.import_pending_attempt_id)
   JOIN public.person mp ON mp.id=me.person_id AND mp.tenant_id=me.tenant_id
   WHERE me.company_id=ANY((SELECT ids FROM permitted)::uuid[])
   ORDER BY l.subordinate_employment_id,l.valid_from DESC,l.id
 ),
 -- app.employment_organisation_quality_flags' direct-superior test: any dated administrative line, or
 -- a dated org-chart root (both hashed once below).
 rooted AS MATERIALIZED (
   SELECT r.employment_id FROM public.org_chart_root r JOIN candidates c ON c.id=r.employment_id AND c.tenant_id=r.tenant_id
   WHERE r.tenant_id=app.current_tenant_id()
     AND r.valid_from<=c.display_day AND (r.valid_to IS NULL OR r.valid_to>c.display_day)
 )
 SELECT v.id,v.name,v.email,v.employee_code,
   v.final_confirmation_date,v.confirmation_date,v.probation_end_date,v.provisional_end_on,
   v.resignation_date,v.last_working_date,v.terminated_on,v.blacklisted_at,
   v.dated_company_id,co.legal_name,v.department_id,COALESCE(NULLIF(btrim(d.label),''),d.name),v.employment_type::text,
   v.dated_bu_id,bu.name,v.position_id,COALESCE(NULLIF(btrim(pos.label),''),pos.title),
   CASE WHEN v.tag_parent::uuid=ANY((SELECT ids FROM permitted)::uuid[]) THEN v.tag_parent::uuid END,
   CASE WHEN v.tag_group::uuid=ANY((SELECT ids FROM permitted)::uuid[]) THEN v.tag_group::uuid END,
   g.name,g.code,v.hired_on,v.join_date,cc.name,loc.name,m.full_name,
   CASE WHEN COALESCE(v.final_confirmation_date,v.confirmation_date)<=p_as_of THEN 'confirmed' ELSE 'unconfirmed' END,
   CASE WHEN v.tag_company IS NOT NULL THEN v.hired_on<=p_as_of AND v.dated_bu_id IS NULL END,
   CASE WHEN v.tag_company IS NOT NULL THEN v.hired_on<=p_as_of AND v.grade_id IS NULL END,
   CASE WHEN v.tag_company IS NOT NULL THEN v.hired_on<=p_as_of
     AND NOT (v.id IN (SELECT l.subordinate_employment_id FROM current_lines l))
     AND NOT (v.id IN (SELECT r.employment_id FROM rooted r)) END,
   CASE WHEN v.tag_company IS NOT NULL THEN v.tag_status='pending' END
 FROM visible v
 JOIN public.company co ON co.id=v.dated_company_id AND co.tenant_id=v.tenant_id
 LEFT JOIN public.department d ON d.id=v.department_id AND d.tenant_id=v.tenant_id
 LEFT JOIN public.business_unit bu ON bu.id=v.dated_bu_id AND bu.tenant_id=v.tenant_id
 LEFT JOIN public.position pos ON pos.id=v.position_id AND pos.tenant_id=v.tenant_id
 LEFT JOIN public.job_grade g ON g.id=v.grade_id AND g.tenant_id=v.tenant_id
 LEFT JOIN public.cost_center cc ON cc.id=v.cost_center_id AND cc.tenant_id=v.tenant_id
 LEFT JOIN public.location loc ON loc.id=v.location_id AND loc.tenant_id=v.tenant_id
 LEFT JOIN superiors m ON m.employment_id=v.id
$$;
--> statement-breakpoint
-- Same signature, owner and grants: 5121 (with 5696's in-force bound): department, position, employment type and legacy business unit
-- fall back to the last employed day's version.
CREATE OR REPLACE FUNCTION app.personnel_overview_filter_fields(p_as_of date,p_scope uuid[]) RETURNS TABLE (
 "employmentId" uuid,name text,email text,"employeeCode" text,
 "finalConfirmationDate" date,"confirmationDate" date,"probationEndDate" date,"provisionalEndOn" date,
 "resignationDate" date,"lastWorkingDate" date,"terminatedOn" date,"blacklistedAt" date,
 "companyId" uuid,company text,"departmentId" uuid,"employmentType" text,
 "businessUnitId" uuid,"businessUnit" text,"positionId" uuid,"position" text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app SET enable_nestloop=off AS $$
 WITH permitted_companies AS MATERIALIZED (
   SELECT c.id FROM public.company c
   WHERE c.tenant_id=app.current_tenant_id() AND app.access_workforce_projection_company(c.id)
 ),
 permitted AS MATERIALIZED (
   SELECT coalesce(array_agg(pc.id),'{}'::uuid[]) AS ids FROM permitted_companies pc
 ),
 -- Caller-selected companies constrain the starting rows only. Permissions for the dated
 -- company, hierarchy and manager are checked against the entire tenant's allowed set.
 candidates AS MATERIALIZED (
   SELECT p.full_name AS name,p.primary_email AS email,e.employee_code,
      e.probation_end_date,e.provisional_end_on,e.resignation_date,e.last_working_date,e.terminated_on,e.blacklisted_at,
      e.id,e.tenant_id,e.company_id,e.hired_on,e.grade_id,e.confirmation_date,e.final_confirmation_date,
      coalesce(e.terminated_on<=p_as_of,false) AS ended,app.personnel_display_day(p_as_of,e.terminated_on,e.hired_on) AS display_day
   FROM public.employment e
   JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
   WHERE e.tenant_id=app.current_tenant_id() AND e.voided_at IS NULL AND app.import_marker_visible(e.import_pending_attempt_id)
     AND e.company_id=ANY(p_scope) AND e.company_id=ANY((SELECT ids FROM permitted)::uuid[])
 ),
 future_correction_presence AS MATERIALIZED (
   SELECT EXISTS (
     SELECT 1 FROM public.domain_event ev
     WHERE ev.tenant_id=app.current_tenant_id() AND ev.event_type='employment.information.corrected'
       AND ev.payload->>'effectiveOn'>p_as_of::text
   ) AS present
 ),
 corrections AS MATERIALIZED (
   SELECT f.employment_id,nullif(f.before_company,'')::uuid AS previous_company FROM (
     SELECT DISTINCT ON (ev.subject_employment_id) ev.subject_employment_id AS employment_id,
       ev.payload->'before'->>'companyId' AS before_company
     FROM public.domain_event ev
     WHERE (SELECT present FROM future_correction_presence) AND ev.tenant_id=app.current_tenant_id()
       AND ev.event_type='employment.information.corrected' AND ev.payload->>'effectiveOn'>p_as_of::text AND ev.sequence>coalesce((SELECT max(in_force.sequence) FROM public.domain_event in_force WHERE in_force.tenant_id=ev.tenant_id AND in_force.subject_employment_id=ev.subject_employment_id AND in_force.event_type='employment.information.corrected' AND in_force.payload->>'effectiveOn'<=p_as_of::text AND CASE WHEN jsonb_typeof(in_force.payload->'fields')='array' THEN in_force.payload->'fields' @> '["companyId"]'::jsonb ELSE (in_force.payload->'before'->>'companyId') IS DISTINCT FROM (in_force.payload->'after'->>'companyId') END),0)
       AND ev.subject_employment_id IN (SELECT c.id FROM candidates c)
     ORDER BY ev.subject_employment_id,ev.sequence
   ) f
 ),
 -- Board 02b53b36: an ended employment (terminated on or before the day) with no version in force on the day
 -- shows the version of its last employed day, app.personnel_display_day: the latest one starting on or before it.
 last_assignments AS MATERIALIZED (
   SELECT DISTINCT ON (x.employment_id) x.employment_id,x.business_unit_id,x.department_id,x.position_id,x.employment_type
   FROM public.assignment x JOIN candidates b ON b.id=x.employment_id AND b.tenant_id=x.tenant_id
   WHERE b.ended AND x.superseded_at IS NULL AND x.valid_from<=b.display_day
   ORDER BY x.employment_id,x.valid_from DESC,x.id DESC
 ),
 dated AS MATERIALIZED (
   SELECT b.*,CASE WHEN a.id IS NULL THEN la.business_unit_id ELSE a.business_unit_id END AS legacy_business_unit_id,
          CASE WHEN a.id IS NULL THEN la.department_id ELSE a.department_id END AS department_id,CASE WHEN a.id IS NULL THEN la.position_id ELSE a.position_id END AS position_id,
          CASE WHEN a.id IS NULL THEN la.employment_type ELSE a.employment_type END AS employment_type,
          coalesce(c.previous_company,a.company_id,b.company_id) AS dated_company
   FROM candidates b
   LEFT JOIN corrections c ON c.employment_id=b.id
   LEFT JOIN public.assignment a ON a.tenant_id=b.tenant_id AND a.employment_id=b.id
     AND a.superseded_at IS NULL AND a.valid_from<=p_as_of AND (a.valid_to IS NULL OR a.valid_to>p_as_of)
   LEFT JOIN last_assignments la ON la.employment_id=b.id
 ),
 current_principal AS MATERIALIZED (
   SELECT app.principal_snapshot_current() AS allowed
 ),
 -- The same companies' tags from one organisation read (app._personnel_company_tags), instead of one
 -- app.company_org_tags_unchecked call, which reads the whole tenant mapping twice, per company.
 company_tags AS MATERIALIZED (
   SELECT t.company_id AS id,t.tags FROM app._personnel_company_tags(ARRAY(
     SELECT pc.id FROM permitted_companies pc
     WHERE p_as_of IS NOT NULL AND isfinite(p_as_of)
       AND (SELECT allowed FROM current_principal)
       AND EXISTS (SELECT 1 FROM dated d WHERE d.dated_company=pc.id)),p_as_of) t
 ),
 recorded AS MATERIALIZED (
   SELECT DISTINCT ON (c.employment_id,c.company_id) c.employment_id,c.company_id,c.tags
   FROM public.employment_organisation_classification c
   JOIN public.company_organisation_run r ON r.id=c.mapping_version_id AND r.tenant_id=c.tenant_id
   JOIN dated d ON d.id=c.employment_id AND d.dated_company=c.company_id
   WHERE c.tenant_id=app.current_tenant_id() AND c.effective_on<=p_as_of AND r.state='published' AND NOT EXISTS (
       SELECT 1 FROM public.company_organisation_mapping m
       JOIN public.company_organisation_run newer ON newer.id=m.run_id AND newer.tenant_id=m.tenant_id
       WHERE m.tenant_id=c.tenant_id AND m.company_id=c.company_id AND newer.state='published'
         AND newer.effective_on>c.effective_on AND newer.effective_on<=p_as_of
     )
   ORDER BY c.employment_id,c.company_id,c.effective_on DESC,c.created_at DESC,c.id DESC
 ),
 -- Fence the scoped candidates before the raising resolver, then retain its result once per row.
 -- The legacy BU is selected from legacy_business_unit_id below; no output uses a legacy tag BU.
 tagged AS MATERIALIZED (
   SELECT d.*,x.tags->>'companyId' AS tag_company,x.tags->>'status' AS tag_status,
     x.tags->>'businessUnitId' AS tag_business_unit
   FROM dated d
   LEFT JOIN company_tags t ON t.id=d.dated_company
   LEFT JOIN recorded ON recorded.employment_id=d.id AND recorded.company_id=d.dated_company
   CROSS JOIN LATERAL (
     SELECT CASE
       WHEN t.tags->>'companyId' IS DISTINCT FROM d.dated_company::text OR t.tags IS NULL
         THEN app.employment_organisation_tags(d.id,p_as_of)
       WHEN t.tags->>'status'='legacy' THEN t.tags
       ELSE coalesce(recorded.tags,t.tags)
     END AS tags
     OFFSET 0
   ) x
 ),
 visible AS (
   SELECT b.*,COALESCE(b.tag_company::uuid,b.company_id) AS dated_company_id,
          CASE WHEN b.tag_status IN ('ready','pending') THEN b.tag_business_unit::uuid
            ELSE b.legacy_business_unit_id END AS dated_bu_id
   FROM tagged b
   WHERE COALESCE(b.tag_company::uuid,b.company_id)=ANY((SELECT ids FROM permitted)::uuid[])
 )
 SELECT v.id,v.name,v.email,v.employee_code,
   v.final_confirmation_date,v.confirmation_date,v.probation_end_date,v.provisional_end_on,
   v.resignation_date,v.last_working_date,v.terminated_on,v.blacklisted_at,
   v.dated_company_id,co.legal_name,v.department_id,v.employment_type::text,
   v.dated_bu_id,bu.name,v.position_id,COALESCE(NULLIF(btrim(pos.label),''),pos.title)
 FROM visible v
 JOIN public.company co ON co.id=v.dated_company_id AND co.tenant_id=v.tenant_id
 LEFT JOIN public.business_unit bu ON bu.id=v.dated_bu_id AND bu.tenant_id=v.tenant_id
 LEFT JOIN public.position pos ON pos.id=v.position_id AND pos.tenant_id=v.tenant_id
$$;
--> statement-breakpoint
-- Same signature, owner and grants: 5020 (the exact owner): the dated assignment lateral falls back to the last employed day's version for an
-- ended employment; reportingTo and the quality flags read its display day.
CREATE OR REPLACE FUNCTION app.personnel_filter_rows(p_as_of date,p_scope uuid[] DEFAULT NULL) RETURNS SETOF jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
 WITH permitted_companies AS MATERIALIZED (
   SELECT c.id FROM public.company c
   WHERE c.tenant_id=app.current_tenant_id() AND app.access_workforce_projection_company(c.id)
 ),
 -- Caller-selected companies constrain the starting rows only. Permissions for the dated
 -- company, hierarchy and manager are checked against the entire tenant's allowed set.
 admitted AS MATERIALIZED (
   SELECT DISTINCT ON ((a.value->>'employmentId')::uuid) a.value
   FROM app.access_workforce_list_rows() AS a(value)
   JOIN permitted_companies pc ON pc.id=(a.value->>'companyId')::uuid
   WHERE p_scope IS NULL OR pc.id=ANY(p_scope)
   ORDER BY (a.value->>'employmentId')::uuid
 ),
 candidates AS MATERIALIZED (
   SELECT b.value,e.id,e.tenant_id,e.company_id,e.hired_on,e.grade_id,
          e.confirmation_date,e.final_confirmation_date,
          coalesce(e.terminated_on<=p_as_of,false) AS ended,app.personnel_display_day(p_as_of,e.terminated_on,e.hired_on) AS display_day
   FROM admitted b
   JOIN public.employment e ON e.id=(b.value->>'employmentId')::uuid AND e.tenant_id=app.current_tenant_id()
   JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
   JOIN permitted_companies permitted ON permitted.id=e.company_id
   WHERE e.voided_at IS NULL AND app.import_marker_visible(e.import_pending_attempt_id)
 ),
 -- Fence the scoped candidates before the raising resolver, then retain its result once per row.
 tagged AS MATERIALIZED (
   SELECT b.*,t.tags
   FROM candidates b
   JOIN app._personnel_employment_tags(ARRAY(SELECT id FROM candidates),p_as_of) t ON t.employment_id=b.id
 ),
 visible AS MATERIALIZED (
   SELECT b.value,b.id,b.tenant_id,b.hired_on,b.grade_id,b.confirmation_date,b.final_confirmation_date,b.display_day,
          a.department_id,a.position_id,a.cost_center_id,a.location_id,a.employment_type,b.tags,
          dated.id AS dated_company_id,
          CASE WHEN b.tags->>'status' IN ('ready','pending') THEN (b.tags->>'businessUnitId')::uuid
            ELSE a.business_unit_id END AS dated_bu_id
   FROM tagged b
   JOIN permitted_companies dated ON dated.id=COALESCE((b.tags->>'companyId')::uuid,b.company_id)
   LEFT JOIN LATERAL (
     SELECT x.department_id,x.position_id,x.business_unit_id,x.cost_center_id,x.location_id,x.employment_type
     FROM public.assignment x
     WHERE x.employment_id=b.id AND x.tenant_id=b.tenant_id AND x.superseded_at IS NULL
       AND ((x.valid_from<=p_as_of AND (x.valid_to IS NULL OR x.valid_to>p_as_of)) OR (b.ended AND x.valid_from<=b.display_day))
     ORDER BY (x.valid_from<=p_as_of AND (x.valid_to IS NULL OR x.valid_to>p_as_of)) DESC,x.valid_from DESC,x.id DESC LIMIT 1
   ) a ON true
 )
 SELECT v.value||jsonb_build_object(
   'companyId',v.dated_company_id,'company',co.legal_name,
   'departmentId',v.department_id,'department',COALESCE(NULLIF(btrim(d.label),''),d.name),
   'positionId',v.position_id,'position',COALESCE(NULLIF(btrim(pos.label),''),pos.title),
   'employmentType',v.employment_type,
   'businessUnitId',v.dated_bu_id,'businessUnit',bu.name,'jobGradeId',v.grade_id,
   'parentCompanyId',CASE WHEN allowed_parent.id IS NOT NULL THEN v.tags->>'parentCompanyId' END,
   'businessGroupId',CASE WHEN allowed_group.id IS NOT NULL THEN v.tags->>'businessGroupId' END,
   'parentCompany',pc.legal_name,'businessGroup',bg.legal_name,
   'confirmationState',CASE WHEN COALESCE(v.final_confirmation_date,v.confirmation_date)<=p_as_of THEN 'confirmed' ELSE 'unconfirmed' END,
   'jobGradeCode',g.code,'costCenter',cc.name,'workLocation',loc.name,
   'reportingTo',(
     SELECT mp.full_name FROM public.reporting_line r
     JOIN public.employment me ON me.id=r.manager_employment_id AND me.tenant_id=r.tenant_id AND me.voided_at IS NULL AND app.import_marker_visible(me.import_pending_attempt_id)
     JOIN permitted_companies manager_scope ON manager_scope.id=me.company_id
     JOIN public.person mp ON mp.id=me.person_id AND mp.tenant_id=me.tenant_id
     WHERE r.tenant_id=v.tenant_id AND r.subordinate_employment_id=v.id AND r.line_type='administrative'
       AND r.superseded_at IS NULL AND r.valid_from<=v.display_day AND (r.valid_to IS NULL OR r.valid_to>v.display_day)
     ORDER BY r.valid_from DESC,r.id LIMIT 1
   ),
   'quality',app.employment_organisation_quality_flags(v.id,v.display_day,v.hired_on,v.grade_id,v.tags)
 )
 FROM visible v
 JOIN public.company co ON co.id=v.dated_company_id AND co.tenant_id=v.tenant_id
 LEFT JOIN public.cost_center cc ON cc.id=v.cost_center_id AND cc.tenant_id=v.tenant_id
 LEFT JOIN public.location loc ON loc.id=v.location_id AND loc.tenant_id=v.tenant_id
 LEFT JOIN public.job_grade g ON g.id=v.grade_id AND g.tenant_id=v.tenant_id
 LEFT JOIN public.business_unit bu ON bu.id=v.dated_bu_id AND bu.tenant_id=v.tenant_id
 LEFT JOIN public.department d ON d.id=v.department_id AND d.tenant_id=v.tenant_id
 LEFT JOIN public.position pos ON pos.id=v.position_id AND pos.tenant_id=v.tenant_id
 LEFT JOIN permitted_companies allowed_parent ON allowed_parent.id=(v.tags->>'parentCompanyId')::uuid
 LEFT JOIN permitted_companies allowed_group ON allowed_group.id=(v.tags->>'businessGroupId')::uuid
 LEFT JOIN public.company pc ON pc.id=allowed_parent.id AND pc.tenant_id=v.tenant_id
 LEFT JOIN public.company bg ON bg.id=allowed_group.id AND bg.tenant_id=v.tenant_id
$$;
--> statement-breakpoint
-- Same signature, owner and grants: 5020: the same three changes as app.personnel_filter_rows, so page rows stay identical to it.
CREATE OR REPLACE FUNCTION app.personnel_overview_page_rows_typed(p_as_of date,p_scope uuid[],p_subjects uuid[]) RETURNS SETOF jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
 WITH permitted_companies AS MATERIALIZED (
   SELECT c.id FROM public.company c
   WHERE c.tenant_id=app.current_tenant_id() AND app.access_workforce_projection_company(c.id)
 ),
 -- Caller-selected companies constrain the starting rows only. Permissions for the dated
 -- company, hierarchy and manager are checked against the entire tenant's allowed set.
 admitted AS MATERIALIZED (
   SELECT DISTINCT ON ((a.value->>'employmentId')::uuid) a.value
   FROM app._access_workforce_list_rows(CASE WHEN cardinality(p_subjects) BETWEEN 1 AND 2000 THEN p_subjects ELSE ARRAY[]::uuid[] END) AS a(value)
   JOIN permitted_companies pc ON pc.id=(a.value->>'companyId')::uuid
   WHERE pc.id=ANY(p_scope) AND cardinality(p_subjects) BETWEEN 1 AND 2000
   ORDER BY (a.value->>'employmentId')::uuid
 ),
 candidates AS MATERIALIZED (
   SELECT b.value,e.id,e.tenant_id,e.company_id,e.hired_on,e.grade_id,
          e.confirmation_date,e.final_confirmation_date,
          coalesce(e.terminated_on<=p_as_of,false) AS ended,app.personnel_display_day(p_as_of,e.terminated_on,e.hired_on) AS display_day
   FROM admitted b
   JOIN public.employment e ON e.id=(b.value->>'employmentId')::uuid AND e.tenant_id=app.current_tenant_id()
   JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
   JOIN permitted_companies permitted ON permitted.id=e.company_id
   WHERE e.voided_at IS NULL AND app.import_marker_visible(e.import_pending_attempt_id)
 ),
 -- Fence the scoped candidates before the raising resolver, then retain its result once per row.
 tagged AS MATERIALIZED (
   SELECT b.*,t.tags
   FROM candidates b
   JOIN app._personnel_employment_tags(ARRAY(SELECT id FROM candidates),p_as_of) t ON t.employment_id=b.id
 ),
 visible AS MATERIALIZED (
   SELECT b.value,b.id,b.tenant_id,b.hired_on,b.grade_id,b.confirmation_date,b.final_confirmation_date,b.display_day,
          a.department_id,a.position_id,a.cost_center_id,a.location_id,a.employment_type,b.tags,
          dated.id AS dated_company_id,
          CASE WHEN b.tags->>'status' IN ('ready','pending') THEN (b.tags->>'businessUnitId')::uuid
            ELSE a.business_unit_id END AS dated_bu_id
   FROM tagged b
   JOIN permitted_companies dated ON dated.id=COALESCE((b.tags->>'companyId')::uuid,b.company_id)
   LEFT JOIN LATERAL (
     SELECT x.department_id,x.position_id,x.business_unit_id,x.cost_center_id,x.location_id,x.employment_type
     FROM public.assignment x
     WHERE x.employment_id=b.id AND x.tenant_id=b.tenant_id AND x.superseded_at IS NULL
       AND ((x.valid_from<=p_as_of AND (x.valid_to IS NULL OR x.valid_to>p_as_of)) OR (b.ended AND x.valid_from<=b.display_day))
     ORDER BY (x.valid_from<=p_as_of AND (x.valid_to IS NULL OR x.valid_to>p_as_of)) DESC,x.valid_from DESC,x.id DESC LIMIT 1
   ) a ON true
 )
 SELECT v.value||jsonb_build_object(
   'companyId',v.dated_company_id,'company',co.legal_name,
   'departmentId',v.department_id,'department',COALESCE(NULLIF(btrim(d.label),''),d.name),
   'positionId',v.position_id,'position',COALESCE(NULLIF(btrim(pos.label),''),pos.title),
   'employmentType',v.employment_type,
   'businessUnitId',v.dated_bu_id,'businessUnit',bu.name,'jobGradeId',v.grade_id,
   'parentCompanyId',CASE WHEN allowed_parent.id IS NOT NULL THEN v.tags->>'parentCompanyId' END,
   'businessGroupId',CASE WHEN allowed_group.id IS NOT NULL THEN v.tags->>'businessGroupId' END,
   'parentCompany',pc.legal_name,'businessGroup',bg.legal_name,
   'confirmationState',CASE WHEN COALESCE(v.final_confirmation_date,v.confirmation_date)<=p_as_of THEN 'confirmed' ELSE 'unconfirmed' END,
   'jobGradeCode',g.code,'costCenter',cc.name,'workLocation',loc.name,
   'reportingTo',(
     SELECT mp.full_name FROM public.reporting_line r
     JOIN public.employment me ON me.id=r.manager_employment_id AND me.tenant_id=r.tenant_id AND me.voided_at IS NULL AND app.import_marker_visible(me.import_pending_attempt_id)
     JOIN permitted_companies manager_scope ON manager_scope.id=me.company_id
     JOIN public.person mp ON mp.id=me.person_id AND mp.tenant_id=me.tenant_id
     WHERE r.tenant_id=v.tenant_id AND r.subordinate_employment_id=v.id AND r.line_type='administrative'
       AND r.superseded_at IS NULL AND r.valid_from<=v.display_day AND (r.valid_to IS NULL OR r.valid_to>v.display_day)
     ORDER BY r.valid_from DESC,r.id LIMIT 1
   ),
   'quality',app.employment_organisation_quality_flags(v.id,v.display_day,v.hired_on,v.grade_id,v.tags)
 )
 FROM visible v
 JOIN public.company co ON co.id=v.dated_company_id AND co.tenant_id=v.tenant_id
 LEFT JOIN public.cost_center cc ON cc.id=v.cost_center_id AND cc.tenant_id=v.tenant_id
 LEFT JOIN public.location loc ON loc.id=v.location_id AND loc.tenant_id=v.tenant_id
 LEFT JOIN public.job_grade g ON g.id=v.grade_id AND g.tenant_id=v.tenant_id
 LEFT JOIN public.business_unit bu ON bu.id=v.dated_bu_id AND bu.tenant_id=v.tenant_id
 LEFT JOIN public.department d ON d.id=v.department_id AND d.tenant_id=v.tenant_id
 LEFT JOIN public.position pos ON pos.id=v.position_id AND pos.tenant_id=v.tenant_id
 LEFT JOIN permitted_companies allowed_parent ON allowed_parent.id=(v.tags->>'parentCompanyId')::uuid
 LEFT JOIN permitted_companies allowed_group ON allowed_group.id=(v.tags->>'businessGroupId')::uuid
 LEFT JOIN public.company pc ON pc.id=allowed_parent.id AND pc.tenant_id=v.tenant_id
 LEFT JOIN public.company bg ON bg.id=allowed_group.id AND bg.tenant_id=v.tenant_id
$$;
--> statement-breakpoint
-- Same signature, owner and grants: 5010 with 5012's release-aware rewrite (the untyped fallback page rows): the same three changes.
CREATE OR REPLACE FUNCTION app.personnel_overview_page_rows(p_as_of date, p_scope uuid[], p_subjects uuid[])
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'app'
AS $$
 WITH permitted_companies AS MATERIALIZED (
   SELECT c.id FROM public.company c
   WHERE c.tenant_id=app.current_tenant_id() AND app.access_workforce_projection_company(c.id)
 ),
 -- Caller-selected companies constrain the starting rows only. Permissions for the dated
 -- company, hierarchy and manager are checked against the entire tenant's allowed set.
 admitted AS MATERIALIZED (
   SELECT DISTINCT ON ((a.value->>'employmentId')::uuid) a.value
   FROM app._access_workforce_list_rows(CASE WHEN cardinality(p_subjects) BETWEEN 1 AND 2000 THEN p_subjects ELSE ARRAY[]::uuid[] END) AS a(value)
   JOIN permitted_companies pc ON pc.id=(a.value->>'companyId')::uuid
   WHERE pc.id=ANY(p_scope) AND cardinality(p_subjects) BETWEEN 1 AND 2000
   ORDER BY (a.value->>'employmentId')::uuid
 ),
 candidates AS MATERIALIZED (
   SELECT b.value,e.id,e.tenant_id,e.company_id,e.hired_on,e.grade_id,
          e.confirmation_date,e.final_confirmation_date,
          coalesce(e.terminated_on<=p_as_of,false) AS ended,app.personnel_display_day(p_as_of,e.terminated_on,e.hired_on) AS display_day
   FROM admitted b
   JOIN public.employment e ON e.id=(b.value->>'employmentId')::uuid AND e.tenant_id=app.current_tenant_id()
   JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
   JOIN permitted_companies permitted ON permitted.id=e.company_id
   WHERE e.voided_at IS NULL AND app.import_marker_visible(e.import_pending_attempt_id)
 ),
 -- Fence the scoped candidates before the raising resolver, then retain its result once per row.
 tagged AS MATERIALIZED (
   SELECT b.*,app.employment_organisation_tags(b.id,p_as_of) AS tags
   FROM candidates b
 ),
 visible AS MATERIALIZED (
   SELECT b.value,b.id,b.tenant_id,b.hired_on,b.grade_id,b.confirmation_date,b.final_confirmation_date,b.display_day,
          a.department_id,a.position_id,a.cost_center_id,a.location_id,a.employment_type,b.tags,
          dated.id AS dated_company_id,
          CASE WHEN b.tags->>'status' IN ('ready','pending') THEN (b.tags->>'businessUnitId')::uuid
            ELSE a.business_unit_id END AS dated_bu_id
   FROM tagged b
   JOIN permitted_companies dated ON dated.id=COALESCE((b.tags->>'companyId')::uuid,b.company_id)
   LEFT JOIN LATERAL (
     SELECT x.department_id,x.position_id,x.business_unit_id,x.cost_center_id,x.location_id,x.employment_type
     FROM public.assignment x
     WHERE x.employment_id=b.id AND x.tenant_id=b.tenant_id AND x.superseded_at IS NULL
       AND ((x.valid_from<=p_as_of AND (x.valid_to IS NULL OR x.valid_to>p_as_of)) OR (b.ended AND x.valid_from<=b.display_day))
     ORDER BY (x.valid_from<=p_as_of AND (x.valid_to IS NULL OR x.valid_to>p_as_of)) DESC,x.valid_from DESC,x.id DESC LIMIT 1
   ) a ON true
 )
 SELECT v.value||jsonb_build_object(
   'companyId',v.dated_company_id,'company',co.legal_name,
   'departmentId',v.department_id,'department',COALESCE(NULLIF(btrim(d.label),''),d.name),
   'positionId',v.position_id,'position',COALESCE(NULLIF(btrim(pos.label),''),pos.title),
   'employmentType',v.employment_type,
   'businessUnitId',v.dated_bu_id,'businessUnit',bu.name,'jobGradeId',v.grade_id,
   'parentCompanyId',CASE WHEN allowed_parent.id IS NOT NULL THEN v.tags->>'parentCompanyId' END,
   'businessGroupId',CASE WHEN allowed_group.id IS NOT NULL THEN v.tags->>'businessGroupId' END,
   'parentCompany',pc.legal_name,'businessGroup',bg.legal_name,
   'confirmationState',CASE WHEN COALESCE(v.final_confirmation_date,v.confirmation_date)<=p_as_of THEN 'confirmed' ELSE 'unconfirmed' END,
   'jobGradeCode',g.code,'costCenter',cc.name,'workLocation',loc.name,
   'reportingTo',(
     SELECT mp.full_name FROM public.reporting_line r
     JOIN public.employment me ON me.id=r.manager_employment_id AND me.tenant_id=r.tenant_id AND me.voided_at IS NULL AND app.import_marker_visible(me.import_pending_attempt_id)
     JOIN permitted_companies manager_scope ON manager_scope.id=me.company_id
     JOIN public.person mp ON mp.id=me.person_id AND mp.tenant_id=me.tenant_id
     WHERE r.tenant_id=v.tenant_id AND r.subordinate_employment_id=v.id AND r.line_type='administrative'
       AND r.superseded_at IS NULL AND r.valid_from<=v.display_day AND (r.valid_to IS NULL OR r.valid_to>v.display_day)
     ORDER BY r.valid_from DESC,r.id LIMIT 1
   ),
   'quality',app.employment_organisation_quality_flags(v.id,v.display_day,v.hired_on,v.grade_id,v.tags)
 )
 FROM visible v
 JOIN public.company co ON co.id=v.dated_company_id AND co.tenant_id=v.tenant_id
 LEFT JOIN public.cost_center cc ON cc.id=v.cost_center_id AND cc.tenant_id=v.tenant_id
 LEFT JOIN public.location loc ON loc.id=v.location_id AND loc.tenant_id=v.tenant_id
 LEFT JOIN public.job_grade g ON g.id=v.grade_id AND g.tenant_id=v.tenant_id
 LEFT JOIN public.business_unit bu ON bu.id=v.dated_bu_id AND bu.tenant_id=v.tenant_id
 LEFT JOIN public.department d ON d.id=v.department_id AND d.tenant_id=v.tenant_id
 LEFT JOIN public.position pos ON pos.id=v.position_id AND pos.tenant_id=v.tenant_id
 LEFT JOIN permitted_companies allowed_parent ON allowed_parent.id=(v.tags->>'parentCompanyId')::uuid
 LEFT JOIN permitted_companies allowed_group ON allowed_group.id=(v.tags->>'businessGroupId')::uuid
 LEFT JOIN public.company pc ON pc.id=allowed_parent.id AND pc.tenant_id=v.tenant_id
 LEFT JOIN public.company bg ON bg.id=allowed_group.id AND bg.tenant_id=v.tenant_id
$$;
--> statement-breakpoint
-- Same signature, owner and grants: 5121: the direct superior's employee code and the manager-company projection read each row's display day.
CREATE OR REPLACE FUNCTION app.personnel_list_rows(p_as_of date,p_scope uuid[] DEFAULT NULL) RETURNS SETOF jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
 WITH admitted AS MATERIALIZED (SELECT value FROM app.personnel_filter_rows(p_as_of,p_scope) a(value)),
 -- The Workforce maintain permission once per dated company (every row already evaluated it for its
 -- employmentFieldsPermitted key; the row's companyId is its admitted dated company, never NULL) and the
 -- projection of each current manager's company once, instead of once per field and per row.
 maintain AS MATERIALIZED (
   SELECT x.company_id,app.access_workforce_company(x.company_id,'workforce.maintain') AS permitted
   FROM (SELECT DISTINCT (value->>'companyId')::uuid AS company_id FROM admitted) x
 ),
 manager_companies AS MATERIALIZED (
   SELECT x.company_id,app.access_workforce_projection_company(x.company_id) AS projected
   FROM (SELECT DISTINCT me.company_id FROM public.reporting_line r
     JOIN public.employment me ON me.id=r.manager_employment_id AND me.tenant_id=r.tenant_id
     JOIN public.employment se ON se.id=r.subordinate_employment_id AND se.tenant_id=r.tenant_id
     WHERE r.tenant_id=app.current_tenant_id() AND r.line_type='administrative'
       AND r.subordinate_employment_id IN (SELECT (value->>'employmentId')::uuid FROM admitted)
       AND r.superseded_at IS NULL AND r.valid_from<=app.personnel_display_day(p_as_of,se.terminated_on,se.hired_on)
       AND (r.valid_to IS NULL OR r.valid_to>app.personnel_display_day(p_as_of,se.terminated_on,se.hired_on))) x
 ),
 extended AS MATERIALIZED (
 SELECT a.value||jsonb_build_object(
 'directSuperiorFullName',a.value->'reportingTo',
 'directSuperiorEmployeeCode',(SELECT me.employee_code FROM public.reporting_line r
 JOIN public.employment me ON me.id=r.manager_employment_id AND me.tenant_id=r.tenant_id AND me.voided_at IS NULL
 WHERE r.tenant_id=e.tenant_id AND r.subordinate_employment_id=e.id AND r.line_type='administrative'
 AND r.superseded_at IS NULL AND r.valid_from<=app.personnel_display_day(p_as_of,e.terminated_on,e.hired_on) AND (r.valid_to IS NULL OR r.valid_to>app.personnel_display_day(p_as_of,e.terminated_on,e.hired_on))
 AND me.company_id IN (SELECT m.company_id FROM manager_companies m WHERE m.projected) ORDER BY r.valid_from DESC,r.id LIMIT 1),
 'employmentFieldsPermitted',mp.permitted,'orgDivision',CASE WHEN a.value ? 'orgDivision' THEN a.value->'orgDivision' WHEN mp.permitted THEN to_jsonb(e.org_division) ELSE NULL::jsonb END,'orgBranch',CASE WHEN a.value ? 'orgBranch' THEN a.value->'orgBranch' WHEN mp.permitted THEN to_jsonb(e.org_branch) ELSE NULL::jsonb END,'orgRegion',CASE WHEN a.value ? 'orgRegion' THEN a.value->'orgRegion' WHEN mp.permitted THEN to_jsonb(e.org_region) ELSE NULL::jsonb END,'orgLine',CASE WHEN a.value ? 'orgLine' THEN a.value->'orgLine' WHEN mp.permitted THEN to_jsonb(e.org_line) ELSE NULL::jsonb END,'orgSection',CASE WHEN a.value ? 'orgSection' THEN a.value->'orgSection' WHEN mp.permitted THEN to_jsonb(e.org_section) ELSE NULL::jsonb END,'orgTeam',CASE WHEN a.value ? 'orgTeam' THEN a.value->'orgTeam' WHEN mp.permitted THEN to_jsonb(e.org_team) ELSE NULL::jsonb END,'orgBase',CASE WHEN a.value ? 'orgBase' THEN a.value->'orgBase' WHEN mp.permitted THEN to_jsonb(e.org_base) ELSE NULL::jsonb END,'employmentCategory',CASE WHEN a.value ? 'employmentCategory' THEN a.value->'employmentCategory' WHEN mp.permitted THEN to_jsonb(e.employment_category) ELSE NULL::jsonb END,'hiredOn',CASE WHEN a.value ? 'hiredOn' THEN a.value->'hiredOn' WHEN mp.permitted THEN to_jsonb(e.hired_on) ELSE NULL::jsonb END,'joinDate',CASE WHEN a.value ? 'joinDate' THEN a.value->'joinDate' WHEN mp.permitted THEN to_jsonb(e.join_date) ELSE NULL::jsonb END,'probationValue',CASE WHEN a.value ? 'probationValue' THEN a.value->'probationValue' WHEN mp.permitted THEN to_jsonb(e.probation_value) ELSE NULL::jsonb END,'probationUnit',CASE WHEN a.value ? 'probationUnit' THEN a.value->'probationUnit' WHEN mp.permitted THEN to_jsonb(e.probation_unit) ELSE NULL::jsonb END,'extendedProbationValue',CASE WHEN a.value ? 'extendedProbationValue' THEN a.value->'extendedProbationValue' WHEN mp.permitted THEN to_jsonb(e.extended_probation_value) ELSE NULL::jsonb END,'extendedProbationUnit',CASE WHEN a.value ? 'extendedProbationUnit' THEN a.value->'extendedProbationUnit' WHEN mp.permitted THEN to_jsonb(e.extended_probation_unit) ELSE NULL::jsonb END,'finalConfirmationDate',CASE WHEN a.value ? 'finalConfirmationDate' THEN a.value->'finalConfirmationDate' WHEN mp.permitted THEN to_jsonb(e.final_confirmation_date) ELSE NULL::jsonb END,'contractStartDate',CASE WHEN a.value ? 'contractStartDate' THEN a.value->'contractStartDate' WHEN mp.permitted THEN to_jsonb(e.contract_start_date) ELSE NULL::jsonb END,'contractEndDate',CASE WHEN a.value ? 'contractEndDate' THEN a.value->'contractEndDate' WHEN mp.permitted THEN to_jsonb(e.contract_end_date) ELSE NULL::jsonb END,'contractRemark',CASE WHEN a.value ? 'contractRemark' THEN a.value->'contractRemark' WHEN mp.permitted THEN to_jsonb(e.contract_remark) ELSE NULL::jsonb END,'noticeBeforeConfirmationValue',CASE WHEN a.value ? 'noticeBeforeConfirmationValue' THEN a.value->'noticeBeforeConfirmationValue' WHEN mp.permitted THEN to_jsonb(e.notice_before_confirmation_value) ELSE NULL::jsonb END,'noticeBeforeConfirmationUnit',CASE WHEN a.value ? 'noticeBeforeConfirmationUnit' THEN a.value->'noticeBeforeConfirmationUnit' WHEN mp.permitted THEN to_jsonb(e.notice_before_confirmation_unit) ELSE NULL::jsonb END,'noticeAfterConfirmationValue',CASE WHEN a.value ? 'noticeAfterConfirmationValue' THEN a.value->'noticeAfterConfirmationValue' WHEN mp.permitted THEN to_jsonb(e.notice_after_confirmation_value) ELSE NULL::jsonb END,'noticeAfterConfirmationUnit',CASE WHEN a.value ? 'noticeAfterConfirmationUnit' THEN a.value->'noticeAfterConfirmationUnit' WHEN mp.permitted THEN to_jsonb(e.notice_after_confirmation_unit) ELSE NULL::jsonb END,'tenderResignationDate',CASE WHEN a.value ? 'tenderResignationDate' THEN a.value->'tenderResignationDate' WHEN mp.permitted THEN to_jsonb(e.tender_resignation_date) ELSE NULL::jsonb END,'resignationDate',CASE WHEN a.value ? 'resignationDate' THEN a.value->'resignationDate' WHEN mp.permitted THEN to_jsonb(e.resignation_date) ELSE NULL::jsonb END,'lastWorkingDate',CASE WHEN a.value ? 'lastWorkingDate' THEN a.value->'lastWorkingDate' WHEN mp.permitted THEN to_jsonb(e.last_working_date) ELSE NULL::jsonb END,'confirmationDate',CASE WHEN a.value ? 'confirmationDate' THEN a.value->'confirmationDate' WHEN mp.permitted THEN to_jsonb(e.confirmation_date) ELSE NULL::jsonb END) value
 FROM admitted a JOIN maintain mp ON mp.company_id=(a.value->>'companyId')::uuid JOIN public.employment e ON e.id=(a.value->>'employmentId')::uuid AND e.tenant_id=app.current_tenant_id() AND e.voided_at IS NULL
 ) SELECT value||jsonb_build_object('filterRevision',md5(value::text)) FROM extended
$$;
--> statement-breakpoint
-- Same signature, owner and grants: 5121: the same change as app.personnel_list_rows.
CREATE OR REPLACE FUNCTION app.personnel_list_rows_for_ids(p_as_of date,p_scope uuid[],p_subjects uuid[]) RETURNS SETOF jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
 WITH admitted AS MATERIALIZED (SELECT value FROM app.personnel_overview_page_rows_typed(p_as_of,p_scope,p_subjects) a(value)),
 -- The Workforce maintain permission once per dated company (every row already evaluated it for its
 -- employmentFieldsPermitted key; the row's companyId is its admitted dated company, never NULL) and the
 -- projection of each current manager's company once, instead of once per field and per row.
 maintain AS MATERIALIZED (
   SELECT x.company_id,app.access_workforce_company(x.company_id,'workforce.maintain') AS permitted
   FROM (SELECT DISTINCT (value->>'companyId')::uuid AS company_id FROM admitted) x
 ),
 manager_companies AS MATERIALIZED (
   SELECT x.company_id,app.access_workforce_projection_company(x.company_id) AS projected
   FROM (SELECT DISTINCT me.company_id FROM public.reporting_line r
     JOIN public.employment me ON me.id=r.manager_employment_id AND me.tenant_id=r.tenant_id
     JOIN public.employment se ON se.id=r.subordinate_employment_id AND se.tenant_id=r.tenant_id
     WHERE r.tenant_id=app.current_tenant_id() AND r.line_type='administrative'
       AND r.subordinate_employment_id IN (SELECT (value->>'employmentId')::uuid FROM admitted)
       AND r.superseded_at IS NULL AND r.valid_from<=app.personnel_display_day(p_as_of,se.terminated_on,se.hired_on)
       AND (r.valid_to IS NULL OR r.valid_to>app.personnel_display_day(p_as_of,se.terminated_on,se.hired_on))) x
 ),
 extended AS MATERIALIZED (
 SELECT a.value||jsonb_build_object(
 'directSuperiorFullName',a.value->'reportingTo',
 'directSuperiorEmployeeCode',(SELECT me.employee_code FROM public.reporting_line r
 JOIN public.employment me ON me.id=r.manager_employment_id AND me.tenant_id=r.tenant_id AND me.voided_at IS NULL AND app.import_marker_visible(me.import_pending_attempt_id)
 WHERE r.tenant_id=e.tenant_id AND r.subordinate_employment_id=e.id AND r.line_type='administrative'
 AND r.superseded_at IS NULL AND r.valid_from<=app.personnel_display_day(p_as_of,e.terminated_on,e.hired_on) AND (r.valid_to IS NULL OR r.valid_to>app.personnel_display_day(p_as_of,e.terminated_on,e.hired_on))
 AND me.company_id IN (SELECT m.company_id FROM manager_companies m WHERE m.projected) ORDER BY r.valid_from DESC,r.id LIMIT 1),
 'employmentFieldsPermitted',mp.permitted,'orgDivision',CASE WHEN a.value ? 'orgDivision' THEN a.value->'orgDivision' WHEN mp.permitted THEN to_jsonb(e.org_division) ELSE NULL::jsonb END,'orgBranch',CASE WHEN a.value ? 'orgBranch' THEN a.value->'orgBranch' WHEN mp.permitted THEN to_jsonb(e.org_branch) ELSE NULL::jsonb END,'orgRegion',CASE WHEN a.value ? 'orgRegion' THEN a.value->'orgRegion' WHEN mp.permitted THEN to_jsonb(e.org_region) ELSE NULL::jsonb END,'orgLine',CASE WHEN a.value ? 'orgLine' THEN a.value->'orgLine' WHEN mp.permitted THEN to_jsonb(e.org_line) ELSE NULL::jsonb END,'orgSection',CASE WHEN a.value ? 'orgSection' THEN a.value->'orgSection' WHEN mp.permitted THEN to_jsonb(e.org_section) ELSE NULL::jsonb END,'orgTeam',CASE WHEN a.value ? 'orgTeam' THEN a.value->'orgTeam' WHEN mp.permitted THEN to_jsonb(e.org_team) ELSE NULL::jsonb END,'orgBase',CASE WHEN a.value ? 'orgBase' THEN a.value->'orgBase' WHEN mp.permitted THEN to_jsonb(e.org_base) ELSE NULL::jsonb END,'employmentCategory',CASE WHEN a.value ? 'employmentCategory' THEN a.value->'employmentCategory' WHEN mp.permitted THEN to_jsonb(e.employment_category) ELSE NULL::jsonb END,'hiredOn',CASE WHEN a.value ? 'hiredOn' THEN a.value->'hiredOn' WHEN mp.permitted THEN to_jsonb(e.hired_on) ELSE NULL::jsonb END,'joinDate',CASE WHEN a.value ? 'joinDate' THEN a.value->'joinDate' WHEN mp.permitted THEN to_jsonb(e.join_date) ELSE NULL::jsonb END,'probationValue',CASE WHEN a.value ? 'probationValue' THEN a.value->'probationValue' WHEN mp.permitted THEN to_jsonb(e.probation_value) ELSE NULL::jsonb END,'probationUnit',CASE WHEN a.value ? 'probationUnit' THEN a.value->'probationUnit' WHEN mp.permitted THEN to_jsonb(e.probation_unit) ELSE NULL::jsonb END,'extendedProbationValue',CASE WHEN a.value ? 'extendedProbationValue' THEN a.value->'extendedProbationValue' WHEN mp.permitted THEN to_jsonb(e.extended_probation_value) ELSE NULL::jsonb END,'extendedProbationUnit',CASE WHEN a.value ? 'extendedProbationUnit' THEN a.value->'extendedProbationUnit' WHEN mp.permitted THEN to_jsonb(e.extended_probation_unit) ELSE NULL::jsonb END,'finalConfirmationDate',CASE WHEN a.value ? 'finalConfirmationDate' THEN a.value->'finalConfirmationDate' WHEN mp.permitted THEN to_jsonb(e.final_confirmation_date) ELSE NULL::jsonb END,'contractStartDate',CASE WHEN a.value ? 'contractStartDate' THEN a.value->'contractStartDate' WHEN mp.permitted THEN to_jsonb(e.contract_start_date) ELSE NULL::jsonb END,'contractEndDate',CASE WHEN a.value ? 'contractEndDate' THEN a.value->'contractEndDate' WHEN mp.permitted THEN to_jsonb(e.contract_end_date) ELSE NULL::jsonb END,'contractRemark',CASE WHEN a.value ? 'contractRemark' THEN a.value->'contractRemark' WHEN mp.permitted THEN to_jsonb(e.contract_remark) ELSE NULL::jsonb END,'noticeBeforeConfirmationValue',CASE WHEN a.value ? 'noticeBeforeConfirmationValue' THEN a.value->'noticeBeforeConfirmationValue' WHEN mp.permitted THEN to_jsonb(e.notice_before_confirmation_value) ELSE NULL::jsonb END,'noticeBeforeConfirmationUnit',CASE WHEN a.value ? 'noticeBeforeConfirmationUnit' THEN a.value->'noticeBeforeConfirmationUnit' WHEN mp.permitted THEN to_jsonb(e.notice_before_confirmation_unit) ELSE NULL::jsonb END,'noticeAfterConfirmationValue',CASE WHEN a.value ? 'noticeAfterConfirmationValue' THEN a.value->'noticeAfterConfirmationValue' WHEN mp.permitted THEN to_jsonb(e.notice_after_confirmation_value) ELSE NULL::jsonb END,'noticeAfterConfirmationUnit',CASE WHEN a.value ? 'noticeAfterConfirmationUnit' THEN a.value->'noticeAfterConfirmationUnit' WHEN mp.permitted THEN to_jsonb(e.notice_after_confirmation_unit) ELSE NULL::jsonb END,'tenderResignationDate',CASE WHEN a.value ? 'tenderResignationDate' THEN a.value->'tenderResignationDate' WHEN mp.permitted THEN to_jsonb(e.tender_resignation_date) ELSE NULL::jsonb END,'resignationDate',CASE WHEN a.value ? 'resignationDate' THEN a.value->'resignationDate' WHEN mp.permitted THEN to_jsonb(e.resignation_date) ELSE NULL::jsonb END,'lastWorkingDate',CASE WHEN a.value ? 'lastWorkingDate' THEN a.value->'lastWorkingDate' WHEN mp.permitted THEN to_jsonb(e.last_working_date) ELSE NULL::jsonb END,'confirmationDate',CASE WHEN a.value ? 'confirmationDate' THEN a.value->'confirmationDate' WHEN mp.permitted THEN to_jsonb(e.confirmation_date) ELSE NULL::jsonb END) value
 FROM admitted a JOIN maintain mp ON mp.company_id=(a.value->>'companyId')::uuid JOIN public.employment e ON e.id=(a.value->>'employmentId')::uuid AND e.tenant_id=app.current_tenant_id() AND e.voided_at IS NULL AND app.import_marker_visible(e.import_pending_attempt_id)
 ) SELECT value||jsonb_build_object('filterRevision',md5(value::text)) FROM extended
$$;
