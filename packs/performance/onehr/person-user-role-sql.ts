import { sql } from 'drizzle-orm';

/**
 * A OneHR person's confirmation date, from their ai-hr employment record (Personnel's), for a query whose
 * `onehr_ye_person` alias is `p`. An extended probation gives the later, final date. No linked record: no date.
 */
export const CONFIRMATION_DATE = sql`(SELECT COALESCE(e.final_confirmation_date, e.extended_confirmation_date, e.confirmation_date)::text
  FROM public.employment e WHERE e.tenant_id = p.tenant_id AND e.id = p.employment_id AND e.voided_at IS NULL)`;
