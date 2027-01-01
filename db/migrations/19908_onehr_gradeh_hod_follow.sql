-- A change of someone's HOD elsewhere reaches Grade H: the latest change wins, unless Grade H is locked for them (the unit signed off
-- or released, or the Grade H HOD before or after has submitted a stage). Locked, the change still goes and Grade H keeps who had it.
-- "Nobody" is kept as the person themselves, which every reader takes as no HOD, so the old check on the column goes.
DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.onehr_gradeh_person'::regclass AND contype = 'c'
    AND replace(replace(pg_get_constraintdef(oid), '(', ''), ')', '') = 'CHECK hod_employment_id IS DISTINCT FROM employment_id'
  LOOP EXECUTE format('ALTER TABLE public.onehr_gradeh_person DROP CONSTRAINT %I', c); END LOOP;
END
$$;--> statement-breakpoint
-- changes: [{subject, old, new}] employment ids. Acts only for a subject whose HOD assignment has just changed to new from old, so it
-- can't be used to move a Grade H HOD by itself. The caller writes the audit rows from the answer, in the same transaction.
CREATE FUNCTION app.onehr_gradeh_hod_follow(changes jsonb) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t uuid := app.current_tenant_id(); today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date; cyc uuid; ch record; p record;
  unit uuid; me uuid; hand boolean; old_eff uuid; new_eff uuid; why boolean; act text; drop2 boolean; was jsonb; answer jsonb := '[]'::jsonb;
BEGIN
  IF t IS NULL THEN RETURN answer; END IF;
  FOR cyc IN SELECT r.id FROM review_cycle r JOIN performance_onehr_cycle o ON o.cycle_id = r.id
    WHERE r.tenant_id = t AND r.status::text IN ('open', 'calibration') AND o.policy ->> 'kind' = 'year_end'
      AND o.policy #>> '{modules,gradeh}' = 'true' ORDER BY r.id
  LOOP
    FOR ch IN SELECT x.subject, x.old, x.new FROM jsonb_to_recordset(changes) AS x(subject uuid, old uuid, new uuid) ORDER BY x.subject
    LOOP
      CONTINUE WHEN ch.old IS NOT DISTINCT FROM ch.new;
      CONTINUE WHEN ch.new IS DISTINCT FROM (SELECT h.hod_employment_id FROM performance_hod_assignment h
        WHERE h.tenant_id = t AND h.subject_employment_id = ch.subject AND h.ended_at IS NULL AND h.valid_from <= today
          AND (h.valid_to IS NULL OR h.valid_to > today) ORDER BY h.valid_from DESC LIMIT 1);
      CONTINUE WHEN NOT EXISTS (SELECT 1 FROM performance_hod_assignment h WHERE h.tenant_id = t AND h.subject_employment_id = ch.subject
        AND ((h.hod_employment_id = ch.old AND h.ended_at > now() - interval '10 minutes')
          OR (ch.old IS NULL AND h.hod_employment_id = ch.new AND h.created_at > now() - interval '10 minutes')));
      SELECT * INTO p FROM onehr_gradeh_person x WHERE x.tenant_id = t AND x.cycle_id = cyc AND x.employment_id = ch.subject FOR NO KEY UPDATE;
      CONTINUE WHEN NOT FOUND;
      SELECT e.company_id, e.person_id INTO unit, me FROM employment e WHERE e.tenant_id = t AND e.id = ch.subject;
      PERFORM pg_advisory_xact_lock(hashtextextended('onehr-gradeh-hod:' || cyc::text || ':' || a.id::text, 0))
        FROM (SELECT DISTINCT u.id FROM employment k JOIN app_user u ON u.tenant_id = k.tenant_id AND u.person_id = k.person_id
          WHERE k.tenant_id = t AND k.id IN (ch.old, ch.new, p.hod_employment_id, p.hod2_employment_id) ORDER BY u.id) a;
      PERFORM app.onehr_gradeh_bu_lock(cyc, unit);
      hand := p.hod_employment_id IS NOT NULL;
      -- Nobody: the person themselves, someone who has left, or nobody at all.
      old_eff := (SELECT k.id FROM employment k WHERE k.tenant_id = t AND k.id = COALESCE(p.hod_employment_id, ch.old) AND k.person_id <> me
        AND k.voided_at IS NULL AND (k.terminated_on IS NULL OR k.terminated_on > today));
      new_eff := (SELECT k.id FROM employment k WHERE k.tenant_id = t AND k.id = ch.new AND k.person_id <> me
        AND k.voided_at IS NULL AND (k.terminated_on IS NULL OR k.terminated_on > today));
      why := app.onehr_gradeh_released(cyc, ch.subject)
        OR EXISTS (SELECT 1 FROM onehr_gradeh_bu_signoff s WHERE s.tenant_id = t AND s.cycle_id = cyc AND s.company_id = unit)
        OR (old_eff IS NOT NULL AND app.onehr_gradeh_hod_submitted(cyc, old_eff))
        OR (new_eff IS NOT NULL AND app.onehr_gradeh_hod_submitted(cyc, new_eff));
      was := jsonb_build_object('hod', p.hod_employment_id, 'hod2', p.hod2_employment_id, 'split', p.hod_split);
      act := NULL;
      drop2 := NOT why AND p.hod2_employment_id IS NOT NULL AND new_eff IS NOT NULL AND p.hod2_employment_id = new_eff;
      IF why AND NOT hand AND old_eff IS DISTINCT FROM new_eff THEN
        act := 'kept';
        UPDATE onehr_gradeh_person SET hod_employment_id = COALESCE(old_eff, ch.subject) WHERE id = p.id;
      ELSIF NOT why AND hand THEN
        act := 'followed';
        UPDATE onehr_gradeh_person SET hod_employment_id = NULL WHERE id = p.id;
      END IF;
      IF drop2 THEN
        UPDATE onehr_gradeh_person SET hod2_employment_id = NULL, hod_split = NULL WHERE id = p.id;
      END IF;
      CONTINUE WHEN act IS NULL AND NOT drop2;
      answer := answer || jsonb_build_object('id', p.id, 'cycleId', cyc, 'employmentId', ch.subject, 'action', COALESCE(act, 'followed'),
        'before', was, 'after', (SELECT jsonb_build_object('hod', x.hod_employment_id, 'hod2', x.hod2_employment_id, 'split', x.hod_split)
          FROM onehr_gradeh_person x WHERE x.id = p.id));
    END LOOP;
  END LOOP;
  RETURN answer;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_hod_follow(jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_hod_follow(jsonb) TO ai_hr_app;
