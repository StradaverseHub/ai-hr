-- Access sweep Part 1.2 follow-up: a group of hires records its Group structure tags with one statement.
-- docs/adr/2026-12-14-access-primitive-sweep.md (20 December 2026 amendment). Owner approval: 20 December 2026.
--
-- Why: with a published Group structure, app.company_org_assignment_record() (2126, 6431) ran once per assignment row and
-- inserted that row's employment_organisation_classification by itself. Each such INSERT is a statement that moves
-- company_organisation_source_epoch (10010), so a group of N hires left N versions of the tenant's one epoch row.
--
-- What changes:
--   * A multi-row INSERT into assignment records its tags in one INSERT, in a new AFTER STATEMENT trigger. Every row
--     passes the same admission (app.record_employment_organisation_tags), gets the same tags, idempotency key and
--     actor, and the same employment.organisation-tagged event, in the order of the inserted rows.
--   * A single-row INSERT, every UPDATE and every row of a protected Contract posting frame keep the row route, with
--     6431's body unchanged below its first check.
-- To let the row trigger see whether its statement has more than one row it needs a transition table, which a trigger
-- for INSERT OR UPDATE OF cannot have: it becomes two triggers, the INSERT one keeping its name.
--
-- Nothing else changes: no table, column, index, policy, grant to the application or existing row. Applies as the
-- restricted owner, which owns the table and the functions.
DO $employee_import_tag_set_predecessor$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.company_org_assignment_record()'::regprocedure)<>'550021bcaad4576c53c171e0d1708ccc'
  OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.record_employment_organisation_tags_owner(uuid,uuid,date,text,uuid)'::regprocedure)<>'4be916c36925c9f5f07233975c9633c3'
  OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='app.record_employment_organisation_tags(uuid,uuid,date,text)'::regprocedure)<>'664374d7e45ce550ad4e6317ac81a0c2'
 THEN RAISE EXCEPTION 'Organisation tag owner source drift; review before adding the set route';END IF;
 IF (SELECT count(*) FROM pg_trigger WHERE tgrelid='public.assignment'::regclass AND tgfoid='app.company_org_assignment_record()'::regprocedure AND tgname='organisation_assignment_record')<>1
 THEN RAISE EXCEPTION 'Assignment organisation trigger drift; review before adding the set route';END IF;
END
$employee_import_tag_set_predecessor$;
--> statement-breakpoint
-- The protected Contract posting frame of this very transaction and connection (6431's own predicate).
CREATE FUNCTION app.company_org_assignment_framed(p_tenant uuid,p_employment uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM app.contract_posting_job_tx x WHERE x.tenant_id=p_tenant AND x.employment_id=p_employment
  AND x.job_id::text=current_setting('app.bulk_job',true) AND x.xact_id=txid_current() AND x.backend_pid=pg_backend_pid() AND x.login_name=session_user AND x.protected);
$$;
REVOKE ALL ON FUNCTION app.company_org_assignment_framed(uuid,uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.company_org_assignment_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_company uuid;frame app.contract_posting_job_tx;permit app.contract_posting_assignment_org_permit;source_row public.assignment;retained_row public.assignment;actual_events jsonb;
BEGIN
 IF TG_RELID<>'public.assignment'::regclass OR TG_NAME NOT IN('organisation_assignment_record','organisation_assignment_record_update') OR TG_WHEN<>'AFTER' OR TG_LEVEL<>'ROW' OR TG_OP NOT IN('INSERT','UPDATE')
 THEN RAISE EXCEPTION 'Use only the real native Assignment callback' USING ERRCODE='42501';END IF;
 -- 10240: the rows of a multi-row INSERT are recorded together by app.company_org_assignment_record_rows, except a row of
 -- a protected Contract posting frame, which keeps its own proof below. Only the INSERT trigger has this transition table.
 IF TG_OP='INSERT' THEN
  IF (SELECT count(*) FROM (SELECT 1 FROM new_rows LIMIT 2) several)>1 AND NOT app.company_org_assignment_framed(NEW.tenant_id,NEW.employment_id) THEN RETURN NEW;END IF;
 END IF;
 v_company:=coalesce(NEW.company_id,(SELECT company_id FROM employment WHERE id=NEW.employment_id AND tenant_id=NEW.tenant_id));
 IF NEW.tenant_id=app.current_tenant_id() AND (app.current_user_id() IS NOT NULL OR app.access_workforce_owner_company(v_company)) AND NEW.superseded_at IS NULL AND (NEW.valid_to IS NULL OR NEW.valid_to>NEW.valid_from) AND EXISTS(SELECT 1 FROM company_organisation_run WHERE tenant_id=NEW.tenant_id AND state='published' AND kind<>'retag' AND effective_on<=NEW.valid_from) THEN
  SELECT x.* INTO frame FROM app.contract_posting_job_tx x WHERE x.tenant_id=NEW.tenant_id AND x.employment_id=NEW.employment_id
   AND x.job_id::text=current_setting('app.bulk_job',true) AND x.xact_id=txid_current() AND x.backend_pid=pg_backend_pid() AND x.login_name=session_user AND x.protected;
  IF frame.job_id IS NOT NULL AND app.contract_posting_history_write_held(frame.job_id,NEW.employment_id) AND app.contract_posting_original_source_intact(frame.job_id,NEW.employment_id) THEN
   IF NOT EXISTS(SELECT 1 FROM public.assignment actual WHERE actual.id=NEW.id AND actual.tenant_id=NEW.tenant_id AND to_jsonb(actual)=to_jsonb(NEW))
   THEN RAISE EXCEPTION 'Use the actual persisted native Assignment image' USING ERRCODE='42501';END IF;
   SELECT p.* INTO permit FROM app.contract_posting_assignment_org_permit p WHERE p.tenant_id=frame.tenant_id AND p.job_id=frame.job_id
    AND p.employment_id=NEW.employment_id AND p.xact_id=frame.xact_id AND p.backend_pid=frame.backend_pid AND p.login_name=session_user FOR UPDATE;
   IF permit.id IS NOT NULL THEN
    SELECT a.* INTO source_row FROM public.assignment a WHERE a.id=permit.source_assignment_id AND a.tenant_id=permit.tenant_id AND a.employment_id=permit.employment_id;
    SELECT a.* INTO retained_row FROM public.assignment a WHERE a.id=permit.retained_assignment_id AND a.tenant_id=permit.tenant_id AND a.employment_id=permit.employment_id;
    SELECT jsonb_agg(to_jsonb(d) ORDER BY d.sequence) INTO actual_events FROM public.domain_event d
     WHERE d.tenant_id=permit.tenant_id AND d.subject_employment_id=permit.employment_id AND d.sequence<=frame.ledger_max_sequence
      AND EXISTS(SELECT 1 FROM jsonb_array_elements(permit.original_events) proof WHERE proof->>'id'=d.id::text);
    IF TG_OP<>'INSERT' OR permit.inserted_id IS NOT NULL OR permit.source_hash IS DISTINCT FROM frame.source_hash
     OR permit.source_assignment_hash IS DISTINCT FROM app.bulk_job_value_digest(permit.source_assignment)
     OR permit.original_events_hash IS DISTINCT FROM app.bulk_job_value_digest(actual_events)
     OR permit.company_id IS DISTINCT FROM v_company OR permit.effective_on IS DISTINCT FROM NEW.valid_from
     OR permit.candidate_hash IS DISTINCT FROM app.bulk_job_value_digest(app.contract_posting_assignment_org_normalized(to_jsonb(NEW)))
     OR source_row.id IS NULL
    THEN RAISE EXCEPTION 'Exact retained Assignment transform witness required' USING ERRCODE='42501';END IF;
    IF source_row.valid_to IS DISTINCT FROM NEW.valid_from OR to_jsonb(source_row)-'valid_to' IS DISTINCT FROM permit.source_assignment-'valid_to'
     OR retained_row.id IS NULL OR app.bulk_job_value_digest(to_jsonb(retained_row)) IS DISTINCT FROM permit.retained_assignment_hash
     OR permit.retained_before_hash IS DISTINCT FROM app.bulk_job_value_digest(app.contract_posting_assignment_org_before_row(permit.job_id,permit.employment_id,permit.retained_assignment_id))
    THEN RAISE EXCEPTION 'The canonical retained boundary and cover must be unchanged' USING ERRCODE='42501';END IF;
    UPDATE app.contract_posting_assignment_org_permit p SET inserted_id=NEW.id,inserted_hash=app.bulk_job_value_digest(to_jsonb(NEW)) WHERE p.id=permit.id;
   END IF;
   -- With no retained-transform permit, the strict existing movement/target date+company gate still applies.
   PERFORM app.record_employment_organisation_tags_owner(NEW.employment_id,v_company,NEW.valid_from,'assignment',frame.job_id);
  ELSE
   PERFORM app.record_employment_organisation_tags(NEW.employment_id,v_company,NEW.valid_from,'assignment');
  END IF;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION app.company_org_assignment_record_rows() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app.current_user_id();v_actor_kind text:=CASE WHEN app.current_user_id() IS NULL THEN 'system' ELSE 'user' END;
 r record;v_total integer;v_people integer;v_admitted boolean;
BEGIN
 IF TG_RELID<>'public.assignment'::regclass OR TG_NAME<>'organisation_assignment_record_rows' OR TG_WHEN<>'AFTER' OR TG_LEVEL<>'STATEMENT' OR TG_OP<>'INSERT'
 THEN RAISE EXCEPTION 'Use only the real native Assignment callback' USING ERRCODE='42501';END IF;
 IF (SELECT count(*) FROM (SELECT 1 FROM new_rows LIMIT 2) several)<2 OR t IS NULL THEN RETURN NULL;END IF;
 -- No published Group structure reaches any of these rows: nothing to record (the row route's own first question).
 IF NOT EXISTS(SELECT 1 FROM public.company_organisation_run g WHERE g.tenant_id=t AND g.state='published' AND g.kind<>'retag'
  AND g.effective_on<=(SELECT max(n.valid_from) FROM new_rows n WHERE n.tenant_id=t)) THEN RETURN NULL;END IF;
 -- The rows the row route would record, and the admission it would ask of each (app.record_employment_organisation_tags).
 WITH source AS MATERIALIZED(
  SELECT n.employment_id,coalesce(n.company_id,(SELECT e.company_id FROM public.employment e WHERE e.id=n.employment_id AND e.tenant_id=n.tenant_id)) AS company_id,n.valid_from
  FROM new_rows n WHERE n.tenant_id=t AND n.superseded_at IS NULL AND (n.valid_to IS NULL OR n.valid_to>n.valid_from)
   AND EXISTS(SELECT 1 FROM public.company_organisation_run g WHERE g.tenant_id=t AND g.state='published' AND g.kind<>'retag' AND g.effective_on<=n.valid_from)
   AND NOT app.company_org_assignment_framed(n.tenant_id,n.employment_id)
 ),recorded AS MATERIALIZED(SELECT s.* FROM source s WHERE u IS NOT NULL OR app.access_workforce_owner_company(s.company_id))
 SELECT count(*),count(DISTINCT x.employment_id),coalesce(bool_and(isfinite(x.valid_from) AND (app.principal_snapshot_current() OR app.access_workforce_owner_company(x.company_id))
   AND app.access_workforce_employment(x.employment_id,'workforce.maintain')
   AND EXISTS(SELECT 1 FROM public.employment e WHERE e.id=x.employment_id AND e.tenant_id=t)
   AND x.company_id IS NOT DISTINCT FROM app.company_org_employment_company(x.employment_id,x.valid_from)),true)
  INTO v_total,v_people,v_admitted FROM recorded x;
 IF v_total=0 THEN RETURN NULL;END IF;
 PERFORM app.access_workforce_write_lock();
 IF v_admitted IS NOT TRUE THEN RAISE EXCEPTION 'Organisation write scope is unavailable' USING ERRCODE='42501';END IF;
 -- Several assignments of one employment in one statement: each one's earlier tags depend on the one before it, so
 -- they are recorded one by one, as the row route would.
 IF v_people<>v_total THEN
  FOR r IN SELECT n.employment_id,coalesce(n.company_id,(SELECT e.company_id FROM public.employment e WHERE e.id=n.employment_id AND e.tenant_id=n.tenant_id)) AS company_id,n.valid_from
   FROM new_rows n WHERE n.tenant_id=t AND n.superseded_at IS NULL AND (n.valid_to IS NULL OR n.valid_to>n.valid_from)
    AND EXISTS(SELECT 1 FROM public.company_organisation_run g WHERE g.tenant_id=t AND g.state='published' AND g.kind<>'retag' AND g.effective_on<=n.valid_from)
    AND NOT app.company_org_assignment_framed(n.tenant_id,n.employment_id)
  LOOP
   IF u IS NOT NULL OR app.access_workforce_owner_company(r.company_id) THEN PERFORM app.record_employment_organisation_tags(r.employment_id,r.company_id,r.valid_from,'assignment');END IF;
  END LOOP;
  RETURN NULL;
 END IF;
 FOR r IN
  WITH numbered AS MATERIALIZED(SELECT n.*,row_number() OVER () AS n FROM new_rows n),
  source AS MATERIALIZED(
   SELECT n.n,n.employment_id,coalesce(n.company_id,(SELECT e.company_id FROM public.employment e WHERE e.id=n.employment_id AND e.tenant_id=n.tenant_id)) AS company_id,n.valid_from AS day
   FROM numbered n WHERE n.tenant_id=t AND n.superseded_at IS NULL AND (n.valid_to IS NULL OR n.valid_to>n.valid_from)
    AND EXISTS(SELECT 1 FROM public.company_organisation_run g WHERE g.tenant_id=t AND g.state='published' AND g.kind<>'retag' AND g.effective_on<=n.valid_from)
    AND NOT app.company_org_assignment_framed(n.tenant_id,n.employment_id)
  ),places AS MATERIALIZED(SELECT p.company_id,p.day,app.company_org_tags_unchecked(p.company_id,p.day) AS tags
   FROM (SELECT DISTINCT s.company_id,s.day FROM source s WHERE u IS NOT NULL OR app.access_workforce_owner_company(s.company_id)) p),
  wanted AS MATERIALIZED(
   SELECT s.n,s.employment_id,s.company_id,s.day,p.tags,
    (SELECT c.tags FROM public.employment_organisation_classification c WHERE c.tenant_id=t AND c.employment_id=s.employment_id AND c.effective_on<=s.day ORDER BY c.effective_on DESC,c.created_at DESC,c.id DESC LIMIT 1) AS previous,
    encode(sha256(convert_to(jsonb_build_array(s.employment_id,s.company_id,s.day,'assignment'::text,p.tags)::text,'UTF8')),'hex') AS k
   FROM source s JOIN places p ON p.company_id=s.company_id AND p.day=s.day
   WHERE p.tags->>'status' IS DISTINCT FROM 'legacy' AND NOT EXISTS(SELECT 1 FROM public.employment_organisation_classification c
    WHERE c.tenant_id=t AND c.employment_id=s.employment_id AND c.company_id=s.company_id AND c.effective_on=s.day AND c.tags=p.tags)
  ),added AS(
   INSERT INTO public.employment_organisation_classification(tenant_id,employment_id,company_id,effective_on,mapping_version_id,tags,trigger,actor_kind,actor_id,idempotency_key)
    SELECT t,w.employment_id,w.company_id,w.day,(w.tags->>'mappingVersionId')::uuid,w.tags,'assignment',v_actor_kind,u,w.k FROM wanted w ORDER BY w.n
    ON CONFLICT(tenant_id,idempotency_key) DO NOTHING RETURNING employment_id
  )
  SELECT w.* FROM wanted w JOIN added a ON a.employment_id=w.employment_id ORDER BY w.n
 LOOP
  PERFORM app.company_org_append_event(t,'employment',r.employment_id,'employment.organisation-tagged',v_actor_kind,u,r.employment_id,
   jsonb_build_object('companyId',r.company_id,'before',r.previous,'after',r.tags,'effectiveOn',r.day,'trigger','assignment','mappingVersionId',r.tags->'mappingVersionId'));
 END LOOP;
 RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION app.company_org_assignment_record_rows() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
DROP TRIGGER organisation_assignment_record ON public.assignment;
--> statement-breakpoint
CREATE TRIGGER organisation_assignment_record AFTER INSERT ON public.assignment REFERENCING NEW TABLE AS new_rows FOR EACH ROW EXECUTE FUNCTION app.company_org_assignment_record();
--> statement-breakpoint
CREATE TRIGGER organisation_assignment_record_update AFTER UPDATE OF business_unit_id,company_id,valid_from ON public.assignment FOR EACH ROW EXECUTE FUNCTION app.company_org_assignment_record();
--> statement-breakpoint
CREATE TRIGGER organisation_assignment_record_rows AFTER INSERT ON public.assignment REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION app.company_org_assignment_record_rows();
