-- OneHR's new joiners go by the day the employee record was made. OneHR administration reads app.onehr_employment,
-- which does not carry that column, so it is read here for the companies the caller administers, and nothing else.
CREATE FUNCTION app.onehr_employment_made() RETURNS TABLE(id uuid, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT e.id, e.created_at FROM employment e
 WHERE e.tenant_id = app.current_tenant_id() AND app.onehr_admin(e.company_id)
$$;
REVOKE ALL ON FUNCTION app.onehr_employment_made() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.onehr_employment_made() TO ai_hr_app;
