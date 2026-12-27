-- 10770 — af21d85f stage 1: what Personnel Postings say about one employee, for the movement import's
-- "Overwrite All Existing Movement Records".
--
-- A decision from Probation, Offboarding or Contract Personnel that waits for approval lives in personnel_posting, and its
-- rows are readable only by its approvers and a few named roles (personnel_posting_read). HR who may replace an employee's
-- movement history is often none of them, so without this function the import could not see that a Resignation or a
-- Confirmation is waiting, and would rebuild the history underneath the decision.
--
-- One function, no table change. It answers for ONE employment and returns only: the source, the event type, whether the
-- decision is waiting or approved, and the id of the movement an approved one created (so the check can say which module
-- recorded a movement, and can refuse a movement an approved Offboarding decision has scheduled). It returns none of the
-- proposed or edited values, no reason, no approver and no rejected decision.
--
-- Access: the caller must be signed in and hold workforce.maintain for this employment; anyone else is REFUSED (42501) and not
-- answered with an empty list, which would read as "nothing is waiting". PL/pgSQL with a pinned search_path; executable by the
-- application role only.
--
-- Additive: the previous release never calls it. No data is written and no policy changes. Applies as the restricted owner.
-- Carries no deployment authority. Rollback: DROP FUNCTION app.movement_replace_postings(uuid).
CREATE FUNCTION app.movement_replace_postings(p_employment uuid)
RETURNS TABLE(source text,event_type text,status text,movement_id text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_tenant uuid:=app.current_tenant_id();
BEGIN
 IF v_tenant IS NULL OR app.current_user_id() IS NULL OR p_employment IS NULL
  OR app.access_workforce_employment(p_employment,'workforce.maintain') IS NOT TRUE
  THEN RAISE EXCEPTION 'Personnel postings are unavailable for this employment' USING ERRCODE='42501';END IF;
 RETURN QUERY SELECT p.source,p.event_type,p.status,p.movement_id FROM public.personnel_posting p
  WHERE p.tenant_id=v_tenant AND p.employment_id=p_employment
   AND(p.status='pending' OR p.status='approved' AND p.movement_id IS NOT NULL)
  ORDER BY p.number;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.movement_replace_postings(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.movement_replace_postings(uuid) TO ai_hr_app;
