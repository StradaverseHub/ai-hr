-- Board 3eb2a3f8: Sequential approval by approver source (Attendance > Settings > Approval Workflow).
-- PROVISIONAL reservation 10340 @ idx 13740 / when 1795495010340, to be confirmed by the release coordinator.
-- A routing-version-4 level may carry sequentialSources:true (written only when ticked; absent means false). It is
-- refused with mode 'sequential' or with fewer than two configured sources, and frozen into the resolved stage only
-- when configured, the same additive way as escalateAfterDays (5141). Templates without it resolve byte-identically.
-- At run time such a level runs source by source: the active source is the first (by frozen sourceIndex) whose own
-- condition is not met, where the level's mode is the condition within each source. Stages without the key keep the
-- 0592 outstanding and completion rules unchanged, so in-flight requests and stored 'sequential' levels are unaffected.
-- Function bodies only: same signatures, owner, SECURITY DEFINER, search_path; CREATE OR REPLACE keeps their grants.
-- No table, column, index, policy, trigger, grant or row changes; no backfill.
DO $source_guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='app.attendance_workflow_resolve_v4(uuid,jsonb,jsonb)'::regprocedure) IS DISTINCT FROM '5e68de3b5510716a342ffeeb9123d1f0b268a45ae97bf0c522227b965f2a8ee9' THEN
  RAISE EXCEPTION 'app.attendance_workflow_resolve_v4 is not the 5141 body'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='app.attendance_workflow_v3_outstanding(uuid,integer,text)'::regprocedure) IS DISTINCT FROM '005c5da9a8316139a98d475cdf3eda50af4d45301b93a5f93ab30f7d87f8d6f6' THEN
  RAISE EXCEPTION 'app.attendance_workflow_v3_outstanding is not the 0592 body'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='app.attendance_workflow_v3_completed(uuid,integer)'::regprocedure) IS DISTINCT FROM 'ab4257f1fdb1d1456dbbbc61f44622238931f7ec08c0b87e2be4c46139980556' THEN
  RAISE EXCEPTION 'app.attendance_workflow_v3_completed is not the 0592 body'; END IF;
END;
$source_guard$;
--> statement-breakpoint
-- Replaces 5141. Accepts and freezes sequentialSources.
CREATE OR REPLACE FUNCTION app.attendance_workflow_resolve_v4(subject_id uuid,configured jsonb,configured_cc jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE subject public.employment; stage jsonb; source jsonb; actor jsonb; result jsonb; actors jsonb; resolved jsonb:='[]';
 seen_employments uuid[]:='{}';seen_people uuid[]:='{}';seen_users uuid[]:='{}';total integer:=0;i integer;j integer;alternative boolean;
 recipients jsonb:='[]';addresses text[]:='{}';address text;recipient jsonb;cc_ids uuid[];cc_id uuid;h record;identity record;l record;
 max_depth integer:=0;chain_length integer:=NULL;kept jsonb;dropped jsonb;skipped jsonb:='[]';kept_index integer:=0;
BEGIN
 IF NOT app.principal_snapshot_current() THEN RETURN app.attendance_workflow_v3_problem('employee_unavailable',NULL); END IF;
 SELECT e.* INTO subject FROM public.employment e WHERE e.id=subject_id AND e.tenant_id=app.current_tenant_id();
 IF NOT FOUND OR NOT app.can_see_employment(subject_id) THEN RETURN app.attendance_workflow_v3_problem('employee_unavailable',NULL); END IF;
 IF jsonb_typeof(configured) IS DISTINCT FROM 'array' THEN RETURN app.attendance_workflow_v3_problem('invalid_route',NULL); END IF;
 IF jsonb_array_length(configured) NOT BETWEEN 1 AND 10 THEN RETURN app.attendance_workflow_v3_problem('level_count',NULL); END IF;
 SELECT coalesce(max(CASE WHEN x.s->>'depth' ~ '^[1-5]$' THEN (x.s->>'depth')::integer END),0) INTO max_depth FROM (
  SELECT src.s FROM jsonb_array_elements(configured) AS st(v), jsonb_array_elements(CASE WHEN jsonb_typeof(st.v->'sources')='array' THEN st.v->'sources' ELSE '[]'::jsonb END) AS src(s)
  UNION ALL SELECT c.s FROM jsonb_array_elements(CASE WHEN jsonb_typeof(configured_cc)='array' THEN configured_cc ELSE '[]'::jsonb END) AS c(s)
 ) x WHERE jsonb_typeof(x.s)='object' AND x.s->>'kind'='direct_manager' AND jsonb_typeof(x.s->'depth')='number';
 IF max_depth>0 AND EXISTS(SELECT 1 FROM public.app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=subject.tenant_id AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)) THEN
  SELECT x.level_number,x.problem INTO h FROM app.attendance_workflow_hierarchy_v5(subject_id,max_depth) x WHERE x.problem IS NOT NULL ORDER BY x.level_number LIMIT 1;
  IF FOUND AND h.problem='missing_superior' AND h.level_number>1 THEN chain_length:=h.level_number-1; END IF;
 END IF;
 FOR i IN 0..jsonb_array_length(configured)-1 LOOP
  stage:=configured->i;actors:='[]';alternative:=false;
  IF jsonb_typeof(stage) IS DISTINCT FROM 'object' OR NOT stage ?& ARRAY['name','mode','sources','hrAlternative'] OR EXISTS(SELECT 1 FROM jsonb_object_keys(stage) k WHERE k NOT IN('name','mode','sources','hrAlternative','escalateAfterDays','sequentialSources'))
   OR jsonb_typeof(stage->'name') IS DISTINCT FROM 'string' OR length(stage->>'name')>100 OR jsonb_typeof(stage->'hrAlternative') IS DISTINCT FROM 'boolean'
   OR (stage ? 'escalateAfterDays' AND (jsonb_typeof(stage->'escalateAfterDays') IS DISTINCT FROM 'number' OR stage->>'escalateAfterDays' !~ '^[1-9][0-9]{0,2}$' OR (stage->>'escalateAfterDays')::integer>365))
   OR (stage ? 'sequentialSources' AND stage->'sequentialSources' IS DISTINCT FROM 'true'::jsonb)
   THEN RETURN app.attendance_workflow_v3_problem('invalid_level',i); END IF;
  IF coalesce(stage->>'mode','') NOT IN('any_one','all_required','sequential') OR (stage ? 'sequentialSources' AND stage->>'mode'='sequential') THEN RETURN app.attendance_workflow_v3_problem('invalid_mode',i); END IF;
  IF jsonb_typeof(stage->'sources') IS DISTINCT FROM 'array' THEN RETURN app.attendance_workflow_v3_problem('invalid_source',i); END IF;
  IF jsonb_array_length(stage->'sources') NOT BETWEEN 1 AND 20 OR (stage->>'hrAlternative'='true' AND (jsonb_array_length(stage->'sources')<>1 OR stage->'sources'->0->>'kind'<>'direct_manager')) THEN RETURN app.attendance_workflow_v3_problem('invalid_source',i); END IF;
  IF stage ? 'sequentialSources' AND jsonb_array_length(stage->'sources')<2 THEN RETURN app.attendance_workflow_v3_problem('invalid_source',i); END IF;
  kept:=stage->'sources';dropped:='[]';
  IF chain_length IS NOT NULL AND stage->>'hrAlternative'='false' THEN
   SELECT coalesce(jsonb_agg(x.s ORDER BY x.n) FILTER (WHERE NOT x.d),'[]'::jsonb),coalesce(jsonb_agg(x.s ORDER BY x.n) FILTER (WHERE x.d),'[]'::jsonb) INTO kept,dropped
    FROM (SELECT a.s,a.n,CASE WHEN jsonb_typeof(a.s)='object' AND a.s->>'kind'='direct_manager' AND jsonb_typeof(a.s->'depth')='number' AND a.s->>'depth' ~ '^[1-5]$'
      THEN (a.s->>'depth')::integer>chain_length ELSE false END AS d
     FROM jsonb_array_elements(stage->'sources') WITH ORDINALITY AS a(s,n)) x;
  END IF;
  IF jsonb_array_length(dropped)>0 THEN
   skipped:=skipped||jsonb_build_array(jsonb_build_object('configuredLevel',i+1,'sources',dropped,'reason','no_further_superior','levelSkipped',jsonb_array_length(kept)=0));
  END IF;
  CONTINUE WHEN jsonb_array_length(kept)=0;
  FOR j IN 0..jsonb_array_length(kept)-1 LOOP
   source:=kept->j;
   result:=app.attendance_workflow_resolve_v3(subject_id,jsonb_build_array(jsonb_build_object('name','Level 1','mode','sequential','source',source,'hrAlternative',stage->'hrAlternative')));
   IF result->>'ok' IS DISTINCT FROM 'true' THEN RETURN jsonb_set(result,'{problem,levelIndex}',to_jsonb(i)); END IF;
   alternative:=alternative OR (result->'stages'->0->>'hrAlternative')::boolean;
   FOR actor IN SELECT value FROM jsonb_array_elements(result->'stages'->0->'approvers') LOOP
    IF (actor->>'employmentId')::uuid=ANY(seen_employments) THEN RETURN app.attendance_workflow_v3_problem('duplicate_employment',i); END IF;
    IF (actor->>'personId')::uuid=ANY(seen_people) THEN RETURN app.attendance_workflow_v3_problem('duplicate_person',i); END IF;
    IF actor->>'userId' IS NOT NULL AND (actor->>'userId')::uuid=ANY(seen_users) THEN RETURN app.attendance_workflow_v3_problem('duplicate_login',i); END IF;
    seen_employments:=seen_employments||(actor->>'employmentId')::uuid;seen_people:=seen_people||(actor->>'personId')::uuid;
    IF actor->>'userId' IS NOT NULL THEN seen_users:=seen_users||(actor->>'userId')::uuid; END IF;
    actor:=actor||jsonb_build_object('slot',kept_index::text||':'||jsonb_array_length(actors)::text,'sourceIndex',j);actors:=actors||jsonb_build_array(actor);total:=total+1;
   END LOOP;
   IF jsonb_array_length(actors)>20 OR total>100 THEN RETURN app.attendance_workflow_v3_problem('too_many_participants',i); END IF;
  END LOOP;
  resolved:=resolved||jsonb_build_array(jsonb_build_object('name','Level '||(i+1)::text,'mode',stage->>'mode','sources',kept,'hrAlternative',alternative,'approvers',actors)
   ||CASE WHEN stage ? 'escalateAfterDays' THEN jsonb_build_object('escalateAfterDays',(stage->>'escalateAfterDays')::integer) ELSE '{}'::jsonb END
   ||CASE WHEN stage ? 'sequentialSources' THEN jsonb_build_object('sequentialSources',true) ELSE '{}'::jsonb END);
  kept_index:=kept_index+1;
 END LOOP;
 IF jsonb_array_length(resolved)=0 THEN RETURN app.attendance_workflow_v3_problem('missing_superior',0); END IF;
 IF jsonb_typeof(configured_cc) IS DISTINCT FROM 'array' THEN RETURN app.attendance_workflow_v3_problem('invalid_route',NULL); END IF;
 IF jsonb_array_length(configured_cc)>20 THEN RETURN app.attendance_workflow_v3_problem('invalid_route',NULL); END IF;
 FOR source IN SELECT value FROM jsonb_array_elements(configured_cc) LOOP
  cc_ids:='{}';
  IF source->>'kind'='custom_email' THEN
   IF jsonb_typeof(source) IS DISTINCT FROM 'object' OR NOT source ?& ARRAY['kind','addresses'] OR EXISTS(SELECT 1 FROM jsonb_object_keys(source) k WHERE k NOT IN('kind','addresses')) OR jsonb_typeof(source->'addresses') IS DISTINCT FROM 'array' THEN RETURN app.attendance_workflow_v3_problem('invalid_route',NULL); END IF;
   IF jsonb_array_length(source->'addresses') NOT BETWEEN 1 AND 50 THEN RETURN app.attendance_workflow_v3_problem('invalid_route',NULL); END IF;
   FOR actor IN SELECT value FROM jsonb_array_elements(source->'addresses') LOOP
    IF jsonb_typeof(actor) IS DISTINCT FROM 'string' THEN RETURN app.attendance_workflow_v3_problem('invalid_route',NULL); END IF;
    address:=lower(actor#>>'{}');
    IF length(address)>320 OR address !~ '^[!-~]+$' OR address !~ '^[^@<>(),:;"\\ ]+@[^@<>(),:;"\\ ]+\.[^@<>(),:;"\\ ]+$' THEN RETURN app.attendance_workflow_v3_problem('invalid_route',NULL); END IF;
    IF NOT address=ANY(addresses) THEN addresses:=addresses||address;recipients:=recipients||jsonb_build_array(jsonb_build_object('kind','custom_email','address',address)); END IF;
   END LOOP;
  ELSIF source->>'kind'='direct_manager' THEN
   IF NOT source ?& ARRAY['kind','depth'] OR EXISTS(SELECT 1 FROM jsonb_object_keys(source) k WHERE k NOT IN('kind','depth')) OR jsonb_typeof(source->'depth') IS DISTINCT FROM 'number' OR coalesce(source->>'depth','') !~ '^[1-5]$' THEN RETURN app.attendance_workflow_v3_problem('invalid_route',NULL); END IF;
   CONTINUE WHEN chain_length IS NOT NULL AND (source->>'depth')::integer>chain_length;
   SELECT * INTO h FROM app.attendance_workflow_hierarchy_v5(subject_id,(source->>'depth')::integer) x WHERE x.level_number=(source->>'depth')::integer;
   IF NOT FOUND OR h.problem IS NOT NULL OR h.employment_id IS NULL THEN RETURN app.attendance_workflow_v3_problem('invalid_route',NULL); END IF;
   CONTINUE WHEN h.pending_activation;
   cc_ids:=ARRAY[h.employment_id];
  ELSIF source->>'kind'='specific_employee' THEN
   IF NOT source ?& ARRAY['kind','employmentIds'] OR EXISTS(SELECT 1 FROM jsonb_object_keys(source) k WHERE k NOT IN('kind','employmentIds')) OR jsonb_typeof(source->'employmentIds') IS DISTINCT FROM 'array' THEN RETURN app.attendance_workflow_v3_problem('invalid_route',NULL); END IF;
   IF jsonb_array_length(source->'employmentIds') NOT BETWEEN 1 AND 20 THEN RETURN app.attendance_workflow_v3_problem('invalid_route',NULL); END IF;
   FOR actor IN SELECT value FROM jsonb_array_elements(source->'employmentIds') LOOP
    IF jsonb_typeof(actor) IS DISTINCT FROM 'string' OR coalesce(actor#>>'{}','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN RETURN app.attendance_workflow_v3_problem('invalid_route',NULL); END IF;
    cc_ids:=cc_ids||(actor#>>'{}')::uuid;
   END LOOP;
  ELSE RETURN app.attendance_workflow_v3_problem('invalid_route',NULL); END IF;
  FOREACH cc_id IN ARRAY cc_ids LOOP
   SELECT e.id,e.person_id,p.primary_email INTO identity FROM public.employment e JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
    WHERE e.id=cc_id AND e.tenant_id=subject.tenant_id AND e.blacklisted_at IS NULL AND e.hired_on<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AND (e.terminated_on IS NULL OR e.terminated_on>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date);
   IF NOT FOUND OR identity.primary_email IS NULL THEN RETURN app.attendance_workflow_v3_problem('invalid_route',NULL); END IF;
   SELECT * INTO l FROM app.attendance_workflow_approver_login(identity.person_id);
   CONTINUE WHEN l.usable=0 AND l.accounts=0;
   IF l.usable<>1 THEN RETURN app.attendance_workflow_v3_problem('invalid_route',NULL); END IF;
   address:=lower(identity.primary_email);
   IF length(address)>320 OR address !~ '^[!-~]+$' OR address !~ '^[^@<>(),:;"\\ ]+@[^@<>(),:;"\\ ]+\.[^@<>(),:;"\\ ]+$' THEN RETURN app.attendance_workflow_v3_problem('invalid_route',NULL); END IF;
   recipient:=jsonb_build_object('kind','employee','address',address,'employmentId',cc_id,'personId',identity.person_id,'userId',l.user_id);
   IF address=ANY(addresses) THEN SELECT coalesce(jsonb_agg(CASE WHEN r->>'address'=address THEN recipient ELSE r END),'[]') INTO recipients FROM jsonb_array_elements(recipients) r;
   ELSE addresses:=addresses||address;recipients:=recipients||jsonb_build_array(recipient); END IF;
  END LOOP;
  IF jsonb_array_length(recipients)>50 THEN RETURN app.attendance_workflow_v3_problem('invalid_route',NULL); END IF;
 END LOOP;
 RETURN jsonb_build_object('ok',true,'stages',resolved,'cc',recipients,'skipped',skipped);
END $$;

--> statement-breakpoint
-- Replaces 0592. Adds the source-by-source turn for stages with sequentialSources; every other stage is unchanged.
CREATE OR REPLACE FUNCTION app.attendance_workflow_v3_outstanding(wanted_request uuid,wanted_stage integer,wanted_slot text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE w public.attendance_workflow_request; first_slot text; by_source boolean; active_source integer;
BEGIN
 SELECT r.* INTO w FROM public.attendance_workflow_request r WHERE r.id=wanted_request AND r.tenant_id=app.current_tenant_id() AND r.routing_version IN (3,4);
 IF NOT FOUND THEN RETURN false; END IF;
 by_source:=coalesce(w.routing_version=4 AND wanted_stage>=0 AND w.stages->wanted_stage->>'sequentialSources'='true',false);
 IF NOT FOUND OR w.current_stage<>wanted_stage OR wanted_stage>=jsonb_array_length(w.stages)
  OR NOT EXISTS(SELECT 1 FROM public.attendance_correction c WHERE c.id=w.correction_id AND c.tenant_id=w.tenant_id AND c.status='pending')
  OR app.attendance_workflow_v3_actor(w.id,wanted_stage,wanted_slot) IS NULL
  OR EXISTS(SELECT 1 FROM public.attendance_workflow_decision d WHERE d.request_id=w.id AND d.tenant_id=w.tenant_id AND d.stage_index=wanted_stage)
  OR EXISTS(SELECT 1 FROM public.attendance_workflow_participant_decision d WHERE d.request_id=w.id AND d.tenant_id=w.tenant_id AND d.stage_index=wanted_stage
   AND (d.participant_slot=wanted_slot OR d.decision='rejected' OR d.participant_slot=wanted_stage::text||':hr' OR (w.stages->wanted_stage->>'mode'='any_one' AND NOT by_source))) THEN RETURN false; END IF;
 IF wanted_slot=wanted_stage::text||':hr' THEN RETURN true; END IF;
 -- 3eb2a3f8: sources one by one. The active source is the first, by frozen sourceIndex, whose own condition is not met
 -- (any_one: one approval in it; all_required: every one of its slots approved). Only its undecided slots may act.
 IF by_source THEN
  SELECT min(x.source_index) INTO active_source FROM (
   SELECT (a->>'sourceIndex')::integer AS source_index,count(*) AS slots,count(d.id) FILTER (WHERE d.decision='approved') AS approved
   FROM jsonb_array_elements(w.stages->wanted_stage->'approvers') a
   LEFT JOIN public.attendance_workflow_participant_decision d ON d.request_id=w.id AND d.tenant_id=w.tenant_id AND d.stage_index=wanted_stage AND d.participant_slot=a->>'slot'
   GROUP BY 1) x
  WHERE CASE WHEN w.stages->wanted_stage->>'mode'='any_one' THEN x.approved=0 ELSE x.approved<x.slots END;
  RETURN active_source IS NOT NULL AND EXISTS(SELECT 1 FROM jsonb_array_elements(w.stages->wanted_stage->'approvers') a
   WHERE a->>'slot'=wanted_slot AND (a->>'sourceIndex')::integer=active_source);
 END IF;
 IF w.stages->wanted_stage->>'mode'='any_one' OR (w.routing_version=4 AND w.stages->wanted_stage->>'mode'='all_required') THEN RETURN true; END IF;
 SELECT a->>'slot' INTO first_slot FROM jsonb_array_elements(app.attendance_workflow_v3_effective(w.id,wanted_stage)) WITH ORDINALITY x(a,ordinality)
  WHERE NOT EXISTS(SELECT 1 FROM public.attendance_workflow_participant_decision d WHERE d.request_id=w.id AND d.tenant_id=w.tenant_id AND d.stage_index=wanted_stage AND d.participant_slot=a->>'slot')
  ORDER BY ordinality LIMIT 1;
 RETURN first_slot=wanted_slot;
END $$;

--> statement-breakpoint
-- Replaces 0592. Adds source-by-source completion for stages with sequentialSources; every other stage is unchanged.
CREATE OR REPLACE FUNCTION app.attendance_workflow_v3_completed(wanted_request uuid,wanted_stage integer) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE w public.attendance_workflow_request; count_approved integer; count_all integer; needed integer;
BEGIN
 SELECT r.* INTO w FROM public.attendance_workflow_request r WHERE r.id=wanted_request AND r.tenant_id=app.current_tenant_id() AND r.routing_version IN (3,4);
 IF NOT FOUND OR NOT app.attendance_workflow_v3_read(w.correction_id) OR wanted_stage NOT BETWEEN 0 AND jsonb_array_length(w.stages)-1 THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM public.attendance_workflow_participant_decision d WHERE d.request_id=w.id AND d.tenant_id=w.tenant_id AND d.stage_index=wanted_stage AND d.decision='rejected') THEN RETURN 'rejected'; END IF;
 IF EXISTS(SELECT 1 FROM public.attendance_workflow_participant_decision d WHERE d.request_id=w.id AND d.tenant_id=w.tenant_id AND d.stage_index=wanted_stage AND d.participant_slot=wanted_stage::text||':hr' AND d.decision='approved') THEN RETURN 'approved'; END IF;
 -- 3eb2a3f8: sources one by one. The level is approved when every frozen source has met its own condition.
 IF w.routing_version=4 AND w.stages->wanted_stage->>'sequentialSources'='true' THEN
  IF jsonb_array_length(w.stages->wanted_stage->'approvers')>0 AND NOT EXISTS(SELECT 1 FROM (
   SELECT count(*) AS slots,count(d.id) FILTER (WHERE d.decision='approved') AS approved
   FROM jsonb_array_elements(w.stages->wanted_stage->'approvers') a
   LEFT JOIN public.attendance_workflow_participant_decision d ON d.request_id=w.id AND d.tenant_id=w.tenant_id AND d.stage_index=wanted_stage AND d.participant_slot=a->>'slot'
   GROUP BY (a->>'sourceIndex')::integer) x
   WHERE CASE WHEN w.stages->wanted_stage->>'mode'='any_one' THEN x.approved=0 ELSE x.approved<x.slots END) THEN RETURN 'approved'; END IF;
  RETURN NULL;
 END IF;
 SELECT count(*)::integer,count(*) FILTER(WHERE d.decision='approved')::integer INTO count_all,count_approved FROM public.attendance_workflow_participant_decision d WHERE d.request_id=w.id AND d.tenant_id=w.tenant_id AND d.stage_index=wanted_stage;
 IF w.stages->wanted_stage->>'mode'='any_one' AND count_all=1 AND count_approved=1 THEN RETURN 'approved'; END IF;
 needed:=jsonb_array_length(app.attendance_workflow_v3_effective(w.id,wanted_stage));
 IF (w.stages->wanted_stage->>'mode'='sequential' OR (w.routing_version=4 AND w.stages->wanted_stage->>'mode'='all_required')) AND needed>0 AND count_all=needed AND count_approved=needed THEN RETURN 'approved'; END IF;
 RETURN NULL;
END $$;
