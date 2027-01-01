/** Grade H: Drizzle declarations for the onehr_gradeh_* tables (migrations from 19010). Kept out of db/schema.ts, as
 * db/onehr-core-schema.ts is. The migrations own the keys, checks, defaults, row security and grants. */
import { bigint, date, boolean, integer, numeric, pgTable, primaryKey, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const onehrGradehPerson = pgTable('onehr_gradeh_person', {
  tenantId: uuid('tenant_id').notNull(),
  id: uuid('id').notNull().defaultRandom(),
  cycleId: uuid('cycle_id').notNull(),
  employmentId: uuid('employment_id').notNull(),
  route: text('route').$type<'A' | 'B'>().notNull(),
  appraiserEmploymentId: uuid('appraiser_employment_id'),
  hodEmploymentId: uuid('hod_employment_id'),
  /** A second head of department, and the first one's share in tens (10 to 90). Both blank with one head. */
  hod2EmploymentId: uuid('hod2_employment_id'),
  hodSplit: smallint('hod_split'),
  /** The language this person's Grade H emails are written in; blank reads as Bahasa Malaysia. */
  language: text('language').$type<'en' | 'bm'>(),
  addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  addedBy: uuid('added_by').notNull(),
  addedReason: text('added_reason').notNull(),
  cutOverride: boolean('cut_override').notNull().default(false),
});

export const onehrGradehSetting = pgTable('onehr_gradeh_setting', {
  tenantId: uuid('tenant_id').notNull(),
  key: text('key').notNull(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid('updated_by').notNull(),
}, (t) => [primaryKey({ columns: [t.tenantId, t.key] })]);

const person = () => ({ tenantId: uuid('tenant_id').notNull(), cycleId: uuid('cycle_id').notNull(), employmentId: uuid('employment_id').notNull() });
const at = (name: string) => timestamp(name, { withTimezone: true });

export const onehrGradehKpiLine = pgTable('onehr_gradeh_kpi_line', {
  ...person(),
  id: uuid('id').notNull().defaultRandom(),
  kpiName: text('kpi_name').notNull(),
  weight: numeric('weight', { mode: 'number' }).notNull(),
  groupScale: text('group_scale').notNull(),
  buKpiId: uuid('bu_kpi_id'),
  buPct: numeric('bu_pct', { mode: 'number' }),
  buRating: integer('bu_rating'),
  targetText: text('target_text'),
  multiple: numeric('multiple', { mode: 'number' }),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const onehrGradehRecord = pgTable('onehr_gradeh_record', {
  ...person(),
  staffSubmittedAt: at('staff_submitted_at'),
  staffNote: text('staff_note'),
  bAchievements: text('b_achievements'),
  bStrengths: text('b_strengths'),
  bDevelopment: text('b_development'),
  promoNominate: text('promo_nominate').$type<'no' | 'yes'>(),
  promoReason: text('promo_reason'),
  conversationHeld: boolean('conversation_held').notNull().default(false),
  lmSubmittedAt: at('lm_submitted_at'),
  lmSubmittedBy: uuid('lm_submitted_by'),
  perfValue: numeric('perf_value', { mode: 'number' }),
  perfRating: numeric('perf_rating', { mode: 'number' }),
  perfBand: text('perf_band'),
  potScore: numeric('pot_score', { mode: 'number' }),
  potBand: text('pot_band'),
  version: integer('version').notNull().default(1),
  updatedAt: at('updated_at').notNull().defaultNow(),
  updatedBy: uuid('updated_by').notNull(),
});

export const onehrGradehKpiEntry = pgTable('onehr_gradeh_kpi_entry', {
  ...person(),
  lineId: uuid('line_id').notNull(),
  staffPct: numeric('staff_pct', { mode: 'number' }),
  staffAt: at('staff_at'),
  lmPct: numeric('lm_pct', { mode: 'number' }),
  lmReason: text('lm_reason'),
  lmRating: integer('lm_rating'),
  lmAt: at('lm_at'),
});

export const onehrGradehRating = pgTable('onehr_gradeh_rating', {
  ...person(),
  attrKey: text('attr_key').notNull(),
  rating: integer('rating').notNull(),
});

export const onehrGradehLpAnswer = pgTable('onehr_gradeh_lp_answer', {
  ...person(),
  lp: integer('lp').notNull(),
  stmt: integer('stmt').notNull(),
  answer: text('answer').$type<'yes' | 'not_yet'>().notNull(),
});

export const onehrGradehHeld = pgTable('onehr_gradeh_held', {
  ...person(),
  heldAt: at('held_at').notNull().defaultNow(),
  heldBy: uuid('held_by').notNull(),
});

/** Results rated on paper. Read by the super admin only; written by `app.onehr_gradeh_offline_set` and `app.onehr_gradeh_offline_take_back` alone. */
export const onehrGradehOfflineResult = pgTable('onehr_gradeh_offline_result', {
  ...person(),
  id: uuid('id').notNull().defaultRandom(),
  status: text('status').$type<'current' | 'replaced' | 'taken_back'>().notNull().default('current'),
  perfBand: text('perf_band').notNull(),
  potBand: text('pot_band').notNull(),
  ratedByEmploymentId: uuid('rated_by_employment_id'),
  ratedOn: date('rated_on'),
  remark: text('remark'),
  how: text('how').$type<'import' | 'admin'>().notNull(),
  reason: text('reason'),
  recordedBy: uuid('recorded_by').notNull(),
  recordedAt: at('recorded_at').notNull().defaultNow(),
  endedBy: uuid('ended_by'),
  endedAt: at('ended_at'),
  endedWhy: text('ended_why'),
  replacedBy: uuid('replaced_by'),
});

/** Who was rated on paper in a unit when it was released, once for each unit, and the bands released. Empty bands: read the result that stands. Read by the super admin only. */
export const onehrGradehReleaseOffline = pgTable('onehr_gradeh_release_offline', {
  ...person(),
  companyId: uuid('company_id').notNull(),
  perfBand: text('perf_band'),
  potBand: text('pot_band'),
});

export const onehrGradehAckInPerson = pgTable('onehr_gradeh_ack_in_person', {
  ...person(),
  talkedOn: date('talked_on').notNull(),
  recordedBy: uuid('recorded_by').notNull(),
  recordedAt: at('recorded_at').notNull().defaultNow(),
});

export const onehrFormText = pgTable('onehr_form_text', {
  tenantId: uuid('tenant_id').notNull(),
  form: text('form').notNull(),
  version: integer('version').notNull(),
  language: text('language').notNull(),
  key: text('key').notNull(),
  value: text('value').notNull(),
  updatedAt: at('updated_at').notNull().defaultNow(),
  updatedBy: uuid('updated_by').notNull(),
}, (t) => [primaryKey({ columns: [t.tenantId, t.form, t.version, t.language, t.key] })]);

/** The staff member's own acknowledgement, written by app.onehr_gradeh_self_ack only. */
export const onehrGradehAckSelf = pgTable('onehr_gradeh_ack_self', {
  ...person(),
  acknowledgedAt: at('acknowledged_at').notNull().defaultNow(),
  acknowledgedBy: uuid('acknowledged_by').notNull(),
});

/** The head of department's own review. Written by app.onehr_gradeh_hod_move, _agree and _sign only. */
export const onehrGradehHodMove = pgTable('onehr_gradeh_hod_move', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  tenantId: uuid('tenant_id').notNull(),
  cycleId: uuid('cycle_id').notNull(),
  employmentId: uuid('employment_id').notNull(),
  axis: text('axis').notNull(),
  fromBand: text('from_band'),
  band: text('band').notNull(),
  remark: text('remark').notNull(),
  movedBy: uuid('moved_by').notNull(),
  movedAt: at('moved_at').notNull().defaultNow(),
});

export const onehrGradehHodAgree = pgTable('onehr_gradeh_hod_agree', {
  tenantId: uuid('tenant_id').notNull(),
  cycleId: uuid('cycle_id').notNull(),
  employmentId: uuid('employment_id').notNull(),
  axis: text('axis').notNull(),
  lmBand: text('lm_band'),
  band: text('band').notNull(),
  agreedBy: uuid('agreed_by').notNull(),
  agreedAt: at('agreed_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.tenantId, t.cycleId, t.employmentId, t.axis, t.agreedBy] })]);

export const onehrGradehHodSignoff = pgTable('onehr_gradeh_hod_signoff', {
  tenantId: uuid('tenant_id').notNull(),
  cycleId: uuid('cycle_id').notNull(),
  signedBy: uuid('signed_by').notNull(),
  stage: text('stage').notNull(),
  people: integer('people').notNull(),
  signedAt: at('signed_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.tenantId, t.cycleId, t.signedBy, t.stage] })]);

/** Every band the BU CEO gave; the latest per person and part counts. Written only through app.onehr_gradeh_bu_move. */
export const onehrGradehBuMove = pgTable('onehr_gradeh_bu_move', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  tenantId: uuid('tenant_id').notNull(),
  cycleId: uuid('cycle_id').notNull(),
  employmentId: uuid('employment_id').notNull(),
  axis: text('axis').notNull(),
  fromBand: text('from_band').notNull(),
  band: text('band').notNull(),
  remark: text('remark'),
  movedBy: uuid('moved_by').notNull(),
  movedAt: at('moved_at').notNull().defaultNow(),
  /** Made by the super admin for the unit's BU CEO, and who that was (empty: no BU CEO in the seat). */
  onBehalf: boolean('on_behalf').notNull().default(false),
  forUser: uuid('for_user'),
});

/** One row per unit signed off. */
export const onehrGradehBuSignoff = pgTable('onehr_gradeh_bu_signoff', {
  tenantId: uuid('tenant_id').notNull(),
  cycleId: uuid('cycle_id').notNull(),
  companyId: uuid('company_id').notNull(),
  people: integer('people').notNull(),
  signedBy: uuid('signed_by').notNull(),
  signedAt: at('signed_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.tenantId, t.cycleId, t.companyId] })]);

/** The band each person was signed off at. */
export const onehrGradehBuBand = pgTable('onehr_gradeh_bu_band', {
  tenantId: uuid('tenant_id').notNull(),
  cycleId: uuid('cycle_id').notNull(),
  companyId: uuid('company_id').notNull(),
  employmentId: uuid('employment_id').notNull(),
  axis: text('axis').notNull(),
  band: text('band').notNull(),
  signedBy: uuid('signed_by').notNull(),
}, (t) => [primaryKey({ columns: [t.tenantId, t.cycleId, t.companyId, t.employmentId, t.axis] })]);

/** Each band the BU CEO or the super admin gave someone rated on paper. The recorded result stays as it was. Read by the super admin only. */
export const onehrGradehOfflineMove = pgTable('onehr_gradeh_offline_move', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  ...person(),
  resultId: uuid('result_id').notNull(),
  stage: text('stage').notNull(),
  axis: text('axis').notNull(),
  fromBand: text('from_band').notNull(),
  band: text('band').notNull(),
  remark: text('remark'),
  movedBy: uuid('moved_by').notNull(),
  movedAt: at('moved_at').notNull().defaultNow(),
  /** Made by the super admin for the unit's BU CEO, and who that was (empty: no BU CEO in the seat). */
  onBehalf: boolean('on_behalf').notNull().default(false),
  forUser: uuid('for_user'),
});
