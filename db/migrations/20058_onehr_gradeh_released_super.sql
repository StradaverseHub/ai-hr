-- Whether a Grade H person's result is released, for the super admin's list of who an email leaves out.
CREATE FUNCTION app.onehr_gradeh_released_super(wanted_cycle uuid, wanted_employment uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN app.onehr_ye_super() THEN app.onehr_gradeh_released(wanted_cycle, wanted_employment) ELSE false END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_released_super(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_released_super(uuid, uuid) TO ai_hr_app;
