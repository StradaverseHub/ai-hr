-- Units calibrated together for one cycle: one calibration scope, run by the lead unit's BU CEO, on one unit's PAT curve.
CREATE TABLE performance_onehr_unit_join (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES tenant(id),
 cycle_id uuid NOT NULL REFERENCES review_cycle(id),
 business_group_company_id uuid NOT NULL REFERENCES company(id),
 company_id uuid NOT NULL REFERENCES company(id),
 lead_company_id uuid NOT NULL REFERENCES company(id),
 curve_company_id uuid NOT NULL REFERENCES company(id),
 created_by uuid NOT NULL REFERENCES app_user(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT performance_onehr_unit_join_unit_uq UNIQUE (tenant_id, cycle_id, business_group_company_id, company_id)
);
--> statement-breakpoint
ALTER TABLE performance_onehr_unit_join ENABLE ROW LEVEL SECURITY;
ALTER TABLE performance_onehr_unit_join FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, DELETE ON performance_onehr_unit_join TO ai_hr_app;
CREATE POLICY performance_onehr_unit_join_read ON performance_onehr_unit_join FOR SELECT USING (tenant_id=app.current_tenant_id());
CREATE POLICY performance_onehr_unit_join_insert ON performance_onehr_unit_join FOR INSERT WITH CHECK (tenant_id=app.current_tenant_id() AND app.onehr_hod_writer());
CREATE POLICY performance_onehr_unit_join_delete ON performance_onehr_unit_join FOR DELETE USING (tenant_id=app.current_tenant_id() AND app.onehr_hod_writer());
