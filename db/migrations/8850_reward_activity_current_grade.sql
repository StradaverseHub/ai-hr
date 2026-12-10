-- Board 045cfc16 rev 2 (Rewards › Team Review, New grade): Activity shows the person's current grade beside every
-- nomination, change or removal. packs/rewards/service.ts saveRewardEntry (and the calibration pre-selection) stamp
-- `currentGrade` (the normalised snapshot grade) on reward-unit.recommendation-updated when promotionGrade changes.
--
-- One function body: app.reward_activity_page (7950) with one change in its `figures` branch: when the event payload
-- carries a string currentGrade, one more detail element {field:'currentGrade',before:null,after:<code, at most 30
-- characters>} is appended. The figures branch's visibility (full view, EC / BU direct reports, never the viewer's own
-- record) is unchanged, so the grade is shown only where the nomination itself is. No table, column, policy, grant,
-- owner or signature change; no data change; no lock beyond the catalogue lock of CREATE OR REPLACE. Events stamped
-- before this release carry no currentGrade and read as before.
CREATE OR REPLACE FUNCTION app.reward_activity_page(p_kind text,p_company uuid,p_business_unit uuid,p_subject text,p_actor text,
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
    WHERE c->>'field' IN('meritBp','promotionBp','specialBp','multiplierBp','bonusCents','lumpCents','promotionGrade','successorEmploymentId','erDecision','pipDecision','withhold','reason','note'))
   -- 045cfc16 rev 2: a nomination, change or removal also shows the person's current grade (the stamp's currentGrade).
   ||CASE WHEN jsonb_typeof(ev.payload->'currentGrade')='string' THEN jsonb_build_array(jsonb_build_object('field','currentGrade','before',NULL,'after',to_jsonb(left(ev.payload->>'currentGrade',30)))) ELSE '[]'::jsonb END AS detail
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
