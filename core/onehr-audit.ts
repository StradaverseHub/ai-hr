import { sql, type SQL } from 'drizzle-orm';
import { domainEvent } from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';

/** The events OneHR writes, in the Audit Trail (live OneHR's /admin/audit-log): the super administrator's, on the page,
 *  in the export and in the query. Which events those are has one home, app.onehr_written_event (19044); the database's
 *  own rule is onehr_audit_event_read. */
export const onehrAuditScope = (): SQL =>
  sql`(not app.onehr_written_event(${domainEvent.aggregateType}, ${domainEvent.eventType}) or (select app.onehr_super_panel_all()))`;

/** Events about, or made by, a person whose name or employee ID holds these words, as live OneHR's search box. */
export function onehrAuditPerson(words: string): SQL {
  const like = `%${words.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const matches = sql`(lower(audit_person.full_name) like ${like} escape '\\' or lower(coalesce(audit_job.employee_code,'')) like ${like} escape '\\')`;
  return sql`(${domainEvent.subjectEmploymentId} in (
      select audit_job.id from employment audit_job join person audit_person on audit_person.id=audit_job.person_id and audit_person.tenant_id=audit_job.tenant_id
      where audit_job.tenant_id=app.current_tenant_id() and ${matches}
    ) or ${domainEvent.actorId} in (
      select audit_login.id from app_user audit_login join person audit_person on audit_person.id=audit_login.person_id and audit_person.tenant_id=audit_login.tenant_id
        left join employment audit_job on audit_job.person_id=audit_person.id and audit_job.tenant_id=audit_person.tenant_id
      where audit_login.tenant_id=app.current_tenant_id() and ${matches}
    ))`;
}

/** The OneHR events in the log, for the page's filter; null for anyone but the super administrator. */
export function onehrAuditEvents(ctx: SessionContext): Promise<string[] | null> {
  return withTenant(ctx, async (tx) => {
    const [allowed] = await tx.execute<{ ok: boolean }>(sql`select coalesce(app.onehr_super_panel_all(), false) as ok`);
    if (!allowed?.ok) return null;
    const rows = await tx.execute<{ type: string }>(sql`
      select distinct event_type as type from domain_event
      where tenant_id = app.current_tenant_id() and aggregate_type = 'onehr' order by 1`);
    return Array.from(rows, (r) => r.type);
  });
}

/** The page's and the export's one reading of OneHR's filters. They bind for the super administrator only (`events` is
 *  null for anyone else), never beside another record type, and only for an event the log holds. */
export function onehrAuditFilters(
  events: string[] | null,
  asked: { type?: string; event?: string; person?: string },
): { filters: { eventType?: string; onehr?: { person?: string } }; params: { event?: string; person?: string } } {
  if (!events || (asked.type && asked.type !== 'onehr')) return { filters: {}, params: {} };
  const event = asked.event && events.includes(asked.event) ? asked.event : undefined;
  const person = asked.person?.trim().slice(0, 100) || undefined;
  if (!event && !person && asked.type !== 'onehr') return { filters: {}, params: {} };
  return { filters: { ...(event ? { eventType: event } : {}), onehr: { person } }, params: { event, person } };
}
