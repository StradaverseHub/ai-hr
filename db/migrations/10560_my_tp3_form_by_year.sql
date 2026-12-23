-- An employee's own TP3 draft names its form by assessment year (board 07fa93d7, stage 2), 23 December 2026.
--
-- app.my_tp3_save_draft (0591, last restated by 5004) accepted one form marker, 'tp3-2026'. LHDN has a new TP3 for 2027
-- with other Section D item numbers, so a draft for 2027 is marked 'tp3-2027'. The body below is 5004's; only the form
-- condition changed: 'tp3-' and four digits, a year from 2026 up to the assessment year of the draft. An earlier form
-- stays accepted, because the previous application version still writes 'tp3-2026' while a release is being installed.
-- CASE checks the shape before the year is cast, so a malformed marker is refused as 'Invalid TP3 draft'.
-- Its brackets are needed: without them PL/pgSQL takes the CASE's own THEN for the end of the IF condition.
--
-- CREATE OR REPLACE keeps the owner and the grants (ai_hr_app executes). No table, policy, grant, trigger or data change.
CREATE OR REPLACE FUNCTION app.my_tp3_save_draft(wanted_employment uuid,wanted_year integer,expected_revision integer,
 wanted_month smallint,wanted_employers jsonb,wanted_payload jsonb,wanted_declaration boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE e public.employment;d public.employee_tp3_draft;result uuid;y integer;
BEGIN
 PERFORM app.access_workforce_write_lock();
 IF app.current_tenant_id() IS NULL OR current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off' THEN RAISE EXCEPTION 'Statutory source unavailable' USING ERRCODE='42501';END IF;
 IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('leave-dependency-configuration:'||app.current_tenant_id()::text,0)) THEN RAISE EXCEPTION 'Statutory source unavailable' USING ERRCODE='55P03';END IF;
 e:=app.my_tp3_eligible(wanted_employment);y:=extract(year FROM coalesce(e.join_date,e.hired_on));
 IF wanted_year IS DISTINCT FROM y OR expected_revision<0 OR expected_revision IS NULL OR wanted_declaration IS NULL
  OR wanted_month NOT BETWEEN 1 AND 12 OR jsonb_typeof(wanted_employers) IS DISTINCT FROM 'array'
  OR jsonb_typeof(wanted_payload) IS DISTINCT FROM 'object' OR (CASE WHEN wanted_payload->>'form' ~ '^tp3-[0-9]{4}$' THEN substr(wanted_payload->>'form',5)::integer NOT BETWEEN 2026 AND y ELSE true END)
  OR wanted_payload ? 'remarks' OR pg_column_size(wanted_payload)>30000 OR pg_column_size(wanted_employers)>10000
  OR (SELECT count(*) FROM jsonb_object_keys(wanted_payload))<>3 OR NOT wanted_payload ?& ARRAY['form','sectionC','sectionD'] THEN RAISE EXCEPTION 'Invalid TP3 draft'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tp3|'||e.tenant_id::text||'|'||e.person_id::text||'|'||y::text,0));
 IF EXISTS(SELECT 1 FROM public.employee_tp3 c WHERE c.tenant_id=e.tenant_id AND c.person_id=e.person_id AND c.assessment_year=y) THEN RAISE EXCEPTION 'TP3 canonical record already exists; ask Payroll for correction'; END IF;
 SELECT r.* INTO d FROM public.employee_tp3_draft r WHERE r.tenant_id=e.tenant_id AND r.person_id=e.person_id AND r.assessment_year=y FOR UPDATE;
 IF FOUND THEN
  IF d.submitted_at IS NOT NULL OR d.revision IS DISTINCT FROM expected_revision OR d.employment_id<>e.id THEN RAISE EXCEPTION 'TP3 draft changed; reload before saving'; END IF;
  UPDATE public.employee_tp3_draft SET deduction_month=wanted_month,previous_employers=wanted_employers,payload=wanted_payload,
   declaration_accepted=wanted_declaration,revision=revision+1,updated_at=clock_timestamp() WHERE id=d.id RETURNING id INTO result;
 ELSE
  IF expected_revision<>0 THEN RAISE EXCEPTION 'TP3 draft changed; reload before saving'; END IF;
  INSERT INTO public.employee_tp3_draft(tenant_id,person_id,employment_id,assessment_year,deduction_month,previous_employers,payload,declaration_accepted)
   VALUES(e.tenant_id,e.person_id,e.id,y,wanted_month,wanted_employers,wanted_payload,wanted_declaration) RETURNING id INTO result;
 END IF;
 RETURN result;
END $$;
