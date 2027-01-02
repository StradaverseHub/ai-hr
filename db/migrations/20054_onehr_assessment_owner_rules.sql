-- Assessment records and sign-in requests: the role that owns these tables works on the current tenant's rows inside owner-run functions.
-- Each rule is addressed to the table's owner alone, for the commands those functions use.
DO $owner_rules$
DECLARE r record; command text; table_owner name;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('onehr_signin_request', '{SELECT,INSERT}'),
  ('performance_assessment_attachment_link', '{SELECT}'),
  ('performance_assessment_conversation', '{SELECT}'),
  ('performance_assessment_guide_use', '{SELECT,INSERT,UPDATE}'),
  ('performance_assessment_participation', '{SELECT}'),
  ('performance_assessment_profit_achievement', '{SELECT}'),
  ('performance_assessment_rating_record', '{SELECT,INSERT,UPDATE}'),
  ('performance_assessment_release', '{SELECT,UPDATE}'),
  ('performance_assessment_talent', '{SELECT,INSERT,UPDATE}')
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
--> statement-breakpoint
-- A draft stays private to its writer. The owner reads the unsent competency answers only, so that the check for a
-- started competency section sees them whoever asks.
DO $draft_rule$
DECLARE table_owner name;
BEGIN
 SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT table_owner FROM pg_catalog.pg_class c
  WHERE c.oid = 'public.performance_assessment_draft'::pg_catalog.regclass;
 IF table_owner = 'ai_hr_app' THEN RAISE EXCEPTION 'Table performance_assessment_draft must not belong to the application role'; END IF;
 EXECUTE format('CREATE POLICY assessment_draft_competency_owner_read ON public.performance_assessment_draft FOR SELECT TO %I
  USING (tenant_id = app.current_tenant_id() AND kind IN (''competency_self'', ''competency_manager''))', table_owner);
END $draft_rule$;
