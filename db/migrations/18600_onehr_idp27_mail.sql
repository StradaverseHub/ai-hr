-- OneHR: the quarterly check-in emails. The facts the sweep needs (ids, names, dates and statuses, never a plan's words
-- or a remark), read for the super admin only, and each email queued once a person, cycle and quarter.
--
-- Additive. Applies as the restricted owner. Carries no deployment authority.

CREATE FUNCTION app.onehr_idp27_mail_facts() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH d AS (
    SELECT app.current_tenant_id() AS tenant, (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS today
    WHERE app.onehr_ye_super()
  ), plans AS MATERIALIZED (
    SELECT p.cycle_id, p.employment_id, p.saved_at, rc.name AS cycle_name,
      extract(year FROM rc.period_end)::int + CASE WHEN oc.policy->>'kind' = 'year_end' THEN 1 ELSE 0 END AS plan_year
    FROM d JOIN public.performance_onehr_idp27_plan p ON p.tenant_id = d.tenant AND p.saved_at IS NOT NULL
    JOIN public.review_cycle rc ON rc.tenant_id = p.tenant_id AND rc.id = p.cycle_id
    JOIN public.performance_onehr_cycle oc ON oc.tenant_id = p.tenant_id AND oc.cycle_id = p.cycle_id
    WHERE oc.policy->'modules'->>'pm' = 'true' AND oc.policy->'modules'->>'idp' = 'true'
      AND COALESCE(oc.policy->'modules'->>'review', 'true') <> 'false'
  ), lines AS MATERIALIZED (
    SELECT DISTINCT ON (r.subordinate_employment_id) r.subordinate_employment_id AS employment_id, r.manager_employment_id
    FROM d JOIN public.reporting_line r ON r.tenant_id = d.tenant AND r.line_type = 'administrative'
      AND r.superseded_at IS NULL AND r.valid_from <= d.today AND (r.valid_to IS NULL OR r.valid_to > d.today)
    WHERE r.subordinate_employment_id IN (SELECT employment_id FROM plans)
    ORDER BY r.subordinate_employment_id, r.valid_from DESC
  ), who AS MATERIALIZED (
    SELECT e.id AS employment_id, jsonb_build_object(
      'employmentId', e.id, 'name', hp.full_name,
      'userId', (SELECT u.id FROM public.app_user u WHERE u.tenant_id = e.tenant_id AND u.person_id = e.person_id
        AND u.archived_at IS NULL AND NOT app.login_blocked(u.id) ORDER BY u.id LIMIT 1),
      'left', (e.terminated_on IS NOT NULL AND e.terminated_on <= d.today) OR COALESCE(y.left_at, '') <> '',
      'admin', COALESCE(y.role = 'admin', false), 'demo', COALESCE(y.is_demo = 1, false),
      'confirmationDate', COALESCE(e.final_confirmation_date, e.extended_confirmation_date, e.confirmation_date)::text,
      'yearsOfService', y.years_of_service,
      'givenModules', CASE WHEN y.user_role_id IS NOT NULL THEN COALESCE((SELECT jsonb_agg(m.module)
        FROM public.onehr_ye_user_role_module m WHERE m.tenant_id = e.tenant_id AND m.role_id = y.user_role_id), '[]'::jsonb) END
    ) AS facts
    FROM d JOIN public.employment e ON e.tenant_id = d.tenant AND e.voided_at IS NULL
    JOIN public.person hp ON hp.tenant_id = e.tenant_id AND hp.id = e.person_id AND hp.voided_at IS NULL
    LEFT JOIN LATERAL (SELECT * FROM public.onehr_ye_person p WHERE p.tenant_id = e.tenant_id AND p.employment_id = e.id
      ORDER BY p.id LIMIT 1) y ON true
    WHERE e.id IN (SELECT employment_id FROM plans UNION SELECT manager_employment_id FROM lines)
  )
  SELECT jsonb_build_object(
    'serviceCounts', EXISTS (SELECT 1 FROM public.onehr_ye_app_setting a
      WHERE a.tenant_id = d.tenant AND a.key = 'urole_service_counts' AND a.value = '1'),
    'builtinModules', COALESCE((SELECT jsonb_object_agg(r.builtin, COALESCE((SELECT jsonb_agg(m.module)
        FROM public.onehr_ye_user_role_module m WHERE m.tenant_id = r.tenant_id AND m.role_id = r.id), '[]'::jsonb))
      FROM public.onehr_ye_user_role r WHERE r.tenant_id = d.tenant AND r.builtin IN ('full', 'basic')), '{}'::jsonb),
    'plans', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'cycleId', p.cycle_id, 'cycle', p.cycle_name, 'planYear', p.plan_year, 'savedAt', p.saved_at,
      'person', w.facts, 'manager', m.facts,
      -- Their own development plan for the year, approved (or shared) after this one.
      'ownLater', EXISTS (SELECT 1 FROM public.performance_onehr_plan o JOIN public.domain_event ev
          ON ev.tenant_id = o.tenant_id AND ev.aggregate_type = 'onehr'
          AND ev.aggregate_id = CASE WHEN o.status = 'closed' THEN o.id ELSE o.review_id END
          AND ev.event_type = CASE WHEN o.status = 'closed' THEN 'onehr.plan-closed' ELSE 'onehr.plan-shared' END
        WHERE o.tenant_id = d.tenant AND o.employment_id = p.employment_id AND o.plan_year = p.plan_year
          AND o.status <> 'draft' AND ev.occurred_at > p.saved_at),
      'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'fromOn', i.from_on, 'toOn', i.to_on))
        FROM public.performance_onehr_idp27_item i
        WHERE i.tenant_id = d.tenant AND i.cycle_id = p.cycle_id AND i.employment_id = p.employment_id), '[]'::jsonb),
      'submitted', COALESCE((SELECT jsonb_agg(c.quarter) FROM public.performance_onehr_idp27_checkin c
        WHERE c.tenant_id = d.tenant AND c.cycle_id = p.cycle_id AND c.employment_id = p.employment_id
          AND c.status = 'submitted'), '[]'::jsonb),
      'done', COALESCE((SELECT jsonb_agg(jsonb_build_object('q', c.quarter, 'itemId', ci.item_id))
        FROM public.performance_onehr_idp27_checkin c
        JOIN public.performance_onehr_idp27_checkin_item ci ON ci.tenant_id = c.tenant_id AND ci.checkin_id = c.id
        WHERE c.tenant_id = d.tenant AND c.cycle_id = p.cycle_id AND c.employment_id = p.employment_id
          AND c.status = 'submitted' AND ci.status = 'done'), '[]'::jsonb)
    )) FROM plans p JOIN who w ON w.employment_id = p.employment_id
      LEFT JOIN lines l ON l.employment_id = p.employment_id
      LEFT JOIN who m ON m.employment_id = l.manager_employment_id), '[]'::jsonb))
  FROM d
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_idp27_mail_facts() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_idp27_mail_facts() TO ai_hr_app;--> statement-breakpoint
CREATE UNIQUE INDEX onehr_email_queue_checkin_once ON public.onehr_email_queue
  (tenant_id, kind, recipient_user_id, (detail->>'cycleId'), (detail->>'q'))
  WHERE kind IN ('idp27_ck_open', 'idp27_ck_remind7', 'idp27_ck_due', 'idp27_ck_missed');
