-- Owner "Yes, build it" (2 December 2026, relayed by the coordinator): an index on company_organisation_mapping
-- (tenant_id, company_id), its own small release.
--
-- Why: app.company_org_parent_for_tenant(tenant, company) (2126) finds a company's latest published organisation mapping
-- with m.tenant_id = c.tenant_id AND m.company_id = c.id. The table's only key is PRIMARY KEY(run_id, company_id), so
-- that lookup reads the whole mapping table, every tenant's rows, once per company. The legacy administration functions
-- call it per row through app.company_org_descendant_for_tenant; 7760's per-statement map (and 7910's, which reuses it)
-- calls it once per company of the reader's tenant. Either way the cost grows with the tenant's companies times every
-- mapping row of the installation (a published run maps the companies it covers, so rows accumulate with every
-- restructure of every tenant). With this index each lookup reads only that company's mapping rows. Other readers
-- (Personnel overview and search facts, Rewards unit preparation, imports, resignation letters, the leaver display day)
-- filter the same table by company and tenant and may use it too.
--
-- No row, policy, function, grant or answer changes: an index changes how a row is found, not which.
--
-- Lock: Drizzle applies the batch in one transaction, so a plain CREATE INDEX would hold its SHARE lock (writes to the
-- table wait) until the batch commits. It goes through online_migration.index_or_defer (2103), as 7940 does: built here
-- while the table is under 8 MB (staging, 2 December 2026: one row, 8 KB), otherwise recorded and built with CREATE
-- INDEX CONCURRENTLY by deploy's post-migration step (scripts/post-migrate-online.ts), which blocks no read or write.
-- No read takes the exclusive Access lock here, and the migration applies as the restricted owner.
DO $company_organisation_mapping_tenant_company_predecessor$
BEGIN
 IF to_regprocedure('online_migration.index_or_defer(regclass,text,text,boolean)') IS NULL THEN
  RAISE EXCEPTION 'The 2103 online index route is missing' USING ERRCODE='55000';
 END IF;
 IF to_regclass('public.company_organisation_mapping') IS NULL THEN
  RAISE EXCEPTION 'company_organisation_mapping (2126) is missing' USING ERRCODE='55000';
 END IF;
 IF to_regclass('public.company_organisation_mapping_tenant_company_idx') IS NOT NULL
  OR EXISTS(SELECT 1 FROM online_migration.deferred_index WHERE index_name='company_organisation_mapping_tenant_company_idx') THEN
  RAISE EXCEPTION 'Unexpected company_organisation_mapping_tenant_company_idx; review before rebuilding it' USING ERRCODE='55000';
 END IF;
END;
$company_organisation_mapping_tenant_company_predecessor$;
--> statement-breakpoint
SELECT online_migration.index_or_defer('public.company_organisation_mapping','company_organisation_mapping_tenant_company_idx',
 'ON public.company_organisation_mapping (tenant_id, company_id)',true);
