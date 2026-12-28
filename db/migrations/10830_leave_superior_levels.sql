-- Leave approval: a level can ask the first, second, third, fourth or fifth person above the employee (board bf9cab9e, stage 1).
-- Approved plan, revision 2; docs/adr/2026-12-09-leave-approval-templates-cc.md (addendum of 28 December 2026).
-- Reservation 10830 @ idx 14230 / when 1795495010830, given by the release coordinator. Needs 0472, 10420 and 10430.
--
-- WHAT WAS THERE. A Direct Superior level stopped at the second person. Three functions named that level and each walked the
-- reporting line in its own words: whose name an employee sees beside their own request (0472), which requests outside the
-- ordinary reach wait for the caller (10420), and which wait for somebody they stand in for (10430).
--
-- WHAT CHANGES. No table, policy, grant on a table or stored value. Levels 1 and 2 keep their stored kinds.
--   1. app.leave_superior_kinds (owner only): the five kinds in order, so that a kind's place in the list is its level. The
--      same list as SUPERIOR_LEVEL_KINDS in lib/leave-approval-kinds.ts; a test compares them.
--   2. app.leave_superiors: THE walk. For a set of employees, the people above each on the current administrative line, at
--      most five, with the people between. core/leave.ts, core/leave-on-behalf.ts and core/notifications.ts ask it too, so
--      the service and the database cannot disagree about who a level asks. It returns employment ids only, which every
--      session of the tenant already reads in reporting_line (0196); it runs as the owner because the walk must compare
--      PERSONS, and an employee cannot read their superiors' employments.
--   3. app.leave_superior_reach (owner only): the same question from the other end, for 10420 and 10430: the employees with
--      something waiting who have one of these people at level 2 to 5. It looks down the line for candidates and lets the
--      walk decide each one.
--   4. The three functions above ask those two. Their signatures and grants are unchanged. Level 1 and the heads are answered
--      by the text they had.
--
-- THE RULES OF THE WALK
--   * One line for each person: the current one (valid today, not superseded), the newest where there are several.
--   * It never returns the employee, by person and not by employment: it stops at the first person already on the way. So a
--     loop ends, and somebody's second job is never their own superior.
--   * It stops where nobody valid is recorded: no line, a hire that was voided, or one an import has not released.
--   * Somebody who has left keeps their place until HR changes the line: the level then waits for HR, as levels 1 and 2 do.
--
-- READ COST (ADR 0181, docs/SCALE-AND-RELEASE-RULES.md). Home asks 10420 and 10430 for every signed-in employee. Somebody
-- with no report pays one more index probe. Somebody with reports looks no further down than the deepest level a waiting
-- step of their tenant asks for, which is nothing at all where no workflow uses levels 2 to 5; two partial indexes answer
-- that. Below it the work follows their own team, and only employees with something waiting are walked back up.
-- test/leave-approval-levels-10830-timing.test.ts holds the figures.
--
-- Applies as the restricted owner. The previous release keeps working on this schema: it asks the same functions in the same
-- way and gets the same answers for the kinds it knows, except that a level-2 step follows ONE current line where an employee
-- has several, and its stand-in answers only through a cover that reaches the superior between, as 10430 already required.
-- Rollback: restore the three bodies (0472, 10420, 10430), then drop the three new functions and the two indexes.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
DO $source_guard$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.own_leave_request_approvals(uuid[])'::regprocedure) IS DISTINCT FROM '9b347d9cc12b9ddf3ef4fa7c99f88ae2' THEN
  RAISE EXCEPTION 'app.own_leave_request_approvals is not the 0472 body' USING ERRCODE='55000'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.leave_turn_caller()'::regprocedure) IS DISTINCT FROM 'd9156b5013cfa96c47602d8b750c1b04' THEN
  RAISE EXCEPTION 'app.leave_turn_caller is not the 10420 body' USING ERRCODE='55000'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.leave_stand_in_targets(text,uuid)'::regprocedure) IS DISTINCT FROM '844915d43195e0d5661622c5d6d88747' THEN
  RAISE EXCEPTION 'app.leave_stand_in_targets is not the 10430 body' USING ERRCODE='55000'; END IF;
END;
$source_guard$;
--> statement-breakpoint
-- Which levels the waiting steps of a tenant ask for. Small tables are indexed here; a table over 8 MB is indexed by the
-- post-migration step with CREATE INDEX CONCURRENTLY (2103), and the functions give the same answer, more slowly, until then.
SELECT online_migration.index_or_defer('public.leave_approval_step','leave_approval_step_pending_kind_idx',
 $d$ON public.leave_approval_step (tenant_id,approver_kind) WHERE status='pending'$d$);
--> statement-breakpoint
SELECT online_migration.index_or_defer('public.leave_cancellation_step','leave_cancellation_step_pending_kind_idx',
 $d$ON public.leave_cancellation_step (tenant_id,approver_kind) WHERE status='pending'$d$);
--> statement-breakpoint
CREATE FUNCTION app.leave_superior_kinds() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT ARRAY['direct_manager','manager_manager','third_level_manager','fourth_level_manager','fifth_level_manager']::text[]
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_superior_kinds() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The superiors of a set of employees: one row for each level that somebody holds, 1 to 5. between_employment_ids are the
-- people between the employee and that superior, nearest first. An employee of another tenant, or one an import has not
-- released, has no row.
CREATE FUNCTION app.leave_superiors(p_employments uuid[]) RETURNS TABLE(employment_id uuid,depth integer,superior_employment_id uuid,between_employment_ids uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH RECURSIVE walk(subject,level,holder,path,persons) AS (
  SELECT e.id,0,e.id,'{}'::uuid[],ARRAY[e.person_id] FROM public.employment e
   WHERE e.id=ANY(p_employments) AND e.tenant_id=app.current_tenant_id()
    AND (e.import_pending_attempt_id IS NULL OR e.import_pending_attempt_id=ANY(app.import_released_attempt_ids()))
  UNION ALL
  SELECT w.subject,w.level+1,up.id,w.path||up.id,w.persons||up.person_id
   FROM walk w CROSS JOIN LATERAL (
     SELECT l.manager_employment_id FROM public.reporting_line l
      WHERE l.subordinate_employment_id=w.holder AND l.tenant_id=app.current_tenant_id() AND l.line_type::text='administrative'
       AND l.superseded_at IS NULL AND l.valid_from<=current_date AND (l.valid_to IS NULL OR l.valid_to>current_date)
      ORDER BY l.valid_from DESC,l.id DESC LIMIT 1) line
   JOIN public.employment up ON up.id=line.manager_employment_id AND up.tenant_id=app.current_tenant_id() AND up.voided_at IS NULL
    AND (up.import_pending_attempt_id IS NULL OR up.import_pending_attempt_id=ANY(app.import_released_attempt_ids()))
   WHERE w.level<5 AND up.person_id<>ALL(w.persons)
 )
 SELECT w.subject,w.level,w.holder,w.path[1:w.level-1] FROM walk w WHERE w.level>0
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_superiors(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.leave_superiors(uuid[]) TO ai_hr_app;
--> statement-breakpoint
-- The employees with something waiting who have one of p_superiors at level 2 to 5, with that level and the people between
-- (p_subject narrows to one employee; NULL means all). The way down only finds candidates; app.leave_superiors decides.
-- Owner only.
CREATE FUNCTION app.leave_superior_reach(p_superiors uuid[],p_subject uuid) RETURNS TABLE(employment_id uuid,depth integer,superior_employment_id uuid,between_employment_ids uuid[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
DECLARE v_tenant uuid:=app.current_tenant_id();v_deepest integer;v_subjects uuid[];
BEGIN
 IF v_tenant IS NULL OR NOT EXISTS(SELECT 1 FROM public.reporting_line l
  WHERE l.manager_employment_id=ANY(p_superiors) AND l.line_type::text='administrative' AND l.tenant_id=v_tenant) THEN RETURN; END IF;
 -- No waiting step of this tenant asks beyond this level, whether as the step's approver or as one of its alternates.
 SELECT max(k.depth)::integer INTO v_deepest FROM unnest(app.leave_superior_kinds()) WITH ORDINALITY AS k(kind,depth)
  WHERE k.depth>=2 AND (
   EXISTS(SELECT 1 FROM public.leave_approval_step s WHERE s.tenant_id=v_tenant AND s.approver_kind=k.kind AND s.status='pending')
   OR EXISTS(SELECT 1 FROM public.leave_cancellation_step s WHERE s.tenant_id=v_tenant AND s.approver_kind=k.kind AND s.status='pending')
   OR EXISTS(SELECT 1 FROM unnest(ARRAY[jsonb_build_array(k.kind),jsonb_build_array(jsonb_build_object('kind',k.kind))]) AS n(entry)
     JOIN public.leave_approval_step s ON s.approver_alternates @> n.entry WHERE s.status='pending' AND s.approver_alternates IS NOT NULL AND s.tenant_id=v_tenant)
   OR EXISTS(SELECT 1 FROM unnest(ARRAY[jsonb_build_array(k.kind),jsonb_build_array(jsonb_build_object('kind',k.kind))]) AS n(entry)
     JOIN public.leave_cancellation_step s ON s.approver_alternates @> n.entry WHERE s.status='pending' AND s.approver_alternates IS NOT NULL AND s.tenant_id=v_tenant));
 IF v_deepest IS NULL THEN RETURN; END IF;
 IF p_subject IS NOT NULL THEN v_subjects:=ARRAY[p_subject];
 ELSE
  WITH RECURSIVE down(id,level) AS (
   SELECT unnest(p_superiors),0
   UNION
   SELECT l.subordinate_employment_id,d.level+1 FROM down d JOIN public.reporting_line l ON l.manager_employment_id=d.id
    WHERE d.level<v_deepest AND l.tenant_id=v_tenant AND l.line_type::text='administrative'
     AND l.superseded_at IS NULL AND l.valid_from<=current_date AND (l.valid_to IS NULL OR l.valid_to>current_date)
  )
  SELECT coalesce(array_agg(DISTINCT d.id),'{}') INTO v_subjects FROM down d WHERE d.level>=2 AND (
   EXISTS(SELECT 1 FROM public.leave_request q WHERE q.employment_id=d.id AND q.status='pending')
   OR EXISTS(SELECT 1 FROM public.leave_cancellation_request q WHERE q.employment_id=d.id AND q.status='pending'));
 END IF;
 RETURN QUERY SELECT s.employment_id,s.depth,s.superior_employment_id,s.between_employment_ids
  FROM app.leave_superiors(v_subjects) s WHERE s.depth>=2 AND s.superior_employment_id=ANY(p_superiors);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_superior_reach(uuid[],uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Replaces 0472: a superior above level 1 is named through the walk. Everything else is its text. CREATE OR REPLACE keeps the
-- grants of all three.
CREATE OR REPLACE FUNCTION app.own_leave_request_approvals(p_leave_request_ids uuid[])
  RETURNS TABLE(
    leave_request_id uuid,
    step_index integer,
    approver_kind text,
    approver_name text,
    alternate_names text[],
    status text,
    decided_by_name text,
    decided_at timestamptz
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH owned AS (
    SELECT lr.id, lr.employment_id, lr.status::text AS status, lr.decided_by_employment_id, lr.decided_at
    FROM public.leave_request lr
    JOIN public.employment e ON e.id = lr.employment_id AND e.tenant_id = lr.tenant_id
    WHERE lr.id = ANY(p_leave_request_ids)
      AND lr.tenant_id = app.current_tenant_id()
      AND EXISTS (
        SELECT 1 FROM public.app_user u
        WHERE u.id = app.current_user_id() AND u.tenant_id = lr.tenant_id AND u.person_id = e.person_id
      )
  ),
  steps AS (
    SELECT s.id, s.leave_request_id, s.subject_employment_id, s.step_index, s.approver_kind,
           s.approver_employment_id, s.approver_alternates, s.status::text AS status,
           s.decided_by_employment_id, s.decided_at, o.status AS request_status
    FROM public.leave_approval_step s
    JOIN owned o ON o.id = s.leave_request_id
    WHERE s.tenant_id = app.current_tenant_id()
  ),
  -- Every approver of a still-pending step: the primary (ord 0) and each any-one alternate (ord 1..n), in the
  -- vocabulary the template stores (a bare kind string, or {kind, employmentId} for a named person).
  approvers AS (
    SELECT st.id AS step_id, 0::bigint AS ord, st.approver_kind AS kind, st.approver_employment_id AS emp_id,
           st.subject_employment_id AS subject
    FROM steps st
    WHERE st.status = 'pending' AND st.request_status = 'pending'
    UNION ALL
    SELECT st.id, a.ord,
           CASE WHEN jsonb_typeof(a.el) = 'string' THEN a.el #>> '{}' ELSE a.el ->> 'kind' END,
           CASE WHEN jsonb_typeof(a.el) = 'object'
                 AND (a.el ->> 'employmentId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                THEN (a.el ->> 'employmentId')::uuid END,
           st.subject_employment_id
    FROM steps st
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(st.approver_alternates) = 'array' THEN st.approver_alternates ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS a(el, ord)
    WHERE st.status = 'pending' AND st.request_status = 'pending'
  ),
  -- 10830: the superiors above level 1 of the employees such a level waits for, walked once.
  superiors AS MATERIALIZED (
    SELECT s.employment_id, s.depth, s.superior_employment_id
    FROM app.leave_superiors(ARRAY(
      SELECT DISTINCT ap.subject FROM approvers ap WHERE array_position(app.leave_superior_kinds(), ap.kind) > 1)) s
  ),
  resolved AS (
    SELECT ap.step_id, ap.ord,
      (SELECT p.full_name
         FROM public.employment ae
         JOIN public.person p ON p.id = ae.person_id AND p.tenant_id = ae.tenant_id
        WHERE ae.tenant_id = app.current_tenant_id()
          AND ae.id = CASE ap.kind
            WHEN 'specific_employee' THEN ap.emp_id
            WHEN 'direct_manager' THEN (
              SELECT rl.manager_employment_id FROM public.reporting_line rl
              WHERE rl.subordinate_employment_id = ap.subject AND rl.line_type = 'administrative'
                AND rl.tenant_id = app.current_tenant_id()
                AND rl.valid_from <= current_date AND (rl.valid_to IS NULL OR rl.valid_to > current_date)
                AND rl.superseded_at IS NULL
              ORDER BY rl.valid_from DESC LIMIT 1)
            WHEN 'department_head' THEN app.subject_head(ap.subject, 'department_head')
            WHEN 'business_unit_head' THEN app.subject_head(ap.subject, 'business_unit_head')
            ELSE (
              SELECT s.superior_employment_id FROM superiors s
              WHERE s.employment_id = ap.subject AND s.depth = array_position(app.leave_superior_kinds(), ap.kind))
          END
        LIMIT 1) AS name
    FROM approvers ap
  )
  -- The request's own row: its final decision, and the direct manager of a pending single-level request.
  SELECT o.id, NULL::integer, NULL::text,
         CASE WHEN o.status = 'pending' AND NOT EXISTS (SELECT 1 FROM steps st WHERE st.leave_request_id = o.id)
           THEN (SELECT p.full_name
                   FROM public.reporting_line rl
                   JOIN public.employment me ON me.id = rl.manager_employment_id AND me.tenant_id = rl.tenant_id
                   JOIN public.person p ON p.id = me.person_id AND p.tenant_id = me.tenant_id
                  WHERE rl.subordinate_employment_id = o.employment_id AND rl.line_type = 'administrative'
                    AND rl.tenant_id = app.current_tenant_id()
                    AND rl.valid_from <= current_date AND (rl.valid_to IS NULL OR rl.valid_to > current_date)
                    AND rl.superseded_at IS NULL
                  ORDER BY rl.valid_from DESC LIMIT 1)
         END,
         NULL::text[],
         o.status,
         (SELECT p.full_name FROM public.employment de JOIN public.person p ON p.id = de.person_id AND p.tenant_id = de.tenant_id
           WHERE de.id = o.decided_by_employment_id AND de.tenant_id = app.current_tenant_id()),
         o.decided_at
  FROM owned o
  UNION ALL
  SELECT st.leave_request_id, st.step_index, st.approver_kind,
         (SELECT r.name FROM resolved r WHERE r.step_id = st.id AND r.ord = 0),
         (SELECT array_agg(r.name ORDER BY r.ord) FROM resolved r WHERE r.step_id = st.id AND r.ord > 0 AND r.name IS NOT NULL),
         st.status,
         (SELECT p.full_name FROM public.employment de JOIN public.person p ON p.id = de.person_id AND p.tenant_id = de.tenant_id
           WHERE de.id = st.decided_by_employment_id AND de.tenant_id = app.current_tenant_id()),
         st.decided_at
  FROM steps st;
$$;
--> statement-breakpoint
-- Replaces 10420's body. Which steps can wait for the caller, in one read; the superior arm is the only change:
--   department_head / business_unit_head: every current assignment of the employee is in a unit the caller heads;
--   direct_manager: the caller is the employee's administrative manager and works in ANOTHER company;
--   level 2 to 5: the caller is that far above the employee, and somebody on the way works in another company or has a
--     termination date. Anybody else above the employee sees them in the ordinary way (7240), so they are left out here.
CREATE OR REPLACE FUNCTION app.leave_turn_caller(OUT caller_person uuid,OUT caller_own uuid[],OUT caller_named jsonb[],OUT reach_employment uuid[],OUT reach_kind text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_tenant uuid:=app.current_tenant_id();v_today date:=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;v_departments uuid[];v_unit_departments uuid[];
BEGIN
 caller_own:='{}';caller_named:='{}';reach_employment:='{}';reach_kind:='{}';
 -- An AI agent working under a person's login is not that person's turn: these requests are for people to decide.
 IF v_tenant IS NULL OR app.current_user_id() IS NULL OR app.ai_agent_acting_present() THEN RETURN; END IF;
 SELECT u.person_id INTO caller_person FROM public.app_user u
  WHERE u.id=app.current_user_id() AND u.tenant_id=v_tenant AND u.archived_at IS NULL;
 IF caller_person IS NULL THEN RETURN; END IF;
 caller_own:=ARRAY(SELECT e.id FROM public.employment e
  WHERE e.tenant_id=v_tenant AND e.person_id=caller_person AND e.voided_at IS NULL
   AND (e.terminated_on IS NULL OR e.terminated_on>=v_today)
   AND (e.import_pending_attempt_id IS NULL OR e.import_pending_attempt_id=ANY(app.import_released_attempt_ids())));
 IF cardinality(caller_own)=0 THEN RETURN; END IF;
 caller_named:=ARRAY(SELECT jsonb_build_array(jsonb_build_object('kind','specific_employee','employmentId',o.id::text)) FROM unnest(caller_own) AS o(id));
 v_departments:=ARRAY(SELECT d.id FROM public.department d WHERE d.tenant_id=v_tenant AND d.head_employment_id=ANY(caller_own));
 v_unit_departments:=ARRAY(SELECT d.id FROM public.business_unit b JOIN public.department d ON d.business_unit_id=b.id AND d.tenant_id=b.tenant_id
  WHERE b.tenant_id=v_tenant AND b.head_employment_id=ANY(caller_own));
 SELECT coalesce(array_agg(r.employment_id),'{}'),coalesce(array_agg(r.kind),'{}') INTO reach_employment,reach_kind FROM (
  SELECT a.employment_id,h.kind FROM (VALUES('department_head',v_departments),('business_unit_head',v_unit_departments)) AS h(kind,departments)
   JOIN public.assignment a ON a.department_id=ANY(h.departments) AND a.tenant_id=v_tenant AND a.valid_to IS NULL AND a.superseded_at IS NULL
   WHERE cardinality(h.departments)>0
    AND NOT EXISTS(SELECT 1 FROM public.assignment other WHERE other.employment_id=a.employment_id AND other.valid_to IS NULL
     AND other.superseded_at IS NULL AND (other.department_id=ANY(h.departments)) IS NOT TRUE)
  UNION
  SELECT line.subordinate_employment_id,'direct_manager' FROM public.reporting_line line
   JOIN public.employment me ON me.id=line.manager_employment_id
   JOIN public.employment subject ON subject.id=line.subordinate_employment_id AND subject.tenant_id=v_tenant
   WHERE line.manager_employment_id=ANY(caller_own) AND line.tenant_id=v_tenant AND line.line_type::text='administrative'
    AND line.superseded_at IS NULL AND line.valid_from<=current_date AND (line.valid_to IS NULL OR line.valid_to>current_date)
    AND subject.company_id<>me.company_id
  UNION
  SELECT up.employment_id,(app.leave_superior_kinds())[up.depth] FROM app.leave_superior_reach(caller_own,NULL) up
   WHERE EXISTS(SELECT 1 FROM public.employment me JOIN public.employment place
      ON place.id=ANY(up.between_employment_ids||up.employment_id||up.superior_employment_id)
     WHERE me.id=up.superior_employment_id AND (place.company_id<>me.company_id OR place.terminated_on IS NOT NULL))
 ) r;
END;
$$;
--> statement-breakpoint
-- Replaces 10430's body. A step waits for the person covered as core/leave.ts decides it; the superior arm is the only change:
--   level 2 to 5: they are that far above the employee, and ONE cover reaches the employee and every superior between.
CREATE OR REPLACE FUNCTION app.leave_stand_in_targets(p_task text,p_target uuid) RETURNS TABLE(target_id uuid,employment_id uuid,step_id uuid,is_report boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
DECLARE v_tenant uuid:=app.current_tenant_id();v_person uuid;v_lines uuid[];v_subject uuid;
BEGIN
 IF p_task IS NULL OR p_task NOT IN ('leave.application','leave.cancellation') THEN RAISE EXCEPTION 'Unknown leave decision' USING ERRCODE='22023'; END IF;
 -- An AI agent working under a person's login is not that person's turn (10420).
 IF v_tenant IS NULL OR app.current_user_id() IS NULL OR app.ai_agent_acting_present() THEN RETURN; END IF;
 SELECT u.person_id INTO v_person FROM public.app_user u WHERE u.id=app.current_user_id() AND u.tenant_id=v_tenant AND u.archived_at IS NULL;
 IF v_person IS NULL THEN RETURN; END IF;
 v_lines:=ARRAY(SELECT d.id FROM public.employment me JOIN public.reporting_line d ON d.manager_employment_id=me.id AND d.tenant_id=me.tenant_id
  WHERE me.person_id=v_person AND me.tenant_id=v_tenant AND d.line_type::text='delegate' AND d.superseded_at IS NULL
   AND d.valid_from<=current_date AND (d.valid_to IS NULL OR d.valid_to>current_date));
 IF cardinality(v_lines)=0 THEN RETURN; END IF;
 IF p_target IS NOT NULL THEN
  IF p_task='leave.application' THEN SELECT q.employment_id INTO v_subject FROM public.leave_request q WHERE q.id=p_target AND q.tenant_id=v_tenant AND q.status='pending';
  ELSE SELECT q.employment_id INTO v_subject FROM public.leave_cancellation_request q WHERE q.id=p_target AND q.tenant_id=v_tenant AND q.status='pending'; END IF;
  IF v_subject IS NULL THEN RETURN; END IF;
 END IF;
 RETURN QUERY
 WITH cover AS MATERIALIZED (
  SELECT d.id AS line_id,d.subordinate_employment_id AS covered,e.person_id AS covered_person
   FROM public.reporting_line d JOIN public.employment e ON e.id=d.subordinate_employment_id AND e.tenant_id=v_tenant WHERE d.id=ANY(v_lines)
 ), answers AS MATERIALIZED (
  -- Whom each covered person answers for, and how. middles: the superiors between them and the employee, if any.
  SELECT c.line_id,low.subordinate_employment_id AS subject,'direct_manager'::text AS kind,NULL::uuid[] AS middles
   FROM cover c JOIN public.reporting_line low ON low.manager_employment_id=c.covered
   WHERE (v_subject IS NULL OR low.subordinate_employment_id=v_subject) AND low.tenant_id=v_tenant AND low.line_type::text='administrative' AND low.superseded_at IS NULL
    AND low.valid_from<=current_date AND (low.valid_to IS NULL OR low.valid_to>current_date)
  UNION
  SELECT c.line_id,up.employment_id,(app.leave_superior_kinds())[up.depth],up.between_employment_ids
   FROM app.leave_superior_reach(ARRAY(SELECT held.covered FROM cover held),v_subject) up JOIN cover c ON c.covered=up.superior_employment_id
  UNION
  SELECT c.line_id,a.employment_id,'department_head',NULL
   FROM cover c JOIN public.department unit ON unit.head_employment_id=c.covered AND unit.tenant_id=v_tenant
   JOIN public.assignment a ON a.department_id=unit.id AND a.tenant_id=v_tenant AND a.valid_to IS NULL AND a.superseded_at IS NULL
   WHERE (v_subject IS NULL OR a.employment_id=v_subject)
    AND NOT EXISTS(SELECT 1 FROM public.assignment other LEFT JOIN public.department place ON place.id=other.department_id
     WHERE other.employment_id=a.employment_id AND other.valid_to IS NULL AND other.superseded_at IS NULL
      AND place.head_employment_id IS DISTINCT FROM c.covered)
  UNION
  SELECT c.line_id,a.employment_id,'business_unit_head',NULL
   FROM cover c JOIN public.business_unit bu ON bu.head_employment_id=c.covered AND bu.tenant_id=v_tenant
   JOIN public.department unit ON unit.business_unit_id=bu.id AND unit.tenant_id=v_tenant
   JOIN public.assignment a ON a.department_id=unit.id AND a.tenant_id=v_tenant AND a.valid_to IS NULL AND a.superseded_at IS NULL
   WHERE (v_subject IS NULL OR a.employment_id=v_subject)
    AND NOT EXISTS(SELECT 1 FROM public.assignment other LEFT JOIN public.department place ON place.id=other.department_id
     LEFT JOIN public.business_unit above ON above.id=place.business_unit_id
     WHERE other.employment_id=a.employment_id AND other.valid_to IS NULL AND other.superseded_at IS NULL
      AND above.head_employment_id IS DISTINCT FROM c.covered)
 ), asked AS MATERIALIZED (
  -- One row for each person a cover must reach where something waits: the employee, and every superior between. Everything is
  -- read by key, so the cost follows the people concerned. `units` is everything the cover rule reads of a person beside
  -- their company. Never the caller, never the person covered (a head is their own unit's head, and chose this stand-in),
  -- not even through a second employment as the superior between (10420).
  SELECT r.line_id,r.kind,r.subject,r.middles,w.id,e.company_id,
    coalesce(e.person_id<>v_person AND e.person_id<>c.covered_person AND (w.id<>r.subject OR (e.voided_at IS NULL
     AND (e.import_pending_attempt_id IS NULL OR e.import_pending_attempt_id=ANY(app.import_released_attempt_ids())))),false) AS fit,
    (SELECT string_agg(DISTINCT row(a.department_id,coalesce(a.business_unit_id,place.business_unit_id))::text,';')
     FROM public.assignment a LEFT JOIN public.department place ON place.id=a.department_id AND place.tenant_id=a.tenant_id
     WHERE a.employment_id=w.id AND a.tenant_id=v_tenant AND a.valid_to IS NULL AND a.superseded_at IS NULL) AS units
   FROM answers r JOIN cover c ON c.line_id=r.line_id
   CROSS JOIN LATERAL (SELECT r.subject AS id UNION ALL SELECT unnest(r.middles)) w
   LEFT JOIN public.employment e ON e.id=w.id AND e.tenant_id=v_tenant
   WHERE (p_task='leave.application' AND EXISTS(SELECT 1 FROM public.leave_request q
      WHERE q.employment_id=r.subject AND q.tenant_id=v_tenant AND q.status='pending' AND (p_target IS NULL OR q.id=p_target)))
    OR (p_task='leave.cancellation' AND EXISTS(SELECT 1 FROM public.leave_cancellation_request q
      WHERE q.employment_id=r.subject AND q.tenant_id=v_tenant AND q.status='pending' AND (p_target IS NULL OR q.id=p_target)))
 ), judged AS MATERIALIZED (
  -- The cover rule, asked for one person of each company and set of units: the others get the same answer. The rule refuses
  -- the caller's own person, who therefore never stands for a group. No join, so a large unit costs a sort.
  SELECT x.line_id,x.kind,x.subject,x.middles,x.fit AND coalesce(bool_or(x.answer) OVER (PARTITION BY x.line_id,x.company_id,x.units),false) AS yes FROM (
   SELECT g.*,CASE WHEN g.fit AND row_number() OVER (PARTITION BY g.line_id,g.company_id,g.units ORDER BY g.fit DESC)=1
     THEN app.delegation_line_covers(g.line_id,g.id,'leave',p_task) END AS answer FROM asked g) x
 ), reach AS MATERIALIZED (
  -- One cover must give both the relationship and the reach, to the employee and to every superior between.
  SELECT ok.subject,array_agg(DISTINCT ok.kind) AS kinds FROM (
   SELECT j.line_id,j.kind,j.subject,j.middles FROM judged j GROUP BY j.line_id,j.kind,j.subject,j.middles HAVING bool_and(j.yes)) ok GROUP BY ok.subject
 ), waiting AS MATERIALIZED (
  SELECT q.id,reach.subject AS employment_id,e.company_id,current_step.id AS step_id,'direct_manager'=ANY(reach.kinds) AS report
   FROM reach JOIN public.employment e ON e.id=reach.subject
   CROSS JOIN LATERAL (
    SELECT r.id FROM public.leave_request r WHERE p_task='leave.application' AND r.employment_id=reach.subject
     AND r.tenant_id=v_tenant AND r.status='pending' AND (p_target IS NULL OR r.id=p_target)
    UNION ALL
    SELECT r.id FROM public.leave_cancellation_request r WHERE p_task='leave.cancellation' AND r.employment_id=reach.subject
     AND r.tenant_id=v_tenant AND r.status='pending' AND (p_target IS NULL OR r.id=p_target)) q
   LEFT JOIN LATERAL (
    (SELECT s.id,s.approver_kind,s.approver_alternates FROM public.leave_approval_step s
      WHERE p_task='leave.application' AND s.leave_request_id=q.id AND s.status='pending' ORDER BY s.step_index,s.id LIMIT 1)
    UNION ALL
    (SELECT s.id,s.approver_kind,s.approver_alternates FROM public.leave_cancellation_step s
      WHERE p_task='leave.cancellation' AND s.cancellation_request_id=q.id AND s.status='pending' ORDER BY s.step_index,s.id LIMIT 1)) current_step ON true
   WHERE CASE WHEN current_step.id IS NOT NULL
     THEN app.leave_step_waits_for(current_step.approver_kind,NULL,current_step.approver_alternates,'{}'::uuid[],'{}'::jsonb[],reach.kinds)
     -- One with no step at all waits for the Direct Superior; one whose steps are all decided waits for nobody.
     ELSE 'direct_manager'=ANY(reach.kinds)
      AND NOT EXISTS(SELECT 1 FROM public.leave_approval_step s WHERE p_task='leave.application' AND s.leave_request_id=q.id)
      AND NOT EXISTS(SELECT 1 FROM public.leave_cancellation_step s WHERE p_task='leave.cancellation' AND s.cancellation_request_id=q.id) END
 ), proved AS MATERIALIZED (
  -- The login itself is proved only for the few callers something waits for: archived, blocked or stale grants see nothing.
  SELECT app.principal_snapshot_current() AS yes WHERE EXISTS(SELECT 1 FROM waiting)
 ), administered AS MATERIALIZED (
  SELECT app.employment_admin_maps(true)->'a' AS part WHERE EXISTS(SELECT 1 FROM waiting)
 ), related AS MATERIALIZED (
  SELECT unnest(app.access_visible_employment_ids()) AS id WHERE EXISTS(SELECT 1 FROM waiting)
 )
 SELECT w.id,w.employment_id,w.step_id,w.report FROM waiting w CROSS JOIN proved p CROSS JOIN administered a
  WHERE p.yes AND NOT coalesce((a.part ? 'all') OR (a.part->'ids') ? w.company_id::text,false)
   AND NOT EXISTS(SELECT 1 FROM related r WHERE r.id=w.employment_id);
END;
$$;
