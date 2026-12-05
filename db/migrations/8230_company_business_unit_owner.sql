-- Board bdaae643: a company's Business Unit is owned by the Organization page (docs/adr/2026-12-04-business-unit-owned-by-organization-page.md).
-- Applies as the restricted ai_hr_owner. No new table: a Business Unit change is a company_organisation_run of the new
-- kind 'business_unit' (one company per run, runs grouped by batch_id), published into company_organisation_mapping,
-- so every existing reader (app.company_org_mapping_at, app.company_business_unit_facts, Review Plans, Reward Desk,
-- personnel facts, access, the assignment guard) keeps working unchanged. New columns sit on the existing RLS-forced,
-- owner-only tables and are reached only through the definers below. The 2126 Group structure writers lose their
-- application EXECUTE grant (the page is removed); their published runs stay as the Business Unit history.
--
-- Writers of company_organisation_run reviewed before widening its CHECK constraints: only the 2126 definers
-- (app.prepare_company_organisation_run, restated by 5010; decide/process/begin/finish) and the definers below write it.
-- The old writers insert kinds mapping/restructure/retag and states prepared/approved/staging/published/stale/rejected,
-- all still allowed. The new shape check binds only kind 'business_unit', of which no row exists before this migration.
-- No backfill; closing the old open proposals is the separate data step app.company_organisation_close_open_runs, run
-- through scripts/company-organisation-close-open-runs.ts (dry run first), never by deploy.
ALTER TABLE public.company_organisation_run
 ADD COLUMN batch_id uuid,
 ADD COLUMN company_id uuid,
 ADD COLUMN request_reason text,
 ADD COLUMN closed_reason text,
 ADD COLUMN closed_at timestamp with time zone,
 ADD COLUMN retag_job_id uuid;
--> statement-breakpoint
ALTER TABLE public.company_organisation_mapping ADD COLUMN before_business_unit_id uuid;
--> statement-breakpoint
ALTER TABLE public.company_organisation_run DROP CONSTRAINT company_organisation_run_kind_check;
--> statement-breakpoint
ALTER TABLE public.company_organisation_run ADD CONSTRAINT company_organisation_run_kind_check CHECK(kind IN('mapping','restructure','retag','business_unit'));
--> statement-breakpoint
ALTER TABLE public.company_organisation_run DROP CONSTRAINT company_organisation_run_state_check;
--> statement-breakpoint
ALTER TABLE public.company_organisation_run ADD CONSTRAINT company_organisation_run_state_check CHECK(state IN('prepared','approved','staging','published','stale','rejected','closed'));
--> statement-breakpoint
ALTER TABLE public.company_organisation_run ADD CONSTRAINT company_organisation_run_business_unit_shape CHECK(kind<>'business_unit' OR (batch_id IS NOT NULL AND company_id IS NOT NULL AND company_ids=ARRAY[company_id] AND length(btrim(request_reason)) BETWEEN 5 AND 2000));
--> statement-breakpoint
ALTER TABLE public.company_organisation_run ADD CONSTRAINT company_organisation_run_closed_shape CHECK((state='closed')=(closed_reason IS NOT NULL) AND (closed_reason IS NULL OR closed_reason IN('withdrawn','page-removed')));
--> statement-breakpoint
ALTER TABLE public.company_organisation_run ADD CONSTRAINT company_organisation_run_company_fk FOREIGN KEY(company_id,tenant_id) REFERENCES public.company(id,tenant_id);
--> statement-breakpoint
ALTER TABLE public.company_organisation_mapping ADD CONSTRAINT company_organisation_mapping_before_unit_fk FOREIGN KEY(before_business_unit_id,tenant_id) REFERENCES public.business_unit(id,tenant_id);
--> statement-breakpoint
-- Only one Business Unit change per company waits for its check at a time.
CREATE UNIQUE INDEX company_organisation_run_one_waiting_unit ON public.company_organisation_run(tenant_id,company_id) WHERE kind='business_unit' AND state='prepared';
--> statement-breakpoint
CREATE INDEX company_organisation_run_batch ON public.company_organisation_run(tenant_id,batch_id) WHERE batch_id IS NOT NULL;
--> statement-breakpoint
-- The background re-tag of a confirmed change (core/company-business-unit-retag-job.ts, default lane). One job runs at
-- a time per tenant; a later confirmation is admitted and waits its turn.
INSERT INTO public.bulk_job_kind(kind,scope_kind,exclusive,input_shape,input_max_bytes,finalize_owner)
VALUES('company_business_unit_retag',NULL,'tenant_queue','{"batchId":"string"}'::jsonb,1024,false);
--> statement-breakpoint
-- The Business Unit a company's published mapping gives it on a day (raw mapping, NULL when none). Internal.
CREATE FUNCTION app.company_bu_at(p_company uuid,p_day date) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT m.business_unit_id FROM company_organisation_mapping m JOIN company_organisation_run r ON r.id=m.run_id AND r.tenant_id=m.tenant_id
 WHERE m.tenant_id=app.current_tenant_id() AND m.company_id=p_company AND r.state='published' AND r.effective_on<=p_day
 ORDER BY r.effective_on DESC,r.published_at DESC,r.id DESC LIMIT 1;
$$;
--> statement-breakpoint
-- HR authority of a doer over companies: app.company_org_hr without the account-admission bridge, so a confirmation
-- can re-check the doer's current roles and scope without refreshing the doer's sign-in account. Internal.
CREATE FUNCTION app.company_bu_doer_authorised(p_actor uuid,p_companies uuid[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT p_actor IS NOT NULL AND cardinality(p_companies)>0 AND EXISTS(SELECT 1 FROM app_user u WHERE u.id=p_actor AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id))
 AND NOT EXISTS(SELECT 1 FROM unnest(p_companies) co WHERE NOT EXISTS(SELECT 1 FROM company c WHERE c.id=co AND c.tenant_id=app.current_tenant_id()) OR NOT EXISTS(
  SELECT 1 FROM role_assignment r WHERE r.tenant_id=app.current_tenant_id() AND r.app_user_id=p_actor AND r.role IN('hr_admin','super_admin') AND (r.company_id IS NULL OR r.company_id=co OR app.is_company_descendant(co,r.company_id)) AND EXISTS(SELECT 1 FROM app.access_capability_effective(app.current_tenant_id()) cap WHERE cap.id='workforce.maintain' AND (NOT cap.supported OR app.access_allowed_for_tenant(app.current_tenant_id(),p_actor,cap.id,co)))));
$$;
--> statement-breakpoint
-- A different login AND a different person (another login of the same person is the same doer). Internal.
CREATE FUNCTION app.company_bu_independent(p_actor uuid,p_doer uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT p_actor IS NOT NULL AND p_doer IS NOT NULL AND p_actor<>p_doer AND EXISTS(SELECT 1 FROM app_user a JOIN app_user d ON d.tenant_id=a.tenant_id WHERE a.id=p_actor AND d.id=p_doer AND a.tenant_id=app.current_tenant_id() AND a.archived_at IS NULL AND NOT app.login_blocked(a.id) AND (a.person_id IS NULL OR d.person_id IS NULL OR a.person_id<>d.person_id));
$$;
--> statement-breakpoint
-- The signed-in user holds the whole-group Group Rewards role (not a per-unit member, not viewing as). Internal.
CREATE FUNCTION app.company_bu_group_rewards() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT 'gr' IN(SELECT app.reward_current_group_roles());
$$;
--> statement-breakpoint
-- Display-only "may I check this?" for list rows and the banner: roles and scope, no account refresh, no lock.
-- The decision itself re-checks through app.decide_company_business_unit. Internal.
CREATE FUNCTION app.company_bu_may_check(p_doer uuid,p_company uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.company_bu_independent(app.current_user_id(),p_doer) AND (app.company_bu_doer_authorised(app.current_user_id(),ARRAY[p_company]) OR app.company_bu_group_rewards());
$$;
--> statement-breakpoint
CREATE FUNCTION app.company_bu_user_name(p_user uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(p.full_name,'—') FROM app_user u LEFT JOIN person p ON p.id=u.person_id AND p.tenant_id=u.tenant_id WHERE u.id=p_user AND u.tenant_id=app.current_tenant_id();
$$;
--> statement-breakpoint
-- Active companies that must carry a Business Unit before Business Units are switched on: not archived, a legal
-- entity (not a grouping node) and not a test entity. Internal.
CREATE FUNCTION app.company_bu_footprint() RETURNS TABLE(company_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT c.id FROM company c LEFT JOIN company_registration_classification x ON x.tenant_id=c.tenant_id AND x.company_id=c.id
 WHERE c.tenant_id=app.current_tenant_id() AND c.archived_at IS NULL AND coalesce(x.entity_kind,'legal_entity')='legal_entity' AND NOT coalesce(x.is_test_entity,false);
$$;
--> statement-breakpoint
-- Employments a change re-tags: not voided, not ended before the day, whose home company or a current assignment from
-- the day on is the company. One row per employment with the first day to re-tag (the later of the day and hire). Internal.
CREATE FUNCTION app.company_bu_population(p_company uuid,p_day date) RETURNS TABLE(employment_id uuid,effective_on date) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT e.id,greatest(p_day,e.hired_on) FROM employment e WHERE e.tenant_id=app.current_tenant_id() AND e.voided_at IS NULL
  AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR least(e.resignation_date,e.last_working_date,e.terminated_on)>greatest(p_day,e.hired_on))
  AND (e.company_id=p_company OR EXISTS(SELECT 1 FROM assignment a WHERE a.tenant_id=e.tenant_id AND a.employment_id=e.id AND a.superseded_at IS NULL AND a.company_id=p_company AND (a.valid_to IS NULL OR a.valid_to>p_day)));
$$;
--> statement-breakpoint
-- Checkers to notify for a batch: group-wide or covering HR Admins and the whole-group Group Rewards users, never the
-- doer or another login of the doer's person. Bounded. Internal.
CREATE FUNCTION app.company_bu_checker_recipients(p_doer uuid,p_companies uuid[]) RETURNS TABLE(user_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT u.id FROM app_user u WHERE u.tenant_id=app.current_tenant_id() AND app.company_bu_independent(u.id,p_doer) AND (
  EXISTS(SELECT 1 FROM role_assignment r WHERE r.tenant_id=u.tenant_id AND r.app_user_id=u.id AND r.role IN('hr_admin','super_admin') AND NOT EXISTS(
   SELECT 1 FROM unnest(p_companies) co WHERE NOT EXISTS(SELECT 1 FROM role_assignment s WHERE s.tenant_id=u.tenant_id AND s.app_user_id=u.id AND s.role IN('hr_admin','super_admin') AND (s.company_id IS NULL OR s.company_id=co OR app.is_company_descendant(co,s.company_id)))))
  OR EXISTS(SELECT 1 FROM reward_group_role_grant g WHERE g.tenant_id=u.tenant_id AND g.user_id=u.id AND g.role='gr' AND g.active AND (g.valid_from IS NULL OR g.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date) AND (g.valid_to IS NULL OR g.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date) AND app.reward_group_person_eligible(g.user_id)))
 ORDER BY u.id LIMIT 200;
$$;
--> statement-breakpoint
-- The notification guard (0603, 0681, 6300) admits a user-addressed notice only through its typed owners. A Business
-- Unit check notice is admitted only from app.request_company_business_unit's own transaction: its link names a batch
-- the signed-in doer created in this transaction (created_at is the transaction's now()), for the notice's company, and
-- its recipient is a different login and person. Internal.
CREATE FUNCTION app.company_bu_notice_valid(p public.notification) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT (p).kind='business_unit_check' AND (p).tenant_id=app.current_tenant_id() AND (p).recipient_employment_id IS NULL AND (p).letter_job_id IS NULL AND (p).source_event_id IS NULL
  AND (p).read_at IS NULL AND (p).severity='info' AND (p).title='Business Unit change waiting for your check'
  AND (p).link_path ~ '^/admin/organization/business-unit-changes/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  AND EXISTS(SELECT 1 FROM company_organisation_run r WHERE r.tenant_id=(p).tenant_id AND r.kind='business_unit' AND r.state='prepared'
   AND r.batch_id=substring((p).link_path FROM 43)::uuid AND r.company_id=(p).company_id AND r.requested_by=app.current_user_id() AND r.created_at=now()
   AND app.company_bu_independent((p).recipient_user_id,r.requested_by));
$$;
--> statement-breakpoint
-- The audience CHECK (6300) admits a user-addressed notice without a letter job only for its typed kinds. Widened by one
-- kind, business_unit_check; every other branch is unchanged, so no existing row or writer is affected. Added NOT VALID
-- and validated separately so the scan of existing rows does not hold the table's exclusive lock.
ALTER TABLE public.notification DROP CONSTRAINT notification_audience_xor;
ALTER TABLE public.notification ADD CONSTRAINT notification_audience_xor CHECK(
 (recipient_employment_id IS NOT NULL AND recipient_user_id IS NULL AND letter_job_id IS NULL AND company_id IS NULL) OR
 (recipient_employment_id IS NULL AND recipient_user_id IS NOT NULL AND letter_job_id IS NOT NULL AND company_id IS NOT NULL) OR
 (recipient_employment_id IS NULL AND recipient_user_id IS NOT NULL AND letter_job_id IS NULL AND company_id IS NOT NULL AND kind IN('rewards.access-suspended','resignation_journey','business_unit_check'))) NOT VALID;
--> statement-breakpoint
ALTER TABLE public.notification VALIDATE CONSTRAINT notification_audience_xor;
--> statement-breakpoint
-- Preserve the installed notification guard byte-for-byte except the one typed Business Unit check branch (the 6300
-- pattern).
DO $migration$
DECLARE definition text;needle text:=' IF NEW.recipient_user_id IS NULL THEN RETURN NEW;END IF;';
BEGIN
 SELECT pg_get_functiondef('app.guard_letter_notification()'::regprocedure) INTO definition;
 IF position(needle IN definition)=0 THEN RAISE EXCEPTION 'Canonical notification guard shape changed; review the Business Unit check notice';END IF;
 definition:=replace(definition,needle,needle||E'\n IF NEW.kind=''business_unit_check'' AND NEW.letter_job_id IS NULL THEN\n  IF app.company_bu_notice_valid(NEW) IS NOT TRUE THEN RAISE EXCEPTION ''Business Unit check notice identity is invalid'' USING ERRCODE=''42501'';END IF;RETURN NEW;\n END IF;');
 EXECUTE definition;
END $migration$;
--> statement-breakpoint
-- Preview of requested lines, one set-based statement. A line names its company by id or by company code, and its
-- Business Unit by id or by code (Import from Excel). Each line returns its resolved identities, the company's
-- Business Unit on the effective date, the employees it re-tags and its status. A company outside the caller's
-- administration resolves as unknown (never disclosed). Executable by the application.
CREATE FUNCTION app.company_business_unit_preview(p_lines jsonb) RETURNS TABLE(line integer,company_id uuid,company_name text,company_code text,business_unit_id uuid,business_unit_name text,effective_on date,before_business_unit_id uuid,before_business_unit_name text,employees integer,status text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT app.principal_snapshot_current() OR app.current_user_id() IS NULL THEN RAISE EXCEPTION 'Business Unit changes are unavailable' USING ERRCODE='42501';END IF;
 IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Choose between 1 and 500 companies' USING ERRCODE='22023';END IF;
 RETURN QUERY
 WITH raw AS MATERIALIZED(
  SELECT o::integer AS line,x->>'companyId' AS company_ref,nullif(btrim(x->>'companyCode'),'') AS company_code_ref,x->>'businessUnitId' AS unit_ref,nullif(btrim(x->>'businessUnitCode'),'') AS unit_code_ref,
   CASE WHEN x->>'effectiveOn' ~ '^\d{4}-\d{2}-\d{2}$' THEN x->>'effectiveOn' END AS day_text
  FROM jsonb_array_elements(p_lines) WITH ORDINALITY AS l(x,o)
 ),resolved AS MATERIALIZED(
  SELECT r.line,
   (SELECT c.id FROM company c WHERE c.tenant_id=app.current_tenant_id() AND app.is_admin_for(c.id) AND (
     (r.company_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND c.id=r.company_ref::uuid) OR (r.company_code_ref IS NOT NULL AND lower(c.company_label)=lower(r.company_code_ref) AND c.archived_at IS NULL)) ORDER BY c.id LIMIT 1) AS company_id,
   (SELECT count(*) FROM company c WHERE c.tenant_id=app.current_tenant_id() AND r.company_code_ref IS NOT NULL AND lower(c.company_label)=lower(r.company_code_ref) AND c.archived_at IS NULL AND app.is_admin_for(c.id)) AS code_matches,
   r.unit_ref,r.unit_code_ref,
   -- Nested CASE: make_date never sees an impossible month or day (a bad date is a row status, not an error).
   CASE WHEN r.day_text IS NOT NULL AND substr(r.day_text,1,4)::integer BETWEEN 1900 AND 2200 AND substr(r.day_text,6,2)::integer BETWEEN 1 AND 12 THEN
    CASE WHEN substr(r.day_text,9,2)::integer BETWEEN 1 AND extract(day FROM make_date(substr(r.day_text,1,4)::integer,substr(r.day_text,6,2)::integer,1)+interval '1 month - 1 day')::integer
     THEN make_date(substr(r.day_text,1,4)::integer,substr(r.day_text,6,2)::integer,substr(r.day_text,9,2)::integer) END END AS day
  FROM raw r
 ),units AS MATERIALIZED(
  SELECT s.*,
   (SELECT b.id FROM business_unit b WHERE b.tenant_id=app.current_tenant_id() AND b.archived_at IS NULL AND (
     (s.unit_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND b.id=s.unit_ref::uuid) OR (s.unit_code_ref IS NOT NULL AND lower(b.code)=lower(s.unit_code_ref)))
    ORDER BY (s.company_id IS NOT NULL AND app.company_org_bu_usable(b.id,s.company_id)) DESC,b.id LIMIT 1) AS unit_id
  FROM resolved s
 ),dup AS MATERIALIZED(
  SELECT u.*,count(*) OVER(PARTITION BY u.company_id) AS same_company FROM units u
 )
 SELECT d.line,d.company_id,c.legal_name,c.company_label,d.unit_id,b.name,d.day,
  CASE WHEN d.company_id IS NOT NULL AND d.day IS NOT NULL THEN app.company_bu_at(d.company_id,d.day) END,
  CASE WHEN d.company_id IS NOT NULL AND d.day IS NOT NULL THEN (SELECT bb.name FROM business_unit bb WHERE bb.tenant_id=app.current_tenant_id() AND bb.id=app.company_bu_at(d.company_id,d.day)) END,
  CASE WHEN d.company_id IS NOT NULL AND d.day IS NOT NULL THEN (SELECT count(*)::integer FROM app.company_bu_population(d.company_id,d.day)) END,
  CASE
   WHEN d.code_matches>1 THEN 'ambiguous-company'
   WHEN d.company_id IS NULL THEN 'unknown-company'
   WHEN d.day IS NULL THEN 'invalid-date'
   WHEN d.same_company>1 THEN 'duplicate-company'
   WHEN d.unit_id IS NULL THEN 'unknown-business-unit'
   WHEN NOT app.company_org_bu_usable(d.unit_id,d.company_id) THEN 'not-available'
   WHEN EXISTS(SELECT 1 FROM company_organisation_run w WHERE w.tenant_id=app.current_tenant_id() AND w.kind='business_unit' AND w.state='prepared' AND w.company_id=d.company_id) THEN 'waiting'
   WHEN app.company_bu_at(d.company_id,d.day) IS NOT DISTINCT FROM d.unit_id THEN 'unchanged'
   ELSE 'change' END
 FROM dup d LEFT JOIN company c ON c.id=d.company_id AND c.tenant_id=app.current_tenant_id() LEFT JOIN business_unit b ON b.id=d.unit_id AND b.tenant_id=app.current_tenant_id()
 ORDER BY d.line;
END $$;
--> statement-breakpoint
-- The doer sends a batch of 1-500 company lines for checking. One transaction: authority, every line's checks
-- (set-based), the runs, their audit events and one notice per checker. Returns the batch id.
CREATE FUNCTION app.request_company_business_unit(p_input jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_t uuid:=app.current_tenant_id();v_actor uuid:=app.current_user_id();v_batch uuid:=gen_random_uuid();v_reason text:=btrim(coalesce(p_input->>'reason',''));
 v_companies uuid[];v_bad text;v_managed boolean;v_lines integer;v_first text;
BEGIN
 PERFORM app.access_workforce_write_lock();
 PERFORM app.lock_system_label_criteria(v_t,'business_unit');
 PERFORM pg_advisory_xact_lock(hashtextextended('company-organisation:'||v_t::text,0));
 IF v_actor IS NULL OR NOT app.principal_snapshot_current() THEN RAISE EXCEPTION 'Business Unit changes are unavailable' USING ERRCODE='42501';END IF;
 IF length(v_reason) NOT BETWEEN 5 AND 2000 THEN RAISE EXCEPTION 'Give a reason of at least 5 characters' USING ERRCODE='22023';END IF;
 IF jsonb_typeof(p_input->'lines') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Choose between 1 and 500 companies' USING ERRCODE='22023';END IF;
 v_lines:=jsonb_array_length(p_input->'lines');
 IF v_lines NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Choose between 1 and 500 companies' USING ERRCODE='22023';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_input->'lines') x WHERE NOT(x->>'companyId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') OR NOT(coalesce(x->>'businessUnitId','') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')) THEN RAISE EXCEPTION 'Choose a company and a Business Unit on every line' USING ERRCODE='22023';END IF;
 SELECT array_agg(DISTINCT (x->>'companyId')::uuid ORDER BY (x->>'companyId')::uuid) INTO v_companies FROM jsonb_array_elements(p_input->'lines') x;
 IF cardinality(v_companies)<>v_lines THEN RAISE EXCEPTION 'Choose each company once' USING ERRCODE='22023';END IF;
 IF NOT app.company_org_hr(v_actor,v_companies) THEN RAISE EXCEPTION 'HR administration of every company is required' USING ERRCODE='42501';END IF;
 SELECT string_agg(p.status||':'||coalesce(p.company_name,''),', ' ORDER BY p.line) INTO v_bad FROM app.company_business_unit_preview(p_input->'lines') p WHERE p.status<>'change';
 IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Some lines cannot be sent: %',left(v_bad,500) USING ERRCODE='22023';END IF;
 v_managed:=app.company_organisation_managed();
 IF NOT v_managed THEN
  IF EXISTS(SELECT 1 FROM app.company_bu_footprint() f WHERE NOT(f.company_id=ANY(v_companies))) THEN RAISE EXCEPTION 'Business Units are not switched on yet: the first change must cover every active company' USING ERRCODE='22023';END IF;
  IF (SELECT count(DISTINCT x->>'effectiveOn') FROM jsonb_array_elements(p_input->'lines') x)<>1 THEN RAISE EXCEPTION 'Business Units are not switched on yet: the first change uses one effective date' USING ERRCODE='22023';END IF;
 END IF;
 WITH lines AS(
  SELECT gen_random_uuid() AS id,(x->>'companyId')::uuid AS company_id,(x->>'businessUnitId')::uuid AS unit_id,(x->>'effectiveOn')::date AS day FROM jsonb_array_elements(p_input->'lines') x
 ),shaped AS(
  SELECT l.*,app.company_bu_at(l.company_id,l.day) AS before_unit FROM lines l
 )
 INSERT INTO company_organisation_run(id,tenant_id,kind,effective_on,state,company_ids,authority_company_ids,mapping,source_epoch,digest,requested_by,batch_id,company_id,request_reason)
 SELECT s.id,v_t,'business_unit',s.day,'prepared',ARRAY[s.company_id],ARRAY[s.company_id],
  jsonb_build_object(s.company_id::text,jsonb_build_object('companyId',s.company_id,'businessUnitId',s.unit_id,'beforeBusinessUnitId',s.before_unit,'mappingVersionId',s.id)),0,
  encode(sha256(convert_to(jsonb_build_array(v_t,v_batch,s.company_id,s.unit_id,s.before_unit,s.day,v_actor,v_reason)::text,'UTF8')),'hex'),v_actor,v_batch,s.company_id,v_reason
 FROM shaped s;
 PERFORM app.company_org_append_event(v_t,'organisation-tag-run',r.id,'business-unit-change.requested','user',v_actor,jsonb_build_object('batchId',v_batch,'companyId',r.company_id,'beforeBusinessUnitId',r.mapping->r.company_id::text->'beforeBusinessUnitId','afterBusinessUnitId',r.mapping->r.company_id::text->'businessUnitId','effectiveOn',r.effective_on,'reason',v_reason,'requestedBy',v_actor,'source',coalesce(p_input->>'source','single')))
 FROM company_organisation_run r WHERE r.tenant_id=v_t AND r.batch_id=v_batch ORDER BY r.id;
 SELECT c.legal_name INTO v_first FROM company c WHERE c.id=v_companies[1] AND c.tenant_id=v_t;
 INSERT INTO notification(tenant_id,recipient_user_id,company_id,kind,title,body,link_path,severity)
 SELECT v_t,rcp.user_id,v_companies[1],'business_unit_check','Business Unit change waiting for your check',
  CASE WHEN v_lines=1 THEN app.company_bu_user_name(v_actor)||' asks you to check a Business Unit change for '||coalesce(v_first,'a company')||'.'
   ELSE app.company_bu_user_name(v_actor)||' asks you to check Business Unit changes for '||v_lines||' companies.' END,
  '/admin/organization/business-unit-changes/'||v_batch::text,'info'::notification_severity
 FROM app.company_bu_checker_recipients(v_actor,v_companies) rcp;
 RETURN v_batch;
END $$;
--> statement-breakpoint
-- A second HR Admin or a whole-group Group Rewards user confirms or sends back a batch. Confirmation re-checks each
-- line under FOR UPDATE: the company's Business Unit on the date is still the one the doer saw, the Business Unit is
-- still usable and the doer is still authorised; a line that fails goes out of date (before Business Units are
-- switched on, the whole batch does). A confirmed line publishes one mapping row (parent and business group copied
-- from the mapping on that date, so ancestry and access never change) and one organisation-tag-run.published event,
-- the signal the Review Plans outbox and Organisation & route consume. Returns what happened.
CREATE FUNCTION app.decide_company_business_unit(p_batch uuid,p_approve boolean,p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_t uuid:=app.current_tenant_id();v_actor uuid:=app.current_user_id();v_doer uuid;v_companies uuid[];v_reason text:=nullif(btrim(coalesce(p_reason,'')),'');
 v_managed boolean;v_hr boolean;r record;v_mapping jsonb;v_stale text;v_any_stale boolean:=false;v_published uuid[]:='{}';v_stale_ids uuid[]:='{}';v_rejected uuid[]:='{}';
BEGIN
 PERFORM app.access_workforce_write_lock();
 PERFORM app.lock_system_label_criteria(v_t,'business_unit');
 PERFORM pg_advisory_xact_lock(hashtextextended('company-organisation:'||v_t::text,0));
 IF p_batch IS NULL OR p_approve IS NULL OR v_actor IS NULL OR NOT app.principal_snapshot_current() THEN RAISE EXCEPTION 'Business Unit change is unavailable' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM company_organisation_run WHERE tenant_id=v_t AND batch_id=p_batch AND kind='business_unit' ORDER BY id FOR UPDATE;
 SELECT min(requested_by::text)::uuid,array_agg(company_id ORDER BY company_id) INTO v_doer,v_companies FROM company_organisation_run WHERE tenant_id=v_t AND batch_id=p_batch AND kind='business_unit' AND state='prepared';
 IF v_doer IS NULL THEN RAISE EXCEPTION 'This Business Unit change is no longer waiting for a check' USING ERRCODE='55000';END IF;
 IF NOT app.company_bu_independent(v_actor,v_doer) OR NOT app.organisation_actor_account_available(v_actor) THEN RAISE EXCEPTION 'A different person must check this Business Unit change' USING ERRCODE='42501';END IF;
 v_hr:=app.company_org_hr(v_actor,v_companies);
 IF NOT v_hr AND NOT app.company_bu_group_rewards() THEN RAISE EXCEPTION 'An HR Admin or a Group Rewards user must check this Business Unit change' USING ERRCODE='42501';END IF;
 IF NOT p_approve THEN
  IF v_reason IS NULL OR length(v_reason) NOT BETWEEN 5 AND 2000 THEN RAISE EXCEPTION 'Give a reason of at least 5 characters to send it back' USING ERRCODE='22023';END IF;
  FOR r IN SELECT * FROM company_organisation_run WHERE tenant_id=v_t AND batch_id=p_batch AND kind='business_unit' AND state='prepared' ORDER BY id LOOP
   UPDATE company_organisation_run SET state='rejected',checked_by=v_actor,checked_at=now(),reason=v_reason WHERE id=r.id;
   PERFORM app.company_org_append_event(v_t,'organisation-tag-run',r.id,'business-unit-change.sent-back','user',v_actor,jsonb_build_object('batchId',p_batch,'companyId',r.company_id,'beforeBusinessUnitId',r.mapping->r.company_id::text->'beforeBusinessUnitId','afterBusinessUnitId',r.mapping->r.company_id::text->'businessUnitId','effectiveOn',r.effective_on,'reason',v_reason,'requestedBy',r.requested_by,'checkedBy',v_actor));
   v_rejected:=v_rejected||r.id;
  END LOOP;
  RETURN jsonb_build_object('published','[]'::jsonb,'stale','[]'::jsonb,'rejected',to_jsonb(v_rejected),'hrChecker',v_hr);
 END IF;
 IF v_reason IS NOT NULL AND length(v_reason)>2000 THEN RAISE EXCEPTION 'Keep the note under 2000 characters' USING ERRCODE='22023';END IF;
 v_managed:=app.company_organisation_managed();
 -- Re-check every line before anything is published.
 FOR r IN SELECT * FROM company_organisation_run WHERE tenant_id=v_t AND batch_id=p_batch AND kind='business_unit' AND state='prepared' ORDER BY id LOOP
  v_stale:=CASE
   WHEN NOT app.company_bu_doer_authorised(r.requested_by,ARRAY[r.company_id]) THEN 'The person who made the change is no longer authorised'
   WHEN NOT app.company_org_bu_usable((r.mapping->r.company_id::text->>'businessUnitId')::uuid,r.company_id) THEN 'Business Unit archived'
   WHEN app.company_bu_at(r.company_id,r.effective_on) IS DISTINCT FROM nullif(r.mapping->r.company_id::text->>'beforeBusinessUnitId','')::uuid THEN 'Business Unit changed since request'
   WHEN NOT v_managed AND EXISTS(SELECT 1 FROM app.company_bu_footprint() f WHERE NOT(f.company_id=ANY(v_companies))) THEN 'A company was added since the request; include every active company'
  END;
  IF v_stale IS NOT NULL THEN v_any_stale:=true;END IF;
 END LOOP;
 FOR r IN SELECT * FROM company_organisation_run WHERE tenant_id=v_t AND batch_id=p_batch AND kind='business_unit' AND state='prepared' ORDER BY id LOOP
  v_stale:=CASE
   WHEN NOT app.company_bu_doer_authorised(r.requested_by,ARRAY[r.company_id]) THEN 'The person who made the change is no longer authorised'
   WHEN NOT app.company_org_bu_usable((r.mapping->r.company_id::text->>'businessUnitId')::uuid,r.company_id) THEN 'Business Unit archived'
   WHEN app.company_bu_at(r.company_id,r.effective_on) IS DISTINCT FROM nullif(r.mapping->r.company_id::text->>'beforeBusinessUnitId','')::uuid THEN 'Business Unit changed since request'
   WHEN NOT v_managed AND EXISTS(SELECT 1 FROM app.company_bu_footprint() f WHERE NOT(f.company_id=ANY(v_companies))) THEN 'A company was added since the request; include every active company'
   WHEN NOT v_managed AND v_any_stale THEN 'Another company in this first change went out of date'
  END;
  IF v_stale IS NOT NULL THEN
   UPDATE company_organisation_run SET state='stale',failure=v_stale,checked_at=now() WHERE id=r.id;
   PERFORM app.company_org_append_event(v_t,'organisation-tag-run',r.id,'business-unit-change.out-of-date','user',v_actor,jsonb_build_object('batchId',p_batch,'companyId',r.company_id,'beforeBusinessUnitId',r.mapping->r.company_id::text->'beforeBusinessUnitId','afterBusinessUnitId',r.mapping->r.company_id::text->'businessUnitId','effectiveOn',r.effective_on,'reason',v_stale,'requestedBy',r.requested_by,'checkedBy',v_actor));
   v_stale_ids:=v_stale_ids||r.id;
   CONTINUE;
  END IF;
  -- Parent and business group come from the mapping on the effective date, so ancestry and access stay as they were.
  v_mapping:=app.company_org_mapping_at(r.effective_on);
  v_mapping:=jsonb_set(v_mapping,ARRAY[r.company_id::text],coalesce(v_mapping->r.company_id::text,jsonb_build_object('companyId',r.company_id))||jsonb_build_object('businessUnitId',r.mapping->r.company_id::text->'businessUnitId','mappingVersionId',r.id));
  UPDATE company_organisation_run SET state='published',checked_by=v_actor,checked_at=now(),published_at=now(),reason=v_reason,
   mapping=jsonb_build_object(r.company_id::text,(r.mapping->r.company_id::text)||jsonb_build_object('parentCompanyId',v_mapping->r.company_id::text->'parentCompanyId')) WHERE id=r.id;
  INSERT INTO company_organisation_mapping(run_id,tenant_id,company_id,business_unit_id,parent_company_id,business_group_id,before_business_unit_id)
  VALUES(r.id,v_t,r.company_id,(r.mapping->r.company_id::text->>'businessUnitId')::uuid,nullif(v_mapping->r.company_id::text->>'parentCompanyId','')::uuid,
   nullif(app.company_org_resolve(r.company_id,v_mapping,true)->>'businessGroupId','')::uuid,nullif(r.mapping->r.company_id::text->>'beforeBusinessUnitId','')::uuid);
  PERFORM app.company_org_append_event(v_t,'organisation-tag-run',r.id,'organisation-tag-run.published','user',v_actor,jsonb_build_object('digest',r.digest,'effectiveOn',r.effective_on,'checkedBy',v_actor,'counts',jsonb_build_object('companies',1),
   'kind','business_unit','batchId',p_batch,'companyId',r.company_id,'beforeBusinessUnitId',r.mapping->r.company_id::text->'beforeBusinessUnitId','afterBusinessUnitId',r.mapping->r.company_id::text->'businessUnitId','reason',r.request_reason));
  PERFORM app.company_org_append_event(v_t,'organisation-tag-run',r.id,'business-unit-change.confirmed','user',v_actor,jsonb_build_object('batchId',p_batch,'companyId',r.company_id,'beforeBusinessUnitId',r.mapping->r.company_id::text->'beforeBusinessUnitId','afterBusinessUnitId',r.mapping->r.company_id::text->'businessUnitId','effectiveOn',r.effective_on,'reason',r.request_reason,'note',v_reason,'requestedBy',r.requested_by,'checkedBy',v_actor,'checkedAs',CASE WHEN v_hr THEN 'hr_admin' ELSE 'group_rewards' END));
  v_published:=v_published||r.id;
 END LOOP;
 RETURN jsonb_build_object('published',to_jsonb(v_published),'stale',to_jsonb(v_stale_ids),'rejected','[]'::jsonb,'hrChecker',v_hr);
END $$;
--> statement-breakpoint
-- The doer withdraws a waiting batch, or one company of it.
CREATE FUNCTION app.withdraw_company_business_unit(p_batch uuid,p_company uuid DEFAULT NULL) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_t uuid:=app.current_tenant_id();v_actor uuid:=app.current_user_id();r record;n integer:=0;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('company-organisation:'||v_t::text,0));
 IF p_batch IS NULL OR v_actor IS NULL OR NOT app.principal_snapshot_current() THEN RAISE EXCEPTION 'Business Unit change is unavailable' USING ERRCODE='42501';END IF;
 FOR r IN SELECT * FROM company_organisation_run WHERE tenant_id=v_t AND batch_id=p_batch AND kind='business_unit' AND state='prepared' AND requested_by=v_actor AND (p_company IS NULL OR company_id=p_company) ORDER BY id FOR UPDATE LOOP
  UPDATE company_organisation_run SET state='closed',closed_reason='withdrawn',closed_at=now() WHERE id=r.id;
  PERFORM app.company_org_append_event(v_t,'organisation-tag-run',r.id,'business-unit-change.withdrawn','user',v_actor,jsonb_build_object('batchId',p_batch,'companyId',r.company_id,'beforeBusinessUnitId',r.mapping->r.company_id::text->'beforeBusinessUnitId','afterBusinessUnitId',r.mapping->r.company_id::text->'businessUnitId','effectiveOn',r.effective_on,'reason',r.request_reason,'requestedBy',v_actor));
  n:=n+1;
 END LOOP;
 IF n=0 THEN RAISE EXCEPTION 'Only the person who made a waiting change can withdraw it' USING ERRCODE='42501';END IF;
 RETURN n;
END $$;
--> statement-breakpoint
-- The re-tag job's population: every employment of the batch's confirmed companies with its first day to re-tag.
-- The caller (the job's creator) must hold HR administration of each company. Executable by the application.
CREATE FUNCTION app.company_business_unit_retag_plan(p_batch uuid) RETURNS TABLE(run_id uuid,company_id uuid,employment_id uuid,effective_on date) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT app.principal_snapshot_current() OR EXISTS(SELECT 1 FROM company_organisation_run r WHERE r.tenant_id=app.current_tenant_id() AND r.batch_id=p_batch AND r.kind='business_unit' AND r.state='published' AND NOT app.access_workforce_company(r.company_id,'workforce.maintain')) THEN RAISE EXCEPTION 'Business Unit re-tag is unavailable' USING ERRCODE='42501';END IF;
 RETURN QUERY SELECT r.id,r.company_id,p.employment_id,p.effective_on FROM company_organisation_run r CROSS JOIN LATERAL app.company_bu_population(r.company_id,r.effective_on) p
  WHERE r.tenant_id=app.current_tenant_id() AND r.batch_id=p_batch AND r.kind='business_unit' AND r.state='published' ORDER BY r.company_id,p.employment_id;
END $$;
--> statement-breakpoint
-- Records the re-tag job on the batch's confirmed lines: those never tagged ('owed') and those whose earlier job failed or
-- was stopped. One set-based check refuses while a job of the batch is still queued or running, so a second Start never
-- queues a duplicate (the refusal rolls back the caller's enqueue). The job must be the caller's own re-tag job and the
-- caller must hold HR administration of every company. Executable by the application.
CREATE FUNCTION app.company_business_unit_retag_started(p_batch uuid,p_job uuid) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE n integer;v_companies uuid[];
BEGIN
 PERFORM 1 FROM company_organisation_run WHERE tenant_id=app.current_tenant_id() AND batch_id=p_batch AND kind='business_unit' AND state='published' ORDER BY id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM company_organisation_run r JOIN bulk_job j ON j.id=r.retag_job_id AND j.tenant_id=r.tenant_id
  WHERE r.tenant_id=app.current_tenant_id() AND r.batch_id=p_batch AND r.kind='business_unit' AND r.state='published' AND j.id<>p_job AND j.state NOT IN('completed','failed','cancelled'))
  THEN RAISE EXCEPTION 'Business Unit tagging is already running' USING ERRCODE='55000';END IF;
 SELECT array_agg(r.company_id ORDER BY r.company_id) INTO v_companies FROM company_organisation_run r LEFT JOIN bulk_job j ON j.id=r.retag_job_id AND j.tenant_id=r.tenant_id
 WHERE r.tenant_id=app.current_tenant_id() AND r.batch_id=p_batch AND r.kind='business_unit' AND r.state='published' AND (r.retag_job_id IS NULL OR j.state IN('failed','cancelled'));
 IF v_companies IS NULL THEN RETURN 0;END IF;
 IF NOT app.principal_snapshot_current() OR NOT EXISTS(SELECT 1 FROM bulk_job j WHERE j.id=p_job AND j.tenant_id=app.current_tenant_id() AND j.kind='company_business_unit_retag' AND j.created_by=app.current_user_id() AND j.input->>'batchId'=p_batch::text)
  OR NOT app.company_bu_doer_authorised(app.current_user_id(),v_companies) THEN RAISE EXCEPTION 'Business Unit re-tag is unavailable' USING ERRCODE='42501';END IF;
 UPDATE company_organisation_run r SET retag_job_id=p_job WHERE r.tenant_id=app.current_tenant_id() AND r.batch_id=p_batch AND r.kind='business_unit' AND r.state='published' AND r.company_id=ANY(v_companies);
 GET DIAGNOSTICS n=ROW_COUNT;RETURN n;
END $$;
--> statement-breakpoint
-- A checker who is not an HR Admin (a Group Rewards user) confirmed: queue the re-tag in the SAME transaction under the
-- doer's authority (the doer passed HR administration with workforce.maintain at request time and is re-checked here),
-- so employees are tagged with no HR click. Only the lines this transaction itself confirmed (checked_by = caller,
-- checked_at = now()) and never tagged qualify. The job's creator and captured context are the doer's real current
-- grants (app.principal), set only for the kernel admission (app.bulk_job_enqueue and its admission trigger) and restored
-- before returning; the worker's fence re-validates them against the doer's live grants on every chunk. Returns the job
-- id, or NULL when the doer no longer qualifies (the lines stay 'owed' for an HR Admin's Start tagging). Executable by the
-- application.
CREATE FUNCTION app.company_business_unit_retag_admit(p_batch uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_t uuid:=app.current_tenant_id();v_actor uuid:=app.current_user_id();v_doer uuid;v_doers integer;v_companies uuid[];v_grants jsonb;v_roles text;
 s_user text;s_roles text;s_grants text;s_agent text;v_admitted jsonb;v_job uuid;
BEGIN
 IF p_batch IS NULL OR v_t IS NULL OR v_actor IS NULL OR NOT app.principal_snapshot_current() THEN RAISE EXCEPTION 'Business Unit re-tag is unavailable' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM company_organisation_run WHERE tenant_id=v_t AND batch_id=p_batch AND kind='business_unit' AND state='published' ORDER BY id FOR UPDATE;
 SELECT min(r.requested_by::text)::uuid,count(DISTINCT r.requested_by),array_agg(r.company_id ORDER BY r.company_id) INTO v_doer,v_doers,v_companies
 FROM company_organisation_run r WHERE r.tenant_id=v_t AND r.batch_id=p_batch AND r.kind='business_unit' AND r.state='published' AND r.retag_job_id IS NULL AND r.checked_by=v_actor AND r.checked_at=now();
 IF v_companies IS NULL OR v_doers<>1 OR v_doer=v_actor THEN RETURN NULL;END IF;
 IF NOT app.company_bu_doer_authorised(v_doer,v_companies) THEN RETURN NULL;END IF;
 SELECT p.grants INTO v_grants FROM app.principal(v_doer) p WHERE p.tenant_id=v_t;
 SELECT string_agg(DISTINCT g->>'role',',' ORDER BY g->>'role') INTO v_roles FROM jsonb_array_elements(coalesce(v_grants,'[]'::jsonb)) g;
 s_user:=coalesce(current_setting('app.user_id',true),'');s_roles:=coalesce(current_setting('app.roles',true),'');
 s_grants:=coalesce(current_setting('app.grants',true),'');s_agent:=coalesce(current_setting('app.agent_principal_id',true),'');
 BEGIN
  PERFORM set_config('app.user_id',v_doer::text,true),set_config('app.roles',coalesce(v_roles,''),true),set_config('app.grants',coalesce(v_grants,'[]'::jsonb)::text,true),set_config('app.agent_principal_id','',true);
  v_admitted:=app.bulk_job_enqueue('company_business_unit_retag',p_batch,v_companies,'',NULL,jsonb_build_object('batchId',p_batch));
  v_job:=nullif(v_admitted->>'id','')::uuid;
 EXCEPTION WHEN insufficient_privilege THEN v_job:=NULL;
 END;
 PERFORM set_config('app.user_id',s_user,true),set_config('app.roles',s_roles,true),set_config('app.grants',s_grants,true),set_config('app.agent_principal_id',s_agent,true);
 IF v_job IS NULL THEN RETURN NULL;END IF;
 UPDATE company_organisation_run SET retag_job_id=v_job WHERE tenant_id=v_t AND batch_id=p_batch AND kind='business_unit' AND state='published' AND retag_job_id IS NULL AND company_id=ANY(v_companies);
 RETURN v_job;
END $$;
--> statement-breakpoint
-- The re-tag job's prepare step, once per job: re-checks the creator's HR administration with workforce.maintain over
-- every company of the job, set-based. When it is gone, the job releases its lines (they show 'owed' again, with Start
-- tagging for an HR Admin) and returns false; the job then finishes with nothing to do. Only the job's own creator, while
-- the job is preparing. Executable by the application.
CREATE FUNCTION app.company_business_unit_retag_authorised(p_batch uuid,p_job uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_t uuid:=app.current_tenant_id();v_actor uuid:=app.current_user_id();v_companies uuid[];
BEGIN
 IF p_batch IS NULL OR p_job IS NULL OR v_actor IS NULL OR NOT EXISTS(SELECT 1 FROM bulk_job j WHERE j.id=p_job AND j.tenant_id=v_t AND j.kind='company_business_unit_retag'
  AND j.created_by=v_actor AND j.input->>'batchId'=p_batch::text AND j.state IN('preparing','running')) THEN RAISE EXCEPTION 'Business Unit re-tag is unavailable' USING ERRCODE='42501';END IF;
 SELECT array_agg(company_id ORDER BY company_id) INTO v_companies FROM company_organisation_run WHERE tenant_id=v_t AND batch_id=p_batch AND kind='business_unit' AND state='published' AND retag_job_id=p_job;
 -- A further run of an already tagged batch (another job, not recorded on its lines) re-checks the whole batch.
 IF v_companies IS NULL THEN SELECT array_agg(company_id ORDER BY company_id) INTO v_companies FROM company_organisation_run WHERE tenant_id=v_t AND batch_id=p_batch AND kind='business_unit' AND state='published';END IF;
 IF v_companies IS NULL THEN RETURN false;END IF;
 IF app.principal_snapshot_current() AND app.company_bu_doer_authorised(v_actor,v_companies)
  AND NOT EXISTS(SELECT 1 FROM unnest(v_companies) c WHERE NOT app.access_workforce_company(c,'workforce.maintain')) THEN RETURN true;END IF;
 UPDATE company_organisation_run SET retag_job_id=NULL WHERE tenant_id=v_t AND batch_id=p_batch AND kind='business_unit' AND state='published' AND retag_job_id=p_job;
 RETURN false;
END $$;
--> statement-breakpoint
-- The Organization list's Business Unit facts for the listed companies, one statement: today's Business Unit (through
-- the one owner app.company_business_unit_facts), the next dated change, the waiting change and whether the viewer may
-- check or withdraw it, the re-tag progress, and a Display group suggestion for an unmapped company. Only companies
-- the viewer administers. Executable by the application.
CREATE FUNCTION app.company_business_unit_list(p_companies uuid[]) RETURNS TABLE(company_id uuid,business_unit_id uuid,business_unit_name text,next_business_unit_name text,next_effective_on date,
 waiting_batch_id uuid,waiting_business_unit_name text,waiting_effective_on date,waiting_requested_by text,waiting_can_check boolean,waiting_can_withdraw boolean,
 retag_state text,retag_done integer,retag_total integer,retag_batch_id uuid,suggested_business_unit_id uuid,suggested_business_unit_name text,managed boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT app.principal_snapshot_current() THEN RAISE EXCEPTION 'Business Units are unavailable' USING ERRCODE='42501';END IF;
 IF cardinality(p_companies)>5000 THEN RAISE EXCEPTION 'Too many companies' USING ERRCODE='22023';END IF;
 RETURN QUERY
 WITH listed AS MATERIALIZED(
  SELECT c.id,c.display_group_field,c.display_group_option_id FROM company c WHERE c.tenant_id=app.current_tenant_id() AND c.id=ANY(p_companies) AND app.is_admin_for(c.id)
 ),facts AS MATERIALIZED(
  SELECT f.* FROM app.company_business_unit_facts(timezone('Asia/Kuala_Lumpur',now())::date) f WHERE f.company_id IN(SELECT id FROM listed)
 ),waiting AS MATERIALIZED(
  SELECT r.company_id,r.batch_id,r.effective_on,r.requested_by,(r.mapping->r.company_id::text->>'businessUnitId')::uuid AS unit FROM company_organisation_run r
  WHERE r.tenant_id=app.current_tenant_id() AND r.kind='business_unit' AND r.state='prepared' AND r.company_id IN(SELECT id FROM listed)
 ),latest AS MATERIALIZED(
  SELECT DISTINCT ON(r.company_id) r.company_id,r.batch_id,r.retag_job_id FROM company_organisation_run r
  WHERE r.tenant_id=app.current_tenant_id() AND r.kind='business_unit' AND r.state='published' AND r.company_id IN(SELECT id FROM listed)
  ORDER BY r.company_id,r.published_at DESC,r.id DESC
 )
 SELECT l.id,f.business_unit_id,bu.name,nb.name,f.next_effective_on,
  w.batch_id,wb.name,w.effective_on,CASE WHEN w.batch_id IS NOT NULL THEN app.company_bu_user_name(w.requested_by) END,
  CASE WHEN w.batch_id IS NOT NULL THEN app.company_bu_may_check(w.requested_by,l.id) ELSE false END,coalesce(w.requested_by=app.current_user_id(),false),
  CASE WHEN la.company_id IS NULL THEN NULL WHEN la.retag_job_id IS NULL THEN 'owed' WHEN j.state IN('completed') THEN 'done' WHEN j.state IN('failed','cancelled') THEN 'failed' WHEN j.id IS NULL THEN 'done' ELSE 'running' END,
  j.steps_done,j.steps_total,la.batch_id,
  CASE WHEN f.business_unit_id IS NULL AND l.display_group_field='business_unit' AND app.company_org_bu_usable(l.display_group_option_id,l.id) THEN l.display_group_option_id END,
  CASE WHEN f.business_unit_id IS NULL AND l.display_group_field='business_unit' AND app.company_org_bu_usable(l.display_group_option_id,l.id) THEN sg.name END,
  coalesce(f.status,'legacy')<>'legacy'
 FROM listed l LEFT JOIN facts f ON f.company_id=l.id
 LEFT JOIN business_unit bu ON bu.id=f.business_unit_id AND bu.tenant_id=app.current_tenant_id()
 LEFT JOIN business_unit nb ON nb.id=f.next_business_unit_id AND nb.tenant_id=app.current_tenant_id()
 LEFT JOIN waiting w ON w.company_id=l.id LEFT JOIN business_unit wb ON wb.id=w.unit AND wb.tenant_id=app.current_tenant_id()
 LEFT JOIN latest la ON la.company_id=l.id LEFT JOIN bulk_job j ON j.id=la.retag_job_id AND j.tenant_id=app.current_tenant_id()
 LEFT JOIN business_unit sg ON sg.id=l.display_group_option_id AND sg.tenant_id=app.current_tenant_id();
END $$;
--> statement-breakpoint
-- Business Units each listed company may take (System Labels › Business Units available to it). One statement.
CREATE FUNCTION app.company_business_unit_choices(p_companies uuid[]) RETURNS TABLE(company_id uuid,business_unit_id uuid,code text,name text) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT app.principal_snapshot_current() THEN RAISE EXCEPTION 'Business Units are unavailable' USING ERRCODE='42501';END IF;
 IF cardinality(p_companies)>500 THEN RAISE EXCEPTION 'Choose at most 500 companies' USING ERRCODE='22023';END IF;
 RETURN QUERY SELECT c.id,b.id,b.code,b.name FROM company c JOIN business_unit b ON b.tenant_id=c.tenant_id AND b.archived_at IS NULL AND (b.is_global OR EXISTS(SELECT 1 FROM label_company_assignment a WHERE a.tenant_id=b.tenant_id AND a.label_kind='business_unit' AND a.label_id=b.id AND a.company_id=c.id))
  WHERE c.tenant_id=app.current_tenant_id() AND c.id=ANY(p_companies) AND app.is_admin_for(c.id) ORDER BY c.id,b.name,b.code,b.id;
END $$;
--> statement-breakpoint
-- Waiting batches the viewer may check (banner and bell link), newest first, bounded.
CREATE FUNCTION app.company_business_unit_waiting_for_me() RETURNS TABLE(batch_id uuid,requested_by text,requested_at timestamptz,companies integer,company_name text,before_name text,after_name text,effective_on date)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT app.principal_snapshot_current() THEN RETURN;END IF;
 RETURN QUERY
 WITH waiting AS MATERIALIZED(
  SELECT r.* FROM company_organisation_run r WHERE r.tenant_id=app.current_tenant_id() AND r.kind='business_unit' AND r.state='prepared' AND r.requested_by<>app.current_user_id() ORDER BY r.created_at DESC,r.id LIMIT 500
 ),mine AS MATERIALIZED(
  SELECT w.* FROM waiting w WHERE app.company_bu_may_check(w.requested_by,w.company_id)
 )
 SELECT m.batch_id,app.company_bu_user_name(min(m.requested_by::text)::uuid),min(m.created_at),count(*)::integer,min(c.legal_name),min(bb.name),min(ab.name),min(m.effective_on)
 FROM mine m JOIN company c ON c.id=m.company_id AND c.tenant_id=m.tenant_id
 LEFT JOIN business_unit bb ON bb.id=nullif(m.mapping->m.company_id::text->>'beforeBusinessUnitId','')::uuid AND bb.tenant_id=m.tenant_id
 LEFT JOIN business_unit ab ON ab.id=(m.mapping->m.company_id::text->>'businessUnitId')::uuid AND ab.tenant_id=m.tenant_id
 GROUP BY m.batch_id ORDER BY min(m.created_at) DESC LIMIT 20;
END $$;
--> statement-breakpoint
-- One batch for its check page (bell link). Admitted in SQL: the doer, anyone who may check it, or an administrator
-- of every company in it. Lines carry the employees each re-tags.
CREATE FUNCTION app.company_business_unit_batch(p_batch uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_doer uuid;result jsonb;
BEGIN
 SELECT min(requested_by::text)::uuid INTO v_doer FROM company_organisation_run WHERE tenant_id=app.current_tenant_id() AND batch_id=p_batch AND kind='business_unit';
 IF v_doer IS NULL OR NOT app.principal_snapshot_current() OR NOT(v_doer=app.current_user_id()
  OR NOT EXISTS(SELECT 1 FROM company_organisation_run r WHERE r.tenant_id=app.current_tenant_id() AND r.batch_id=p_batch AND NOT app.is_admin_for(r.company_id))
  OR NOT EXISTS(SELECT 1 FROM company_organisation_run r WHERE r.tenant_id=app.current_tenant_id() AND r.batch_id=p_batch AND NOT app.company_bu_may_check(v_doer,r.company_id))) THEN
  RAISE EXCEPTION 'Business Unit change is unavailable' USING ERRCODE='42501';END IF;
 SELECT jsonb_build_object('batchId',p_batch,'requestedBy',app.company_bu_user_name(v_doer),'requestedAt',min(r.created_at),'reason',min(r.request_reason),
  'checkedBy',app.company_bu_user_name(min(r.checked_by::text)::uuid),'note',min(r.reason),
  'canDecide',bool_or(r.state='prepared') AND bool_and(r.state<>'prepared' OR app.company_bu_may_check(v_doer,r.company_id)),
  'canWithdraw',bool_or(r.state='prepared') AND v_doer=app.current_user_id(),
  'lines',jsonb_agg(jsonb_build_object('runId',r.id,'companyId',r.company_id,'company',c.legal_name,'code',c.company_label,'before',bb.name,'after',ab.name,'effectiveOn',r.effective_on,'state',r.state,'failure',r.failure,
   'employees',(SELECT count(*) FROM app.company_bu_population(r.company_id,r.effective_on))) ORDER BY c.legal_name,r.id)) INTO result
 FROM company_organisation_run r JOIN company c ON c.id=r.company_id AND c.tenant_id=r.tenant_id
 LEFT JOIN business_unit bb ON bb.id=nullif(r.mapping->r.company_id::text->>'beforeBusinessUnitId','')::uuid AND bb.tenant_id=r.tenant_id
 LEFT JOIN business_unit ab ON ab.id=(r.mapping->r.company_id::text->>'businessUnitId')::uuid AND ab.tenant_id=r.tenant_id
 WHERE r.tenant_id=app.current_tenant_id() AND r.batch_id=p_batch AND r.kind='business_unit';
 RETURN result;
END $$;
--> statement-breakpoint
-- A company's Business Unit history for its View page: every published mapping of it (the old Group structure runs and
-- the Organization page changes), plus its waiting change. Newest first, bounded.
CREATE FUNCTION app.company_business_unit_history(p_company uuid) RETURNS TABLE(run_id uuid,effective_on date,business_unit_name text,state text,requested_by text,checked_by text,checked_as text,requested_at timestamptz,checked_at timestamptz,reason text,upcoming boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT app.principal_snapshot_current() OR NOT app.is_admin_for(p_company)
  OR NOT EXISTS(SELECT 1 FROM company c WHERE c.id=p_company AND c.tenant_id=app.current_tenant_id()) THEN RAISE EXCEPTION 'Company is unavailable' USING ERRCODE='42501';END IF;
 RETURN QUERY
 SELECT r.id,r.effective_on,b.name,r.state,app.company_bu_user_name(r.requested_by),CASE WHEN r.checked_by IS NOT NULL THEN app.company_bu_user_name(r.checked_by) END,
  (SELECT e.payload->>'checkedAs' FROM domain_event e WHERE e.tenant_id=r.tenant_id AND e.aggregate_type='organisation-tag-run' AND e.aggregate_id=r.id AND e.event_type='business-unit-change.confirmed' ORDER BY e.sequence DESC LIMIT 1),
  r.created_at,r.checked_at,r.request_reason,r.effective_on>timezone('Asia/Kuala_Lumpur',now())::date
 FROM company_organisation_run r
 LEFT JOIN company_organisation_mapping m ON m.run_id=r.id AND m.tenant_id=r.tenant_id AND m.company_id=p_company
 LEFT JOIN business_unit b ON b.tenant_id=r.tenant_id AND b.id=coalesce(m.business_unit_id,CASE WHEN r.kind='business_unit' THEN (r.mapping->p_company::text->>'businessUnitId')::uuid END)
 WHERE r.tenant_id=app.current_tenant_id() AND ((r.state='published' AND m.company_id IS NOT NULL) OR (r.kind='business_unit' AND r.company_id=p_company AND r.state='prepared'))
 ORDER BY r.effective_on DESC,r.published_at DESC NULLS FIRST,r.id DESC LIMIT 100;
END $$;
--> statement-breakpoint
-- Data step (board bdaae643 "Clean-up on release"): close every open proposal of the removed Group structure page in
-- one tenant. Owner only; never run by deploy. p_apply=false is the dry run (counts only). Published runs (the history)
-- and Organization page changes are untouched. Staged rows stay invisible: nothing reaches an employee.
CREATE FUNCTION app.company_organisation_close_open_runs(p_tenant uuid,p_apply boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r record;counts jsonb;n integer:=0;
BEGIN
 IF NOT app.acting_as_owner() THEN RAISE EXCEPTION 'Physical maintenance owner required' USING ERRCODE='42501';END IF;
 PERFORM set_config('app.tenant_id',p_tenant::text,true);
 PERFORM pg_advisory_xact_lock(hashtextextended('company-organisation:'||p_tenant::text,0));
 SELECT coalesce(jsonb_object_agg(x.state,x.cnt),'{}') INTO counts FROM(SELECT state,count(*) cnt FROM company_organisation_run WHERE tenant_id=p_tenant AND kind<>'business_unit' AND state IN('prepared','approved','staging','stale') GROUP BY state)x;
 IF NOT p_apply THEN RETURN jsonb_build_object('tenantId',p_tenant,'apply',false,'open',counts,'closed',0);END IF;
 FOR r IN SELECT * FROM company_organisation_run WHERE tenant_id=p_tenant AND kind<>'business_unit' AND state IN('prepared','approved','staging','stale') ORDER BY id FOR UPDATE LOOP
  UPDATE company_organisation_run SET state='closed',closed_reason='page-removed',closed_at=now() WHERE id=r.id;
  DELETE FROM company_organisation_publish_lease WHERE tenant_id=p_tenant AND run_id=r.id;
  PERFORM app.company_org_append_event(p_tenant,'organisation-tag-run',r.id,'organisation-tag-run.closed','system',NULL,jsonb_build_object('previousState',r.state,'kind',r.kind,'effectiveOn',r.effective_on,'reason','page-removed','digest',r.digest));
  n:=n+1;
 END LOOP;
 RETURN jsonb_build_object('tenantId',p_tenant,'apply',true,'open',counts,'closed',n);
END $$;
--> statement-breakpoint
-- Grants: the new commands and readers to the application; internal helpers and the data step stay owner-only.
-- The removed Group structure page's writers and option reader lose their application grant; the run view and report
-- stay owner-only history.
DO $$ DECLARE f record;BEGIN FOR f IN SELECT p.oid::regprocedure signature,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='app' AND p.proname IN(
 'company_bu_at','company_bu_doer_authorised','company_bu_independent','company_bu_group_rewards','company_bu_may_check','company_bu_user_name','company_bu_footprint','company_bu_population','company_bu_checker_recipients','company_bu_notice_valid',
 'company_business_unit_preview','request_company_business_unit','decide_company_business_unit','withdraw_company_business_unit','company_business_unit_retag_plan','company_business_unit_retag_started',
 'company_business_unit_retag_admit','company_business_unit_retag_authorised','company_business_unit_list','company_business_unit_choices','company_business_unit_waiting_for_me','company_business_unit_batch','company_business_unit_history','company_organisation_close_open_runs') LOOP
 EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,ai_hr_app',f.signature);
 IF f.proname IN('company_business_unit_preview','request_company_business_unit','decide_company_business_unit','withdraw_company_business_unit','company_business_unit_retag_plan','company_business_unit_retag_started',
  'company_business_unit_retag_admit','company_business_unit_retag_authorised','company_business_unit_list','company_business_unit_choices','company_business_unit_waiting_for_me','company_business_unit_batch','company_business_unit_history') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO ai_hr_app',f.signature);END IF;
 END LOOP;END $$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.prepare_company_organisation_run(jsonb),app.decide_company_organisation_run(uuid,text,boolean,text),app.process_company_organisation_run(uuid,integer),
 app.begin_company_organisation_publication(uuid),app.company_organisation_projection_rows(uuid),app.finish_company_organisation_publication(uuid),app.company_organisation_options(),
 app.company_organisation_run_view(uuid),app.company_organisation_run_report(uuid,integer,integer) FROM ai_hr_app;
