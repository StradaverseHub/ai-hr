-- Boards 6cf6ad1c, efe64e48 and f156ce40: Reward Desk v42 stage 2 (Team Review company form, Approvals and Activity).
-- Additive only: one new table and five new functions. No existing table, row, column, policy, function or grant changes.
--
-- 1. CTRO overrides. A figure the CTRO changes while a review is at the CTRO step is recorded as a reward_decision row
--    (action 'override', from and to stage 'ctro', the reason of at least 10 characters) written by the review owner
--    (packs/rewards/service.ts saveRewardEntry). The field, before and after values sit beside it in this append-only
--    table, written only by app.reward_override_record in the same transaction as that decision row.
CREATE TABLE public.reward_decision_override(
 decision_id uuid PRIMARY KEY REFERENCES public.reward_decision(id),
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 unit_id uuid NOT NULL,
 entry_id uuid NOT NULL REFERENCES public.reward_entry(id),
 changes jsonb NOT NULL CHECK(jsonb_typeof(changes)='array' AND jsonb_array_length(changes) BETWEEN 1 AND 20 AND pg_column_size(changes)<=65536),
 created_at timestamp with time zone NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,unit_id) REFERENCES public.reward_unit(tenant_id,id)
);
--> statement-breakpoint
CREATE INDEX reward_decision_override_unit ON public.reward_decision_override(tenant_id,unit_id);
--> statement-breakpoint
ALTER TABLE public.reward_decision_override ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_decision_override FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Activity entries cannot be changed: the override detail refuses every update and delete, for every role.
CREATE FUNCTION app.reward_decision_override_append_only() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 RAISE EXCEPTION 'Reward Desk Activity entries cannot be changed or deleted' USING ERRCODE='42501';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_decision_override_append_only() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER reward_decision_override_append_only BEFORE UPDATE OR DELETE ON public.reward_decision_override
 FOR EACH ROW EXECUTE FUNCTION app.reward_decision_override_append_only();
--> statement-breakpoint
-- The one writer. The decision must be the caller's own 'override' row, inserted in this transaction, on a review at the
-- CTRO step that the caller holds, with a reason of at least 10 characters; the entry must belong to that review.
CREATE FUNCTION app.reward_override_record(p_decision uuid,p_entry uuid,p_changes jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();d public.reward_decision%ROWTYPE;
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL THEN RAISE EXCEPTION 'Reward Desk override writer required' USING ERRCODE='42501'; END IF;
 SELECT * INTO d FROM public.reward_decision x WHERE x.id=p_decision AND x.tenant_id=t AND x.actor_id=app.current_user_id()
  AND x.action='override' AND x.from_stage='ctro' AND x.to_stage='ctro' AND length(btrim(x.reason))>=10 AND x.xmin=pg_current_xact_id()::text::xid;
 IF d.id IS NULL THEN RAISE EXCEPTION 'Record the override decision first' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.id=d.unit_id AND u.tenant_id=t AND u.status='ctro' AND u.deleted_at IS NULL)
  OR NOT 'ctro'=ANY(ARRAY(SELECT app.reward_roles(d.unit_id))) THEN RAISE EXCEPTION 'Overrides are recorded only at the CTRO step' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.reward_entry e WHERE e.id=p_entry AND e.unit_id=d.unit_id AND e.tenant_id=t) THEN RAISE EXCEPTION 'Reward record not found' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_changes)<>'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_changes) c WHERE jsonb_typeof(c)<>'object' OR NOT (c ? 'field') OR length(c->>'field')>40) THEN
  RAISE EXCEPTION 'Override changes must list each field with its before and after value' USING ERRCODE='22023'; END IF;
 INSERT INTO public.reward_decision_override(decision_id,tenant_id,unit_id,entry_id,changes) VALUES(d.id,t,d.unit_id,p_entry,p_changes);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_override_record(uuid,uuid,jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_override_record(uuid,uuid,jsonb) TO ai_hr_app;
--> statement-breakpoint
-- 2. The company form's People rows: job title, department, location, cost centre, the two earlier years' calibrated
--    ratings and the named successor, for every entry the caller may see on the review (the review's own entry rule,
--    as app.reward_person_history and packs/rewards/model.ts visibleEntry). One statement per page; no pay.
CREATE FUNCTION app.reward_team_people(wanted_unit uuid)
RETURNS TABLE(entry_id uuid,title text,department text,location text,cost_centre text,ratings jsonb,successor text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH principal AS MATERIALIZED(
  SELECT a.person_id FROM public.app_user a WHERE a.id=app.current_user_id() AND a.tenant_id=app.current_tenant_id()
   AND a.archived_at IS NULL AND NOT app.login_blocked(a.id) AND app.principal_snapshot_current()
 ),roles AS MATERIALIZED(SELECT coalesce(array_agg(role),ARRAY[]::text[]) AS value FROM app.reward_roles(wanted_unit) role),
 unit AS MATERIALIZED(
  SELECT u.id,u.tenant_id,u.snapshot_date,(u.policy->>'year')::integer AS year FROM public.reward_unit u CROSS JOIN principal CROSS JOIN roles
  WHERE u.id=wanted_unit AND u.tenant_id=app.current_tenant_id() AND u.deleted_at IS NULL AND cardinality(roles.value)>0
   AND app.reward_capability(u.id,'review.view')
 ),restricted AS MATERIALIZED(
  SELECT array(SELECT app.reward_group_ec_direct_reports(wanted_unit)) AS ec_reports,
   app.reward_level_rank(app.reward_unit_level(wanted_unit,'restricted.view'))>=1 AS allowed
 ),visible AS MATERIALIZED(
  SELECT e.id,e.employment_id,e.source,e.recommendation,u.snapshot_date,u.year,u.tenant_id
  FROM unit u JOIN public.reward_entry e ON e.unit_id=u.id AND e.tenant_id=u.tenant_id
  JOIN public.employment employee ON employee.id=e.employment_id AND employee.tenant_id=e.tenant_id
  CROSS JOIN principal p CROSS JOIN roles r CROSS JOIN restricted x
  WHERE p.person_id::text IS DISTINCT FROM e.source->>'personId' AND p.person_id IS DISTINCT FROM employee.person_id
   AND(e.facts->>'reviewed'='true' OR 'gr'=ANY(r.value))
   AND(e.facts->>'confidentiality'<>'bg' OR r.value&&ARRAY['bg','gr','ctro','ec','payroll'])
   AND((e.facts->>'confidentiality'<>'ec' AND e.employment_id<>ALL(x.ec_reports)) OR(r.value&&ARRAY['gr','ctro','ec'] AND x.allowed))
 )
 SELECT v.id,pos.title,d.name,l.name,cc.name,
  (SELECT coalesce(jsonb_agg(jsonb_build_object('year',h.year,'talent',h.talent,'performance',h.performance) ORDER BY h.year DESC,h.created_at DESC,h.id),'[]'::jsonb)
   FROM public.reward_person_history h WHERE h.tenant_id=v.tenant_id AND h.employment_id=v.employment_id AND h.superseded_at IS NULL
    AND h.kind='annual' AND h.year BETWEEN v.year-2 AND v.year-1),
  (SELECT concat_ws(' · ',sp.full_name,spos.title,CASE WHEN g.code IS NOT NULL THEN 'JG '||g.code END,c.legal_name)
   FROM public.employment se JOIN public.person sp ON sp.id=se.person_id AND sp.tenant_id=se.tenant_id
   LEFT JOIN public.job_grade g ON g.id=se.grade_id AND g.tenant_id=se.tenant_id
   LEFT JOIN public.company c ON c.id=se.company_id AND c.tenant_id=se.tenant_id
   LEFT JOIN LATERAL(SELECT p2.title FROM public.assignment a2 JOIN public.position p2 ON p2.id=a2.position_id AND p2.tenant_id=a2.tenant_id
     WHERE a2.tenant_id=se.tenant_id AND a2.employment_id=se.id AND a2.superseded_at IS NULL AND a2.valid_from<=v.snapshot_date
      AND(a2.valid_to IS NULL OR a2.valid_to>v.snapshot_date) ORDER BY a2.valid_from DESC LIMIT 1) spos ON true
   WHERE se.tenant_id=v.tenant_id AND se.id::text=v.recommendation->>'successorEmploymentId')
 FROM visible v
 LEFT JOIN LATERAL(SELECT a.position_id,a.department_id,a.location_id,a.cost_center_id FROM public.assignment a
  WHERE a.tenant_id=v.tenant_id AND a.employment_id=v.employment_id
   AND(a.id::text=v.source->>'assignmentId' OR(a.superseded_at IS NULL AND a.valid_from<=v.snapshot_date AND(a.valid_to IS NULL OR a.valid_to>v.snapshot_date)))
  ORDER BY(a.id::text=v.source->>'assignmentId') DESC,a.valid_from DESC LIMIT 1) a ON true
 LEFT JOIN public.position pos ON pos.id=a.position_id AND pos.tenant_id=v.tenant_id
 LEFT JOIN public.department d ON d.id=a.department_id AND d.tenant_id=v.tenant_id
 LEFT JOIN public.location l ON l.id=a.location_id AND l.tenant_id=v.tenant_id
 LEFT JOIN public.cost_center cc ON cc.id=a.cost_center_id AND cc.tenant_id=v.tenant_id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_team_people(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_team_people(uuid) TO ai_hr_app;
--> statement-breakpoint
-- 3. Successor candidates for a promotion nominee: active employments whose assignment at the review's snapshot date is
--    in the review's business unit, other than the nominee. Name, job title, grade and company only, never pay. The caller
--    must hold a recommending or approving seat on the review and see the nominee. `wanted` checks one id exactly.
CREATE FUNCTION app.reward_successor_candidates(wanted_unit uuid,wanted_entry uuid,search text,wanted uuid,max_rows integer)
RETURNS TABLE(employment_id uuid,name text,title text,grade text,company text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH roles AS MATERIALIZED(SELECT coalesce(array_agg(role),ARRAY[]::text[]) AS value FROM app.reward_roles(wanted_unit) role),
 unit AS MATERIALIZED(
  SELECT u.id,u.tenant_id,u.business_unit_id,u.snapshot_date FROM public.reward_unit u CROSS JOIN roles
  WHERE u.id=wanted_unit AND u.tenant_id=app.current_tenant_id() AND u.deleted_at IS NULL
   AND roles.value&&ARRAY['bu','bg','gr','ctro','ec'] AND app.reward_capability(u.id,'review.view')
   AND app.reward_private_entry_visible(u.id,wanted_entry)
 ),nominee AS MATERIALIZED(
  SELECT e.employment_id FROM unit u JOIN public.reward_entry e ON e.id=wanted_entry AND e.unit_id=u.id AND e.tenant_id=u.tenant_id
 )
 SELECT em.id,p.full_name,pos.title,g.code,c.legal_name
 FROM unit u CROSS JOIN nominee n
 JOIN public.assignment a ON a.tenant_id=u.tenant_id AND a.business_unit_id=u.business_unit_id AND a.superseded_at IS NULL
  AND a.valid_from<=u.snapshot_date AND(a.valid_to IS NULL OR a.valid_to>u.snapshot_date)
 JOIN public.employment em ON em.id=a.employment_id AND em.tenant_id=a.tenant_id AND em.hired_on<=u.snapshot_date
  AND(em.terminated_on IS NULL OR em.terminated_on>u.snapshot_date) AND em.voided_at IS NULL
 JOIN public.person p ON p.id=em.person_id AND p.tenant_id=em.tenant_id
 LEFT JOIN public.position pos ON pos.id=a.position_id AND pos.tenant_id=a.tenant_id
 LEFT JOIN public.job_grade g ON g.id=em.grade_id AND g.tenant_id=em.tenant_id
 LEFT JOIN public.company c ON c.id=em.company_id AND c.tenant_id=em.tenant_id
 WHERE em.id<>n.employment_id AND(wanted IS NULL OR em.id=wanted)
  AND(search IS NULL OR btrim(search)='' OR p.full_name ILIKE '%'||replace(replace(replace(btrim(search),'\','\\'),'%','\%'),'_','\_')||'%')
 ORDER BY p.full_name,em.id
 LIMIT least(greatest(coalesce(max_rows,20),1),50)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_successor_candidates(uuid,uuid,text,uuid,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_successor_candidates(uuid,uuid,text,uuid,integer) TO ai_hr_app;
--> statement-breakpoint
-- 4. Activity: the audit trail nobody can edit. One page of entries, newest first by (at, id), from the existing owners
--    only (no copy table): reward_decision (submissions, approvals, returns, CTRO overrides with their detail), the
--    review owner's 'recommendation-updated' events (figures edited) and reward_config_change (configuration and access).
--    Who sees what (v42 / f156ce40): Group Rewards, CTRO and the Executive Chairman see every review they hold; PBP sees
--    the reviews of their companies; Payroll sees only approvals of packs approved for payroll. Company CEO and BU CEO
--    seats give no Activity. Entries about the reader's own record, and restricted (EC) records outside Group Rewards,
--    CTRO and EC, are never returned. Configuration rows keep the change log's own visibility. Each source is ordered and
--    limited on its own before the merge. Filters: kind, company, business unit, subject name, actor name, HR dates.
CREATE FUNCTION app.reward_activity_page(p_kind text,p_company uuid,p_business_unit uuid,p_subject text,p_actor text,
 p_from date,p_to date,p_before_at timestamp with time zone,p_before_id uuid,p_limit integer)
RETURNS TABLE(id uuid,kind text,at timestamp with time zone,actor_name text,from_stage text,to_stage text,action text,
 unit_id uuid,company text,business_unit text,subject_name text,reason text,detail jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH principal AS MATERIALIZED(
  SELECT a.id,a.person_id FROM public.app_user a WHERE a.id=app.current_user_id() AND a.tenant_id=app.current_tenant_id()
   AND a.archived_at IS NULL AND NOT app.login_blocked(a.id) AND app.principal_snapshot_current()
 ),lim AS MATERIALIZED(SELECT least(greatest(coalesce(p_limit,51),1),1001) AS n,
  CASE WHEN p_from IS NULL THEN NULL ELSE (p_from::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur') END AS lo,
  CASE WHEN p_to IS NULL THEN NULL ELSE ((p_to+1)::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur') END AS hi,
  replace(replace(replace(nullif(btrim(coalesce(p_subject,'')),''),'\','\\'),'%','\%'),'_','\_') AS subject,replace(replace(replace(nullif(btrim(coalesce(p_actor,'')),''),'\','\\'),'%','\%'),'_','\_') AS actor),
 -- The actor filter matches only names the reader may see (the same rule as the actor column below).
 actors AS MATERIALIZED(
  SELECT au.id FROM lim JOIN public.person ap ON ap.tenant_id=app.current_tenant_id() AND ap.full_name ILIKE '%'||lim.actor||'%'
   AND app.access_workforce_person(ap.id,'workforce.view')
  JOIN public.app_user au ON au.person_id=ap.id AND au.tenant_id=ap.tenant_id
  WHERE lim.actor IS NOT NULL LIMIT 500
 ),
 units AS MATERIALIZED(
  SELECT u.id,u.tenant_id,u.status,c.legal_name AS company,coalesce(nullif(btrim(b.label),''),b.code) AS business_unit,r.roles,
   r.roles&&ARRAY['gr','ctro','ec','pbp'] AS full_view,r.roles&&ARRAY['gr','ctro','ec'] AS group_view,
   array(SELECT app.reward_group_ec_direct_reports(u.id)) AS ec_reports
  FROM public.reward_unit u CROSS JOIN principal
  JOIN public.company c ON c.id=u.company_id AND c.tenant_id=u.tenant_id
  JOIN public.business_unit b ON b.id=u.business_unit_id AND b.tenant_id=u.tenant_id
  CROSS JOIN LATERAL(SELECT array(SELECT app.reward_roles(u.id))::text[] AS roles) r
  WHERE u.tenant_id=app.current_tenant_id() AND u.deleted_at IS NULL
   AND(p_company IS NULL OR u.company_id=p_company) AND(p_business_unit IS NULL OR u.business_unit_id=p_business_unit)
   AND r.roles&&ARRAY['gr','ctro','ec','pbp','payroll'] AND app.reward_capability(u.id,'review.view')
 ),decisions AS(
  SELECT d.id,CASE d.action WHEN 'submit' THEN 'submission' WHEN 'approve' THEN 'approval' WHEN 'override' THEN 'override'
    WHEN 'return' THEN 'return' WHEN 'reject' THEN 'return' WHEN 'withdraw' THEN 'return' ELSE 'decision' END AS kind,
   d.created_at AS at,d.actor_id,d.from_stage,d.to_stage,d.action,u.id AS unit_id,u.company,u.business_unit,
   CASE WHEN o.entry_id IS NOT NULL THEN left(e.source->>'name',250) END AS subject_name,left(d.reason,2000) AS reason,
   CASE WHEN o.entry_id IS NOT NULL THEN o.changes END AS detail
  FROM units u JOIN public.reward_decision d ON d.tenant_id=u.tenant_id AND d.unit_id=u.id
  LEFT JOIN public.reward_decision_override o ON o.decision_id=d.id AND o.tenant_id=d.tenant_id
  LEFT JOIN public.reward_entry e ON e.id=o.entry_id AND e.tenant_id=o.tenant_id
  CROSS JOIN principal p CROSS JOIN lim
  WHERE(u.full_view OR(d.action='approve' AND u.status IN('approved','posted')))
   AND(o.entry_id IS NULL OR(p.person_id::text IS DISTINCT FROM e.source->>'personId'
    AND((e.facts->>'confidentiality'<>'ec' AND e.employment_id<>ALL(u.ec_reports)) OR u.group_view)
    AND(e.facts->>'confidentiality'<>'bg' OR u.roles&&ARRAY['bg','gr','ctro','ec','payroll'])))
   AND(lim.subject IS NULL OR e.source->>'name' ILIKE '%'||lim.subject||'%')
   AND(lim.lo IS NULL OR d.created_at>=lim.lo) AND(lim.hi IS NULL OR d.created_at<lim.hi)
   AND(lim.actor IS NULL OR d.actor_id IN(SELECT a.id FROM actors a))
   AND(p_before_at IS NULL OR(d.created_at,d.id)<(p_before_at,p_before_id))
  ORDER BY d.created_at DESC,d.id DESC LIMIT(SELECT n FROM lim)
 ),figures AS(
  SELECT ev.id,'figures'::text AS kind,ev.occurred_at AS at,ev.actor_id,ev.payload->>'stage' AS from_stage,ev.payload->>'stage' AS to_stage,
   'edit'::text AS action,u.id AS unit_id,u.company,u.business_unit,left(e.source->>'name',250) AS subject_name,NULL::text AS reason,
   (SELECT coalesce(jsonb_agg(jsonb_build_object('field',c->>'field',
      'before',CASE WHEN c->>'field' IN('meritBp','promotionBp','specialBp','multiplierBp','bonusCents','lumpCents','promotionGrade','erDecision','pipDecision') THEN c->'before' END,
      'after',CASE WHEN c->>'field' IN('meritBp','promotionBp','specialBp','multiplierBp','bonusCents','lumpCents','promotionGrade','erDecision','pipDecision') THEN c->'after' END)),'[]'::jsonb)
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(ev.payload->'changes')='array' THEN ev.payload->'changes' ELSE '[]'::jsonb END) c
    WHERE c->>'field' IN('meritBp','promotionBp','specialBp','multiplierBp','bonusCents','lumpCents','promotionGrade','successorEmploymentId','erDecision','pipDecision','withhold','reason','note')) AS detail
  FROM units u JOIN public.domain_event ev ON ev.tenant_id=u.tenant_id AND ev.aggregate_type='reward-unit' AND ev.aggregate_id=u.id
   AND ev.event_type='reward-unit.recommendation-updated'
  JOIN public.reward_entry e ON e.tenant_id=u.tenant_id AND e.unit_id=u.id AND e.id::text=ev.payload->>'entryId'
  CROSS JOIN principal p CROSS JOIN lim
  WHERE u.full_view AND p.person_id::text IS DISTINCT FROM e.source->>'personId'
   AND((e.facts->>'confidentiality'<>'ec' AND e.employment_id<>ALL(u.ec_reports)) OR u.group_view)
   AND(e.facts->>'confidentiality'<>'bg' OR u.roles&&ARRAY['bg','gr','ctro','ec','payroll'])
   -- A CTRO override is listed once, as its decision.
   AND NOT EXISTS(SELECT 1 FROM public.reward_decision o WHERE o.tenant_id=u.tenant_id AND o.unit_id=u.id AND o.action='override'
    AND o.actor_id=ev.actor_id AND o.created_at=ev.occurred_at)
   AND(lim.subject IS NULL OR e.source->>'name' ILIKE '%'||lim.subject||'%')
   AND(lim.lo IS NULL OR ev.occurred_at>=lim.lo) AND(lim.hi IS NULL OR ev.occurred_at<lim.hi)
   AND(lim.actor IS NULL OR ev.actor_id IN(SELECT a.id FROM actors a))
   AND(p_before_at IS NULL OR(ev.occurred_at,ev.id)<(p_before_at,p_before_id))
  ORDER BY ev.occurred_at DESC,ev.id DESC LIMIT(SELECT n FROM lim)
 ),config AS(
  SELECT x.id,CASE WHEN x.area IN('access','group_role','role_permission') THEN 'access' ELSE 'configuration' END AS kind,
   x.at,x.actor_id,NULL::text AS from_stage,NULL::text AS to_stage,x.action,NULL::uuid AS unit_id,
   coalesce((SELECT string_agg(co.legal_name,', ' ORDER BY co.legal_name) FROM public.company co WHERE co.tenant_id=x.tenant_id AND co.id=ANY(x.company_ids)),'') AS company,
   NULL::text AS business_unit,left(x.item_label,300) AS subject_name,left(x.reason,2000) AS reason,
   jsonb_build_object('area',x.area,'actorKind',x.actor_kind,'changed',x.changed_count,
    'lines',CASE WHEN jsonb_typeof(x.summary->'lines')='array' THEN (SELECT jsonb_agg(l) FROM(SELECT l FROM jsonb_array_elements(x.summary->'lines') l LIMIT 10) s) END) AS detail
  FROM public.reward_config_change x CROSS JOIN principal CROSS JOIN lim
  WHERE x.tenant_id=app.current_tenant_id() AND p_business_unit IS NULL AND(p_company IS NULL OR p_company=ANY(x.company_ids))
   AND app.reward_config_change_visible(x.area,x.company_ids)
   AND(x.subject_unit_id IS NULL OR NOT EXISTS(SELECT 1 FROM unnest(x.subject_entry_ids) se WHERE NOT app.reward_private_entry_visible(x.subject_unit_id,se)))
   AND lim.subject IS NULL
   AND(lim.lo IS NULL OR x.at>=lim.lo) AND(lim.hi IS NULL OR x.at<lim.hi)
   AND(lim.actor IS NULL OR x.actor_id IN(SELECT a.id FROM actors a))
   AND(p_before_at IS NULL OR(x.at,x.id)<(p_before_at,p_before_id))
  ORDER BY x.at DESC,x.id DESC LIMIT(SELECT n FROM lim)
 ),merged AS(
  SELECT * FROM decisions WHERE p_kind IS NULL OR kind=p_kind
  UNION ALL SELECT * FROM figures WHERE p_kind IS NULL OR p_kind='figures'
  UNION ALL SELECT * FROM config WHERE p_kind IS NULL OR kind=p_kind
 )
 SELECT m.id,m.kind,m.at,actor.full_name,m.from_stage,m.to_stage,m.action,m.unit_id,m.company,m.business_unit,m.subject_name,m.reason,m.detail
 FROM merged m
 LEFT JOIN public.app_user au ON au.id=m.actor_id AND au.tenant_id=app.current_tenant_id()
 LEFT JOIN public.person actor ON actor.id=au.person_id AND actor.tenant_id=au.tenant_id AND app.access_workforce_person(actor.id,'workforce.view')
 ORDER BY m.at DESC,m.id DESC LIMIT(SELECT n FROM lim)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_activity_page(text,uuid,uuid,text,text,date,date,timestamp with time zone,uuid,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_activity_page(text,uuid,uuid,text,text,date,date,timestamp with time zone,uuid,integer) TO ai_hr_app;
