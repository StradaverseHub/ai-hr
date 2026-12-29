-- OneHR people link, second review (H1): a Group Chief with no admin grant read nobody where the function's owner is an
-- ordinary role (ai_hr_owner, no BYPASSRLS), because the two calibration tables force row security and no read policy
-- named the chief. These two let the holder of a current group_chief seat read that seat's group and its members, and
-- no other group. Who a seat covers does not change.
CREATE POLICY performance_calibration_group_chief_read ON performance_calibration_group FOR SELECT USING (
 tenant_id=app.current_tenant_id() AND EXISTS (SELECT 1 FROM performance_leader_seat s
  WHERE s.tenant_id=app.current_tenant_id() AND s.seat_type='group_chief' AND s.calibration_group_id=performance_calibration_group.id
   AND s.ended_at IS NULL AND s.valid_from<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
   AND (s.valid_to IS NULL OR s.valid_to>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
   AND app.onehr_own_employment(s.holder_employment_id)));
--> statement-breakpoint
CREATE POLICY performance_calibration_group_member_chief_read ON performance_calibration_group_member FOR SELECT USING (
 tenant_id=app.current_tenant_id() AND EXISTS (SELECT 1 FROM performance_leader_seat s
  WHERE s.tenant_id=app.current_tenant_id() AND s.seat_type='group_chief' AND s.calibration_group_id=performance_calibration_group_member.group_id
   AND s.ended_at IS NULL AND s.valid_from<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date
   AND (s.valid_to IS NULL OR s.valid_to>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
   AND app.onehr_own_employment(s.holder_employment_id)));
