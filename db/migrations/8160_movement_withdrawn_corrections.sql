-- Boards 43b22d5e + 63a82cd0 (docs/MIGRATION-ALLOCATION.md): 8160_movement_withdrawn_corrections, idx 11560, when 1795495008160.
-- ADR 2026-11-15 dated information corrections, revision 6: a DELETED (withdrawn) Information-Only Correction takes no
-- part in any date or company answer. Revision 5 assumed a withdrawn correction's before-image always equals the
-- restored value; that fails once a placement movement is dated before it (an Entity Transfer dated before a deleted
-- correction was refused, because the organisation owner still answered that day from the deleted correction's
-- "before" company).
--
-- A correction is withdrawn when an employment.information.correction-withdrawn event of the same tenant and subject
-- employment names its id in payload withdrawnEventIds (every withdrawal writes the whole chain there,
-- core/information-correction.ts). Each SQL reader that answers a day from a correction's before-image (migration 5696's
-- in-force rule) leaves withdrawn corrections out of BOTH the before-image candidates and the correction in force:
--
--  * app.company_org_employment_company(uuid,date) (2126, bounded by 5696) and its set-based copies
--    app._personnel_employment_tags(uuid[],date), app.personnel_overview_facts(date,uuid[]),
--    app.personnel_overview_filter_fields(date,uuid[]) (7770) and app.personnel_overview_narrow_rows(date,uuid[])
--    (5010, rewritten by 5012 and 5696): one bounded company read each;
--  * app.information_report_records(text,uuid,text) (0698, rewritten by 5696): three bounded reads (company, Group Join
--    Date, Join Date).
-- The TypeScript readers follow the same rule (core/information-correction-history.ts correctionNotWithdrawnSql:
-- employmentInformationAt, correctionCompanyRecordOnTx and so the movement company check).
--
-- Reviewed and left unchanged: app.reward_review_plan_population (8060) reads only corrections dated after today, which
-- the correction owner never writes (future Effective Dates are refused), so a withdrawn correction cannot reach it;
-- app.preserve_payroll_metadata_owner and app.contract_posting_asof_legal_company / _assignment_org_prepare (6421/6431)
-- replay events by save time or require the original evidence, not the dated in-force rule; the tenant-wide "any
-- correction dated after the day" presence gates stay a superset.
--
-- Each reader is re-created from its INSTALLED definition (pg_get_functiondef: signature, SECURITY DEFINER, SET options,
-- owner, grants and every earlier rewrite are kept) after checking that it belongs to the migration owner and carries
-- exactly the reviewed number of 5696 bounded reads; only the withdrawn exclusion is added. A reader that already
-- carries it is left as it is, so replaying this file after a test oracle re-installs an older owner restores only what
-- the oracle replaced. The added probe reads the subject employment's own events (domain_event_subject_idx) and runs only
-- for correction rows a reader already selected; with no withdrawal every answer is the same as before.
-- Functions only: no table, column, constraint, policy, grant or row changes, no lock on an application table, no
-- backfill.
DO $withdrawn_corrections$
DECLARE r record; def text; found integer; owner_ name;
 anchor constant text:=$a$ AND ev.sequence>coalesce((SELECT max(in_force.sequence) FROM public.domain_event in_force WHERE in_force.tenant_id=ev.tenant_id AND in_force.subject_employment_id=ev.subject_employment_id AND in_force.event_type='employment.information.corrected' AND $a$;
 excluded constant text:=$x$ AND NOT EXISTS(SELECT 1 FROM public.domain_event withdrawn WHERE withdrawn.tenant_id=ev.tenant_id AND withdrawn.subject_employment_id=ev.subject_employment_id AND withdrawn.event_type='employment.information.correction-withdrawn' AND withdrawn.payload->'withdrawnEventIds' ? ev.id::text) AND ev.sequence>coalesce((SELECT max(in_force.sequence) FROM public.domain_event in_force WHERE in_force.tenant_id=ev.tenant_id AND in_force.subject_employment_id=ev.subject_employment_id AND in_force.event_type='employment.information.corrected' AND NOT EXISTS(SELECT 1 FROM public.domain_event withdrawn WHERE withdrawn.tenant_id=ev.tenant_id AND withdrawn.subject_employment_id=ev.subject_employment_id AND withdrawn.event_type='employment.information.correction-withdrawn' AND withdrawn.payload->'withdrawnEventIds' ? in_force.id::text) AND $x$;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('app.company_org_employment_company(uuid,date)',1),
  ('app._personnel_employment_tags(uuid[],date)',1),
  ('app.personnel_overview_facts(date,uuid[])',1),
  ('app.personnel_overview_filter_fields(date,uuid[])',1),
  ('app.personnel_overview_narrow_rows(date,uuid[])',1),
  ('app.information_report_records(text,uuid,text)',3)
 ) v(sig,expected) LOOP
  SELECT o.rolname INTO owner_ FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_roles o ON o.oid=p.proowner WHERE p.oid=r.sig::regprocedure;
  IF owner_ IS DISTINCT FROM current_user THEN
   RAISE EXCEPTION 'withdrawn corrections: % belongs to %, not the migration owner',r.sig,owner_ USING ERRCODE='42501';
  END IF;
  def:=pg_catalog.pg_get_functiondef(r.sig::regprocedure);
  CONTINUE WHEN position('employment.information.correction-withdrawn' IN def)<>0;
  found:=(length(def)-length(replace(def,anchor,'')))/length(anchor);
  IF found<>r.expected THEN
   RAISE EXCEPTION 'withdrawn corrections: % has % bounded correction reads, expected %',r.sig,found,r.expected USING ERRCODE='55000';
  END IF;
  EXECUTE replace(def,anchor,excluded);
 END LOOP;
END $withdrawn_corrections$;
