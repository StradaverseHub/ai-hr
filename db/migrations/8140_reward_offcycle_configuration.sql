-- Board c0085e6b (approved 2 December 2026): Off-cycle set-up moves to Configuration › Eligibility & dates.
--
-- 1. app.reward_offcycle_config_allowed(): the one off-cycle set-up authority. Today's whole-group Group Rewards set-up
--    (app.reward_setup_allowed(NULL,'manage')) OR the shared full set-up predicate (app.reward_full_config_admin(), 8050:
--    Group Rewards, CTRO and HR Admin for the whole group, or a group administrator), never while viewing as someone
--    else. Company-scoped roles keep today's rights (they never held the whole-group set-up authority).
-- 2. app.reward_offcycle_year_save (5540) restated: that authority, and earlier reward years are read-only (a cycle with
--    a later-year cycle that has a year-end review is refused). Body otherwise unchanged.
-- 3. app.reward_offcycle_cycle_readiness and app.reward_offcycle_balances (5540) restated: the full set-up predicate is
--    ORed into their whole-group reader check. Bodies otherwise unchanged.
-- 4. app.reward_offcycle_rules(cycle, day): the stored off-cycle rules the request path enforces in place of fixed
--    values: the cycle's Executive Chairman threshold grade and the saved off-cycle blocked windows of the cycles of the
--    day's year and the year before (dates and a grade only; no pay). Unsaved years keep today's 1 October - 31 January.
-- 5. app.reward_offcycle_section(cycle): the Off-cycle section of Eligibility & dates in one statement: year-end
--    readiness counts, the open state and mid-year window, the earliest posted effective date (budget year), whether a
--    later reward year exists (read-only), whether the reader may change it, and each company's starting balance
--    (app.reward_offcycle_balances' frozen year-end remainder, its own visibility rules).
-- 6. app.reward_offcycle_opened_recipients(event): the Company CEOs told that the off-cycle year opened. One
--    'reward-offcycle.opened' event is written per company with a posted year-end review (packs/rewards/service.ts);
--    its recipients are the active Company CEO seat holders of that company's posted year-end review of the cycle, one
--    employment per person, never the person who opened it, never another tenant.
--
-- No table, policy or row changes. Restated functions keep their signature, SECURITY DEFINER, search path and grants.

CREATE FUNCTION app.reward_offcycle_config_allowed() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.current_tenant_id() IS NOT NULL AND app.current_user_id() IS NOT NULL AND coalesce(app.reward_not_viewing_as(),false)
  AND (coalesce(app.reward_setup_allowed(NULL,'manage'),false) OR coalesce(app.reward_full_config_admin(),false))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_offcycle_config_allowed() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_offcycle_config_allowed() TO ai_hr_app;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.reward_offcycle_year_save(wanted_cycle uuid,expected_revision integer,wanted_from date,wanted_to date) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();actor uuid:=app.current_user_id();current_revision integer;open_reviews integer;posted_reviews integer;
BEGIN
 IF t IS NULL OR actor IS NULL OR NOT coalesce(app.reward_offcycle_config_allowed(),false) THEN
  RAISE EXCEPTION 'Group Rewards configuration authority required' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.reward_cycle c WHERE c.id=wanted_cycle AND c.tenant_id=t) THEN RAISE EXCEPTION 'Reward cycle not found' USING ERRCODE='42501'; END IF;
 -- c0085e6b: earlier reward years can be viewed but not changed.
 IF EXISTS(SELECT 1 FROM public.reward_cycle w JOIN public.reward_cycle c ON c.tenant_id=w.tenant_id AND c.year>w.year
  WHERE w.id=wanted_cycle AND w.tenant_id=t
   AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=c.tenant_id AND u.cycle_id=c.id AND u.kind='annual' AND u.deleted_at IS NULL)) THEN
  RAISE EXCEPTION 'Earlier reward years are read-only.' USING ERRCODE='42501';
 END IF;
 IF (wanted_from IS NULL)<>(wanted_to IS NULL) OR wanted_from>wanted_to THEN RAISE EXCEPTION 'Enter both mid-year window dates, the start on or before the end.' USING ERRCODE='22023'; END IF;
 -- One writer at a time per cycle.
 PERFORM pg_advisory_xact_lock(hashtextextended('reward-offcycle-year:'||t::text||':'||wanted_cycle::text,0));
 SELECT revision INTO current_revision FROM public.reward_offcycle_year WHERE tenant_id=t AND cycle_id=wanted_cycle;
 IF coalesce(current_revision,0)<>expected_revision THEN RAISE EXCEPTION 'Off-cycle settings changed. Reload before saving.' USING ERRCODE='40001'; END IF;
 IF current_revision IS NULL THEN
  SELECT count(*) FILTER (WHERE u.status<>'posted'),count(*) FILTER (WHERE u.status='posted') INTO open_reviews,posted_reviews
   FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=wanted_cycle AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected');
  IF posted_reviews=0 OR open_reviews>0 THEN
   RAISE EXCEPTION 'Every year-end review must finish EC approval and the payroll hand-off before the off-cycle year opens.' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.reward_offcycle_year(tenant_id,cycle_id,opened_by,midyear_from,midyear_to,updated_by) VALUES(t,wanted_cycle,actor,wanted_from,wanted_to,actor);
  RETURN 1;
 END IF;
 UPDATE public.reward_offcycle_year SET midyear_from=wanted_from,midyear_to=wanted_to,revision=revision+1,updated_by=actor,updated_at=now()
  WHERE tenant_id=t AND cycle_id=wanted_cycle;
 RETURN current_revision+1;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_offcycle_year_save(uuid,integer,date,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_offcycle_year_save(uuid,integer,date,date) TO ai_hr_app;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.reward_offcycle_cycle_readiness(wanted_cycle uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT CASE WHEN app.current_user_id() IS NULL OR NOT (coalesce(app.reward_setup_allowed(NULL,'manage'),false) OR coalesce(app.reward_full_config_admin(),false)) THEN NULL ELSE jsonb_build_object(
  'posted',count(*) FILTER (WHERE u.status='posted'),'open',count(*) FILTER (WHERE u.status<>'posted'),
  'companies',count(DISTINCT u.company_id) FILTER (WHERE u.status='posted')) END
 FROM public.reward_unit u WHERE u.tenant_id=app.current_tenant_id() AND u.cycle_id=wanted_cycle AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected');
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_offcycle_cycle_readiness(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_offcycle_cycle_readiness(uuid) TO ai_hr_app;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.reward_offcycle_balances(wanted_cycle uuid) RETURNS TABLE(company_id uuid,frozen_cents bigint,held_cents bigint,consumed_cents bigint,available_cents bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH parent AS (
  SELECT p.id,p.company_id,(p.funding_cents->>'standard')::bigint+(p.funding_cents->>'h')::bigint AS frozen FROM public.reward_unit p
  WHERE p.tenant_id=app.current_tenant_id() AND p.cycle_id=wanted_cycle AND p.kind='annual' AND p.status='posted' AND p.deleted_at IS NULL
 ), whole AS (SELECT coalesce(app.reward_setup_allowed(NULL,'manage'),false) OR coalesce(app.reward_full_config_admin(),false) AS allowed), visible AS (
  SELECT DISTINCT p.company_id FROM parent p,whole w
  WHERE app.current_user_id() IS NOT NULL AND (w.allowed OR EXISTS(SELECT 1 FROM app.reward_roles(p.id) r WHERE r IN('bu','bg','gr','ctro','ec')))
 ), funded AS (SELECT p.company_id,sum(p.frozen)::bigint AS frozen FROM parent p GROUP BY p.company_id
 ), used AS (
  SELECT c.company_id,
   coalesce(sum((c.reserved_cents->>'standard')::bigint+(c.reserved_cents->>'h')::bigint) FILTER (WHERE c.status IN('bg','gr','ctro','ec','approved')),0)::bigint AS held,
   coalesce(sum((c.reserved_cents->>'standard')::bigint+(c.reserved_cents->>'h')::bigint) FILTER (WHERE c.status='posted'),0)::bigint AS consumed
  FROM public.reward_unit c JOIN parent p ON p.id=c.parent_unit_id
  WHERE c.tenant_id=app.current_tenant_id() AND c.kind<>'annual' AND c.deleted_at IS NULL GROUP BY c.company_id
 )
 SELECT v.company_id,f.frozen,coalesce(u.held,0),coalesce(u.consumed,0),greatest(0,f.frozen-coalesce(u.held,0)-coalesce(u.consumed,0))
 FROM visible v JOIN funded f ON f.company_id=v.company_id LEFT JOIN used u ON u.company_id=v.company_id
 ORDER BY v.company_id;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_offcycle_balances(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_offcycle_balances(uuid) TO ai_hr_app;
--> statement-breakpoint

-- The stored rules the off-cycle request path enforces. Dates and a grade only. Any signed-in reader of the tenant: the
-- request path checks the request's own seats and capability before it acts on them.
CREATE FUNCTION app.reward_offcycle_rules(wanted_cycle uuid,wanted_day date) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT CASE WHEN app.current_tenant_id() IS NULL OR app.current_user_id() IS NULL OR wanted_day IS NULL THEN NULL ELSE jsonb_build_object(
  'ecGrade',(SELECT (s.settings->>'offcycleEcGrade')::integer FROM public.reward_cycle_setting s WHERE s.tenant_id=app.current_tenant_id() AND s.cycle_id=wanted_cycle),
  'windows',(SELECT coalesce(jsonb_agg(jsonb_build_object('year',c.year,'from',s.settings->>'offcycleBlockedFrom','to',s.settings->>'offcycleBlockedTo') ORDER BY c.year,c.id),'[]'::jsonb)
   FROM public.reward_cycle c JOIN public.reward_cycle_setting s ON s.tenant_id=c.tenant_id AND s.cycle_id=c.id
   WHERE c.tenant_id=app.current_tenant_id() AND c.year BETWEEN extract(year FROM wanted_day)::integer-1 AND extract(year FROM wanted_day)::integer)) END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_offcycle_rules(uuid,date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_offcycle_rules(uuid,date) TO ai_hr_app;
--> statement-breakpoint

-- Eligibility & dates › Off-cycle, one statement. Readers of Eligibility & dates (app.reward_org_view_allowed) or of the
-- off-cycle set-up; anyone else reads NULL. Balances follow app.reward_offcycle_balances' own visibility.
CREATE FUNCTION app.reward_offcycle_section(wanted_cycle uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
 WITH gate AS (
  SELECT app.current_tenant_id() AS t,coalesce(app.reward_offcycle_config_allowed(),false) AS edit,
   app.current_user_id() IS NOT NULL AND (coalesce(app.reward_org_view_allowed(),false) OR coalesce(app.reward_offcycle_config_allowed(),false)) AS view
 ), cy AS (
  SELECT c.id,c.year,c.tenant_id FROM public.reward_cycle c JOIN gate g ON g.view AND c.tenant_id=g.t WHERE c.id=wanted_cycle
 ), annual AS (
  SELECT u.status,u.policy->>'effectiveFrom' AS effective_from FROM public.reward_unit u JOIN cy ON u.tenant_id=cy.tenant_id AND u.cycle_id=cy.id
  WHERE u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')
 ), later AS (
  SELECT EXISTS(SELECT 1 FROM public.reward_cycle c JOIN cy ON c.tenant_id=cy.tenant_id AND c.year>cy.year
   WHERE EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=c.tenant_id AND u.cycle_id=c.id AND u.kind='annual' AND u.deleted_at IS NULL)) AS earlier
 ), bal AS (
  SELECT b.company_id,co.legal_name,b.frozen_cents FROM cy CROSS JOIN LATERAL app.reward_offcycle_balances(cy.id) b
  JOIN public.company co ON co.id=b.company_id AND co.tenant_id=cy.tenant_id
 )
 SELECT jsonb_build_object(
  'cycleId',cy.id,'year',cy.year,
  'readiness',jsonb_build_object('total',(SELECT count(*) FROM annual),'posted',(SELECT count(*) FROM annual WHERE status='posted')),
  'annualFrom',(SELECT min(effective_from) FROM annual WHERE status='posted'),
  'opened',(SELECT jsonb_build_object('openedAt',y.opened_at,'revision',y.revision,'midyearFrom',y.midyear_from,'midyearTo',y.midyear_to)
   FROM public.reward_offcycle_year y WHERE y.tenant_id=cy.tenant_id AND y.cycle_id=cy.id),
  'earlier',(SELECT earlier FROM later),
  'canEdit',(SELECT edit FROM gate) AND NOT (SELECT earlier FROM later),
  'balances',(SELECT coalesce(jsonb_agg(jsonb_build_object('companyId',bal.company_id,'company',bal.legal_name,'frozenCents',bal.frozen_cents) ORDER BY bal.legal_name,bal.company_id),'[]'::jsonb) FROM bal))
 FROM cy
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_offcycle_section(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_offcycle_section(uuid) TO ai_hr_app;
--> statement-breakpoint

-- Recipients of one 'reward-offcycle.opened' notice (one per company). Called by the notification dispatcher as an
-- administrator or the system, like the other Rewards recipient readers.
CREATE FUNCTION app.reward_offcycle_opened_recipients(wanted_event uuid) RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
 WITH ev AS (
  SELECT d.tenant_id,d.actor_id,(d.payload->>'companyId')::uuid AS company_id,(d.payload->>'cycleId')::uuid AS cycle_id,
   (SELECT a.person_id FROM public.app_user a WHERE a.id=d.actor_id AND a.tenant_id=d.tenant_id) AS actor_person
  FROM public.domain_event d
  WHERE d.id=wanted_event AND d.tenant_id=app.current_tenant_id() AND d.event_type='reward-offcycle.opened' AND d.aggregate_type='reward-cycle'
 ), holder AS (
  SELECT DISTINCT m.user_id FROM ev
  JOIN public.reward_unit u ON u.tenant_id=ev.tenant_id AND u.cycle_id=ev.cycle_id AND u.company_id=ev.company_id AND u.kind='annual' AND u.status='posted' AND u.deleted_at IS NULL
  JOIN public.reward_member m ON m.unit_id=u.id AND m.tenant_id=u.tenant_id AND m.role='bu'
   AND m.valid_from<=timezone('Asia/Kuala_Lumpur',now())::date AND (m.valid_to IS NULL OR m.valid_to>=timezone('Asia/Kuala_Lumpur',now())::date)
 )
 SELECT DISTINCT ON (a.person_id) e.id FROM holder h
  JOIN ev ON true
  JOIN public.app_user a ON a.id=h.user_id AND a.tenant_id=ev.tenant_id
  JOIN public.employment e ON e.person_id=a.person_id AND e.tenant_id=a.tenant_id
 WHERE a.archived_at IS NULL AND NOT app.login_blocked(a.id) AND a.person_id IS NOT NULL
  AND a.id IS DISTINCT FROM ev.actor_id AND a.person_id IS DISTINCT FROM ev.actor_person
  AND e.hired_on<=timezone('Asia/Kuala_Lumpur',now())::date AND (e.terminated_on IS NULL OR e.terminated_on>timezone('Asia/Kuala_Lumpur',now())::date)
  AND app.is_admin() AND (app.current_user_id() IS NULL OR app.is_group_admin())
 ORDER BY a.person_id,(e.company_id=ev.company_id) DESC,e.hired_on,e.id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_offcycle_opened_recipients(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_offcycle_opened_recipients(uuid) TO ai_hr_app;
