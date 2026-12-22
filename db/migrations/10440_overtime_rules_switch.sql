-- 10440 — Overtime calculation rules from Overtime Patterns: the switch-over (board 94b2edd0, stage 2 of 24f1f0c9;
-- ADR-0134). PROVISIONAL reservation 10440 @ idx 13840 / when 1795495010440, to be confirmed by the release coordinator.
--
-- 1. attendance_group_policy_revision accepts version 2: the Schedule Group's own fields, with no calculation rules and
--    no per-day-type pattern. A company with version-1 settings gets one only from its switch-over date
--    (overtime_rules_switch); a company and group with no earlier setting may start with one. After either, version 1 is
--    refused for them. Stored version-1 revisions are not touched and stay readable for their dates.
-- 2. The three owners that compare recorded overtime with the revision's own rules (the 0581 revision guard, the 0590
--    policy-part guard and the 0590 attested-work effect) gain a version-2 branch. Every version-1 statement in them is
--    the applied text, and the migration stops if an installed body is not the reviewed 0581/0590 one.
-- 3. A deferred check on calculation evidence binds a version-2 result to the pattern recorded for that day: its rules
--    are the version's saved Calculation Rules, and each dated part is priced by the pattern named for its date. It
--    returns at once for version-1 and individually assigned results.
-- 4. The 0551 check of equal-priority Eligibility assignments compares Day Types Included too, as its service now does: a
--    Workday pattern and a Rest Day pattern may cover the same people at one priority. Everything it accepted stays accepted.
-- 5. The switch-over check: overtime_rules_comparison (one stored report), _line (an employee's month: minutes),
--    _amount (the same month's money, payroll administrators only), _acceptance (a difference accepted with a reason),
--    _group_acceptance (a Schedule Group whose pattern has other rules and no compared day, accepted with a reason),
--    and overtime_rules_switch (one per company, future-dated, refused while a difference or such a group is not
--    accepted, or an automatic group has a pattern without Calculation Rules). Written by a current administrator of the
--    company as themselves; accepting and switching are never an agent's (9520). No foreign key to employment or to the
--    Schedule Group: a stored report must not block a delete elsewhere (as 10330).
-- 6. One bulk_job_kind row for the check.
--
-- Additive for data: no existing row changes, no backfill. lock_timeout bounds the CHECK swap on the small settings table.
-- Applies as the restricted owner. Carries no deployment authority.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
DO $source_guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='app.guard_attendance_group_policy_revision()'::regprocedure) IS DISTINCT FROM '0a1c7088161e35c61009b54b5c4d64d815cb79c2c0c921b88ed9bae6637778fc' THEN
  RAISE EXCEPTION 'app.guard_attendance_group_policy_revision is not the 0581 body';END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='app.guard_attendance_overtime_policy_part()'::regprocedure) IS DISTINCT FROM 'f691dcfd934b430104ad3dab716405abd9a3ffbe8c3ec0c5cf70b3d49e3af73a' THEN
  RAISE EXCEPTION 'app.guard_attendance_overtime_policy_part is not the 0590 body';END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='app.capture_attendance_policy_attested_effect()'::regprocedure) IS DISTINCT FROM '8b6c16b9c51f8f8793a7de8b98f4aa9f96a51f36cc0b9d85c7d2060aeb599349' THEN
  RAISE EXCEPTION 'app.capture_attendance_policy_attested_effect is not the 0590 body';END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='app.check_overtime_assignment_final()'::regprocedure) IS DISTINCT FROM '7c03b847cd1d2116b083f8fc96c43185febf4e423b7a45e32dd7cb43e6d20937' THEN
  RAISE EXCEPTION 'app.check_overtime_assignment_final is not the 0551 body';END IF;
END;
$source_guard$;
--> statement-breakpoint
ALTER TABLE public.attendance_group_policy_revision DROP CONSTRAINT attendance_group_policy_revision_policy_check;
--> statement-breakpoint
ALTER TABLE public.attendance_group_policy_revision ADD CONSTRAINT attendance_group_policy_revision_policy_check
 CHECK(jsonb_typeof(policy)='object' AND octet_length(policy::text)<=65536
  AND policy ?& ARRAY['version','clock','overtime'] AND (policy->'version'='1'::jsonb OR policy->'version'='2'::jsonb)
  AND jsonb_typeof(policy->'clock')='object' AND jsonb_typeof(policy->'overtime')='object');
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
--> statement-breakpoint
-- The stored report. `effective_from` is the proposed start, `months` the closed payroll months compared (none when nothing
-- was closed yet), `settings_digest` the settings it was made from: the switch is refused when they changed since.
CREATE TABLE public.overtime_rules_comparison (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  company_id uuid NOT NULL,
  bulk_job_id uuid NOT NULL,
  effective_from date NOT NULL,
  months date[] NOT NULL,
  settings_digest text NOT NULL,
  plan jsonb NOT NULL,
  created_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT overtime_rules_comparison_company_tenant_fk FOREIGN KEY (company_id, tenant_id) REFERENCES public.company (id, tenant_id),
  CONSTRAINT overtime_rules_comparison_user_fk FOREIGN KEY (created_by_user_id, tenant_id) REFERENCES public.app_user (id, tenant_id),
  CONSTRAINT overtime_rules_comparison_identity_uq UNIQUE (id, tenant_id, company_id),
  CONSTRAINT overtime_rules_comparison_job_uq UNIQUE (bulk_job_id),
  CONSTRAINT overtime_rules_comparison_months_check CHECK (cardinality(months) <= 3),
  CONSTRAINT overtime_rules_comparison_digest_check CHECK (settings_digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT overtime_rules_comparison_plan_check CHECK (jsonb_typeof(plan) = 'object' AND coalesce(jsonb_typeof(plan->'groups') = 'array', false)
   AND octet_length(plan::text) <= 1048576)
);
--> statement-breakpoint
CREATE INDEX overtime_rules_comparison_company_idx ON public.overtime_rules_comparison (tenant_id, company_id, created_at DESC);
--> statement-breakpoint
-- One employee's month: the overtime minutes recorded and paid, and the minutes the pattern's rules give. `days` lists the
-- dates that differ, or that were paid and could not be recalculated. `differs` is what the switch waits for.
-- `not_compared` counts the month's other days by reason ({"noPattern": 2}); they are not in days_compared. `group_days`
-- counts the compared days per Schedule Group. `quantities` holds overtime that Payroll prices from hours or days: its
-- money is not known here, so it has no row in overtime_rules_comparison_amount.
CREATE TABLE public.overtime_rules_comparison_line (
  comparison_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  month date NOT NULL,
  tenant_id uuid NOT NULL,
  company_id uuid NOT NULL,
  paid_minutes integer NOT NULL,
  proposed_minutes integer NOT NULL,
  days_compared integer NOT NULL,
  days_differing integer NOT NULL,
  days_unavailable integer NOT NULL,
  amount_state text NOT NULL,
  days jsonb NOT NULL,
  not_compared jsonb NOT NULL DEFAULT '{}'::jsonb,
  group_days jsonb NOT NULL DEFAULT '{}'::jsonb,
  quantities jsonb NOT NULL DEFAULT '[]'::jsonb,
  differs boolean NOT NULL GENERATED ALWAYS AS (paid_minutes <> proposed_minutes OR days_differing > 0 OR days_unavailable > 0 OR amount_state <> 'same') STORED,
  PRIMARY KEY (comparison_id, employment_id, month),
  CONSTRAINT overtime_rules_comparison_line_report_fk FOREIGN KEY (comparison_id, tenant_id, company_id)
   REFERENCES public.overtime_rules_comparison (id, tenant_id, company_id) ON DELETE CASCADE,
  CONSTRAINT overtime_rules_comparison_line_counts_check CHECK (paid_minutes >= 0 AND proposed_minutes >= 0 AND days_compared >= 0
   AND days_differing >= 0 AND days_unavailable >= 0),
  CONSTRAINT overtime_rules_comparison_line_amount_check CHECK (amount_state IN ('same', 'different', 'unavailable')),
  CONSTRAINT overtime_rules_comparison_line_days_check CHECK (jsonb_typeof(days) = 'array' AND jsonb_array_length(days) <= 31),
  CONSTRAINT overtime_rules_comparison_line_detail_check CHECK (jsonb_typeof(not_compared) = 'object' AND jsonb_typeof(group_days) = 'object'
   AND jsonb_typeof(quantities) = 'array' AND octet_length(not_compared::text) + octet_length(group_days::text) + octet_length(quantities::text) <= 32768)
);
--> statement-breakpoint
-- The same month's money, kept apart so that only the company's payroll administrators read it.
CREATE TABLE public.overtime_rules_comparison_amount (
  comparison_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  month date NOT NULL,
  tenant_id uuid NOT NULL,
  company_id uuid NOT NULL,
  currency text NOT NULL,
  paid_minor_units bigint NOT NULL,
  proposed_minor_units bigint NOT NULL,
  PRIMARY KEY (comparison_id, employment_id, month),
  CONSTRAINT overtime_rules_comparison_amount_line_fk FOREIGN KEY (comparison_id, employment_id, month)
   REFERENCES public.overtime_rules_comparison_line (comparison_id, employment_id, month) ON DELETE CASCADE,
  CONSTRAINT overtime_rules_comparison_amount_report_fk FOREIGN KEY (comparison_id, tenant_id, company_id)
   REFERENCES public.overtime_rules_comparison (id, tenant_id, company_id) ON DELETE CASCADE,
  CONSTRAINT overtime_rules_comparison_amount_currency_check CHECK (currency ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE public.overtime_rules_comparison_acceptance (
  comparison_id uuid NOT NULL,
  employment_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  company_id uuid NOT NULL,
  reason text NOT NULL,
  accepted_by_user_id uuid NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (comparison_id, employment_id),
  CONSTRAINT overtime_rules_comparison_acceptance_report_fk FOREIGN KEY (comparison_id, tenant_id, company_id)
   REFERENCES public.overtime_rules_comparison (id, tenant_id, company_id) ON DELETE CASCADE,
  CONSTRAINT overtime_rules_comparison_acceptance_user_fk FOREIGN KEY (accepted_by_user_id, tenant_id) REFERENCES public.app_user (id, tenant_id),
  CONSTRAINT overtime_rules_comparison_acceptance_reason_check CHECK (length(btrim(reason)) BETWEEN 1 AND 500)
);
--> statement-breakpoint
-- A Schedule Group whose pattern has other rules than its own and that had no compared day to show what changes.
CREATE TABLE public.overtime_rules_comparison_group_acceptance (
  comparison_id uuid NOT NULL,
  rule_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  company_id uuid NOT NULL,
  reason text NOT NULL,
  accepted_by_user_id uuid NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (comparison_id, rule_id),
  CONSTRAINT overtime_rules_comparison_group_acceptance_report_fk FOREIGN KEY (comparison_id, tenant_id, company_id)
   REFERENCES public.overtime_rules_comparison (id, tenant_id, company_id) ON DELETE CASCADE,
  CONSTRAINT overtime_rules_comparison_group_acceptance_user_fk FOREIGN KEY (accepted_by_user_id, tenant_id) REFERENCES public.app_user (id, tenant_id),
  CONSTRAINT overtime_rules_comparison_group_acceptance_reason_check CHECK (length(btrim(reason)) BETWEEN 1 AND 500)
);
--> statement-breakpoint
CREATE TABLE public.overtime_rules_switch (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  company_id uuid NOT NULL,
  comparison_id uuid NOT NULL,
  effective_from date NOT NULL,
  switched_by_user_id uuid NOT NULL,
  switched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, company_id),
  CONSTRAINT overtime_rules_switch_company_tenant_fk FOREIGN KEY (company_id, tenant_id) REFERENCES public.company (id, tenant_id),
  CONSTRAINT overtime_rules_switch_comparison_fk FOREIGN KEY (comparison_id, tenant_id, company_id)
   REFERENCES public.overtime_rules_comparison (id, tenant_id, company_id),
  CONSTRAINT overtime_rules_switch_user_fk FOREIGN KEY (switched_by_user_id, tenant_id) REFERENCES public.app_user (id, tenant_id)
);
--> statement-breakpoint
REVOKE ALL ON public.overtime_rules_comparison, public.overtime_rules_comparison_line, public.overtime_rules_comparison_amount, public.overtime_rules_comparison_acceptance, public.overtime_rules_comparison_group_acceptance, public.overtime_rules_switch FROM PUBLIC, ai_hr_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.overtime_rules_comparison, public.overtime_rules_comparison_line, public.overtime_rules_comparison_amount, public.overtime_rules_comparison_acceptance, public.overtime_rules_comparison_group_acceptance, public.overtime_rules_switch TO ai_hr_app;
--> statement-breakpoint
GRANT UPDATE (completed_at) ON public.overtime_rules_comparison TO ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.overtime_rules_comparison ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.overtime_rules_comparison FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.overtime_rules_comparison_line ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.overtime_rules_comparison_line FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.overtime_rules_comparison_amount ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.overtime_rules_comparison_amount FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.overtime_rules_comparison_acceptance ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.overtime_rules_comparison_acceptance FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.overtime_rules_comparison_group_acceptance ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.overtime_rules_comparison_group_acceptance FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.overtime_rules_switch ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.overtime_rules_switch FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY overtime_rules_comparison_read ON public.overtime_rules_comparison FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY overtime_rules_comparison_insert ON public.overtime_rules_comparison FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND created_by_user_id = (SELECT app.current_user_id()) AND completed_at IS NULL);
--> statement-breakpoint
CREATE POLICY overtime_rules_comparison_complete ON public.overtime_rules_comparison FOR UPDATE
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND created_by_user_id = (SELECT app.current_user_id()) AND completed_at IS NULL)
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND completed_at IS NOT NULL);
--> statement-breakpoint
CREATE POLICY overtime_rules_comparison_line_read ON public.overtime_rules_comparison_line FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY overtime_rules_comparison_line_insert ON public.overtime_rules_comparison_line FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY overtime_rules_comparison_amount_read ON public.overtime_rules_comparison_amount FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY overtime_rules_comparison_amount_insert ON public.overtime_rules_comparison_amount FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND company_id = ANY ((SELECT app.payroll_admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY overtime_rules_comparison_acceptance_read ON public.overtime_rules_comparison_acceptance FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY overtime_rules_comparison_acceptance_insert ON public.overtime_rules_comparison_acceptance FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND accepted_by_user_id = (SELECT app.current_user_id()));
--> statement-breakpoint
CREATE POLICY overtime_rules_comparison_group_acceptance_read ON public.overtime_rules_comparison_group_acceptance FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY overtime_rules_comparison_group_acceptance_insert ON public.overtime_rules_comparison_group_acceptance FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND accepted_by_user_id = (SELECT app.current_user_id()));
--> statement-breakpoint
CREATE POLICY overtime_rules_switch_read ON public.overtime_rules_switch FOR SELECT
 USING (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]));
--> statement-breakpoint
CREATE POLICY overtime_rules_switch_insert ON public.overtime_rules_switch FOR INSERT
 WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.attendance_policy_principal_current()) IS TRUE AND company_id = ANY ((SELECT app.admin_company_ids())::uuid[]) AND switched_by_user_id = (SELECT app.current_user_id()));
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.overtime_rules_comparison_acceptance
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.overtime_rules_comparison_group_acceptance
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
CREATE TRIGGER a_ai_agent_person_only BEFORE INSERT OR UPDATE OR DELETE ON public.overtime_rules_switch
 FOR EACH ROW EXECUTE FUNCTION app.ai_agent_person_only();
--> statement-breakpoint
-- The Schedule Groups of a check that no compared day speaks for: a pattern of theirs has other rules than the group's own, and
-- no day of the group was compared. HR accepts each with a reason before the switch. The one owner of this answer, for the
-- report's page, the acceptance and the switch.
CREATE FUNCTION app.overtime_rules_comparison_unproved_groups(arg_comparison uuid) RETURNS SETOF uuid
 LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT (g.v->>'ruleId')::uuid FROM public.overtime_rules_comparison c CROSS JOIN LATERAL jsonb_array_elements(c.plan->'groups') g(v)
 WHERE c.id=arg_comparison AND EXISTS(SELECT 1 FROM jsonb_array_elements(g.v->'patterns') p(v) WHERE p.v->>'state'='different')
  AND(g.v->>'ruleId')<>ALL(ARRAY(SELECT DISTINCT d.k FROM public.overtime_rules_comparison_line l CROSS JOIN LATERAL jsonb_object_keys(l.group_days) d(k)
   WHERE l.comparison_id=arg_comparison));
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.overtime_rules_comparison_unproved_groups(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.overtime_rules_comparison_unproved_groups(uuid) TO ai_hr_app;
--> statement-breakpoint
-- A finished report keeps its rows: nothing is added to it afterwards, and a difference is accepted only on a finished one.
-- Asked once for all the rows a statement adds, never once per row: each read of a report or its lines works out every
-- company the signed-in person administers. One wrong row refuses the whole statement.
CREATE FUNCTION app.guard_overtime_rules_comparison_rows() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE outside boolean;refused boolean;
BEGIN
 IF TG_TABLE_NAME='overtime_rules_comparison_acceptance' THEN
  SELECT bool_or(r.id IS NULL),bool_or(r.completed_at IS NULL OR l.employment_id IS NULL) INTO outside,refused FROM added a
   LEFT JOIN public.overtime_rules_comparison r ON r.id=a.comparison_id AND r.tenant_id=a.tenant_id AND r.company_id=a.company_id
   LEFT JOIN public.overtime_rules_comparison_line l ON l.comparison_id=a.comparison_id AND l.employment_id=a.employment_id AND l.differs;
 ELSIF TG_TABLE_NAME='overtime_rules_comparison_group_acceptance' THEN
  SELECT bool_or(r.id IS NULL),bool_or(r.completed_at IS NULL OR u.rule_id IS NULL) INTO outside,refused FROM added a
   LEFT JOIN public.overtime_rules_comparison r ON r.id=a.comparison_id AND r.tenant_id=a.tenant_id AND r.company_id=a.company_id
   LEFT JOIN(SELECT c.id,app.overtime_rules_comparison_unproved_groups(c.id) AS rule_id FROM(SELECT DISTINCT comparison_id AS id FROM added) c) u
    ON u.id=a.comparison_id AND u.rule_id=a.rule_id;
 ELSE
  SELECT bool_or(r.id IS NULL),bool_or(r.completed_at IS NOT NULL OR r.created_by_user_id IS DISTINCT FROM (SELECT app.current_user_id()))
   INTO outside,refused FROM added a
   LEFT JOIN public.overtime_rules_comparison r ON r.id=a.comparison_id AND r.tenant_id=a.tenant_id AND r.company_id=a.company_id;
 END IF;
 IF outside THEN RAISE EXCEPTION 'The switch-over check is outside your administrator scope' USING ERRCODE='42501';END IF;
 IF refused AND TG_TABLE_NAME='overtime_rules_comparison_acceptance' THEN
  RAISE EXCEPTION 'Accept a difference of a finished check' USING ERRCODE='23514';END IF;
 IF refused AND TG_TABLE_NAME='overtime_rules_comparison_group_acceptance' THEN
  RAISE EXCEPTION 'Accept a Schedule Group of a finished check that no compared day speaks for' USING ERRCODE='23514';END IF;
 IF refused THEN RAISE EXCEPTION 'A finished check keeps its figures' USING ERRCODE='23514';END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.guard_overtime_rules_comparison_rows() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER overtime_rules_comparison_line_guard AFTER INSERT ON public.overtime_rules_comparison_line
 REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION app.guard_overtime_rules_comparison_rows();
--> statement-breakpoint
CREATE TRIGGER overtime_rules_comparison_amount_guard AFTER INSERT ON public.overtime_rules_comparison_amount
 REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION app.guard_overtime_rules_comparison_rows();
--> statement-breakpoint
CREATE TRIGGER overtime_rules_comparison_acceptance_guard AFTER INSERT ON public.overtime_rules_comparison_acceptance
 REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION app.guard_overtime_rules_comparison_rows();
--> statement-breakpoint
CREATE TRIGGER overtime_rules_comparison_group_acceptance_guard AFTER INSERT ON public.overtime_rules_comparison_group_acceptance
 REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION app.guard_overtime_rules_comparison_rows();
--> statement-breakpoint
-- The switch itself: a finished check of this company, its own future start date, an active pattern with Calculation Rules for
-- every automatic Schedule Group, and no difference, nor a group no compared day speaks for, left without a reason.
-- Whether the settings still match the check is asked by the one writer (core/overtime-rules-switch.ts) under the same
-- overtime configuration lock.
CREATE FUNCTION app.guard_overtime_rules_switch() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE report public.overtime_rules_comparison;
BEGIN
 PERFORM app.lock_overtime_configuration(NEW.tenant_id);
 IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() OR app.attendance_policy_principal_current() IS NOT TRUE
  OR NEW.switched_by_user_id IS DISTINCT FROM app.current_user_id() THEN
  RAISE EXCEPTION 'The switch-over is outside company administrator scope' USING ERRCODE='42501';END IF;
 -- Runs as the person who switches, and overtime_rules_comparison_read shows a check to its company's administrators only: a
 -- check that is not found, for another company or for none, is outside their scope. overtime_rules_switch_insert asks again.
 SELECT * INTO report FROM public.overtime_rules_comparison WHERE id=NEW.comparison_id AND tenant_id=NEW.tenant_id AND company_id=NEW.company_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'The switch-over is outside company administrator scope' USING ERRCODE='42501';END IF;
 IF report.completed_at IS NULL OR report.effective_from IS DISTINCT FROM NEW.effective_from THEN
  RAISE EXCEPTION 'Switch from the start date of a finished check' USING ERRCODE='23514';END IF;
 IF NEW.effective_from<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date THEN
  RAISE EXCEPTION 'Switch on a future date' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM public.overtime_rules_comparison_line l WHERE l.comparison_id=NEW.comparison_id AND l.differs
  AND NOT EXISTS(SELECT 1 FROM public.overtime_rules_comparison_acceptance a WHERE a.comparison_id=l.comparison_id AND a.employment_id=l.employment_id)) THEN
  RAISE EXCEPTION 'Every difference must be zero or accepted with a reason' USING ERRCODE='23514';END IF;
 -- The latest setting of each Schedule Group. An automatic one must be in the check as it is now, and every pattern it uses
 -- must have been active with Calculation Rules. Manual groups need nothing.
 IF EXISTS(SELECT 1 FROM(SELECT DISTINCT ON(r.rule_id) r.id,r.policy FROM public.attendance_group_policy_revision r
   WHERE r.tenant_id=NEW.tenant_id AND r.company_id=NEW.company_id ORDER BY r.rule_id,r.ordinal DESC) latest
  WHERE latest.policy->'version'='1'::jsonb AND latest.policy#>'{overtime,enabled}'='true'::jsonb
   AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(report.plan->'groups') g(v) WHERE g.v->>'revisionId'=latest.id::text
     AND jsonb_array_length(g.v->'patterns')>0
     AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(g.v->'patterns') p(v) WHERE(p.v->>'state' IN('same','different')) IS NOT TRUE))) THEN
  RAISE EXCEPTION 'Every automatic Schedule Group needs an active Overtime Pattern with Calculation Rules' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM app.overtime_rules_comparison_unproved_groups(NEW.comparison_id) u(rule_id)
  WHERE NOT EXISTS(SELECT 1 FROM public.overtime_rules_comparison_group_acceptance a WHERE a.comparison_id=NEW.comparison_id AND a.rule_id=u.rule_id)) THEN
  RAISE EXCEPTION 'A Schedule Group with other rules and no compared day must be accepted with a reason' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.guard_overtime_rules_switch() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER overtime_rules_switch_guard BEFORE INSERT ON public.overtime_rules_switch
 FOR EACH ROW EXECUTE FUNCTION app.guard_overtime_rules_switch();
--> statement-breakpoint
-- The version-2 revision a resolved policy came from: the rules and per-day-type pattern ids are dropped, nothing else changes
-- (lib/attendance-group-policy.ts attendanceGroupPolicyV2From).
CREATE FUNCTION app.attendance_group_policy_pattern_source(arg_policy jsonb) RETURNS jsonb
 LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('version',2,'clock',arg_policy->'clock','overtime',
  ((arg_policy->'overtime')-ARRAY['beforeShift','afterShift','splitAtMidnight','offsetLateness','showLatenessExceptionAfterOffset','rounding','days'])
  ||jsonb_build_object('days',(SELECT jsonb_object_agg(d.key,d.value-'patternVersionId') FROM jsonb_each(arg_policy#>'{overtime,days}') d)));
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.attendance_group_policy_pattern_source(jsonb) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Day Types Included of a stored pattern; null when every day is included or they cannot be read (lib/overtime-pattern-guided.ts
-- overtimeDayTypes). Reads nothing but its argument; the assignment check runs as the application role.
CREATE FUNCTION app.overtime_pattern_day_types(arg_definition jsonb) RETURNS jsonb
 LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT CASE WHEN jsonb_typeof(found.v)='array' THEN found.v END FROM(SELECT CASE
   WHEN e.v->>'type'='selection' AND e.v->>'field'='dayType' AND e.v->>'operator'='in' THEN e.v->'values'
   WHEN e.v->>'type'='group' AND e.v->>'logic'='and' AND jsonb_typeof(e.v->'children')='array' THEN
    (SELECT c.v->'values' FROM jsonb_array_elements(e.v->'children') WITH ORDINALITY c(v,n)
     WHERE c.v->>'type'='selection' AND c.v->>'field'='dayType' AND c.v->>'operator'='in' ORDER BY c.n LIMIT 1) END AS v
  FROM(SELECT arg_definition->'eligibility' AS v) e) found;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.overtime_pattern_day_types(jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.overtime_pattern_day_types(jsonb) TO ai_hr_app;
--> statement-breakpoint
-- Restates 0551 with the day types added to its overlap.
CREATE OR REPLACE FUNCTION app.check_overtime_assignment_final() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a public.overtime_pattern_assignment;aid uuid;tid uuid;
BEGIN
 IF TG_TABLE_NAME='overtime_pattern_assignment' THEN aid:=NEW.id;tid:=NEW.tenant_id;ELSE aid:=NEW.assignment_id;tid:=NEW.tenant_id;END IF;
 SELECT * INTO a FROM public.overtime_pattern_assignment WHERE id=aid AND tenant_id=tid;
 IF a.id IS NULL THEN RETURN NULL;END IF;
 IF a.target->>'type'='individual' THEN
  IF jsonb_typeof(a.target->'employmentIds')<>'array' OR jsonb_array_length(a.target->'employmentIds') NOT BETWEEN 1 AND 500 OR (SELECT count(*) FROM public.overtime_pattern_assignment_employment WHERE assignment_id=aid)<>jsonb_array_length(a.target->'employmentIds') OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(a.target->'employmentIds') id WHERE NOT EXISTS(SELECT 1 FROM public.overtime_pattern_assignment_employment m WHERE m.assignment_id=aid AND m.employment_id::text=id)) THEN RAISE EXCEPTION 'Persist every exact individual assignment member' USING ERRCODE='23514';END IF;
 ELSIF a.target->>'type'='group' THEN
  IF jsonb_typeof(a.target->'condition')<>'object' OR EXISTS(SELECT 1 FROM public.overtime_pattern_assignment_employment WHERE assignment_id=aid) THEN RAISE EXCEPTION 'Group assignments require their typed condition only' USING ERRCODE='23514';END IF;
 ELSE RAISE EXCEPTION 'Unknown overtime assignment target' USING ERRCODE='23514';END IF;
 IF a.superseded_at IS NULL AND EXISTS(
  SELECT 1 FROM public.overtime_pattern_assignment peer
  WHERE peer.tenant_id=tid AND peer.id<>aid AND peer.superseded_at IS NULL AND peer.priority=a.priority
   AND peer.valid_from<coalesce(a.valid_to,'infinity'::date) AND a.valid_from<coalesce(peer.valid_to,'infinity'::date)
   AND peer.target->>'type'=a.target->>'type'
   AND EXISTS(SELECT 1 FROM public.overtime_pattern_version_company x JOIN public.overtime_pattern_version_company y ON y.company_id=x.company_id WHERE x.version_id=a.version_id AND y.version_id=peer.version_id)
   AND ((a.target->>'type'='individual' AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(a.target->'employmentIds') mine JOIN jsonb_array_elements_text(peer.target->'employmentIds') theirs ON mine=theirs)) OR(a.target->>'type'='group' AND a.target->'condition'=peer.target->'condition'))
   -- Patterns that never include the same day type cannot both apply on a day. Day types that cannot be read overlap.
   AND NOT EXISTS(SELECT 1 FROM public.overtime_pattern_version x JOIN public.overtime_pattern_version y ON y.id=peer.version_id
    CROSS JOIN LATERAL(SELECT app.overtime_pattern_day_types(x.definition) AS mine,app.overtime_pattern_day_types(y.definition) AS theirs) t
    WHERE x.id=a.version_id AND t.mine IS NOT NULL AND t.theirs IS NOT NULL
     AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(t.mine) m(v) JOIN jsonb_array_elements_text(t.theirs) o(v) ON o.v=m.v))
 ) THEN RAISE EXCEPTION 'Equal priority effective assignments have overlapping scope' USING ERRCODE='23514';END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
-- Restates 0581. Version 1 reads exactly as before, except that a company already switched over (or a group already on
-- version 2) refuses it.
CREATE OR REPLACE FUNCTION app.guard_attendance_group_policy_revision() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE previous public.attendance_group_policy_revision;kind text;day jsonb;ref text;
 version public.overtime_pattern_version;state text;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Retain immutable attendance policy history' USING ERRCODE='23514';END IF;
 PERFORM app.lock_overtime_configuration(NEW.tenant_id);
 IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() OR NOT app.attendance_policy_principal_current() OR NOT app.is_admin_for(NEW.company_id)
  OR NEW.created_by_user_id IS DISTINCT FROM app.current_user_id() THEN
  RAISE EXCEPTION 'Attendance policy is outside company administrator scope' USING ERRCODE='42501';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.company WHERE id=NEW.company_id AND tenant_id=NEW.tenant_id AND archived_at IS NULL)
  OR NOT EXISTS(SELECT 1 FROM public.attendance_rule WHERE id=NEW.rule_id AND tenant_id=NEW.tenant_id
   -- An inactive group keeps its employees, so its company's switch-over must reach it too.
   AND (status='active' OR NEW.policy->'version'='2'::jsonb)) THEN
  RAISE EXCEPTION 'Choose an active company and Schedule Group in this tenant' USING ERRCODE='23514';END IF;
 IF NEW.effective_from<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date THEN
  RAISE EXCEPTION 'Activate attendance policies on an explicit future date' USING ERRCODE='23514';END IF;
 SELECT * INTO previous FROM public.attendance_group_policy_revision
  WHERE tenant_id=NEW.tenant_id AND company_id=NEW.company_id AND rule_id=NEW.rule_id ORDER BY ordinal DESC LIMIT 1;
 IF NEW.ordinal<>coalesce(previous.ordinal,0)+1 OR previous.effective_from>=NEW.effective_from THEN
  RAISE EXCEPTION 'Attendance policy history changed; reload before scheduling a new version' USING ERRCODE='23514';END IF;
 IF jsonb_typeof(NEW.policy->'overtime'->'enabled') IS DISTINCT FROM 'boolean'
  OR jsonb_typeof(NEW.policy->'overtime'->'days') IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'Incomplete overtime policy' USING ERRCODE='23514';END IF;
 -- Version 2: the group's own fields only. Its calculation rules come from the Overtime Pattern matched on the day.
 IF NEW.policy->'version'='2'::jsonb THEN
  IF NEW.policy->'overtime' ?| ARRAY['beforeShift','afterShift','splitAtMidnight','offsetLateness','showLatenessExceptionAfterOffset','rounding'] THEN
   RAISE EXCEPTION 'Calculation rules belong to the Overtime Pattern' USING ERRCODE='23514';END IF;
  FOREACH kind IN ARRAY ARRAY['normal','off','rest','publicHoliday','replacementHoliday'] LOOP
   day:=NEW.policy->'overtime'->'days'->kind;
   IF jsonb_typeof(day) IS DISTINCT FROM 'object' OR day ? 'patternVersionId' THEN
    RAISE EXCEPTION 'Keep the five day-specific limits and no pattern choice' USING ERRCODE='23514';END IF;
  END LOOP;
  RETURN NEW;
 END IF;
 -- Whether the company is switched over is asked once for the whole statement (app.guard_attendance_policy_switch_rows()).
 IF previous.policy->'version'='2'::jsonb THEN
  RAISE EXCEPTION 'This company takes its overtime rules from Overtime Patterns' USING ERRCODE='23514';END IF;
 FOREACH kind IN ARRAY ARRAY['normal','off','rest','publicHoliday','replacementHoliday'] LOOP
  day:=NEW.policy->'overtime'->'days'->kind;
  IF jsonb_typeof(day) IS DISTINCT FROM 'object' OR NOT day ? 'patternVersionId' THEN
   RAISE EXCEPTION 'Retain all five day-specific policy bindings' USING ERRCODE='23514';END IF;
  ref:=day->>'patternVersionId';
  IF ref IS NULL THEN
   IF NEW.policy->'overtime'->'enabled'='true'::jsonb THEN
    RAISE EXCEPTION 'Enabled overtime needs all five central patterns' USING ERRCODE='23514';END IF;
   CONTINUE;
  END IF;
  SELECT v.* INTO version FROM public.overtime_pattern_version v
   JOIN public.overtime_pattern p ON p.id=v.pattern_id AND p.tenant_id=v.tenant_id
   WHERE v.id=ref::uuid AND v.tenant_id=NEW.tenant_id AND v.kind='formula' AND v.activated_at IS NOT NULL
    AND p.archived_at IS NULL AND EXISTS(SELECT 1 FROM public.overtime_pattern_version_company c
     WHERE c.version_id=v.id AND c.tenant_id=NEW.tenant_id AND c.company_id=NEW.company_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Choose a central pattern available for this company' USING ERRCODE='23514';END IF;
  SELECT s.state INTO state FROM public.overtime_pattern_version_state s
   WHERE s.version_id=version.id AND s.tenant_id=NEW.tenant_id AND s.effective_from<=NEW.effective_from
   ORDER BY s.effective_from DESC,s.sequence DESC LIMIT 1;
  IF state IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'Central pattern is inactive on the policy start date' USING ERRCODE='23514';END IF;
 END LOOP;
 RETURN NEW;
END $$;
--> statement-breakpoint
-- Which version a company's settings may have, asked once for all the rows a statement adds: a save covers every company of a
-- group, and each read of overtime_rules_switch works out every company the signed-in person administers.
CREATE FUNCTION app.guard_attendance_policy_switch_rows() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE early boolean;late boolean;
BEGIN
 SELECT bool_or(a.policy->'version'='2'::jsonb AND prior.policy->'version'='1'::jsonb AND(s.effective_from<=a.effective_from) IS NOT TRUE),
  bool_or(a.policy->'version'<>'2'::jsonb AND s.company_id IS NOT NULL) INTO early,late FROM added a
  LEFT JOIN public.overtime_rules_switch s ON s.tenant_id=a.tenant_id AND s.company_id=a.company_id
  LEFT JOIN public.attendance_group_policy_revision prior ON prior.tenant_id=a.tenant_id AND prior.company_id=a.company_id
   AND prior.rule_id=a.rule_id AND prior.ordinal=a.ordinal-1;
 IF early THEN RAISE EXCEPTION 'Switch this company over before its overtime rules come from Overtime Patterns' USING ERRCODE='23514';END IF;
 IF late THEN RAISE EXCEPTION 'This company takes its overtime rules from Overtime Patterns' USING ERRCODE='23514';END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.guard_attendance_policy_switch_rows() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER attendance_policy_switch_rows_guard AFTER INSERT ON public.attendance_group_policy_revision
 REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION app.guard_attendance_policy_switch_rows();
--> statement-breakpoint
-- Restates 0590. The version-1 conditions are unchanged; a version-2 part is bound by its pattern's assignment.
CREATE OR REPLACE FUNCTION app.guard_attendance_overtime_policy_part() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE header public.attendance_overtime_calculation;source public.attendance_overtime_source;
 policy public.attendance_group_policy_revision;version public.overtime_pattern_version;state text;
 item jsonb;from_text text;to_text text;start_minute integer;end_minute integer;previous_end integer:=-1;
 total_minutes integer:=0;keys_count integer;positioned jsonb;plan_quantity jsonb;expected_raw integer;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Policy parts are immutable' USING ERRCODE='23514';END IF;
 IF NOT app.principal_snapshot_current() THEN
  RAISE EXCEPTION 'Current Attendance principal required' USING ERRCODE='42501';END IF;
 SELECT * INTO header FROM public.attendance_overtime_calculation
  WHERE id=NEW.calculation_id AND tenant_id=NEW.tenant_id AND company_id=NEW.company_id;
 IF NOT FOUND OR header.binding_kind<>'attendanceGroupPolicy' OR NEW.sequence>=header.policy_part_count THEN
  RAISE EXCEPTION 'Policy part requires its exact declared parent calculation' USING ERRCODE='23514';END IF;
 SELECT * INTO source FROM public.attendance_overtime_source WHERE id=header.source_id;
 IF NOT FOUND OR NOT app.overtime_attendance_visible(source.tenant_id,source.employment_id,source.attendance_date) THEN
  RAISE EXCEPTION 'Policy part is outside Attendance subject authority' USING ERRCODE='42501';END IF;
 SELECT * INTO policy FROM public.attendance_group_policy_revision WHERE id=header.policy_revision_id;
 IF NEW.input_digest IS DISTINCT FROM header.input_digest OR NEW.calendar_date<source.attendance_date
  OR NEW.calendar_date>source.attendance_date+2
  OR(policy.policy->'version'='1'::jsonb AND policy.policy->'overtime'->'days'->NEW.day_class->>'patternVersionId' IS DISTINCT FROM NEW.version_id::text) THEN
  RAISE EXCEPTION 'Policy part binding/date/digest does not match its parent' USING ERRCODE='23514';END IF;
 IF policy.policy->'overtime'->>'splitAtMidnight'='false' AND NEW.calendar_date<>source.attendance_date THEN
  RAISE EXCEPTION 'Unsplit policy retains its parent attendance date' USING ERRCODE='23514';END IF;
 -- Version 2 names no pattern: the priced one must be assigned to this employer on the part's date. The deferred
 -- app.guard_attendance_policy_pattern_evidence() then binds every part to the pattern recorded for the day.
 IF policy.policy->'version'='2'::jsonb AND NOT EXISTS(SELECT 1 FROM public.overtime_pattern_assignment a
  WHERE a.version_id=NEW.version_id AND a.tenant_id=NEW.tenant_id AND a.superseded_at IS NULL
   AND a.valid_from<=NEW.calendar_date AND(a.valid_to IS NULL OR a.valid_to>NEW.calendar_date)) THEN
  RAISE EXCEPTION 'Policy part requires an Overtime Pattern assigned on its date' USING ERRCODE='23514';END IF;
 SELECT v.* INTO version FROM public.overtime_pattern_version v JOIN public.overtime_pattern p
  ON p.id=v.pattern_id AND p.tenant_id=v.tenant_id AND p.archived_at IS NULL
  WHERE v.id=NEW.version_id AND v.tenant_id=NEW.tenant_id AND v.kind='formula' AND v.activated_at IS NOT NULL;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.overtime_pattern_version_company
  WHERE version_id=version.id AND tenant_id=NEW.tenant_id AND company_id=NEW.company_id) THEN
  RAISE EXCEPTION 'Policy part requires an activated formula for its employer' USING ERRCODE='23514';END IF;
 SELECT s.state INTO state FROM public.overtime_pattern_version_state s WHERE s.version_id=version.id
  AND s.tenant_id=NEW.tenant_id AND s.effective_from<=NEW.calendar_date ORDER BY s.effective_from DESC,s.sequence DESC LIMIT 1;
 IF state IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'Policy formula is inactive on the part date' USING ERRCODE='23514';END IF;
 plan_quantity:=NEW.duration_evidence->'planQuantity';positioned:=NEW.source_intervals;expected_raw:=NEW.raw_minutes;
 IF plan_quantity IS NOT NULL THEN
  IF jsonb_typeof(plan_quantity) IS DISTINCT FROM 'object' OR plan_quantity->>'v' IS DISTINCT FROM '1'
   OR NEW.raw_minutes<>0 OR NEW.allocated_payable_minutes<>0 OR NEW.source_intervals<>'[]'::jsonb
   OR NEW.duration_evidence->>'intervalBasis' IS DISTINCT FROM 'approvedPlan'
   OR NEW.duration_evidence->'allocatedIntervals' IS DISTINCT FROM '[]'::jsonb
   OR coalesce(plan_quantity->>'rawMinutes','')!~'^[0-9]{1,4}$'
   OR jsonb_typeof(plan_quantity->'sourceIntervals') IS DISTINCT FROM 'array' THEN
   RAISE EXCEPTION 'Approved-plan quantity cannot occupy physical work columns' USING ERRCODE='23514';END IF;
  positioned:=plan_quantity->'sourceIntervals';expected_raw:=(plan_quantity->>'rawMinutes')::integer;
 END IF;
 IF jsonb_array_length(positioned) NOT BETWEEN 1 AND 4320
  OR jsonb_array_length(NEW.calendar_references) NOT BETWEEN 1 AND 32 THEN
  RAISE EXCEPTION 'Retain bounded positioned work and calendar provenance' USING ERRCODE='23514';END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(positioned) LOOP
  IF jsonb_typeof(item)<>'object' THEN RAISE EXCEPTION 'Invalid policy interval' USING ERRCODE='23514';END IF;
  SELECT count(*) INTO keys_count FROM jsonb_object_keys(item);
  from_text:=item->>'from';to_text:=item->>'to';
  IF keys_count<>2 OR jsonb_typeof(item->'from') IS DISTINCT FROM 'number' OR jsonb_typeof(item->'to') IS DISTINCT FROM 'number'
   OR from_text !~ '^[0-9]{1,4}$' OR to_text !~ '^[0-9]{1,4}$' THEN
   RAISE EXCEPTION 'Policy intervals require exact whole-minute boundaries' USING ERRCODE='23514';END IF;
  start_minute:=from_text::integer;end_minute:=to_text::integer;
  IF start_minute<previous_end OR start_minute>=end_minute OR end_minute>4320 THEN
   RAISE EXCEPTION 'Policy intervals must be ordered, disjoint and bounded' USING ERRCODE='23514';END IF;
  IF policy.policy->'overtime'->>'splitAtMidnight'='true'
   AND(start_minute<(NEW.calendar_date-source.attendance_date)*1440
    OR end_minute>(NEW.calendar_date-source.attendance_date+1)*1440) THEN
   RAISE EXCEPTION 'Split policy intervals must belong to their actual calendar date' USING ERRCODE='23514';END IF;
  -- Version 2: only the start date of a block that is not split may hold work past its own midnight.
  IF policy.policy->'version'='2'::jsonb
   AND(start_minute<(NEW.calendar_date-source.attendance_date)*1440
    OR(end_minute>(NEW.calendar_date-source.attendance_date+1)*1440
     AND(NEW.calendar_date<>source.attendance_date OR header.policy_part_count>1))) THEN
   RAISE EXCEPTION 'Split policy intervals must belong to their actual calendar date' USING ERRCODE='23514';END IF;
  previous_end:=end_minute;total_minutes:=total_minutes+end_minute-start_minute;
 END LOOP;
 IF total_minutes<>expected_raw THEN RAISE EXCEPTION 'Policy raw count must equal its positioned intervals' USING ERRCODE='23514';END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(NEW.calendar_references) LOOP
  IF jsonb_typeof(item)<>'string' OR length(btrim(item#>>'{}')) NOT BETWEEN 1 AND 500 THEN
   RAISE EXCEPTION 'Invalid policy calendar provenance' USING ERRCODE='23514';END IF;
 END LOOP;
 IF(SELECT count(DISTINCT value) FROM jsonb_array_elements(NEW.calendar_references))<>jsonb_array_length(NEW.calendar_references) THEN
  RAISE EXCEPTION 'Policy calendar references must be distinct' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
-- Restates 0590. Only the comparison of the retained context with its revision gains a version-2 form.
CREATE OR REPLACE FUNCTION app.capture_attendance_policy_attested_effect() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE contract public.attendance_policy_request_contract;w public.attendance_workflow_request;
 completion public.attendance_workflow_decision;anchor public.attendance;
BEGIN
 SELECT * INTO contract FROM public.attendance_policy_request_contract WHERE correction_id=OLD.id AND tenant_id=OLD.tenant_id;
 IF NOT FOUND OR contract.attested_work IS NULL THEN RETURN NEW;END IF;
 IF OLD.status<>'pending' OR NEW.status<>'pending' OR NEW.approved_ot_minutes IS NULL THEN RETURN NEW;END IF;
 IF NEW.approved_ot_minutes IS NOT DISTINCT FROM OLD.approved_ot_minutes AND NEW.ot_approval_method IS NOT DISTINCT FROM OLD.ot_approval_method THEN RETURN NEW;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(OLD.tenant_id::text||':'||OLD.employment_id::text,0));
 IF OLD.tenant_id IS DISTINCT FROM app.current_tenant_id() OR app.attendance_policy_principal_current() IS NOT TRUE
  OR app.can_see_employment(OLD.employment_id) IS NOT TRUE
  OR current_setting('app.attendance_workflow_effect',true) IS DISTINCT FROM OLD.id::text
  OR app.attendance_workflow_effect_scope(OLD.employment_id,OLD.attendance_date) IS NOT TRUE
  OR contract.kind<>'epoch' OR contract.policy_binding IS NULL
  OR contract.employment_id IS DISTINCT FROM OLD.employment_id OR contract.attendance_date IS DISTINCT FROM OLD.attendance_date
  OR NEW.ot_approval_method::text IS DISTINCT FROM contract.manual_approval_method OR NEW.approved_ot_minutes<0
  OR NEW.requested_ot_minutes IS DISTINCT FROM OLD.requested_ot_minutes OR OLD.requested_ot_minutes<=0
  OR NEW.admin_amendment IS NOT NULL OR NEW.proposed_check_in IS NOT NULL OR NEW.proposed_check_out IS NOT NULL
  OR NEW.clock_changes IS NOT NULL OR NEW.planned_start_time IS NOT NULL OR NEW.planned_end_time IS NOT NULL
  OR contract.attested_work->'work' IS DISTINCT FROM NEW.original_clock_snapshot->'unclockedWork'
  OR contract.attested_work->>'authority' IS DISTINCT FROM 'hrAttestedWorkSubmission'
  OR EXISTS(SELECT 1 FROM public.attendance_punch p WHERE p.tenant_id=OLD.tenant_id AND p.employment_id=OLD.employment_id
   AND p.attendance_date=OLD.attendance_date AND p.voided_at IS NULL) THEN
  RAISE EXCEPTION 'Exact active unclocked-work final workflow authority required' USING ERRCODE='42501';END IF;
 SELECT * INTO w FROM public.attendance_workflow_request WHERE correction_id=OLD.id AND tenant_id=OLD.tenant_id
  AND employment_id=OLD.employment_id AND routing_version>=2;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unclocked work requires a versioned final workflow' USING ERRCODE='23514';END IF;
 SELECT * INTO completion FROM public.attendance_workflow_decision d WHERE d.request_id=w.id AND d.tenant_id=w.tenant_id
  AND d.stage_index=jsonb_array_length(w.stages)-1 AND d.decision='approved' AND d.resulting_status='approved'
  AND d.actual_user_id=app.current_user_id()::text AND app.attendance_workflow_active_write(d.xmin);
 IF NOT FOUND THEN RAISE EXCEPTION 'The completing unclocked-work decision must remain active' USING ERRCODE='42501';END IF;
 SELECT * INTO anchor FROM public.attendance a WHERE a.tenant_id=OLD.tenant_id AND a.employment_id=OLD.employment_id
  AND a.attendance_date=OLD.attendance_date AND a.attested_work_correction_id=OLD.id AND app.attendance_workflow_active_write(a.xmin);
 IF NOT FOUND OR anchor.attested_work_context->>'state' IS DISTINCT FROM 'policy'
  OR anchor.attested_work_context->>'employmentId' IS DISTINCT FROM OLD.employment_id::text
  OR anchor.attested_work_context->>'date' IS DISTINCT FROM OLD.attendance_date::text
  OR anchor.attested_work_context->>'companyId' IS DISTINCT FROM contract.company_id::text
  OR anchor.attested_work_context#>>'{selected,id}' IS DISTINCT FROM contract.policy_binding->>'revisionId'
  OR NOT EXISTS(SELECT 1 FROM public.attendance_group_policy_revision r WHERE r.id=(contract.policy_binding->>'revisionId')::uuid
   AND r.tenant_id=OLD.tenant_id AND r.company_id=contract.company_id
   AND CASE WHEN r.policy->'version'='2'::jsonb THEN r.policy=app.attendance_group_policy_pattern_source(anchor.attested_work_context#>'{selected,policy}')
     AND anchor.attested_work_context#>'{selected,pattern,storedVersion}'='2'::jsonb
    ELSE r.policy=anchor.attested_work_context#>'{selected,policy}' AND NOT(anchor.attested_work_context->'selected') ? 'pattern' END
   AND r.activation_epoch>0)
  OR anchor.check_in_at IS NOT NULL OR anchor.check_out_at IS NOT NULL OR anchor.worked_minutes IS NOT NULL
  OR anchor.ot_minutes IS NOT NULL OR anchor.calc_trace IS NOT NULL OR anchor.ot_flat_minutes IS NOT NULL
  OR anchor.ot00_minutes IS NOT NULL OR anchor.ot10_minutes IS NOT NULL OR anchor.ot15_minutes IS NOT NULL
  OR anchor.ot20_minutes IS NOT NULL OR anchor.ot30_minutes IS NOT NULL OR anchor.late_minutes IS NOT NULL
  OR anchor.early_out_minutes IS NOT NULL OR anchor.under_minutes IS NOT NULL
  OR anchor.late_deduct_minutes IS NOT NULL OR anchor.early_out_deduct_minutes IS NOT NULL THEN
  RAISE EXCEPTION 'The active unclocked-work identity must not contain invented raw clock figures' USING ERRCODE='23514';END IF;
 INSERT INTO public.attendance_policy_attested_effect(attendance_id,correction_id,tenant_id,company_id,employment_id,attendance_date,
  workflow_request_id,actor_user_id,requested_minutes,approved_minutes,manual_method,attested_work,context_evidence,policy_binding)
 VALUES(anchor.id,OLD.id,OLD.tenant_id,contract.company_id,OLD.employment_id,OLD.attendance_date,w.id,app.current_user_id()::text,
  OLD.requested_ot_minutes,NEW.approved_ot_minutes,contract.manual_approval_method,contract.attested_work,anchor.attested_work_context,contract.policy_binding);
 RETURN NEW;
END $$;
--> statement-breakpoint
-- Version 2 only. Runs at commit, when the header, its evidence and every part exist.
CREATE FUNCTION app.guard_attendance_policy_pattern_evidence() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE header public.attendance_overtime_calculation;source public.attendance_overtime_source;stored jsonb;
 selected jsonb;pattern jsonb;saved_rules jsonb;
BEGIN
 SELECT * INTO header FROM public.attendance_overtime_calculation WHERE id=NEW.calculation_id AND tenant_id=NEW.tenant_id;
 IF NOT FOUND OR header.binding_kind<>'attendanceGroupPolicy' THEN RETURN NULL;END IF;
 SELECT r.policy INTO stored FROM public.attendance_group_policy_revision r WHERE r.id=header.policy_revision_id AND r.tenant_id=header.tenant_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'The recorded overtime setting is unavailable' USING ERRCODE='23514';END IF;
 IF stored->'version'='1'::jsonb THEN RETURN NULL;END IF;
 selected:=NEW.evidence->'attendanceGroupPolicy';pattern:=selected->'pattern';
 IF pattern->'storedVersion' IS DISTINCT FROM '2'::jsonb
  OR app.attendance_group_policy_pattern_source(selected->'policy') IS DISTINCT FROM stored THEN
  RAISE EXCEPTION 'Recorded overtime must retain its own setting and pattern' USING ERRCODE='23514';END IF;
 IF pattern->>'state' IS DISTINCT FROM 'known' THEN
  IF header.outcome='ready' OR header.duration_outcome='ready' OR header.transferable
   OR EXISTS(SELECT 1 FROM public.attendance_overtime_policy_part part WHERE part.calculation_id=header.id) THEN
   RAISE EXCEPTION 'Overtime needs the pattern whose rules it used' USING ERRCODE='23514';END IF;
  RETURN NULL;
 END IF;
 SELECT * INTO source FROM public.attendance_overtime_source WHERE id=header.source_id AND tenant_id=header.tenant_id;
 SELECT version.definition->'calculationRules' INTO saved_rules FROM public.overtime_pattern_version version
  WHERE version.id=(pattern->>'patternVersionId')::uuid AND version.tenant_id=header.tenant_id;
 IF saved_rules IS NULL OR pattern->'rules' IS DISTINCT FROM saved_rules
  OR pattern->>'sourceDate' IS DISTINCT FROM source.attendance_date::text THEN
  RAISE EXCEPTION 'The recorded rules are not the pattern''s saved Calculation Rules' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM public.attendance_overtime_policy_part part WHERE part.calculation_id=header.id
  AND(NOT EXISTS(SELECT 1 FROM jsonb_array_elements(pattern->'dates') d WHERE d->>'date'=part.calendar_date::text
    AND d->>'dayClass'=part.day_class AND d->>'patternVersionId'=part.version_id::text)
   OR(saved_rules->>'splitAtMidnight' IS DISTINCT FROM 'true' AND part.calendar_date<>source.attendance_date)
   OR(saved_rules->>'splitAtMidnight'='true' AND EXISTS(SELECT 1 FROM jsonb_array_elements(
     coalesce(part.duration_evidence#>'{planQuantity,sourceIntervals}',part.source_intervals)) span
     WHERE(span->>'to')::integer>(part.calendar_date-source.attendance_date+1)*1440)))) THEN
  RAISE EXCEPTION 'Each dated part must use the pattern recorded for its date' USING ERRCODE='23514';END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.guard_attendance_policy_pattern_evidence() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER attendance_policy_pattern_evidence_complete AFTER INSERT ON public.attendance_overtime_calculation_evidence
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.guard_attendance_policy_pattern_evidence();
--> statement-breakpoint
INSERT INTO public.bulk_job_kind(kind,scope_kind,exclusive,input_shape,input_max_bytes,finalize_owner)
VALUES('overtime_rules_comparison',NULL,'creator','{"companyId":"string","effectiveFrom":"string","comparisonId":"string"}'::jsonb,1024,false);
