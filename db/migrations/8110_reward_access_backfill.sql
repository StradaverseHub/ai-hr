-- Board b47378d2: the one-off move of the current cycle's review-by-review access (reward_member rows with source
-- 'access') to Organisation & route seats and Access scope grants. This migration only installs the step; it changes no
-- row. The step is run, per tenant and cycle, by scripts/rewards-access-backfill.ts (dry run by default; --apply writes),
-- and its result is verified separately (the script re-reads and prints the counts and the conflicts).
--  * Company CEO per company and BU CEO per Business Unit: where every eligible seat of the scope names the same person and
--    Organisation & route names nobody else, that person is named there (an active employment of theirs, the company's
--    first). Two or more different people, a different person already named, or no active employment is a conflict.
--  * PBP and Payroll: one grant per person and role for the companies they hold today (never the whole group: nobody gets
--    wider access automatically). The BU CEO's authorised proxy: one grant per proxy and person covered, for the
--    Business Units held, ending on the latest end date. A live grant already present is left as it is.
--  * Group Rewards, CTRO and Executive Chairman seats are not converted (whole-group access is granted on purpose).
--  * Conflicts are kept in reward_access_backfill_conflict (replaced on every apply for that cycle) for Group Rewards to
--    settle; earlier cycles are untouched. After writing, the cycle is projected (matching 'access' rows are adopted).
-- New table: RLS on, no policy, no application grant (7630 pattern). Owner-only functions; one read definer for the page.
CREATE TABLE public.reward_access_backfill_conflict(
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 cycle_id uuid NOT NULL,
 seq integer NOT NULL,
 kind text NOT NULL CHECK(kind IN('several-people','named-differently','no-employment')),
 seat text NOT NULL CHECK(seat IN('bu','bg')),
 scope_id uuid NOT NULL,
 people jsonb NOT NULL DEFAULT '[]',
 recorded_at timestamp with time zone NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,cycle_id,seq),
 FOREIGN KEY(tenant_id,cycle_id) REFERENCES public.reward_cycle(tenant_id,id)
);
--> statement-breakpoint
ALTER TABLE public.reward_access_backfill_conflict ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_access_backfill_conflict FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The plan for one cycle of the current tenant, computed from the eligible 'access' seats of its open annual reviews.
CREATE FUNCTION app.reward_access_backfill_plan(p_cycle uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH t AS (SELECT app.current_tenant_id() AS id,(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS day),
 seat AS (
  SELECT m.user_id,m.role,m.covers_user_id,m.valid_from,m.valid_to,u.company_id,u.business_unit_id,a.person_id,p.full_name
  FROM public.reward_member m,t
  JOIN public.reward_unit u ON u.tenant_id=t.id
  JOIN public.app_user a ON a.tenant_id=t.id
  LEFT JOIN public.person p ON p.id=a.person_id AND p.tenant_id=t.id
  WHERE m.tenant_id=t.id AND u.id=m.unit_id AND a.id=m.user_id AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL
   AND u.status IN('draft','bg','gr','ctro','ec') AND m.source='access' AND app.reward_member_eligible_internal(m.id)),
 named AS (
  SELECT 'bu'::text AS seat,s.company_id AS scope_id,s.company_id,s.person_id,s.full_name FROM seat s WHERE s.role='bu' AND s.covers_user_id IS NULL
  UNION SELECT 'bg',s.business_unit_id,s.company_id,s.person_id,s.full_name FROM seat s WHERE s.role='bg' AND s.covers_user_id IS NULL),
 scope AS (
  SELECT n.seat,n.scope_id,min(n.company_id::text)::uuid AS company_id,count(DISTINCT n.person_id) AS people,
   (array_agg(DISTINCT n.person_id))[1] AS person_id,
   jsonb_agg(DISTINCT jsonb_build_object('name',coalesce(n.full_name,'—'))) AS names
  FROM named n GROUP BY n.seat,n.scope_id),
 current_seat AS (
  SELECT s.seat,s.scope_id,e.person_id,p.full_name FROM public.reward_org_seat s,t
  JOIN public.employment e ON e.tenant_id=t.id JOIN public.person p ON p.tenant_id=t.id
  WHERE s.tenant_id=t.id AND s.cycle_id=p_cycle AND e.id=s.employment_id AND p.id=e.person_id),
 resolved AS (
  SELECT sc.*,cs.person_id AS current_person,cs.full_name AS current_name,
   (SELECT e.id FROM public.employment e,t WHERE e.tenant_id=t.id AND e.person_id=sc.person_id AND e.blacklisted_at IS NULL AND e.hired_on<=t.day
     AND (least(e.resignation_date,e.last_working_date,e.terminated_on) IS NULL OR t.day<=least(e.resignation_date,e.last_working_date,e.terminated_on))
    ORDER BY (e.company_id=sc.company_id) DESC,e.hired_on DESC,e.id LIMIT 1) AS employment_id
  FROM scope sc LEFT JOIN current_seat cs ON cs.seat=sc.seat AND cs.scope_id=sc.scope_id),
 proxies AS (
  SELECT s.user_id,s.covers_user_id,array_agg(DISTINCT s.business_unit_id ORDER BY s.business_unit_id) AS units,min(s.valid_from) AS valid_from,max(s.valid_to) AS valid_to
  FROM seat s WHERE s.role='bg' AND s.covers_user_id IS NOT NULL AND s.valid_to IS NOT NULL GROUP BY s.user_id,s.covers_user_id),
 companies AS (
  SELECT s.user_id,s.role,array_agg(DISTINCT s.company_id ORDER BY s.company_id) AS company_ids,min(s.valid_from) AS valid_from,
   CASE WHEN bool_or(s.valid_to IS NULL) THEN NULL ELSE max(s.valid_to) END AS valid_to
  FROM seat s WHERE s.role IN('pbp','payroll') GROUP BY s.user_id,s.role)
 SELECT jsonb_build_object(
  'orgSeats',coalesce((SELECT jsonb_agg(jsonb_build_object('seat',r.seat,'scopeId',r.scope_id,'employmentId',r.employment_id) ORDER BY r.seat,r.scope_id)
    FROM resolved r WHERE r.people=1 AND r.employment_id IS NOT NULL AND r.current_person IS NULL),'[]'),
  'alreadyNamed',(SELECT count(*) FROM resolved r WHERE r.people=1 AND r.current_person=r.person_id),
  'grants',coalesce((SELECT jsonb_agg(x ORDER BY x->>'role',x->>'userId') FROM (
    SELECT jsonb_build_object('userId',c.user_id,'role',c.role,'coversUserId',NULL,'companyIds',to_jsonb(c.company_ids),'unitIds','[]'::jsonb,'validFrom',c.valid_from,'validTo',c.valid_to) AS x
    FROM companies c,t WHERE NOT EXISTS(SELECT 1 FROM public.reward_scope_grant g WHERE g.tenant_id=t.id AND g.cycle_id=p_cycle AND g.user_id=c.user_id AND g.role=c.role AND g.status<>'revoked')
    UNION ALL
    SELECT jsonb_build_object('userId',p.user_id,'role','bg','coversUserId',p.covers_user_id,'companyIds','[]'::jsonb,'unitIds',to_jsonb(p.units),'validFrom',p.valid_from,'validTo',p.valid_to)
    FROM proxies p,t WHERE NOT EXISTS(SELECT 1 FROM public.reward_scope_grant g WHERE g.tenant_id=t.id AND g.cycle_id=p_cycle AND g.user_id=p.user_id AND g.role='bg' AND g.covers_user_id=p.covers_user_id AND g.status<>'revoked')) y),'[]'),
  'conflicts',coalesce((SELECT jsonb_agg(jsonb_build_object('kind',k.kind,'seat',k.seat,'scopeId',k.scope_id,'people',k.people) ORDER BY k.seat,k.scope_id,k.kind) FROM (
    SELECT 'several-people' AS kind,r.seat,r.scope_id,r.names AS people FROM resolved r WHERE r.people>1
    UNION ALL SELECT 'named-differently',r.seat,r.scope_id,r.names||jsonb_build_array(jsonb_build_object('name',r.current_name,'organisation',true)) FROM resolved r WHERE r.people=1 AND r.current_person IS NOT NULL AND r.current_person<>r.person_id
    UNION ALL SELECT 'no-employment',r.seat,r.scope_id,r.names FROM resolved r WHERE r.people=1 AND r.current_person IS NULL AND r.employment_id IS NULL) k),'[]'))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_access_backfill_plan(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Apply the plan (p_apply) or only return it. p_actor is the administrator recorded on the seats and grants written.
CREATE FUNCTION app.reward_access_backfill(p_cycle uuid,p_actor uuid,p_apply boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); plan jsonb; seats integer:=0; grants integer:=0; projected integer:=0;
BEGIN
 IF t IS NULL OR p_cycle IS NULL OR NOT EXISTS(SELECT 1 FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t) THEN RAISE EXCEPTION 'Reward cycle not found' USING ERRCODE='22023'; END IF;
 IF p_apply AND NOT EXISTS(SELECT 1 FROM public.app_user a WHERE a.id=p_actor AND a.tenant_id=t) THEN RAISE EXCEPTION 'A recorded administrator of this tenant is required' USING ERRCODE='22023'; END IF;
 IF p_apply THEN PERFORM app.access_workforce_write_lock(); PERFORM 1 FROM public.reward_cycle c WHERE c.id=p_cycle AND c.tenant_id=t FOR UPDATE; END IF;
 plan:=app.reward_access_backfill_plan(p_cycle);
 IF NOT p_apply THEN RETURN plan||jsonb_build_object('applied',false); END IF;
 INSERT INTO public.reward_org_seat(tenant_id,cycle_id,seat,scope_id,employment_id,updated_by)
 SELECT t,p_cycle,x.seat,x."scopeId",x."employmentId",p_actor FROM jsonb_to_recordset(plan->'orgSeats') x(seat text,"scopeId" uuid,"employmentId" uuid)
 ON CONFLICT(tenant_id,cycle_id,seat,scope_id) DO NOTHING;
 GET DIAGNOSTICS seats=ROW_COUNT;
 INSERT INTO public.reward_scope_grant(tenant_id,cycle_id,user_id,role,covers_user_id,whole_group,company_ids,business_unit_ids,valid_from,valid_to,status,reason,updated_by)
 SELECT t,p_cycle,x."userId",x.role,x."coversUserId",false,ARRAY(SELECT jsonb_array_elements_text(x."companyIds")::uuid),ARRAY(SELECT jsonb_array_elements_text(x."unitIds")::uuid),
  x."validFrom",x."validTo",'active','Gathered from review-by-review access when access moved to company scope (b47378d2)',p_actor
 FROM jsonb_to_recordset(plan->'grants') x("userId" uuid,role text,"coversUserId" uuid,"companyIds" jsonb,"unitIds" jsonb,"validFrom" date,"validTo" date)
 ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS grants=ROW_COUNT;
 DELETE FROM public.reward_access_backfill_conflict WHERE tenant_id=t AND cycle_id=p_cycle;
 INSERT INTO public.reward_access_backfill_conflict(tenant_id,cycle_id,seq,kind,seat,scope_id,people)
 SELECT t,p_cycle,x.n::integer,x.v->>'kind',x.v->>'seat',(x.v->>'scopeId')::uuid,x.v->'people' FROM jsonb_array_elements(plan->'conflicts') WITH ORDINALITY x(v,n);
 projected:=app.reward_access_project(t,p_cycle,NULL);
 INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
 VALUES(t,'reward-access',p_cycle,'reward-access.scope-backfill','user',p_actor,jsonb_build_object('orgSeats',seats,'grants',grants,'projected',projected,
  'conflicts',jsonb_array_length(plan->'conflicts')));
 RETURN plan||jsonb_build_object('applied',true,'orgSeatsWritten',seats,'grantsWritten',grants,'projected',projected);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_access_backfill(uuid,uuid,boolean) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The conflicts of a cycle for the Access Users banner (people who manage access in the cycle; names only).
CREATE FUNCTION app.reward_access_backfill_conflicts(p_cycle uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('kind',k.kind,'seat',k.seat,'scopeId',k.scope_id,
   'scopeName',CASE WHEN k.seat='bg' THEN (SELECT coalesce(nullif(trim(b.name),''),b.code) FROM public.business_unit b WHERE b.id=k.scope_id AND b.tenant_id=k.tenant_id)
    ELSE (SELECT c.legal_name FROM public.company c WHERE c.id=k.scope_id AND c.tenant_id=k.tenant_id) END,'people',k.people) ORDER BY k.seq),'[]')
 FROM public.reward_access_backfill_conflict k
 WHERE k.tenant_id=app.current_tenant_id() AND k.cycle_id=p_cycle AND coalesce(app.reward_not_viewing_as(),false)
  AND (coalesce(app.reward_full_config_admin(),false) OR coalesce(app.is_group_admin(),false)
   OR EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=k.tenant_id AND u.cycle_id=p_cycle AND u.deleted_at IS NULL AND app.reward_access_manage(u.id)))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_access_backfill_conflicts(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_access_backfill_conflicts(uuid) TO ai_hr_app;
