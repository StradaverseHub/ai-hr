-- The line manager's 360 reading and the reopen check follow OneHR's present rules (`_lm_360_ready`, `leader_can`, `_results_out`).
-- Both replace a yes-or-no function in place: same arguments, same grants, no data change.

-- 12230's version, plus: the person still takes part, no rating on them is reopened, and the leader switch for reading
-- a team member's 360 is on. As in OneHR, administrators of the cycle pass the switch; the Executive Chairman's own
-- competency switch governs his reading.
CREATE OR REPLACE FUNCTION app.onehr_360_manager_ready(wanted_review uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 -- The line manager reads the 360 score and band only when the 360 is closed, enough different people answered, and it has been released.
 SELECT (app.onehr_manager(wanted_review) OR app.onehr_effective_reviewer(wanted_review)) AND app.onehr_360_closed(wanted_review)
  AND app.onehr_review_takes_part(wanted_review)
  AND EXISTS(SELECT 1 FROM public.performance_onehr_review r
   JOIN public.performance_onehr_cycle c ON c.cycle_id=r.cycle_id AND c.tenant_id=r.tenant_id
   JOIN public.performance_review v ON v.id=r.review_id AND v.tenant_id=r.tenant_id
   JOIN public.employment s ON s.id=v.employment_id AND s.tenant_id=v.tenant_id
   JOIN public.performance_assessment_release x ON x.review_id=r.review_id AND x.tenant_id=r.tenant_id
    AND (x.feedback_released_at IS NOT NULL OR x.potential_leader_released_at IS NOT NULL)
   WHERE r.review_id=wanted_review AND r.tenant_id=app.current_tenant_id()
    AND (app.onehr_ye_super() OR coalesce(app.onehr_cycle_admin(r.cycle_id),false)
     OR (NOT app.onehr_leader_switch_off('lm.see_360')
      AND NOT EXISTS(SELECT 1 FROM (SELECT app.onehr_chair_state() AS s) q
       WHERE q.s->>'chair' IS NOT NULL AND NOT (q.s->>'competency')::boolean AND coalesce(app.onehr_own_employment((q.s->>'chair')::uuid),false))))
    AND NOT EXISTS(SELECT 1 FROM public.performance_onehr_reopen o
     JOIN public.performance_onehr_panel p ON p.review_id=r.review_id AND p.tenant_id=r.tenant_id AND p.peer_employment_id=o.holder_employment_id AND p.archived_at IS NULL
     WHERE o.tenant_id=r.tenant_id AND o.cycle_id=r.cycle_id AND o.part='f360' AND o.subject_employment_id=v.employment_id
      AND o.closed_at IS NULL AND (o.until_at IS NULL OR o.until_at>now())
      AND NOT (o.follows AND o.days IS NOT NULL AND o.until_at IS NULL))
    AND (SELECT count(DISTINCT e.person_id) FROM public.performance_onehr_panel a JOIN public.employment e ON e.id=a.peer_employment_id AND e.tenant_id=a.tenant_id
     WHERE a.review_id=r.review_id AND a.tenant_id=r.tenant_id AND a.submitted_at IS NOT NULL AND a.archived_at IS NULL AND e.person_id<>s.person_id)
     >=app.onehr_360_minimum(r.grade,c.policy))
$function$;
--> statement-breakpoint
-- 13200's version, plus the release record: results are out once they went to the person or to their leaders, whether or not a
-- result row exists yet. Nothing of that cycle reopens for them from then on.
CREATE OR REPLACE FUNCTION app.onehr_subject_released(wanted_cycle uuid, wanted_subject uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT EXISTS(SELECT 1 FROM performance_onehr_result r WHERE r.tenant_id=app.current_tenant_id() AND r.cycle_id=wanted_cycle AND r.employment_id=wanted_subject
    AND coalesce(r.performance_released_at, r.potential_released_at, r.talent_released_at, r.feedback_released_at) IS NOT NULL)
   OR EXISTS(SELECT 1 FROM performance_assessment_release x JOIN performance_review v ON v.id=x.review_id AND v.tenant_id=x.tenant_id
    WHERE x.tenant_id=app.current_tenant_id() AND v.cycle_id=wanted_cycle AND v.employment_id=wanted_subject
     AND coalesce(x.performance_released_at, x.potential_released_at, x.talent_released_at, x.feedback_released_at,
      x.performance_leader_released_at, x.potential_leader_released_at, x.talent_leader_released_at) IS NOT NULL)
$$;
