-- 20658: a Group Chief holds the calibrator role only while their calibration group stands (Python: _hod_seat_kinds reads the groups that
-- exist; removing one deletes it). Once it is retired they are an HOD again, as a BU calibrator already is.
CREATE OR REPLACE FUNCTION app.onehr_calibrator_on(holder uuid, wanted_day date) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH them AS (SELECT e.id,e.tenant_id FROM employment e JOIN employment h ON h.person_id=e.person_id AND h.tenant_id=e.tenant_id WHERE h.id=holder AND h.tenant_id=app.current_tenant_id())
 SELECT EXISTS(SELECT 1 FROM performance_leader_seat st JOIN them ON them.id=st.holder_employment_id AND them.tenant_id=st.tenant_id
   WHERE st.seat_type IN ('bu_ceo','bg_ceo','group_chief') AND st.valid_from<=wanted_day AND (st.valid_to IS NULL OR st.valid_to>wanted_day)
   AND (st.seat_type<>'group_chief' OR EXISTS(SELECT 1 FROM performance_calibration_group cg WHERE cg.id=st.calibration_group_id AND cg.tenant_id=st.tenant_id
    AND (cg.retired_at IS NULL OR (cg.retired_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date>wanted_day))))
  OR EXISTS(SELECT 1 FROM performance_onehr_bu_group g JOIN them ON them.id=g.calibrator_employment_id AND them.tenant_id=g.tenant_id
   WHERE (g.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date<=wanted_day AND (g.retired_at IS NULL OR (g.retired_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date>wanted_day))
$$;
