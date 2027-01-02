-- Grade H: the role that owns these tables works on the current tenant's rows inside owner-run functions.
-- Each rule is addressed to the table's owner alone, for the commands those functions use.
DO $owner_rules$
DECLARE r record; command text; table_owner name;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('onehr_gradeh_ack_in_person', '{SELECT,DELETE}'),
  ('onehr_gradeh_ack_self', '{SELECT,INSERT,DELETE}'),
  ('onehr_gradeh_bu_band', '{SELECT,INSERT,DELETE}'),
  ('onehr_gradeh_bu_move', '{SELECT,INSERT,DELETE}'),
  ('onehr_gradeh_bu_signoff', '{SELECT,INSERT,DELETE}'),
  ('onehr_gradeh_final_move', '{SELECT,INSERT}'),
  ('onehr_gradeh_held', '{SELECT}'),
  ('onehr_gradeh_hod_agree', '{SELECT,INSERT,UPDATE,DELETE}'),
  ('onehr_gradeh_hod_move', '{SELECT,INSERT,DELETE}'),
  ('onehr_gradeh_hod_signoff', '{SELECT,INSERT,DELETE}'),
  ('onehr_gradeh_kpi_entry', '{SELECT,INSERT,UPDATE,DELETE}'),
  ('onehr_gradeh_kpi_line', '{SELECT,INSERT,UPDATE,DELETE}'),
  ('onehr_gradeh_lp_answer', '{SELECT,DELETE}'),
  ('onehr_gradeh_offline_move', '{SELECT,INSERT}'),
  ('onehr_gradeh_offline_result', '{SELECT,INSERT,UPDATE}'),
  ('onehr_gradeh_person', '{SELECT,UPDATE}'),
  ('onehr_gradeh_rating', '{SELECT,DELETE}'),
  ('onehr_gradeh_record', '{SELECT,INSERT,UPDATE}'),
  ('onehr_gradeh_release', '{SELECT,INSERT,DELETE}'),
  ('onehr_gradeh_release_band', '{SELECT,INSERT,DELETE}'),
  ('onehr_gradeh_release_offline', '{SELECT,INSERT,DELETE}'),
  ('onehr_gradeh_reopen_copy', '{SELECT,INSERT}')
 ) AS v(table_name, commands)
 LOOP
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT table_owner FROM pg_catalog.pg_class c
   WHERE c.oid = pg_catalog.to_regclass('public.' || r.table_name);
  IF table_owner = 'ai_hr_app' THEN RAISE EXCEPTION 'Table % must not belong to the application role', r.table_name; END IF;
  FOREACH command IN ARRAY r.commands::text[]
  LOOP
   EXECUTE format('CREATE POLICY %I ON public.%I FOR %s TO %I %s',
    r.table_name || '_owner_' || lower(command), r.table_name, command, table_owner,
    CASE command WHEN 'INSERT' THEN 'WITH CHECK (tenant_id = app.current_tenant_id())'
     WHEN 'UPDATE' THEN 'USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id())'
     ELSE 'USING (tenant_id = app.current_tenant_id())' END);
  END LOOP;
 END LOOP;
END $owner_rules$;
