-- A head of department may belong to another business group (OneHR `_hod_candidate_error`): who may pick one
-- is decided by the writer, so the assignment trigger and the department view no longer require one group.
DO $mig$
DECLARE item record; def text; changed text;
BEGIN
 FOR item IN SELECT * FROM (VALUES
  ('app.onehr_hod_assignment_validate()',
   'IF app\.onehr_business_group_node\(s\.company_id\) IS DISTINCT FROM app\.onehr_business_group_node\(h\.company_id\) THEN\s+RAISE EXCEPTION ''[^'']+''; END IF;'),
  ('app.onehr_department_view(uuid)',
   'AND app\.onehr_business_group_node\(e\.company_id\)=app\.onehr_business_group_node\(he\.company_id\)')
 ) AS t(fn,pattern) LOOP
  def:=pg_get_functiondef(item.fn::regprocedure);
  changed:=regexp_replace(def,item.pattern,'');
  IF changed=def THEN RAISE EXCEPTION 'Expected rule not found in %',item.fn; END IF;
  EXECUTE changed;
 END LOOP;
END $mig$;
