/** Year-End fixed results (migration 17100): names and types only; the migration owns keys, checks, defaults, row security and grants. */
import { sql } from 'drizzle-orm';
import { integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';

export const onehrYeReleaseFacts = pgTable('onehr_ye_release_facts', {
  tenantId: uuid('tenant_id').notNull(),
  cycleId: integer('cycle_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  department: text('department'),
  jobGrade: text('job_grade'),
  jobTitle: text('job_title'),
  managerId: integer('manager_id'),
  source: text('source').notNull(),
  keptBy: integer('kept_by'),
  keptAt: text('kept_at').notNull().default(sql`to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});
