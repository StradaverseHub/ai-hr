-- The next planned work on the site within seven days, for Ask OneHR's fixed answer (live OneHR's notice_next).
-- The bar itself still shows from one hour before (17200). Any signed-in person of the tenant may ask.
CREATE FUNCTION app.onehr_bar_next() RETURNS TABLE(work_kind text, starts_at timestamptz, ends_at timestamptz, closes boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT n.bar_work_kind, n.bar_starts_at, n.bar_ends_at, n.bar_closes
    FROM public.notice n
   WHERE n.tenant_id = app.current_tenant_id() AND n.bar = 'work' AND n.bar_ended_at IS NULL
     AND n.bar_ends_at > now() AND n.bar_starts_at <= now() + interval '7 days'
     AND EXISTS(SELECT 1 FROM public.app_user u WHERE u.id = app.current_user_id() AND u.tenant_id = n.tenant_id
                 AND u.archived_at IS NULL AND NOT app.login_blocked(u.id))
   ORDER BY n.bar_starts_at, n.id LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_bar_next() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_bar_next() TO ai_hr_app;
