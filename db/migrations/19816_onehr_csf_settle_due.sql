-- The daily settle. A signature settles its own group, but a plan can also come due with no signature at all: a BG CEO seat empties, or a branch manager
-- or a BU CEO leaves. Source: OneHR, source_module_commit_mail (make_missing_all), the settle half of its daily run: every group the approver has signed is
-- settled again by the one rule (app.onehr_csf_settle), nothing else. The caller takes one group a transaction, so one group's failure undoes no other's.
CREATE FUNCTION app.onehr_csf_settle_groups() RETURNS TABLE (group_id uuid, fy integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT DISTINCT s.group_id, s.fy FROM public.onehr_csf_sign s
  WHERE s.tenant_id = app.current_tenant_id() AND s.role = 'ec' AND s.cleared_at IS NULL AND app.onehr_csf_flag('onehr_csf')
  ORDER BY s.fy, s.group_id
$$;--> statement-breakpoint
-- Settles one of those groups and says how many plans it froze. Any other group, or CSF switched off: nothing.
CREATE FUNCTION app.onehr_csf_settle_due(grp uuid, year integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  before integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(format('onehr_csf_sign:%s:%s:%s', app.current_tenant_id(), grp, year), 0));
  IF NOT EXISTS (SELECT 1 FROM app.onehr_csf_settle_groups() g WHERE g.group_id = grp AND g.fy = year) THEN RETURN 0; END IF;
  before := (SELECT count(*) FROM app.onehr_csf_group_plans(grp, year) p WHERE p.status = 'frozen');
  PERFORM app.onehr_csf_settle(grp, year, NULL);
  RETURN (SELECT count(*) FROM app.onehr_csf_group_plans(grp, year) p WHERE p.status = 'frozen') - before;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_csf_settle_groups(), app.onehr_csf_settle_due(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_csf_settle_groups(), app.onehr_csf_settle_due(uuid, integer) TO ai_hr_app;
