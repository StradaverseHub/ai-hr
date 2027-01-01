SET LOCAL lock_timeout='5s';
--> statement-breakpoint
-- A closed result is written from the review's own rows, not from values the caller sends.
--   app.onehr_frozen_record: the PIP, promotion and special reward decisions with their reasons, the grade, both scores, the
--     remarks, KPIs, competencies, decisions, shared notes and files as they stand in the database. It refuses an
--     unfinished quarterly check-in and unconfirmed PIP and promotion lists.
--   app.onehr_freeze_result: stores that record. It locks the review's rows first, still refuses a band that does not match,
--     and clears a 360 report release dated from before the result closed.
--   app.onehr_result_card, app.onehr_frozen_results: the record's checksum goes to an administrator only.
-- policyDigest is now the checksum of the stored policy text. Nothing compares it; results already closed keep theirs.
-- No table, row or grant changes. Read cost: the same rows the app read before, once per close.
-- Rollback: put the three functions back as 12200 left them, then drop app.onehr_frozen_record.
CREATE OR REPLACE FUNCTION app.onehr_frozen_record(wanted_review uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE o record;acts jsonb;decided jsonb;top jsonb;links jsonb;shared jsonb;files jsonb;own double precision;minima jsonb;promoted boolean;
BEGIN
 SELECT r.*,c.policy INTO o FROM public.performance_onehr_review r
  JOIN public.performance_onehr_cycle c ON c.cycle_id=r.cycle_id AND c.tenant_id=r.tenant_id
  WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id();
 acts:=app.assessment_talent_context(wanted_review)->'actions';
 IF o.review_id IS NULL OR acts IS NULL THEN
  RAISE EXCEPTION 'Talent decisions are outside your review scope.' USING ERRCODE='insufficient_privilege';
 END IF;
 IF coalesce((o.policy->'modules'->>'pm')::boolean,false) AND o.policy->>'kind'='quarterly' AND (jsonb_array_length(o.kpis)=0
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(o.kpis) k WHERE coalesce(jsonb_typeof(k->'checkIn'),'null')='null')) THEN
  RAISE EXCEPTION 'Complete every quarterly KPI check-in before finalizing.' USING ERRCODE='object_not_in_prerequisite_state';
 END IF;
 decided:=app.onehr_decisions(wanted_review);
 SELECT d INTO top FROM jsonb_array_elements(decided) WITH ORDINALITY q(d,n) WHERE d->>'tier' IN ('bg','group','final')
  AND NOT (d->>'tier'='group' AND d->>'mode' IS NOT DISTINCT FROM 'blend') AND (d->>'locked')::boolean ORDER BY n DESC LIMIT 1;
 IF top IS NOT NULL AND NOT ((top->>'pipConfirmed')::boolean AND (top->>'promotionConfirmed')::boolean) THEN
  RAISE EXCEPTION 'Confirm the PIP and promotion lists before finalizing talent decisions for Rewards.' USING ERRCODE='object_not_in_prerequisite_state';
 END IF;
 -- The person's own score, on the scorecard's scoring: none until every KPI has an actual.
 IF jsonb_array_length(o.kpis)>0 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(o.kpis) k WHERE k->>'actual' IS NULL) THEN
  IF (SELECT count(DISTINCT k->'scoring'->>'mechanism') FROM jsonb_array_elements(o.kpis) k)<>1 THEN
   RAISE EXCEPTION 'A scorecard must use one scoring mechanism.' USING ERRCODE='object_not_in_prerequisite_state';
  END IF;
  minima:=CASE WHEN o.kpis->0->'scoring'->>'mechanism'='A' THEN o.policy->'aBands'
   ELSE (SELECT b->'minima' FROM jsonb_array_elements(coalesce(o.policy->'bBands','[]'::jsonb)) b WHERE b->>'companyId'=o.company_id::text LIMIT 1) END;
  IF minima IS NULL THEN RAISE EXCEPTION 'Configure achievement bands for this company.' USING ERRCODE='object_not_in_prerequisite_state'; END IF;
  SELECT CASE WHEN count(*)=count(s.score) THEN (sum(s.score*s.weight)/nullif(sum(s.weight),0))::double precision END INTO own
   FROM (SELECT app.assessment_kpi_score((k->>'actual')::numeric,k->'scoring') AS score,(k->>'weightBp')::numeric AS weight FROM jsonb_array_elements(o.kpis) k) s;
  IF own IS NULL THEN RAISE EXCEPTION 'Complete the required target numbers and check the threshold order.' USING ERRCODE='object_not_in_prerequisite_state'; END IF;
 END IF;
 promoted:=coalesce((acts->>'promotion')::boolean,false);
 SELECT coalesce(jsonb_agg(jsonb_build_object('attachmentId',l->>'attachmentId','kpiId',l->>'kpiId') ORDER BY n),'[]'::jsonb) INTO links
  FROM jsonb_array_elements(coalesce(app.assessment_kpi_file_links(wanted_review),'[]'::jsonb)) WITH ORDINALITY q(l,n);
 -- Shared notes and files, only the ones this administrator can open themselves.
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'tenantId',e.tenant_id,'employmentId',e.employment_id,'reviewId',e.review_id,'authorUserId',e.author_user_id,
   'kind',e.kind,'body',e.body,'occurredOn',e.occurred_on,'state',e.state,'supersedesId',e.supersedes_id,'links',e.links,'responses',e.responses,
   'createdAt',to_char(e.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'details',e.details,'citations',e.citations,'revision',e.revision) ORDER BY e.created_at,e.id),'[]'::jsonb) INTO shared
  FROM public.performance_onehr_evidence e WHERE e.employment_id=o.employment_id AND e.tenant_id=o.tenant_id AND e.state='shared'
   AND (e.author_user_id=app.current_user_id() OR app.assessment_evidence_access(e.id));
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'fileName',a.file_name,'sizeBytes',a.size_bytes) ORDER BY a.created_at,a.id),'[]'::jsonb) INTO files
  FROM public.performance_attachment a CROSS JOIN LATERAL (SELECT app.assessment_file_read(a.review_id,a.evidence_id,a.id,a.uploaded_by_user_id,a.removed_at) AS ok) f
  WHERE a.tenant_id=o.tenant_id AND (a.review_id=wanted_review OR a.id IN (SELECT (l->>'attachmentId')::uuid FROM jsonb_array_elements(links) l))
   AND coalesce(f.ok,true) AND (a.employment_id=ANY(app.access_visible_employment_ids()) OR app.can_admin_perfcomp_employment(a.employment_id) OR coalesce(f.ok,false));
 RETURN jsonb_build_object('version',1,'grade',o.grade,'managerScore',o.manager_score::double precision,'selfScore',own,
  'policyDigest',encode(sha256(convert_to(o.policy::text,'UTF8')),'hex'),
  'pip',coalesce((acts->>'pip')::boolean,false),'promotion',promoted,'specialReward',coalesce((acts->>'specialReward')::boolean,false),
  'pipReason',coalesce(acts->>'pipReason',''),'promotionReason',coalesce(acts->>'promotionReason',''),'specialRewardReason',coalesce(acts->>'specialRewardReason',''),
  'confirmedGrade',CASE WHEN promoted THEN coalesce(acts->>'confirmedGrade','') ELSE '' END,'confirmedTitle',CASE WHEN promoted THEN coalesce(acts->>'confirmedTitle','') ELSE '' END,
  'provenance',jsonb_build_object('selfRemark',o.self_remark,'managerRemark',o.manager_remark,'reviewerRemarks',coalesce(app.assessment_locked_reviewer_remarks(wanted_review),'[]'::jsonb),
   'competencySelfRemark',o.competency_self_remark,'competencyManagerRemark',o.competency_manager_remark,'competencySelfSections',o.competency_self_sections,'competencyManagerSections',o.competency_manager_sections,
   'attachmentLinks',links,'evidence',shared,'attachments',files,'kpis',o.kpis,'competencies',o.competencies,'decisions',decided));
END $function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_frozen_record(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_freeze_result(wanted_review uuid, wanted_result jsonb)
 RETURNS TABLE(id uuid, digest text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE target record;stored jsonb;kept jsonb;worked jsonb;rated boolean;talented boolean;key text;
BEGIN
 IF jsonb_typeof(wanted_result) IS DISTINCT FROM 'object' OR wanted_result ? 'anonymousFeedback' THEN
  RAISE EXCEPTION 'The result must be an object without its feedback part' USING ERRCODE='invalid_parameter_value';
 END IF;
 IF wanted_review IS NULL OR NOT EXISTS(SELECT 1 FROM app.onehr_panel_admin_reviews(ARRAY[wanted_review])) THEN
  RAISE EXCEPTION 'Review is not available to this admin' USING ERRCODE='insufficient_privilege';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(wanted_review::text,0));
 SELECT o.tenant_id,o.review_id,o.cycle_id,o.employment_id,cfg.policy,c.status,r.closed_at INTO target FROM public.performance_onehr_review o
  JOIN public.performance_review r ON r.id=o.review_id AND r.tenant_id=o.tenant_id
  JOIN public.review_cycle c ON c.id=o.cycle_id AND c.tenant_id=o.tenant_id
  JOIN public.performance_onehr_cycle cfg ON cfg.cycle_id=o.cycle_id AND cfg.tenant_id=o.tenant_id
  WHERE o.review_id=wanted_review AND o.tenant_id=app.current_tenant_id() FOR UPDATE OF o,r;
 IF EXISTS(SELECT 1 FROM public.performance_onehr_result x WHERE x.review_id=wanted_review AND x.tenant_id=target.tenant_id) THEN
  RAISE EXCEPTION 'This review already has its frozen result' USING ERRCODE='object_not_in_prerequisite_state';
 END IF;
 IF target.status IS NULL OR target.status NOT IN ('open','calibration') OR target.closed_at IS NOT NULL THEN
  RAISE EXCEPTION 'This review is closed' USING ERRCODE='object_not_in_prerequisite_state';
 END IF;
 -- The database works out every value it stores. A band the caller sends is only checked, and anything else it sends is left out.
 worked:=app.assessment_working_result(wanted_review);
 rated:=coalesce((target.policy->'modules'->>'pm')::boolean,false) AND target.policy->>'kind' IS DISTINCT FROM 'quarterly';
 talented:=coalesce((target.policy->'modules'->>'tm')::boolean,false);
 IF EXISTS(WITH tiers AS (
   SELECT s.tier,s.mode,e.potential,array_position(ARRAY['hod','bu','bg','group','final'],s.tier) AS ord,
    app.assessment_calibration_axis_confirmed(s.tier,e.performance_locked_at,s.performance_locked_at) AS pm_locked,
    app.assessment_calibration_axis_confirmed(s.tier,e.potential_locked_at,s.potential_locked_at) AS pot_locked
   FROM public.performance_onehr_calibration_entry e JOIN public.performance_onehr_calibration s ON s.id=e.session_id AND s.tenant_id=e.tenant_id
   WHERE e.review_id=target.review_id AND e.tenant_id=target.tenant_id AND NOT (s.tier='group' AND s.mode='blend')
  ), marked AS (
   SELECT t.*,NOT (t.tier='bg' AND EXISTS(SELECT 1 FROM tiers g WHERE g.tier='group' AND g.mode='replace' AND g.pm_locked)) AS for_pm FROM tiers t)
  SELECT 1 FROM marked m WHERE m.tier<>'final' AND (
   rated AND m.for_pm AND NOT m.pm_locked AND NOT EXISTS(SELECT 1 FROM marked h WHERE h.ord>m.ord AND h.for_pm AND h.pm_locked)
   OR talented AND (m.tier<>'group' OR m.potential IS NOT NULL) AND NOT m.pot_locked AND NOT EXISTS(SELECT 1 FROM marked h WHERE h.ord>m.ord AND h.pot_locked))) THEN
  RAISE EXCEPTION 'Lock every assigned calibration scope or its superseding tier before finalizing.' USING ERRCODE='object_not_in_prerequisite_state';
 END IF;
 IF talented AND NOT (worked->>'valid')::boolean AND worked->>'potentialSource'='manager' THEN
  RAISE EXCEPTION 'Complete the required valid 360 submissions first.' USING ERRCODE='object_not_in_prerequisite_state';
 END IF;
 IF rated AND worked->>'performance' IS NULL OR talented AND worked->>'potential' IS NULL THEN
  RAISE EXCEPTION 'Complete every enabled assessment axis before finalizing.' USING ERRCODE='object_not_in_prerequisite_state';
 END IF;
 FOREACH key IN ARRAY ARRAY['performance','potential','performanceSource','potentialSource','talent'] LOOP
  IF wanted_result ? key AND wanted_result->key IS DISTINCT FROM worked->key THEN
   RAISE EXCEPTION 'The % given does not match the assessment.',key USING ERRCODE='invalid_parameter_value';
  END IF;
 END LOOP;
 kept:=app.onehr_frozen_record(wanted_review);
 stored:=kept
  ||jsonb_build_object('performance',worked->'performance','potential',worked->'potential','performanceSource',worked->'performanceSource','potentialSource',worked->'potentialSource',
   'talent',worked->'talent','feedback',worked->'feedback','anonymousFeedback',worked->'anonymousFeedback','potentialPct',worked->'potentialPct',
   'provenance',(kept->'provenance')||jsonb_build_object('leadership',worked->'leadership'));
 -- A 360 report is released only after its result closes: a date left from before is not carried into the result.
 UPDATE public.performance_assessment_release x SET feedback_released_at=NULL WHERE x.review_id=target.review_id AND x.tenant_id=target.tenant_id AND x.feedback_released_at IS NOT NULL;
 RETURN QUERY INSERT INTO public.performance_onehr_result(tenant_id,review_id,cycle_id,employment_id,result,digest,performance_released_at,potential_released_at,talent_released_at)
  SELECT target.tenant_id,target.review_id,target.cycle_id,target.employment_id,stored,
   encode(sha256(convert_to(jsonb_build_object('reviewId',target.review_id,'policy',target.policy,'result',stored)::text,'UTF8')),'hex'),
   rel.performance_released_at,rel.potential_released_at,rel.talent_released_at
  FROM (SELECT 1) one LEFT JOIN public.performance_assessment_release rel ON rel.review_id=target.review_id AND rel.tenant_id=target.tenant_id
  RETURNING performance_onehr_result.id,performance_onehr_result.digest;
END $function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_result_card(wanted_review uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r performance_onehr_review; f performance_onehr_result; rel performance_assessment_release; value jsonb; own boolean; administrator boolean; supers uuid[]; everything boolean; panel boolean; hold boolean;
BEGIN
 SELECT * INTO r FROM performance_onehr_review WHERE review_id=wanted_review AND tenant_id=app.current_tenant_id();
 IF r.review_id IS NULL OR NOT EXISTS(SELECT 1 FROM app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=r.tenant_id AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)) THEN RETURN NULL; END IF;
 SELECT app.is_self_person(e.person_id) INTO own FROM employment e WHERE e.id=r.employment_id AND e.tenant_id=r.tenant_id;
 administrator:=NOT own AND app.onehr_cycle_admin(r.cycle_id) AND app.onehr_admin(r.company_id);
 IF NOT own AND NOT administrator THEN RETURN NULL; END IF;
 SELECT * INTO f FROM performance_onehr_result WHERE review_id=r.review_id AND tenant_id=r.tenant_id;
 SELECT * INTO rel FROM performance_assessment_release WHERE review_id=r.review_id AND tenant_id=r.tenant_id;
 IF f.id IS NULL AND NOT app.assessment_review_participates(r.review_id) THEN RETURN NULL; END IF;
 value:=CASE WHEN f.id IS NOT NULL THEN f.result ELSE app.assessment_working_result(r.review_id) END;
 panel:=app.onehr_result_360_visible(r.review_id);
 supers:=app.onehr_super_company_ids();
 everything:=administrator AND r.company_id=ANY(supers) AND EXISTS(SELECT 1 FROM employment e WHERE e.id=r.employment_id AND e.tenant_id=r.tenant_id AND e.company_id=ANY(supers));
 -- Potential resting on the 360 answers alone waits for the closed result.
 hold:=administrator AND NOT everything AND NOT coalesce(f.frozen_at<now(),false) AND coalesce(value->>'potentialSource','')='manager';
 RETURN jsonb_build_object('id',coalesce(f.id,r.review_id),'digest',CASE WHEN administrator THEN f.digest END,'frozen',f.id IS NOT NULL,
  'performanceReleasedAt',rel.performance_released_at,'potentialReleasedAt',rel.potential_released_at,'talentReleasedAt',rel.talent_released_at,'feedbackReleasedAt',rel.feedback_released_at,
  'result',jsonb_build_object('performance',CASE WHEN administrator OR rel.performance_released_at IS NOT NULL THEN value->'performance' ELSE 'null'::jsonb END,
   'potential',CASE WHEN NOT hold AND (administrator OR rel.potential_released_at IS NOT NULL) THEN value->'potential' ELSE 'null'::jsonb END,
   'talent',CASE WHEN NOT hold AND (administrator OR rel.talent_released_at IS NOT NULL) THEN value->'talent' ELSE 'null'::jsonb END,
   'performanceSource',CASE WHEN administrator OR rel.performance_released_at IS NOT NULL THEN value->'performanceSource' ELSE 'null'::jsonb END,
   'potentialSource',CASE WHEN NOT hold AND (administrator OR rel.potential_released_at IS NOT NULL) THEN value->'potentialSource' ELSE 'null'::jsonb END,
   'anonymousFeedback',CASE WHEN NOT panel THEN 'null'::jsonb WHEN own AND jsonb_typeof(value->'anonymousFeedback')='object' THEN value->'anonymousFeedback'||'{"remarks":[]}'::jsonb ELSE value->'anonymousFeedback' END,
   'feedback',CASE WHEN panel THEN coalesce(value->'feedback','[]'::jsonb) ELSE '[]'::jsonb END));
END $function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_frozen_results(wanted_reviews uuid[], with_feedback boolean DEFAULT false)
 RETURNS TABLE(review_id uuid, id uuid, digest text, frozen_at timestamp with time zone, performance_released_at timestamp with time zone, potential_released_at timestamp with time zone, talent_released_at timestamp with time zone, feedback_released_at timestamp with time zone, result jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id() AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)) THEN RETURN; END IF;
 RETURN QUERY SELECT f.review_id,f.id,CASE WHEN app.onehr_cycle_admin(f.cycle_id) THEN f.digest END,f.frozen_at,f.performance_released_at,f.potential_released_at,f.talent_released_at,f.feedback_released_at,
  jsonb_build_object(
   'performance',CASE WHEN (v.seen->>'performance')::boolean THEN f.result->'performance' ELSE 'null'::jsonb END,
   'performanceSource',CASE WHEN (v.seen->>'performance')::boolean THEN f.result->'performanceSource' ELSE 'null'::jsonb END,
   'potential',CASE WHEN (v.seen->>'potential')::boolean THEN f.result->'potential' ELSE 'null'::jsonb END,
   'potentialSource',CASE WHEN (v.seen->>'potential')::boolean THEN f.result->'potentialSource' ELSE 'null'::jsonb END,
   'talent',CASE WHEN (v.seen->>'talent')::boolean THEN f.result->'talent' ELSE 'null'::jsonb END,
   'anonymousFeedback',CASE WHEN p.panel THEN f.result->'anonymousFeedback' ELSE 'null'::jsonb END,
   'feedback',CASE WHEN p.panel THEN coalesce(f.result->'feedback','[]'::jsonb) ELSE '[]'::jsonb END)
 FROM public.performance_onehr_result f JOIN public.employment e ON e.id=f.employment_id AND e.tenant_id=f.tenant_id
 CROSS JOIN LATERAL (SELECT app.onehr_frozen_visible(f.review_id) AS seen) v
 CROSS JOIN LATERAL (SELECT with_feedback IS TRUE AND app.onehr_result_360_visible(f.review_id) AS panel) p
 WHERE f.review_id=ANY(wanted_reviews) AND f.tenant_id=app.current_tenant_id() AND f.frozen_at IS DISTINCT FROM now()
  AND NOT app.is_self_person(e.person_id) AND (app.onehr_cycle_admin(f.cycle_id) OR app.onehr_manager(f.review_id));
END $function$;
