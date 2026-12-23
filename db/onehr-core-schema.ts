/** Performance Core slice B — Drizzle declarations for the OneHR launch record (re-scope §1 items 2-3, Feb 2027).
 *
 * WHY A FILE OF ITS OWN (as db/teras-chat-schema.ts): these tables belong to the OneHR performance port and are not
 * allocated a migration yet. Keeping them out of db/schema.ts keeps drizzle-kit's generated snapshot and the
 * migration journal untouched until that merge allocates a tag (docs/MIGRATION-ALLOCATION.md). The SQL that creates
 * them, with RLS and grants, is the UNAPPLIED, UNJOURNALED draft packs/performance/onehr/core-record.draft.sql.
 *
 * One owner per fact:
 *  - onehr_kpi_line / onehr_kpi_plan: the approved 2027 Early Year KPI lines and the 70-20-10 plan. Read only for staff
 *    and line managers; changed only by a super admin correction (performance.kpi_record.correct), which writes the
 *    change and one onehr_kpi_correction row in the same transaction, with a reason (required for a method or unit change).
 *  - onehr_result_history: the 2026 released final bands and KPI totals, loaded once, never written by a request. It has
 *    NO talent column: past talent status is never stored for display (re-scope §1 item 3).
 * Bands are read only through packs/performance/onehr/core-bands.ts (`releasedFinalBand`). The page never computes the
 * Total KPI score: `kpi_total` is the server's figure, loaded with the history. */
import { index, integer, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { appUser, employment, tenant } from './schema';

const at = (name: string) => timestamp(name, { withTimezone: true });
const id = () => uuid('id').primaryKey().defaultRandom();
const tenantId = () => uuid('tenant_id').notNull().references(() => tenant.id);
const employmentId = () => uuid('employment_id').notNull().references(() => employment.id);

/** One approved KPI line of a person's year (2027). */
export const onehrKpiLine = pgTable('onehr_kpi_line', {
  id: id(),
  tenantId: tenantId(),
  employmentId: employmentId(),
  year: integer('year').notNull(),
  position: integer('position').notNull(), // the line's order
  kpiName: text('kpi_name').notNull(), // the holder's own words (OneHR: tidy only)
  description: text('description'),
  method: text('method').notNull(), // OneHR scoring method key
  unit: text('unit'),
  weight: numeric('weight', { precision: 6, scale: 2 }).notNull(),
  midYearTarget: numeric('mid_year_target', { precision: 20, scale: 4 }),
  yearEndTarget: numeric('year_end_target', { precision: 20, scale: 4 }),
  /** The BU KPI setup this line is linked to (OneHR pm_kpi_targets.bu_kpi_id): the link decides a covered name. */
  buKpiRef: text('bu_kpi_ref'),
  /** True when the name is BU-level for this person (core-kpi-record.ts `buLevelNames`, matched by KPI NAME). */
  buLevel: integer('bu_level').notNull().default(0),
  /** The CSF Scorecard reference, kept as a label only: CSF is FY2028 (D7). */
  csfLabel: text('csf_label'),
  sourceRef: text('source_ref').notNull(), // OneHR pm_kpi_targets id it was loaded from (identity map)
  approvedAt: at('approved_at'),
  createdAt: at('created_at').defaultNow().notNull(),
  updatedAt: at('updated_at').defaultNow().notNull(),
}, (t) => [
  uniqueIndex('onehr_kpi_line_position_uq').on(t.tenantId, t.employmentId, t.year, t.position),
  uniqueIndex('onehr_kpi_line_source_uq').on(t.tenantId, t.employmentId, t.year, t.sourceRef), // a moved line is never loaded twice
  index('onehr_kpi_line_employment_idx').on(t.employmentId, t.year),
]);

/** The 70-20-10 development plan for the year (one row a person a year). */
export const onehrKpiPlan = pgTable('onehr_kpi_plan', {
  id: id(),
  tenantId: tenantId(),
  employmentId: employmentId(),
  year: integer('year').notNull(),
  experience70: text('experience_70'),
  exposure20: text('exposure_20'),
  education10: text('education_10'),
  sourceRef: text('source_ref').notNull(),
  createdAt: at('created_at').defaultNow().notNull(),
  updatedAt: at('updated_at').defaultNow().notNull(),
}, (t) => [uniqueIndex('onehr_kpi_plan_uq').on(t.tenantId, t.employmentId, t.year)]);

/** The audit line of a super admin correction: who, when, which field, before and after, and the reason (empty unless given). */
export const onehrKpiCorrection = pgTable('onehr_kpi_correction', {
  id: id(),
  tenantId: tenantId(),
  employmentId: employmentId(),
  year: integer('year').notNull(),
  target: text('target').notNull(), // 'line' | 'plan'
  targetId: uuid('target_id').notNull(),
  field: text('field').notNull(),
  beforeValue: text('before_value'),
  afterValue: text('after_value'),
  reason: text('reason').notNull(),
  actorUserId: uuid('actor_user_id').notNull().references(() => appUser.id),
  createdAt: at('created_at').defaultNow().notNull(),
}, (t) => [index('onehr_kpi_correction_employment_idx').on(t.employmentId, t.year)]);

/** A released 2026 result, frozen as OneHR's result pin holds it. No talent status, ever. */
export const onehrResultHistory = pgTable('onehr_result_history', {
  id: id(),
  tenantId: tenantId(),
  employmentId: employmentId(),
  cycleLabel: text('cycle_label').notNull(), // e.g. '2026 Year-End'
  kind: text('kind').notNull(), // 'pm' | 'pot'
  band: text('band'), // OneHR result_pins.band
  stage: text('stage'), // OneHR result_pins.stage ('Final', or the tier it was released at)
  scoreValid: integer('score_valid').notNull().default(1),
  kpiTotal: numeric('kpi_total', { precision: 8, scale: 2 }), // the server's total, pm only
  releasedToPersonAt: at('released_to_person_at'), // OneHR result_releases
  releasedToLeadersAt: at('released_to_leaders_at'), // OneHR leader_releases
  sourceRef: text('source_ref').notNull(),
  createdAt: at('created_at').defaultNow().notNull(),
}, (t) => [uniqueIndex('onehr_result_history_uq').on(t.tenantId, t.employmentId, t.cycleLabel, t.kind)]);
