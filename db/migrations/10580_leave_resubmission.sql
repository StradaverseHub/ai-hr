-- Edit & Resubmit of a rejected or cancelled leave application (board c507f512, plan revision 4, stage 2), 23 December 2026.
-- Reservation 10580 @ idx 13980 / when 1795495010580. Applies after 10430.
--
-- 1. leave_request.resubmitted_from_id: the rejected or cancelled application this one was made from. NULL on every
--    existing row and on every application that is not a resubmission. Nothing is written to the old application.
--    * leave_request_resubmitted_from_fk is composite on (tenant_id, employment_id): a link can never reach another
--      customer's or another employee's application, nor the same person's other employment. It needs the unique index
--      leave_request_person_key_uq on the row's own key.
--    * leave_request_resubmitted_from_uq (partial) is the rule "an application is resubmitted once". Two presses at the
--      same moment, a second tab and a hand-made request all meet it; core/leave.ts answers the second one in words.
--    * leave_request_resubmission_fixed: the link is written with the row and never changed or removed afterwards.
-- 2. app.leave_requests_waiting_outside (10420, last body 10430) returns one more field: the short Application ID of the
--    old application, for an approver who cannot see the employee and decides during their own turn. The reference only:
--    not its row, its outcome or the reason it was rejected. A returned column cannot be added in place, so the function is
--    dropped and created again in this transaction with the same rule, order, limit and grants. The previous release names
--    the columns it reads, so it keeps working on this schema.
--
-- The index and key builds scan leave_request once each; the larger one runs first, while the table can still be read. The
-- column is new and NULL, so the partial index is empty and the foreign key has nothing to check. They are built here and
-- not deferred: both rules have to hold from the first use.
-- No data is written and no policy changes; a new column is covered by the table's existing row security and grants.
-- Rollback: restore the 10430 function, then drop the trigger, its function, the constraint, the two indexes and the column.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
DO $source_guard$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.leave_requests_waiting_outside(uuid,integer)'::regprocedure) IS DISTINCT FROM 'a86929f5ceb4d3d4c911c35059654341' THEN
  RAISE EXCEPTION 'app.leave_requests_waiting_outside is not the 10430 body' USING ERRCODE='55000'; END IF;
END;
$source_guard$;
--> statement-breakpoint
CREATE UNIQUE INDEX leave_request_person_key_uq ON public.leave_request (tenant_id, employment_id, id);
--> statement-breakpoint
ALTER TABLE public.leave_request ADD COLUMN resubmitted_from_id uuid;
--> statement-breakpoint
CREATE UNIQUE INDEX leave_request_resubmitted_from_uq ON public.leave_request (resubmitted_from_id) WHERE resubmitted_from_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE public.leave_request
 ADD CONSTRAINT leave_request_resubmitted_from_fk FOREIGN KEY (tenant_id, employment_id, resubmitted_from_id)
  REFERENCES public.leave_request (tenant_id, employment_id, id),
 ADD CONSTRAINT leave_request_resubmitted_from_other CHECK (resubmitted_from_id <> id);
--> statement-breakpoint
CREATE FUNCTION app.leave_request_resubmission_fixed() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 RAISE EXCEPTION 'The link of a resubmitted leave application cannot be changed' USING ERRCODE='42501';
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_request_resubmission_fixed() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER leave_request_resubmission_fixed BEFORE UPDATE OF resubmitted_from_id ON public.leave_request
 FOR EACH ROW WHEN (NEW.resubmitted_from_id IS DISTINCT FROM OLD.resubmitted_from_id) EXECUTE FUNCTION app.leave_request_resubmission_fixed();
--> statement-breakpoint
DROP FUNCTION app.leave_requests_waiting_outside(uuid,integer);
--> statement-breakpoint
CREATE FUNCTION app.leave_requests_waiting_outside(p_request uuid,p_limit integer)
RETURNS TABLE(id uuid,employment_id uuid,person_id uuid,employee text,employee_code text,company_id uuid,company text,created_at timestamptz,
 leave_type text,leave_type_i18n jsonb,type_code text,start_date date,end_date date,days numeric,duration_type text,half_day_edge text,hours numeric,
 from_time time,to_time time,reason text,employee_remark text,has_document boolean,step_index integer,step_kind text,step_count integer,dates jsonb,
 resubmitted_from text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
#variable_conflict use_column
BEGIN
 RETURN QUERY SELECT q.id,q.employment_id,e.person_id,p.full_name::text,e.employee_code::text,e.company_id,c.legal_name::text,q.created_at,
   lt.name::text,lt.i18n,lt.code::text,q.start_date,q.end_date,q.days,q.duration_type::text,q.half_day_edge::text,q.hours,
   q.from_time,q.to_time,q.reason::text,q.employee_remark::text,
   EXISTS(SELECT 1 FROM public.leave_request_attachment f WHERE f.leave_request_id=q.id),
   s.step_index,s.approver_kind::text,(SELECT count(*)::integer FROM public.leave_approval_step n WHERE n.leave_request_id=q.id),
   (SELECT jsonb_agg(jsonb_build_object('leaveDate',d.leave_date,'days',d.days::text,'status',d.status) ORDER BY d.leave_date)
    FROM public.leave_request_date d WHERE d.leave_request_id=q.id),
   upper(left(q.resubmitted_from_id::text,8))
  FROM app.leave_request_turn_targets(p_request) t JOIN public.leave_request q ON q.id=t.target_id
  JOIN public.employment e ON e.id=q.employment_id JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
  JOIN public.company c ON c.id=e.company_id JOIN public.leave_type lt ON lt.id=q.leave_type_id
  LEFT JOIN public.leave_approval_step s ON s.id=t.step_id
  ORDER BY q.created_at DESC,q.id LIMIT least(greatest(coalesce(p_limit,200),1),1000);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.leave_requests_waiting_outside(uuid,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.leave_requests_waiting_outside(uuid,integer) TO ai_hr_app;
