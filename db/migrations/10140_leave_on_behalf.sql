-- Board 60c7dca0 (18 December 2026): Leave › HR › Request on Behalf and Approve on Behalf. Allocated 10140 (journal
-- index 13540, when 1795495010140) by the release coordinator (docs/MIGRATION-ALLOCATION.md).
--
-- Who submitted an application and how each decision was taken become stored facts, so screens and approval history
-- can say "Submitted on behalf by …" and "Approved by …, on behalf of …" without guessing:
--
--   leave_request.submitted_by_user_id / submitted_by_employment_id
--       the person who filed the application when it is not the employee (NULL = the employee filed it, and every
--       existing row). Written once by core/leave.ts insertLeaveRequest, in the submission's own transaction.
--   leave_request.decided_acting_mode / decided_on_behalf_of_employment_id / decided_by_user_id
--   leave_approval_step.acting_mode / on_behalf_of_employment_id / decided_by_user_id
--       how the request's final decision (no step rows) and each step's decision was taken:
--         assigned       the approver the step routes to (or a holder of the step's role) decided;
--         delegate       a stand-in under an approval delegation decided for the approver;
--         administrator  HR decided from Approvals, as HR always could (a label; nobody's access changes);
--         on_behalf      Approve on Behalf (leave.approve_on_behalf) for the named approver.
--       on_behalf_of_employment_id names the assigned approver whenever the step routes to a person; the acting user
--       is decided_by_user_id. NULL on every existing row: old rows read as they do today.
--
-- Writers of both tables reviewed before the CHECK below: the submission insert and the approval-step insert
-- (core/leave.ts insertLeaveRequest / prepareApprovalSteps), the decision updates (decideLeaveEffectTx,
-- finalizeLeaveApproval / finalizeLeaveRejection, the per-date path, editLeaveRequest's chain rebuild, cancellation and
-- withdrawal status updates), the partial-cancellation split insert and Leave History Data Import's insert. None writes
-- the new columns except the decision writers, which write only the four values below; every other writer leaves them
-- NULL, which the CHECK admits. The CHECK is on the new nullable column only, so adding it scans rows that are all NULL.
--
-- The tables keep their table-level grants (0001, 0085) and row security; no grant or policy changes. Applies as the
-- restricted owner. ADD COLUMN without a default rewrites nothing; lock_timeout bounds the catalogue locks.
--
-- Functions:
--   app.approval_history_page (7290) is redefined with the same signature, rows, filters and order. Only its two
--   "on behalf of" columns change: a decision that recorded its acting mode (payload `actingMode`) reports the stored
--   approver (payload `onBehalfOfEmploymentId`, NULL for an assigned decision); a decision without one keeps the
--   delegate-edge derivation, so old rows read as before. app.approval_history_events is untouched.
--   app.own_leave_request_acting(uuid[]) is new: for leave requests the CALLER OWNS (the 0472 ownership predicate),
--   the display name of who submitted it on the employee's behalf, and for the request and each step the acting mode
--   and the assigned approver's name. Names only; any other id returns no rows. Neither function calls an access
--   primitive. PUBLIC revoked; ai_hr_app executes.
--
-- Rollback: DROP FUNCTION app.own_leave_request_acting(uuid[]); re-create app.approval_history_page from 7290; drop the
-- columns (the application then stops writing them).
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.leave_request
  ADD COLUMN submitted_by_user_id uuid REFERENCES public.app_user(id),
  ADD COLUMN submitted_by_employment_id uuid REFERENCES public.employment(id),
  ADD COLUMN decided_acting_mode text,
  ADD COLUMN decided_on_behalf_of_employment_id uuid REFERENCES public.employment(id),
  ADD COLUMN decided_by_user_id uuid REFERENCES public.app_user(id);
--> statement-breakpoint
ALTER TABLE public.leave_request ADD CONSTRAINT leave_request_decided_acting_mode_check
  CHECK (decided_acting_mode IS NULL OR decided_acting_mode IN ('assigned', 'delegate', 'administrator', 'on_behalf'));
--> statement-breakpoint
ALTER TABLE public.leave_approval_step
  ADD COLUMN acting_mode text,
  ADD COLUMN on_behalf_of_employment_id uuid REFERENCES public.employment(id),
  ADD COLUMN decided_by_user_id uuid REFERENCES public.app_user(id);
--> statement-breakpoint
ALTER TABLE public.leave_approval_step ADD CONSTRAINT leave_approval_step_acting_mode_check
  CHECK (acting_mode IS NULL OR acting_mode IN ('assigned', 'delegate', 'administrator', 'on_behalf'));
--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.approval_history_page(
  p_from timestamptz,
  p_to timestamptz,
  p_aggregate_types text[],
  p_action text,
  p_decider_employment_id uuid,
  p_anchor uuid,
  p_backwards boolean,
  p_limit int
)
  RETURNS TABLE (
    id uuid,
    aggregate_type text,
    aggregate_id uuid,
    event_type text,
    occurred_at timestamptz,
    subject_employment_id uuid,
    subject_name text,
    decider_name text,
    is_auto boolean,
    on_behalf_of_employment_id uuid,
    on_behalf_of_name text,
    payload jsonb
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT
    e.id,
    e.aggregate_type,
    e.aggregate_id,
    e.event_type,
    e.occurred_at,
    e.subject_employment_id,
    subj_p.full_name,
    actor_p.full_name,
    COALESCE((e.payload->>'auto')::boolean, false),
    CASE WHEN e.payload ? 'actingMode' THEN stored_e.id ELSE ob.delegator_employment_id END,
    CASE WHEN e.payload ? 'actingMode' THEN stored_p.full_name ELSE ob.delegator_name END,
    e.payload
  FROM app.approval_history_events(p_from, p_to, p_aggregate_types, p_action, p_decider_employment_id,
         p_anchor, p_backwards, p_limit) e
  LEFT JOIN public.employment subj_e ON subj_e.id = e.subject_employment_id
  LEFT JOIN public.person subj_p ON subj_p.id = subj_e.person_id
  LEFT JOIN public.app_user actor_u ON actor_u.id = e.actor_id
  LEFT JOIN public.person actor_p ON actor_p.id = actor_u.person_id
  LEFT JOIN public.employment stored_e
    ON stored_e.tenant_id = e.tenant_id
   AND e.payload->>'actingMode' IN ('delegate', 'administrator', 'on_behalf')
   AND (e.payload->>'onBehalfOfEmploymentId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   AND stored_e.id = (e.payload->>'onBehalfOfEmploymentId')::uuid
  LEFT JOIN public.person stored_p ON stored_p.id = stored_e.person_id
  LEFT JOIN LATERAL (
    SELECT del.subordinate_employment_id AS delegator_employment_id, dp.full_name AS delegator_name
    FROM public.reporting_line del
    JOIN public.employment del_emp ON del_emp.id = del.manager_employment_id
    JOIN public.employment deleg_e ON deleg_e.id = del.subordinate_employment_id
    JOIN public.person dp ON dp.id = deleg_e.person_id
    WHERE NOT (e.payload ? 'actingMode')
      AND del.line_type::text = 'delegate'
      AND del.tenant_id = e.tenant_id
      AND del_emp.person_id = actor_u.person_id
      AND del.valid_from <= ((e.occurred_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
      AND (del.valid_to IS NULL OR del.valid_to > ((e.occurred_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
      AND (del.superseded_at IS NULL OR del.superseded_at > e.occurred_at)
      AND EXISTS (
        SELECT 1 FROM public.reporting_line adm
        WHERE adm.subordinate_employment_id = e.subject_employment_id
          AND adm.line_type = 'administrative'
          AND adm.manager_employment_id = del.subordinate_employment_id
          AND adm.valid_from <= ((e.occurred_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
          AND (adm.valid_to IS NULL OR adm.valid_to > ((e.occurred_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
          AND (adm.superseded_at IS NULL OR adm.superseded_at > e.occurred_at)
      )
    ORDER BY del.valid_from, del.id
    LIMIT 1
  ) ob ON true
  ORDER BY
    CASE WHEN COALESCE(p_backwards, false) THEN e.occurred_at END ASC,
    CASE WHEN COALESCE(p_backwards, false) THEN e.sequence END ASC,
    CASE WHEN NOT COALESCE(p_backwards, false) THEN e.occurred_at END DESC,
    CASE WHEN NOT COALESCE(p_backwards, false) THEN e.sequence END DESC;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.approval_history_page(timestamptz, timestamptz, text[], text, uuid, uuid, boolean, int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.approval_history_page(timestamptz, timestamptz, text[], text, uuid, uuid, boolean, int) TO ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.own_leave_request_acting(p_leave_request_ids uuid[])
  RETURNS TABLE(
    leave_request_id uuid,
    step_index integer,
    submitted_by_name text,
    acting_mode text,
    on_behalf_of_name text
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH owned AS (
    SELECT lr.id, lr.submitted_by_employment_id, lr.decided_acting_mode, lr.decided_on_behalf_of_employment_id
    FROM public.leave_request lr
    JOIN public.employment e ON e.id = lr.employment_id AND e.tenant_id = lr.tenant_id
    WHERE lr.id = ANY(p_leave_request_ids)
      AND lr.tenant_id = app.current_tenant_id()
      AND EXISTS (
        SELECT 1 FROM public.app_user u
        WHERE u.id = app.current_user_id() AND u.tenant_id = lr.tenant_id AND u.person_id = e.person_id
      )
  )
  SELECT o.id, NULL::integer,
         (SELECT p.full_name FROM public.employment se JOIN public.person p ON p.id = se.person_id AND p.tenant_id = se.tenant_id
           WHERE se.id = o.submitted_by_employment_id AND se.tenant_id = app.current_tenant_id()),
         o.decided_acting_mode,
         (SELECT p.full_name FROM public.employment be JOIN public.person p ON p.id = be.person_id AND p.tenant_id = be.tenant_id
           WHERE be.id = o.decided_on_behalf_of_employment_id AND be.tenant_id = app.current_tenant_id())
  FROM owned o
  UNION ALL
  SELECT s.leave_request_id, s.step_index, NULL::text, s.acting_mode,
         (SELECT p.full_name FROM public.employment be JOIN public.person p ON p.id = be.person_id AND p.tenant_id = be.tenant_id
           WHERE be.id = s.on_behalf_of_employment_id AND be.tenant_id = app.current_tenant_id())
  FROM public.leave_approval_step s
  JOIN owned o ON o.id = s.leave_request_id
  WHERE s.tenant_id = app.current_tenant_id() AND s.acting_mode IS NOT NULL;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.own_leave_request_acting(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.own_leave_request_acting(uuid[]) TO ai_hr_app;
