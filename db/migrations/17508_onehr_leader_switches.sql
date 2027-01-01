-- The leader switches page writes rows; the existing policy already limits them to the super admin.
GRANT INSERT, UPDATE, DELETE ON public.onehr_leader_ability TO ai_hr_app;--> statement-breakpoint
-- Every signed-in request may ask whether one switch is off; it returns nothing else about the table.
CREATE FUNCTION app.onehr_leader_switch_off(wanted text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS(SELECT 1 FROM public.onehr_leader_ability l
    WHERE l.tenant_id = app.current_tenant_id() AND l.ability = wanted AND NOT l.allowed)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_leader_switch_off(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_leader_switch_off(text) TO ai_hr_app;
