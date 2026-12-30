SET LOCAL lock_timeout='5s';
--> statement-breakpoint
-- An open OneHR assessment follows the person's line manager, in the same transaction as the line change.
-- The reviewer moves to the line manager in force today; the panel, the ratings and a closed or frozen assessment stay.
-- A line dated ahead moves nothing until its day: scripts/review-sweep.ts runs the same function once a day for the tenant.
-- No table or column changes. Read cost: a line change reads that person's reviews by employment index; the daily step reads the tenant's open reviews once.
-- Rollback: drop trigger onehr_reviewer_follows_line on reporting_line, then the two functions. Reviewers already moved stay moved.
CREATE OR REPLACE FUNCTION app.onehr_follow_line_manager(wanted_tenant uuid, wanted_subject uuid, previous_manager uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
-- Moves the reviewer of each open assessment to the line manager in force today. With no subject it is the daily step, for lines that started in the last 30 days.
DECLARE
 today date:=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
 c record; was uuid; own_lines jsonb; next_lines jsonb; moved integer:=0;
BEGIN
 FOR c IN
  SELECT p.id,p.tenant_id,p.employment_id,l.manager_employment_id AS manager,l.valid_from
   FROM public.performance_review p
   JOIN public.review_cycle rc ON rc.id=p.cycle_id AND rc.tenant_id=p.tenant_id AND rc.status<>'closed'
   LEFT JOIN LATERAL (SELECT x.manager_employment_id,x.valid_from FROM public.reporting_line x
     WHERE x.tenant_id=p.tenant_id AND x.subordinate_employment_id=p.employment_id AND x.line_type='administrative' AND x.superseded_at IS NULL
      AND x.valid_from<=today AND (x.valid_to IS NULL OR x.valid_to>today) ORDER BY x.valid_from DESC,x.id LIMIT 1) l ON true
  WHERE p.tenant_id=wanted_tenant AND p.status NOT IN ('submitted','acknowledged') AND p.closed_at IS NULL
   AND p.reviewer_employment_id IS DISTINCT FROM l.manager_employment_id
   AND EXISTS(SELECT 1 FROM public.performance_onehr_review o WHERE o.review_id=p.id AND o.tenant_id=p.tenant_id)
   AND (p.employment_id=wanted_subject OR wanted_subject IS NULL AND l.valid_from>today-30
    AND NOT EXISTS(SELECT 1 FROM public.domain_event d WHERE d.tenant_id=p.tenant_id AND d.aggregate_type='onehr' AND d.aggregate_id=p.id
     AND d.event_type='onehr.reviewer-reassigned' AND (d.occurred_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date>=l.valid_from))
  ORDER BY p.id
 LOOP
  -- The same lock order as the page's own writers; what was read above is read again once the rows are held.
  SELECT coalesce(o.kpis,'[]'::jsonb) INTO own_lines FROM public.performance_onehr_review o WHERE o.review_id=c.id AND o.tenant_id=c.tenant_id FOR UPDATE;
  SELECT p.reviewer_employment_id INTO was FROM public.performance_review p WHERE p.id=c.id AND p.tenant_id=c.tenant_id
   AND p.status NOT IN ('submitted','acknowledged') AND p.closed_at IS NULL FOR UPDATE;
  CONTINUE WHEN NOT FOUND OR was IS NOT DISTINCT FROM c.manager;
  CONTINUE WHEN EXISTS(SELECT 1 FROM public.performance_onehr_result f WHERE f.review_id=c.id AND f.tenant_id=c.tenant_id);
  -- A reviewer chosen by hand stays: only one who came with a line that has ended is replaced.
  CONTINUE WHEN was IS NOT NULL AND was IS DISTINCT FROM previous_manager
   AND NOT EXISTS(SELECT 1 FROM public.reporting_line x WHERE x.tenant_id=c.tenant_id AND x.subordinate_employment_id=c.employment_id
    AND x.manager_employment_id=was AND x.line_type='administrative' AND x.valid_from<=today);
  CONTINUE WHEN EXISTS(SELECT 1 FROM public.employment m JOIN public.employment s ON s.person_id=m.person_id
   WHERE m.id=c.manager AND s.id=c.employment_id);
  UPDATE public.performance_review SET reviewer_employment_id=c.manager WHERE id=c.id AND tenant_id=c.tenant_id;
  next_lines:=own_lines;
  IF was IS NOT NULL AND c.manager IS NOT NULL THEN
   -- The approver moves only on a line nobody has acted on; every other line is kept as it is.
   SELECT coalesce(jsonb_agg(CASE
     WHEN coalesce((k.v->>'locked')::boolean,false) OR coalesce((k.v->>'hrOwned')::boolean,false) OR k.v->>'moderatorSource'='matrix'
      OR jsonb_path_exists(k.v,'$.settingApprovals[*]') OR jsonb_path_exists(k.v,'$.approvalChain[*] ? (@.at != null)') THEN k.v
     ELSE k.v
      ||CASE WHEN k.v->>'moderatorEmploymentId'=was::text THEN jsonb_build_object('moderatorEmploymentId',c.manager) ELSE '{}'::jsonb END
      ||CASE WHEN jsonb_path_exists(k.v,'$.approvalChain[*] ? (@.employmentId == $was)',jsonb_build_object('was',was))
        THEN jsonb_build_object('approvalChain',(SELECT jsonb_agg(CASE WHEN s.v->>'employmentId'=was::text THEN s.v||jsonb_build_object('employmentId',c.manager) ELSE s.v END ORDER BY s.n)
         FROM jsonb_array_elements(k.v->'approvalChain') WITH ORDINALITY s(v,n)
         WHERE NOT (s.v->>'employmentId'=c.manager::text))) ELSE '{}'::jsonb END END ORDER BY k.n),'[]'::jsonb)
    INTO next_lines FROM jsonb_array_elements(own_lines) WITH ORDINALITY k(v,n);
  END IF;
  UPDATE public.performance_onehr_review SET revision=revision+1,kpis=CASE WHEN next_lines=own_lines THEN kpis ELSE next_lines END
   WHERE review_id=c.id AND tenant_id=c.tenant_id;
  moved:=moved+1;
 END LOOP;
 RETURN moved;
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_follow_line_manager(uuid,uuid,uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_reporting_line_followed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
-- Runs when the change is committed, so a line closed and reopened in one save is judged once, as it ends up.
BEGIN
 IF TG_OP<>'INSERT' AND OLD.line_type='administrative' THEN
  PERFORM app.onehr_follow_line_manager(OLD.tenant_id,OLD.subordinate_employment_id,OLD.manager_employment_id);
 END IF;
 IF TG_OP<>'DELETE' AND NEW.line_type='administrative' AND (TG_OP='INSERT' OR NEW.subordinate_employment_id<>OLD.subordinate_employment_id OR OLD.line_type<>'administrative') THEN
  PERFORM app.onehr_follow_line_manager(NEW.tenant_id,NEW.subordinate_employment_id,NULL);
 END IF;
 RETURN NULL;
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_reporting_line_followed() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
DROP TRIGGER IF EXISTS onehr_reviewer_follows_line ON public.reporting_line;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER onehr_reviewer_follows_line AFTER INSERT OR UPDATE OR DELETE ON public.reporting_line DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.onehr_reporting_line_followed();
