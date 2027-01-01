-- Year-End department review (HOD): who was added with a Confirmation rating, and their starting potential.
ALTER TABLE public.onehr_ye_cycle_participant ADD COLUMN via text;--> statement-breakpoint
ALTER TABLE public.onehr_ye_cycle_participant ADD COLUMN conf_potential text;--> statement-breakpoint

-- The participant table is admin-only, and a HOD is not an admin. This returns only the two things a review shows.
CREATE FUNCTION app.onehr_ye_newly_confirmed(p_cycle integer) RETURNS TABLE (subject_id integer, conf_potential text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.subject_id, c.conf_potential FROM public.onehr_ye_cycle_participant c
  WHERE c.tenant_id = (SELECT app.current_tenant_id()) AND c.cycle_id = p_cycle
    AND c.mode = 'add' AND c.via IN ('confirmation', 'confirmation_kept')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ye_newly_confirmed(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_newly_confirmed(integer) TO ai_hr_app;
--> statement-breakpoint
-- Department Review asks whether a lock above closes a person, and whether that lock is a calibration group's.
GRANT EXECUTE ON FUNCTION app.onehr_ye_calib_closed(integer, text, text, integer[]) TO ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_ye_calib_groups_of(integer[]) TO ai_hr_app;
