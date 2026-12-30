/** Grade H: Drizzle declarations for the onehr_gradeh_* tables (migrations 15600-15699). Kept out of db/schema.ts, as
 * db/onehr-core-schema.ts is. The migrations own the keys, checks, defaults, row security and grants. */
import { boolean, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const onehrGradehPerson = pgTable('onehr_gradeh_person', {
  tenantId: uuid('tenant_id').notNull(),
  id: uuid('id').notNull().defaultRandom(),
  cycleId: uuid('cycle_id').notNull(),
  employmentId: uuid('employment_id').notNull(),
  route: text('route').$type<'A' | 'B'>().notNull(),
  appraiserEmploymentId: uuid('appraiser_employment_id'),
  hodEmploymentId: uuid('hod_employment_id'),
  addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  addedBy: uuid('added_by').notNull(),
  addedReason: text('added_reason').notNull(),
  cutOverride: boolean('cut_override').notNull().default(false),
});
