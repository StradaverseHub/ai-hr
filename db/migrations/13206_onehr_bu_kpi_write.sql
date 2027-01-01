-- Writers of the BU KPIs page. A setting is stamped taken off, never deleted, so no DELETE.
GRANT INSERT, UPDATE ON performance_onehr_bu_kpi TO ai_hr_app;
--> statement-breakpoint
CREATE POLICY performance_onehr_bu_kpi_insert ON performance_onehr_bu_kpi FOR INSERT
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND app.onehr_cycle_admin(cycle_id));
--> statement-breakpoint
CREATE POLICY performance_onehr_bu_kpi_update ON performance_onehr_bu_kpi FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id()) AND app.onehr_cycle_admin(cycle_id))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()) AND app.onehr_cycle_admin(cycle_id));
