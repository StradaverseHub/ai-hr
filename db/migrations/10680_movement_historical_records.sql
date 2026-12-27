-- Board 8753bcbc: the Movement import's "Historical records only" choice.
-- 1. The check job may carry historicalRecords (one optional key of the kind's input shape, as 10000 added replaceHistory).
-- 2. The protected pay store also accepts the pay figures of a historical record: an employment.movement.recorded event that
--    is record-only and names the import it came from (historicalImport). Every other recorded movement is still refused,
--    and every other condition of the rule (tenant, employee, payroll access for each company, the event's own actor, the
--    event's hasPayEvidence mark) is unchanged. Nothing already stored changes.
UPDATE bulk_job_kind SET input_shape = input_shape || '{"historicalRecords":"boolean?"}'::jsonb WHERE kind = 'movement_check';
--> statement-breakpoint
ALTER POLICY movement_history_pay_insert ON app.movement_history_pay_evidence
 WITH CHECK (
  tenant_id=app.current_tenant_id()
  and app.can_admin_employment(employment_id)
  and not exists(select from unnest(company_ids) as c(id) where not coalesce(app.can_admin_payroll_for(c.id),false))
  and exists(select from public.domain_event event where event.id=event_id
   and event.tenant_id=app.current_tenant_id() and event.subject_employment_id=employment_id
   and event.actor_id=app.current_user_id()
   and event.payload->>'hasPayEvidence'='true'
   and (event.event_type in ('employment.history.recorded','employment.history.edited')
    or (event.event_type='employment.movement.recorded'
     and event.payload->>'recordOnly'='true'
     and jsonb_typeof(event.payload->'historicalImport')='object')))
 );
