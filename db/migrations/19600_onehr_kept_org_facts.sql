-- A released Year-End result shows the group, unit, department, grade and title the person had at release.
--
--   app.onehr_ye_kept_org       the one reader of the facts kept at release, a whole Year-End cycle at a time. It runs as
--                               its caller, so the row rules of the pins and the facts decide what a login reads.
--   app.onehr_cycle_kept_org    the same facts by platform review. Used inside the functions below only.
--   app.onehr_kept_snapshot     lays kept facts over a rating record.
--   app.onehr_rating_records    12140's reader, now with the kept facts. A record with kept facts, or an archived one,
--                               belongs to the unit written on it, not to the person's unit today.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE FUNCTION app.onehr_ye_kept_org(wanted_cycle integer)
RETURNS TABLE(subject_id integer,pinned boolean,facts boolean,held_since text,business_group text,company text,hod_id integer,group_id integer,
 department text,job_grade text,job_title text,manager_id integer,source text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH first_pin AS (
  -- The first pin of the cycle holds: a later part released after a move does not replace it.
  SELECT DISTINCT ON (p.subject_id) p.subject_id,p.pinned_at,p.business_group,p.company,p.hod_id,p.group_id
  FROM public.onehr_ye_result_pin p WHERE p.tenant_id=app.current_tenant_id() AND p.cycle_id=wanted_cycle
  ORDER BY p.subject_id,p.pinned_at,p.kind
 ), kept AS (
  SELECT f.* FROM public.onehr_ye_release_facts f WHERE f.tenant_id=app.current_tenant_id() AND f.cycle_id=wanted_cycle
 )
 SELECT coalesce(p.subject_id,k.subject_id),p.subject_id IS NOT NULL,k.subject_id IS NOT NULL,coalesce(p.pinned_at,k.kept_at),
  p.business_group,p.company,p.hod_id,p.group_id,k.department,k.job_grade,k.job_title,k.manager_id,k.source
 FROM first_pin p FULL JOIN kept k ON k.subject_id=p.subject_id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_kept_org(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_kept_org(integer) TO ai_hr_app;
--> statement-breakpoint
-- The cycle is matched by year and half, the person by employee code. Anything but exactly one match keeps nothing.
CREATE FUNCTION app.onehr_cycle_kept_org(wanted_cycle uuid)
RETURNS TABLE(review_id uuid,held_since text,facts jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH matched AS MATERIALIZED (
  SELECT min(y.id) AS id FROM public.review_cycle c
  JOIN public.performance_onehr_cycle oc ON oc.cycle_id=c.id AND oc.tenant_id=c.tenant_id
  JOIN public.onehr_ye_cycle y ON y.tenant_id=c.tenant_id AND y.year=extract(year FROM c.period_end)::integer
   AND y.half=CASE oc.policy->>'kind' WHEN 'mid_year' THEN 1 WHEN 'year_end' THEN 2 END
  WHERE c.id=wanted_cycle AND c.tenant_id=app.current_tenant_id() HAVING count(*)=1
 ), kept AS MATERIALIZED (
  SELECT k.* FROM matched m CROSS JOIN LATERAL app.onehr_ye_kept_org(m.id) k
 ), people AS MATERIALIZED (
  SELECT p.employee_id,min(p.id) AS id FROM public.onehr_ye_person p
  WHERE p.tenant_id=app.current_tenant_id() AND p.employee_id IS NOT NULL AND EXISTS(SELECT 1 FROM kept)
  GROUP BY p.employee_id HAVING count(*)=1
 ), codes AS MATERIALIZED (
  SELECT e.employee_code FROM public.employment e
  WHERE e.tenant_id=app.current_tenant_id() AND e.employee_code IS NOT NULL AND EXISTS(SELECT 1 FROM kept)
  GROUP BY e.employee_code HAVING count(DISTINCT e.person_id)=1
 )
 SELECT o.review_id,k.held_since,
  CASE WHEN k.pinned THEN jsonb_build_object('businessGroup',k.business_group,'company',k.company) ELSE '{}'::jsonb END
  ||CASE WHEN k.facts THEN jsonb_build_object('department',k.department,'grade',k.job_grade,'title',k.job_title) ELSE '{}'::jsonb END
 FROM kept k JOIN people p ON p.id=k.subject_id JOIN codes c ON c.employee_code=p.employee_id
 JOIN public.employment e ON e.tenant_id=app.current_tenant_id() AND e.employee_code=c.employee_code
 JOIN public.performance_onehr_review o ON o.employment_id=e.id AND o.tenant_id=e.tenant_id AND o.cycle_id=wanted_cycle
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_cycle_kept_org(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- An archived record that was archived before the release keeps its own words. A grade keeps the record's way of writing it.
CREATE FUNCTION app.onehr_kept_snapshot(snapshot jsonb,archived_at timestamptz,held_since text,facts jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT CASE WHEN facts IS NULL OR to_char(archived_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS')<held_since THEN snapshot
  ELSE snapshot||facts||CASE WHEN snapshot->>'grade' ~* '^JG\s' AND facts->>'grade' ~ '^\d' THEN jsonb_build_object('grade','JG '||(facts->>'grade')) ELSE '{}'::jsonb END END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_kept_snapshot(jsonb,timestamptz,text,jsonb) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- A record is archived with the kept facts in it, so a release taken back later leaves the archive as it was. An open record
-- stores today's facts; the reader lays the kept ones over it while the release stands.
CREATE FUNCTION app.onehr_rating_record_keep_org() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE held record;
BEGIN
 SELECT k.held_since,k.facts INTO held FROM public.performance_onehr_review o CROSS JOIN LATERAL app.onehr_cycle_kept_org(o.cycle_id) k
  WHERE o.review_id=NEW.review_id AND o.tenant_id=NEW.tenant_id AND k.review_id=NEW.review_id;
 IF FOUND THEN NEW.snapshot:=app.onehr_kept_snapshot(NEW.snapshot,NEW.frozen_at,held.held_since,held.facts); END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_rating_record_keep_org() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER onehr_rating_record_keep_org BEFORE UPDATE ON public.performance_assessment_rating_record
 FOR EACH ROW WHEN (NEW.frozen_at IS NOT NULL AND OLD.frozen_at IS NULL) EXECUTE FUNCTION app.onehr_rating_record_keep_org();
--> statement-breakpoint
CREATE TRIGGER onehr_rating_record_keep_org_new BEFORE INSERT ON public.performance_assessment_rating_record
 FOR EACH ROW WHEN (NEW.frozen_at IS NOT NULL) EXECUTE FUNCTION app.onehr_rating_record_keep_org();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_rating_records(wanted_cycle uuid)
RETURNS TABLE(review_id uuid,snapshot jsonb,last_event text,recorded_at timestamptz,frozen_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH supers AS MATERIALIZED (
  SELECT app.onehr_super_company_ids() AS ids
 ), kept AS MATERIALIZED (
  SELECT k.review_id,k.held_since,k.facts FROM app.onehr_cycle_kept_org(wanted_cycle) k WHERE app.onehr_cycle_admin(wanted_cycle)
 ), today AS MATERIALIZED (
  SELECT a.review_id FROM app.onehr_panel_admin_reviews(NULL,wanted_cycle) a
 ), stored AS MATERIALIZED (
  -- The caller's own record is never here; whose the others are is decided below.
  SELECT rr.review_id,rr.tenant_id,app.onehr_kept_snapshot(rr.snapshot,rr.frozen_at,k.held_since,k.facts) AS snapshot,rr.last_event,rr.recorded_at,rr.frozen_at,
   o.company_id AS review_company,e.company_id AS employment_company,k.review_id IS NOT NULL OR rr.frozen_at IS NOT NULL AS held
  FROM public.performance_onehr_review o
  JOIN public.employment e ON e.id=o.employment_id AND e.tenant_id=o.tenant_id
  JOIN public.performance_assessment_rating_record rr ON rr.review_id=o.review_id AND rr.tenant_id=o.tenant_id
  LEFT JOIN kept k ON k.review_id=o.review_id
  WHERE o.cycle_id=wanted_cycle AND o.tenant_id=app.current_tenant_id() AND app.onehr_cycle_admin(wanted_cycle)
   AND NOT (e.id=ANY((SELECT app.onehr_own_employment_ids())::uuid[]))
 ), units AS MATERIALIZED (
  -- The unit written on a held record. A name that fits no unit, or two, gives none, and only a super administrator reads it.
  SELECT lower(btrim(c.legal_name)) AS company,lower(btrim(coalesce(b.legal_name,c.legal_name))) AS business_group,(array_agg(c.id))[1] AS id
  FROM public.company c LEFT JOIN public.company b ON b.id=c.parent_company_id AND b.tenant_id=c.tenant_id
  WHERE c.tenant_id=app.current_tenant_id() GROUP BY 1,2 HAVING count(*)=1
 ), records AS MATERIALIZED (
  SELECT s.*,u.id AS unit,
   s.review_company=ANY((SELECT ids FROM supers)::uuid[]) AND coalesce(CASE WHEN s.held THEN u.id END,s.employment_company)=ANY((SELECT ids FROM supers)::uuid[]) AS super,
   -- Closed by an earlier transaction, so closing and reading in one transaction shows nothing new.
   coalesce(s.frozen_at<now(),false) OR EXISTS(SELECT 1 FROM public.performance_onehr_result f WHERE f.review_id=s.review_id AND f.tenant_id=s.tenant_id AND f.frozen_at<now()) AS closed
  FROM stored s LEFT JOIN units u ON s.held AND u.company=lower(btrim(s.snapshot->>'company')) AND u.business_group=lower(btrim(s.snapshot->>'businessGroup'))
 ), named AS MATERIALIZED (
  SELECT review_company AS id FROM records UNION SELECT employment_company FROM records UNION SELECT unit FROM records WHERE unit IS NOT NULL
 ), companies AS MATERIALIZED (
  SELECT q.id FROM named q WHERE app.onehr_admin(q.id)
 ), party AS MATERIALIZED (
  SELECT p.review_id FROM app.onehr_panel_party_reviews(wanted_cycle) p
 )
 SELECT r.review_id,
  CASE WHEN r.super OR r.closed THEN r.snapshot ELSE r.snapshot
    ||'{"leadershipScore":null,"submitted":null,"valid":null,"potentialScore":null,"potential360Pct":null,"potentialBasis":null,"computedPotential":null}'::jsonb
    ||CASE WHEN r.snapshot->>'potentialSource'='manager' THEN '{"potential":null,"potentialSource":null}'::jsonb ELSE '{}'::jsonb END END,
  CASE WHEN r.super THEN r.last_event ELSE 'updated' END,
  CASE WHEN r.super THEN r.recorded_at END,
  r.frozen_at
 FROM records r
 WHERE r.review_company IN (SELECT id FROM companies)
  AND CASE WHEN r.held THEN r.super OR r.unit IN (SELECT id FROM companies)
   ELSE r.employment_company IN (SELECT id FROM companies) AND r.review_id IN (SELECT t.review_id FROM today t) END
  AND r.review_id NOT IN (SELECT p.review_id FROM party p)
$$;
