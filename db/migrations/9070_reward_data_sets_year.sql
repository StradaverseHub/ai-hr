-- Board 5932fc04 (plan revision 2): Data Centre › Data sets without a running annual review. Allocated 9070.
-- app.reward_data_check returns NULL when the viewer can see no live annual review (vis_units, 8410), so once the only
-- review of an installation was withdrawn the Data sets and Data check tabs disappeared. The data Rewards runs on (the
-- salary structure first) has to be maintained before a review exists. This adds a year-scoped read for the Data sets
-- tab that does not depend on any review:
--  - admitted for the people who maintain the salary structure (the Salary structures row at Manage, group-wide) and for
--    the Data check's own actors (Cycle readiness, app.reward_cycle_readiness_allowed); the caller adds the Data Centre
--    page row (datacentre.view) in the same statement, as it does for the Data check. A PBP's access is unchanged;
--  - the reward year is the one asked for when it is this year or one of the 2 previous years (Kuala Lumpur date),
--    otherwise this year;
--  - ratings counts come from the year's live annual reviews (none: zeros), counts only, no name and no pay figure.
-- One set-based statement, no per-company or per-row loop, no lock, no table, column, policy or data change.
-- app.reward_data_check and the salary structure writers (app.reward_matrix_save and the library save, year-scoped
-- already) are unchanged: there is no second writer.
CREATE FUNCTION app.reward_data_sets(p_year integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); me uuid:=app.current_user_id(); my_person uuid; this_year integer; y integer; can_act boolean; result jsonb;
BEGIN
 IF t IS NULL OR me IS NULL THEN RETURN NULL; END IF;
 can_act:=coalesce(app.reward_cycle_readiness_allowed(),false);
 IF NOT (can_act OR coalesce(app.reward_full_config_admin(),false)
  OR coalesce(app.reward_config_page_allowed(NULL,'salary.view','manage'),false)) THEN RETURN NULL; END IF;
 SELECT au.person_id INTO my_person FROM public.app_user au WHERE au.id=me AND au.tenant_id=t;
 this_year:=extract(year FROM (now() AT TIME ZONE 'Asia/Kuala_Lumpur'))::integer;
 y:=CASE WHEN p_year BETWEEN this_year-2 AND this_year THEN p_year ELSE this_year END;
 WITH u AS (SELECT u.id,u.company_id,u.business_unit_id,u.policy FROM public.reward_unit u JOIN public.reward_cycle c ON c.id=u.cycle_id AND c.tenant_id=u.tenant_id
   WHERE u.tenant_id=t AND c.year=y AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')
    AND NOT EXISTS(SELECT 1 FROM public.reward_uploaded_review x WHERE x.unit_id=u.id AND x.tenant_id=t)),
 e AS (SELECT x.facts,x.source->>'leftOn' IS NOT NULL AND (u.policy->>'activeAsOf' IS NULL OR x.source->>'leftOn'<=u.policy->>'activeAsOf') AS left_review
   FROM public.reward_entry x JOIN u ON u.id=x.unit_id WHERE x.tenant_id=t AND (x.source->>'personId') IS DISTINCT FROM my_person::text)
 SELECT jsonb_build_object('year',y,'years',jsonb_build_array(this_year,this_year-1,this_year-2),'canAct',can_act,
  'erCases',coalesce(app.reward_er_case_allowed(),false),
  'reviews',(SELECT count(*) FROM u),'companies',(SELECT count(DISTINCT u.company_id) FROM u),
  'people',(SELECT count(*) FILTER(WHERE NOT e.left_review) FROM e),
  'rated',(SELECT count(*) FILTER(WHERE NOT e.left_review AND coalesce(e.facts->>'talent','')<>'' AND coalesce(e.facts->>'performance','')<>'') FROM e)) INTO result;
 RETURN result;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_data_sets(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_data_sets(integer) TO ai_hr_app;
