-- Board 347ff415: Review Plans accounts for every company in the viewer's scope (docs/adr/2026-11-17-rewards-review-plans.md,
-- "Grid membership and the open-year day"). Every company is either in the grid or in "Companies left out" with a
-- reason, never in neither. Applies as the restricted ai_hr_owner and replaces only owner-owned Review Plans functions
-- with CREATE OR REPLACE: app.reward_review_plan_population and app.reward_review_plan_save (6100 bodies) and
-- app.reward_review_plan_rows and app.reward_review_plan_metadata (7710 bodies), each restated with only the marked
-- changes; signatures, SECURITY DEFINER, search paths, jit and grants are kept. No table, policy or row changes.
--
-- One day: app.reward_review_plan_day. An open year (reward_plan_year.is_open) reads the Group structure on the later of
-- its snapshot date and today (Asia/Kuala_Lumpur, the database's HR day); a closed year reads its stored snapshot date;
-- a year not created yet reads the later of the proposed snapshot date and today. Grid rows, the Business Unit filter,
-- "Companies left out", new-year coverage and saves all use it.
CREATE FUNCTION app.reward_review_plan_day(wanted_year integer,wanted_snapshot date) RETURNS date LANGUAGE sql STABLE SET search_path=pg_catalog,public,app AS $$
 SELECT coalesce(
  (SELECT CASE WHEN y.is_open THEN greatest((y.settings->>'snapshotDate')::date,timezone('Asia/Kuala_Lumpur',now())::date) ELSE (y.settings->>'snapshotDate')::date END
   FROM reward_plan_year y WHERE y.tenant_id=app.current_tenant_id() AND y.year=wanted_year),
  greatest(coalesce(wanted_snapshot,timezone('Asia/Kuala_Lumpur',now())::date),timezone('Asia/Kuala_Lumpur',now())::date))
$$;
REVOKE ALL ON FUNCTION app.reward_review_plan_day(integer,date) FROM PUBLIC;GRANT EXECUTE ON FUNCTION app.reward_review_plan_day(integer,date) TO ai_hr_app;
--> statement-breakpoint
-- One membership owner. For every company in the caller's Review Plans scope (the same reward_config_page_allowed
-- predicate as before), read once and set-based: the Group structure mapping is computed once for the day and each
-- statically eligible company resolved against it, as 6100's population did. left_out is NULL for a grid member and
-- otherwise names the reason:
--   static (unchanged): archived, currency, grouping, test, or the Rewards classification (test_demo, alias);
--   Group structure (new): structure_not_published (resolver 'legacy': no published non-retag run on or before the day),
--   no_business_unit, parent_unavailable, structure_cycle (resolver 'pending' reasons), structure (anything else).
-- A statically eligible company the year already holds (a reward_plan_year_company row or an annual review) stays in the
-- grid even when it no longer resolves ready: once reviews exist it keeps its review-time Business Unit (the saved
-- plan binding, else the review's), otherwise a ready company takes the day's Business Unit and a held one its saved
-- plan binding (NULL when none was saved). Internal: no application grant; the Review Plans definers call it.
CREATE FUNCTION app.reward_review_plan_members(wanted_year integer,wanted_day date) RETURNS TABLE(company_id uuid,company_name text,business_unit_id uuid,business_unit_name text,left_out text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app SET jit=off AS $$
 WITH scope AS MATERIALIZED(
 SELECT c.id,c.legal_name,CASE WHEN c.archived_at IS NOT NULL THEN 'archived' WHEN c.currency<>'MYR' THEN 'currency' WHEN coalesce(r.entity_kind,'legal_entity')<>'legal_entity' THEN 'grouping'
  WHEN coalesce(r.is_test_entity,false) THEN 'test' WHEN coalesce(x.disposition,'visible')<>'visible' THEN x.disposition END AS static_reason
 FROM company c
 LEFT JOIN company_registration_classification r ON r.tenant_id=c.tenant_id AND r.company_id=c.id
 LEFT JOIN reward_company_classification x ON x.tenant_id=c.tenant_id AND x.company_id=c.id
 WHERE c.tenant_id=app.current_tenant_id() AND app.reward_config_page_allowed(c.id,'plans.manage','library_view')
 ),org AS MATERIALIZED(
 SELECT app.company_org_mapping_at(wanted_day) AS mapping,
 EXISTS(SELECT 1 FROM company_organisation_run r WHERE r.tenant_id=app.current_tenant_id() AND r.state='published' AND r.kind<>'retag' AND r.effective_on<=wanted_day) AS activated
 ),tags AS MATERIALIZED(
 SELECT s.id,s.legal_name,s.static_reason,CASE WHEN s.static_reason IS NULL THEN app.company_org_resolve(s.id,o.mapping,o.activated) END AS tags FROM scope s CROSS JOIN org o
 ),held AS MATERIALIZED(
 SELECT y.company_id,rv.unit_id IS NOT NULL AS has_review,coalesce(binding.business_unit_id,u.business_unit_id) AS stored_unit
 FROM reward_plan_year_company y
 LEFT JOIN reward_company_year_review rv ON rv.tenant_id=y.tenant_id AND rv.year=y.year AND rv.company_id=y.company_id
 LEFT JOIN reward_unit u ON u.tenant_id=rv.tenant_id AND u.id=rv.unit_id
 LEFT JOIN LATERAL(SELECT nullif(b->>'businessUnitId','')::uuid AS business_unit_id FROM reward_plan_setup p CROSS JOIN LATERAL jsonb_array_elements(p.bindings)b
  WHERE p.tenant_id=y.tenant_id AND p.version_id=y.plan_version_id AND b->>'companyId'=y.company_id::text LIMIT 1)binding ON true
 WHERE y.tenant_id=app.current_tenant_id() AND y.year=wanted_year
 UNION ALL
 SELECT rv.company_id,true,u.business_unit_id FROM reward_company_year_review rv LEFT JOIN reward_unit u ON u.tenant_id=rv.tenant_id AND u.id=rv.unit_id
 WHERE rv.tenant_id=app.current_tenant_id() AND rv.year=wanted_year
 AND NOT EXISTS(SELECT 1 FROM reward_plan_year_company y WHERE y.tenant_id=rv.tenant_id AND y.year=rv.year AND y.company_id=rv.company_id)
 ),placed AS MATERIALIZED(
 SELECT t.id,t.legal_name,t.static_reason,t.tags->>'status' AS status,t.tags->>'reason' AS reason,h.company_id IS NOT NULL AS held,
 CASE WHEN t.static_reason IS NOT NULL THEN NULL
  WHEN coalesce(h.has_review,false) THEN coalesce(h.stored_unit,CASE WHEN t.tags->>'status'='ready' THEN nullif(t.tags->>'businessUnitId','')::uuid END)
  WHEN t.tags->>'status'='ready' THEN nullif(t.tags->>'businessUnitId','')::uuid
  ELSE h.stored_unit END AS unit_id
 FROM tags t LEFT JOIN held h ON h.company_id=t.id
 ) SELECT p.id,p.legal_name,p.unit_id,b.name,
 CASE WHEN p.static_reason IS NOT NULL THEN p.static_reason WHEN p.held OR p.status='ready' THEN NULL
  WHEN p.status='legacy' THEN 'structure_not_published'
  WHEN p.reason='Company not in Group structure' THEN 'no_business_unit'
  WHEN p.reason='Parent company is unavailable' THEN 'parent_unavailable'
  WHEN p.reason='Group structure contains a cycle' THEN 'structure_cycle'
  ELSE 'structure' END
 FROM placed p LEFT JOIN business_unit b ON b.tenant_id=app.current_tenant_id() AND b.id=p.unit_id
$$;
REVOKE ALL ON FUNCTION app.reward_review_plan_members(integer,date) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.reward_review_plan_population(wanted_year integer,wanted_day date) RETURNS TABLE(company_id uuid,company_name text,business_unit_id uuid,business_unit_name text,headcount integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app SET jit=off AS $$
 -- 347ff415: grid membership has one owner (app.reward_review_plan_members); headcount is unchanged.
 WITH members AS MATERIALIZED(
 SELECT m.company_id,m.company_name,m.business_unit_id,m.business_unit_name FROM app.reward_review_plan_members(wanted_year,wanted_day)m WHERE m.left_out IS NULL
 ),active_employments AS MATERIALIZED(
 SELECT e.id,e.company_id FROM employment e WHERE e.tenant_id=app.current_tenant_id() AND e.import_pending_attempt_id IS NULL AND e.hired_on<=timezone('Asia/Kuala_Lumpur',now())::date AND(e.terminated_on IS NULL OR e.terminated_on>timezone('Asia/Kuala_Lumpur',now())::date)
 ),assignments AS MATERIALIZED(
 SELECT DISTINCT ON(a.employment_id) a.employment_id,a.company_id FROM assignment a JOIN active_employments e ON e.id=a.employment_id WHERE a.tenant_id=app.current_tenant_id() AND a.superseded_at IS NULL AND a.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date AND(a.valid_to IS NULL OR a.valid_to>timezone('Asia/Kuala_Lumpur',now())::date) ORDER BY a.employment_id,a.valid_from DESC,a.id
 ),corrections AS MATERIALIZED(
 SELECT DISTINCT ON(ev.subject_employment_id)ev.subject_employment_id,nullif(ev.payload->'before'->>'companyId','')::uuid AS previous_company FROM domain_event ev JOIN active_employments e ON e.id=ev.subject_employment_id
 WHERE ev.tenant_id=app.current_tenant_id() AND ev.event_type='employment.information.corrected' AND ev.payload->>'effectiveOn'>timezone('Asia/Kuala_Lumpur',now())::date::text ORDER BY ev.subject_employment_id,ev.sequence
 ),counts AS MATERIALIZED(
 SELECT coalesce(c.previous_company,a.company_id,e.company_id) AS company_id,count(*)::integer AS n FROM active_employments e LEFT JOIN assignments a ON a.employment_id=e.id LEFT JOIN corrections c ON c.subject_employment_id=e.id GROUP BY coalesce(c.previous_company,a.company_id,e.company_id)
 ) SELECT m.company_id,m.company_name,m.business_unit_id,m.business_unit_name,coalesce(c.n,0)
 FROM members m LEFT JOIN counts c ON c.company_id=m.company_id
$$;
CREATE OR REPLACE FUNCTION app.reward_review_plan_rows(wanted_year integer) RETURNS TABLE("companyId" uuid,company text,"businessUnitId" uuid,"businessUnit" text,revision integer,"planVersionId" uuid,"planType" text,reason text,"salaryVersionId" uuid,"bonusVersionId" uuid,"salarySuggestion" jsonb,"bonusSuggestion" jsonb,headcount integer,"patEntered" boolean,status text,"canEdit" boolean,"reviewUnitId" uuid,"branchAcknowledged" boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app SET jit=off AS $$
 WITH year_settings AS MATERIALIZED(SELECT settings FROM reward_plan_year WHERE tenant_id=app.current_tenant_id() AND year=wanted_year),
 pat AS MATERIALIZED(SELECT DISTINCT ON(company_id) company_id,inputs FROM reward_pat_version WHERE tenant_id=app.current_tenant_id() AND year=wanted_year AND state='confirmed' ORDER BY company_id,revision DESC),
 rows AS MATERIALIZED(
 SELECT p.company_id AS "companyId",p.company_name AS company,p.business_unit_id AS "businessUnitId",p.business_unit_name AS "businessUnit",coalesce(c.revision,0) AS revision,
 c.plan_version_id AS "planVersionId",coalesce(c.plan_type,exclusion.award_type,'standard') AS "planType",coalesce(c.reason,exclusion.reason,'') AS reason,c.salary_version_id AS "salaryVersionId",c.bonus_version_id AS "bonusVersionId",
 jsonb_build_object('versionId',c.salary_version_id,'source',coalesce(c.salary_source,'none'),'reviewed',coalesce(c.salary_reviewed,false)) AS "salarySuggestion",
 jsonb_build_object('versionId',c.bonus_version_id,'source',coalesce(c.bonus_source,'none'),'reviewed',coalesce(c.bonus_reviewed,false)) AS "bonusSuggestion",
 p.headcount,coalesce(((pat.inputs->>'targetCents')::numeric>0 AND coalesce(pat.inputs->>'actualCents',pat.inputs->>'forecastCents') IS NOT NULL),false) AS "patEntered",
 CASE WHEN review.unit_id IS NOT NULL THEN 'reviews-created' WHEN c.plan_type<>'no_awards' AND c.salary_version_id IS NOT NULL AND c.bonus_version_id IS NOT NULL AND c.salary_reviewed AND c.bonus_reviewed AND (pat.inputs->>'targetCents')::numeric>0 AND coalesce(pat.inputs->>'actualCents',pat.inputs->>'forecastCents') IS NOT NULL AND EXISTS(SELECT 1 FROM reward_library_version v JOIN reward_library l ON l.id=v.library_id AND l.tenant_id=v.tenant_id WHERE v.tenant_id=c.tenant_id AND v.id=c.salary_version_id AND v.state='confirmed' AND l.kind='salary' AND l.year=wanted_year) AND EXISTS(SELECT 1 FROM reward_library_version v JOIN reward_library l ON l.id=v.library_id AND l.tenant_id=v.tenant_id WHERE v.tenant_id=c.tenant_id AND v.id=c.bonus_version_id AND v.state='confirmed' AND l.kind='bonus' AND l.year=wanted_year AND(v.data->>'type'<>'branch' OR c.branch_acknowledged)) THEN 'ready' ELSE 'draft' END AS status,
 app.reward_config_page_allowed(p.company_id,'plans.manage','manage') AS "canEdit",review.unit_id AS "reviewUnitId",coalesce(c.branch_acknowledged,false) AS "branchAcknowledged"
 FROM app.reward_review_plan_population(wanted_year,app.reward_review_plan_day(wanted_year,NULL))p
 LEFT JOIN reward_plan_year_company c ON c.tenant_id=app.current_tenant_id() AND c.year=wanted_year AND c.company_id=p.company_id
 LEFT JOIN reward_company_exclusion exclusion ON exclusion.tenant_id=app.current_tenant_id() AND exclusion.company_id=p.company_id AND exclusion.year=wanted_year AND exclusion.ended_at IS NULL
 LEFT JOIN pat ON pat.company_id=p.company_id LEFT JOIN reward_company_year_review review ON review.tenant_id=app.current_tenant_id() AND review.year=wanted_year AND review.company_id=p.company_id
 ),
 -- 9f987772: a creator without a seat (CTRO or HR Admin) sees a ready row as 'own-pay' when the viewer's PERSON would be
 -- in that company's review roster at the snapshot (the creator's org-tag and Business unit rule, over the viewer's own
 -- employments only), as 'no-group-rewards' when no whole-group Group Rewards holder could finish its set-up, and an
 -- uploaded-awards row as 'uploaded-group-rewards' (Group Rewards create those reviews).
 snap AS MATERIALIZED(SELECT coalesce((SELECT (settings->>'snapshotDate')::date FROM year_settings),timezone('Asia/Kuala_Lumpur',now())::date) AS d),
 own_pay AS MATERIALIZED(
 SELECT DISTINCT nullif(x.tags->>'companyId','')::uuid AS company_id,CASE WHEN x.tags->>'status'='legacy' THEN x.business_unit_id ELSE nullif(x.tags->>'businessUnitId','')::uuid END AS business_unit_id
 FROM(SELECT a.business_unit_id,app.reward_config_source_org_tags(e.id,snap.d) AS tags FROM snap
  JOIN app_user viewer ON viewer.id=app.current_user_id() AND viewer.tenant_id=app.current_tenant_id() AND viewer.person_id IS NOT NULL
  JOIN employment e ON e.tenant_id=viewer.tenant_id AND e.person_id=viewer.person_id AND e.import_pending_attempt_id IS NULL AND e.hired_on<=snap.d AND(e.terminated_on IS NULL OR e.terminated_on>snap.d)
  JOIN assignment a ON a.employment_id=e.id AND a.tenant_id=e.tenant_id AND a.superseded_at IS NULL AND a.valid_from<=snap.d AND(a.valid_to IS NULL OR a.valid_to>snap.d))x
 WHERE coalesce(x.tags->>'status','pending') IN('legacy','ready')
 ),
 reach AS MATERIALIZED(SELECT app.reward_config_group_rewards_reachable() AS ok)
 SELECT r."companyId",r.company,r."businessUnitId",r."businessUnit",r.revision,r."planVersionId",r."planType",r.reason,r."salaryVersionId",r."bonusVersionId",r."salarySuggestion",r."bonusSuggestion",r.headcount,r."patEntered",
 CASE WHEN r.status='ready' AND r."canEdit" AND NOT coalesce(app.reward_setup_allowed(r."companyId",'manage'),false) THEN
  -- Uploaded awards keep their Group Rewards creator (app.reward_create_uploaded_unit is purpose-owned and seats them).
  CASE WHEN r."planType"='uploaded' THEN 'uploaded-group-rewards'
   WHEN r."planType"<>'standard' THEN r.status
   WHEN EXISTS(SELECT 1 FROM own_pay o WHERE o.company_id=r."companyId" AND o.business_unit_id IS NOT DISTINCT FROM r."businessUnitId") THEN 'own-pay'
   WHEN NOT(SELECT ok FROM reach) THEN 'no-group-rewards' ELSE 'ready' END
 ELSE r.status END,
 r."canEdit",r."reviewUnitId",r."branchAcknowledged"
 FROM rows r
$$;
CREATE OR REPLACE FUNCTION app.reward_review_plan_metadata(wanted_year integer) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
 -- 347ff415: one members read at the grid's day feeds the Business Unit filter and "Companies left out".
 WITH members AS MATERIALIZED(SELECT * FROM app.reward_review_plan_members(wanted_year,app.reward_review_plan_day(wanted_year,NULL)))
 SELECT jsonb_build_object('years',coalesce((SELECT jsonb_agg(year ORDER BY year DESC) FROM reward_plan_year WHERE tenant_id=app.current_tenant_id()),'[]'::jsonb),
 'settings',(SELECT settings FROM reward_plan_year WHERE tenant_id=app.current_tenant_id() AND year=wanted_year),
 'previous',(SELECT jsonb_build_object('year',year,'settings',settings) FROM reward_plan_year WHERE tenant_id=app.current_tenant_id() AND year<wanted_year ORDER BY year DESC LIMIT 1),
 'libraries',coalesce((SELECT jsonb_agg(jsonb_build_object('id',v.id,'libraryId',l.id,'kind',l.kind,'name',l.name,'version',v.revision,'type',CASE WHEN l.kind='bonus' THEN v.data->>'type' END,'bonusType',CASE WHEN l.kind='bonus' THEN v.data->>'type' END,'tags',l.tags,'groupDefault',l.group_default,'previousLibraryId',l.previous_library_id,'year',l.year) ORDER BY l.kind,l.name,v.revision DESC)
 FROM reward_library l JOIN reward_library_version v ON v.tenant_id=l.tenant_id AND v.library_id=l.id WHERE l.tenant_id=app.current_tenant_id() AND l.year=wanted_year AND v.state='confirmed'),'[]'::jsonb),
 'businessUnits',coalesce((SELECT jsonb_agg(jsonb_build_object('id',business_unit_id,'name',business_unit_name) ORDER BY business_unit_name,business_unit_id) FROM(SELECT DISTINCT business_unit_id,business_unit_name FROM members WHERE left_out IS NULL AND business_unit_id IS NOT NULL)b),'[]'::jsonb),
 'excludedCompanies',coalesce((SELECT jsonb_agg(jsonb_build_object('id',company_id,'name',company_name,'reason',left_out) ORDER BY left_out IN('archived','currency','grouping','test','test_demo','alias'),company_name,company_id) FROM members WHERE left_out IS NOT NULL),'[]'::jsonb),
 'activePlanTypes',coalesce((SELECT jsonb_agg(jsonb_build_object('companyId',company_id,'planType',award_type,'reason',reason)) FROM reward_company_exclusion WHERE tenant_id=app.current_tenant_id() AND year=wanted_year AND ended_at IS NULL AND app.reward_config_page_allowed(company_id,'plans.manage','library_view')),'[]'::jsonb),
 'classificationCompanies',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.legal_name) ORDER BY c.legal_name,c.id) FROM company c WHERE c.tenant_id=app.current_tenant_id() AND app.reward_config_page_allowed(c.id,'plans.manage','library_view') AND app.reward_admin(c.id)),'[]'::jsonb),
 'classifications',coalesce((SELECT jsonb_agg(jsonb_build_object('companyId',c.company_id,'disposition',c.disposition,'canonicalCompanyId',CASE WHEN app.reward_admin(c.canonical_company_id) THEN c.canonical_company_id END,'reason',c.reason,'updatedAt',c.updated_at) ORDER BY c.company_id) FROM reward_company_classification c WHERE c.tenant_id=app.current_tenant_id() AND app.reward_config_page_allowed(c.company_id,'plans.manage','library_view') AND app.reward_admin(c.company_id)),'[]'::jsonb),
 'canClassify',EXISTS(SELECT 1 FROM company c WHERE c.tenant_id=app.current_tenant_id() AND app.reward_config_page_allowed(c.id,'plans.manage','library_view') AND app.reward_admin(c.id)),
 'canCreateYear',app.reward_config_page_allowed(NULL,'plans.manage','manage'),'canEdit',app.reward_config_editor_anywhere() AND app.reward_level_rank(app.reward_actor_page_level('plans.manage'))>=3,
 'canCreateReviews',app.reward_setup_allowed(NULL,'manage') OR (app.reward_config_editor_anywhere() AND app.reward_level_rank(app.reward_actor_page_level('plans.manage'))>=3)) WHERE app.reward_config_page_allowed(NULL,'plans.manage','library_view')
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.reward_review_plan_save(p_year integer,p_settings jsonb,p_policy jsonb,p_edits jsonb,p_new_year boolean,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,app AS $$
DECLARE t uuid:=app.current_tenant_id();actor uuid:=app.current_user_id();actor_person uuid;prepared jsonb;result jsonb;plan_day date;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT app.reward_not_viewing_as() OR p_year NOT BETWEEN 2000 AND 2200 OR length(btrim(p_reason)) NOT BETWEEN 10 AND 4000
 OR jsonb_typeof(p_edits)<>'array' OR jsonb_array_length(p_edits)>500 OR p_policy->>'year' IS DISTINCT FROM p_year::text THEN RAISE EXCEPTION 'Invalid Review Plans command' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('access-configuration:'||t::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':review-plan-year:'||p_year,2203));
 IF NOT p_new_year THEN
  SELECT settings,(settings-'snapshotDate')||jsonb_build_object('year',year) INTO p_settings,p_policy FROM reward_plan_year WHERE tenant_id=t AND year=p_year;
  IF p_settings IS NULL THEN RAISE EXCEPTION 'Create the reward year first';END IF;
 END IF;
 -- 347ff415: the grid's own day (app.reward_review_plan_day): an open year follows today's published Group structure.
 plan_day:=app.reward_review_plan_day(p_year,(p_settings->>'snapshotDate')::date);
 SELECT person_id INTO actor_person FROM app_user WHERE tenant_id=t AND id=actor AND archived_at IS NULL AND NOT app.login_blocked(id);
 IF actor_person IS NULL THEN RAISE EXCEPTION 'A person-backed configuration account is required' USING ERRCODE='42501';END IF;
 IF p_new_year THEN
  IF NOT app.reward_config_page_allowed(NULL,'plans.manage','manage') THEN RAISE EXCEPTION 'Whole-group authority required for a reward year' USING ERRCODE='42501';END IF;
  IF EXISTS(SELECT 1 FROM reward_plan_year WHERE tenant_id=t AND year=p_year) THEN RAISE EXCEPTION 'Reward year already exists' USING ERRCODE='23505';END IF;
  IF EXISTS(SELECT company_id FROM app.reward_review_plan_population(p_year,plan_day) EXCEPT SELECT (e->>'companyId')::uuid FROM jsonb_array_elements(p_edits)e) THEN RAISE EXCEPTION 'Reward year must cover every eligible company' USING ERRCODE='40001';END IF;
  INSERT INTO reward_plan_year(tenant_id,year,settings,created_by,created_by_person_id)VALUES(t,p_year,(p_policy-'year')||p_settings,actor,actor_person);
 ELSE
  IF NOT EXISTS(SELECT 1 FROM reward_plan_year WHERE tenant_id=t AND year=p_year) THEN RAISE EXCEPTION 'Create the reward year first';END IF;
 END IF;
 IF(SELECT count(DISTINCT e->>'companyId') FROM jsonb_array_elements(p_edits)e)<>jsonb_array_length(p_edits)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_edits)e LEFT JOIN reward_plan_year_company c ON c.tenant_id=t AND c.year=p_year AND c.company_id=(e->>'companyId')::uuid
 WHERE NOT app.reward_config_page_allowed((e->>'companyId')::uuid,'plans.manage','manage') OR coalesce(c.revision,0)<>(e->>'expectedRevision')::integer
 OR e->>'planType' NOT IN('standard','uploaded','no_awards') OR e->>'planType'='no_awards' AND length(btrim(e->>'reason'))<10
 OR NOT EXISTS(SELECT 1 FROM app.reward_review_plan_population(p_year,plan_day)p WHERE p.company_id=(e->>'companyId')::uuid)) THEN RAISE EXCEPTION 'Review Plans changed or are outside your scope' USING ERRCODE='40001';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_edits)e CROSS JOIN LATERAL(VALUES('salary',e->>'salaryVersionId'),('bonus',e->>'bonusVersionId'))choice(kind,id)
 WHERE choice.id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM reward_library_version v JOIN reward_library l ON l.tenant_id=v.tenant_id AND l.id=v.library_id
 WHERE v.tenant_id=t AND v.id=choice.id::uuid AND v.state='confirmed' AND l.kind=choice.kind AND l.year=p_year AND(choice.kind<>'bonus' OR v.data->>'type'<>'branch' OR(e->>'branchAcknowledged')::boolean))) THEN RAISE EXCEPTION 'Choose active libraries for this year and confirm branch factors' USING ERRCODE='22023';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_edits)e JOIN reward_company_year_review r ON r.tenant_id=t AND r.year=p_year AND r.company_id=(e->>'companyId')::uuid
 JOIN reward_unit u ON u.tenant_id=t AND u.id=r.unit_id JOIN reward_plan_year_company c ON c.tenant_id=t AND c.year=p_year AND c.company_id=r.company_id
 WHERE u.status IN('approved','posted','withdrawn','rejected') AND (c.salary_version_id IS DISTINCT FROM (e->>'salaryVersionId')::uuid OR c.bonus_version_id IS DISTINCT FROM(e->>'bonusVersionId')::uuid OR c.plan_type IS DISTINCT FROM e->>'planType')) THEN RAISE EXCEPTION 'Final approved reviews are locked' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_edits)e JOIN reward_company_year_review r ON r.tenant_id=t AND r.year=p_year AND r.company_id=(e->>'companyId')::uuid JOIN reward_plan_year_company c ON c.tenant_id=r.tenant_id AND c.year=r.year AND c.company_id=r.company_id
 WHERE c.plan_type IS DISTINCT FROM e->>'planType' OR e->>'salaryVersionId' IS NULL OR e->>'bonusVersionId' IS NULL) THEN RAISE EXCEPTION 'An existing review needs its current plan type and both library choices';END IF;
 -- One set generates identities. Subsequent statements insert complete immutable versions, never edit old ones.
 SELECT coalesce(jsonb_agg(e||jsonb_build_object('groupId',CASE WHEN cardinality(old.company_ids)=1 THEN old.group_id ELSE gen_random_uuid() END,'versionId',gen_random_uuid(),'previousVersionId',c.plan_version_id,'businessUnitId',p.business_unit_id,'name',left('Review plan '||p_year||' · '||p.company_id::text,100),
 'nextRevision',CASE WHEN cardinality(old.company_ids)=1 THEN g.revision+1 ELSE 1 END,'newGroup',coalesce(cardinality(old.company_ids)<>1,true),
 'ready',e->>'planType'<>'no_awards' AND e->>'salaryVersionId' IS NOT NULL AND e->>'bonusVersionId' IS NOT NULL AND(e->>'salaryReviewed')::boolean AND(e->>'bonusReviewed')::boolean AND EXISTS(SELECT 1 FROM reward_pat_version pat WHERE pat.tenant_id=t AND pat.year=p_year AND pat.company_id=p.company_id AND pat.state='confirmed' AND (pat.inputs->>'targetCents')::numeric>0 AND coalesce(pat.inputs->>'actualCents',pat.inputs->>'forecastCents') IS NOT NULL)
 )),'[]'::jsonb) INTO prepared FROM jsonb_array_elements(p_edits)e
 JOIN app.reward_review_plan_population(p_year,plan_day)p ON p.company_id=(e->>'companyId')::uuid
 LEFT JOIN reward_plan_year_company c ON c.tenant_id=t AND c.year=p_year AND c.company_id=p.company_id
 LEFT JOIN reward_plan_setup old ON old.tenant_id=t AND old.version_id=c.plan_version_id LEFT JOIN reward_policy_group g ON g.tenant_id=t AND g.id=old.group_id;
 -- 347ff415: a company the year holds without a Business Unit cannot be bound to a plan target until it has one.
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(prepared)e WHERE e->>'businessUnitId' IS NULL) THEN RAISE EXCEPTION 'Set up the company''s Business Unit in the Group structure first' USING ERRCODE='22023';END IF;
 INSERT INTO app.reward_review_plan_write_lease VALUES(t,txid_current()) ON CONFLICT DO NOTHING;
 INSERT INTO reward_policy_group(id,tenant_id,name,revision,current_version_id,created_by)
 SELECT(e->>'groupId')::uuid,t,e->>'name',(e->>'nextRevision')::integer,(e->>'versionId')::uuid,actor FROM jsonb_array_elements(prepared)e WHERE(e->>'newGroup')::boolean;
 INSERT INTO reward_policy_group_version(id,tenant_id,group_id,revision,name,policy,policy_digest,created_by)
 SELECT(e->>'versionId')::uuid,t,(e->>'groupId')::uuid,(e->>'nextRevision')::integer,e->>'name',p_policy,encode(sha256(convert_to(p_policy::text,'UTF8')),'hex'),actor FROM jsonb_array_elements(prepared)e;
 INSERT INTO reward_policy_group_target(tenant_id,version_id,company_id,business_unit_id)
 SELECT t,(e->>'versionId')::uuid,(e->>'companyId')::uuid,(e->>'businessUnitId')::uuid FROM jsonb_array_elements(prepared)e;
 UPDATE reward_policy_group g SET current_version_id=(e->>'versionId')::uuid,revision=(e->>'nextRevision')::integer FROM jsonb_array_elements(prepared)e WHERE g.tenant_id=t AND g.id=(e->>'groupId')::uuid AND NOT(e->>'newGroup')::boolean;
 INSERT INTO reward_plan_setup(tenant_id,version_id,group_id,year,company_ids,cycle_name,snapshot_date,bindings,state,created_by,created_by_person_id,contributor_ids,contributor_person_ids,previous_plan_version_id,approved_by,approved_by_person_id,approved_at,reason)
 SELECT t,(e->>'versionId')::uuid,(e->>'groupId')::uuid,p_year,ARRAY[(e->>'companyId')::uuid],'Rewards '||p_year,(p_settings->>'snapshotDate')::date,
 jsonb_build_array(jsonb_build_object('companyId',e->>'companyId','businessUnitId',e->>'businessUnitId','salaryVersionId',e->>'salaryVersionId','bonusVersionId',e->>'bonusVersionId','branchAcknowledged',(e->>'branchAcknowledged')::boolean)),
 CASE WHEN(e->>'ready')::boolean THEN 'approved' ELSE 'draft' END,actor,actor_person,ARRAY[actor],ARRAY[actor_person],(e->>'previousVersionId')::uuid,
 CASE WHEN(e->>'ready')::boolean THEN actor END,CASE WHEN(e->>'ready')::boolean THEN actor_person END,CASE WHEN(e->>'ready')::boolean THEN now() END,p_reason FROM jsonb_array_elements(prepared)e;
 INSERT INTO reward_plan_year_company(tenant_id,year,company_id,plan_version_id,salary_version_id,bonus_version_id,plan_type,reason,salary_reviewed,bonus_reviewed,branch_acknowledged,salary_source,bonus_source)
 SELECT t,p_year,(e->>'companyId')::uuid,(e->>'versionId')::uuid,(e->>'salaryVersionId')::uuid,(e->>'bonusVersionId')::uuid,e->>'planType',coalesce(e->>'reason',''),(e->>'salaryReviewed')::boolean,(e->>'bonusReviewed')::boolean,(e->>'branchAcknowledged')::boolean,coalesce(e->>'salarySource','none'),coalesce(e->>'bonusSource','none') FROM jsonb_array_elements(prepared)e
 ON CONFLICT(tenant_id,year,company_id) DO UPDATE SET plan_version_id=excluded.plan_version_id,salary_version_id=excluded.salary_version_id,bonus_version_id=excluded.bonus_version_id,plan_type=excluded.plan_type,reason=excluded.reason,salary_reviewed=excluded.salary_reviewed,bonus_reviewed=excluded.bonus_reviewed,branch_acknowledged=excluded.branch_acknowledged,revision=reward_plan_year_company.revision+1,updated_at=now();
 INSERT INTO reward_plan_company(tenant_id,company_id,year,plan_version_id,salary_version_id,bonus_version_id)
 SELECT t,(e->>'companyId')::uuid,p_year,(e->>'versionId')::uuid,(e->>'salaryVersionId')::uuid,(e->>'bonusVersionId')::uuid FROM jsonb_array_elements(prepared)e WHERE(e->>'ready')::boolean
 ON CONFLICT(tenant_id,company_id,year) DO UPDATE SET plan_version_id=excluded.plan_version_id,salary_version_id=excluded.salary_version_id,bonus_version_id=excluded.bonus_version_id;
 UPDATE reward_company_exclusion old SET ended_at=now(),ended_by=actor,end_reason=left(p_reason,2000)
 FROM jsonb_array_elements(prepared)e WHERE old.tenant_id=t AND old.year=p_year AND old.company_id=(e->>'companyId')::uuid AND old.ended_at IS NULL
 AND(e->>'planType'='standard' OR old.award_type IS DISTINCT FROM e->>'planType');
 INSERT INTO reward_company_exclusion(tenant_id,company_id,year,reason,created_by,award_type)
 SELECT t,(e->>'companyId')::uuid,p_year,left(CASE WHEN length(btrim(coalesce(e->>'reason','')))>=10 THEN e->>'reason' ELSE p_reason END,2000),actor,e->>'planType'
 FROM jsonb_array_elements(prepared)e WHERE e->>'planType'<>'standard' AND NOT EXISTS(SELECT 1 FROM reward_company_exclusion old WHERE old.tenant_id=t AND old.year=p_year AND old.company_id=(e->>'companyId')::uuid AND old.ended_at IS NULL AND old.award_type=e->>'planType');
 DELETE FROM app.reward_review_plan_write_lease WHERE tenant_id=t AND xact_id=txid_current();
 RETURN prepared;
END $$;
