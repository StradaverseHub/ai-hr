/**
 * 08baa4ba · DID HR ENTER THE DAYS OF THIS CREDIT? Its `toil.accrued` event says so (`conversionRule.days = 'declared'`). The minutes
 * on such a credit are those days in standard-day minutes, not time worked, so a reader that shows minutes or hours asks this first.
 *
 * For a query FROM `toil_accrual` under its own name. One index look-up a credit HR added; none for any other credit. Whoever may read
 * the credit's employment may read the event.
 */
import { sql } from 'drizzle-orm';

export const daysEnteredByHr = sql<boolean>`(toil_accrual.source = 'hr_manual_grant' and exists (
  select 1 from domain_event granted
   where granted.tenant_id = toil_accrual.tenant_id and granted.aggregate_type = 'toil-accrual' and granted.aggregate_id = toil_accrual.id
     and granted.event_type = 'toil.accrued' and granted.payload -> 'conversionRule' ->> 'days' = 'declared'))`;
