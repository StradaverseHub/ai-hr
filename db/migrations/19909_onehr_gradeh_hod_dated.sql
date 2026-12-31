-- A HOD change dated ahead. Who the HOD is on a day is read from the assignment's dates alone: the row being replaced is marked
-- ended when the change is saved, yet holds until the new one starts. Grade H follows a change when it is saved, as live does; a
-- locked person keeps who has them that day. Each function is otherwise as it was.
DO $$
DECLARE f record; body text; changed text;
  now_hod constant text := '(SELECT n.hod_employment_id FROM performance_hod_assignment n WHERE n.tenant_id = t AND n.subject_employment_id = ch.subject AND n.valid_from <= today AND (n.valid_to IS NULL OR n.valid_to > today) ORDER BY n.valid_from DESC LIMIT 1)';
BEGIN
  FOR f IN SELECT p.oid, p.proname FROM pg_proc p WHERE p.pronamespace = 'app'::regnamespace
    AND p.proname IN ('onehr_gradeh_lines', 'onehr_gradeh_hods', 'onehr_gradeh_hods_set', 'onehr_gradeh_hod_follow') ORDER BY p.proname
  LOOP
    body := pg_get_functiondef(f.oid);
    IF f.proname = 'onehr_gradeh_hod_follow' THEN
      -- The change just saved is the open row, whenever it starts.
      changed := replace(body, 'h.ended_at IS NULL AND h.valid_from <= today', 'h.ended_at IS NULL');
      changed := replace(changed, 'COALESCE(p.hod_employment_id, ch.old)',
        'COALESCE(p.hod_employment_id, CASE WHEN ' || now_hod || ' IS DISTINCT FROM ch.new THEN ' || now_hod || ' ELSE ch.old END)');
      IF position('COALESCE(p.hod_employment_id, ch.old)' IN body) = 0 OR position('h.ended_at IS NULL AND h.valid_from <= today' IN body) = 0 THEN
        RAISE EXCEPTION 'Grade H HOD follow is not as expected';
      END IF;
    ELSE
      changed := regexp_replace(body, 'h\.ended_at IS NULL\s+AND h\.valid_from', 'h.valid_from', 'g');
      IF changed = body THEN RAISE EXCEPTION '% is not as expected', f.proname; END IF;
    END IF;
    EXECUTE changed;
  END LOOP;
END
$$;
