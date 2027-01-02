/** Year-End: Drizzle declarations for the onehr_ye_* tables of migrations 12010 (release), 12020 (calculation inputs) and 12030 (re-pin
 * queue). Kept out of db/schema.ts, as db/onehr-core-schema.ts is. Only column names and types are declared here: the migrations own the
 * keys, checks, defaults, row security and grants. */
import { sql } from 'drizzle-orm';
import { bigint, doublePrecision, integer, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const tenantId = () => uuid('tenant_id').notNull();

export const onehrYePerson = pgTable('onehr_ye_person', {
  tenantId: tenantId(),
  id: integer('id').notNull(),
  employmentId: uuid('employment_id'),
  role: text('role').notNull(),
  fullName: text('full_name').notNull(),
  employeeId: text('employee_id'),
  email: text('email'),
  businessGroup: text('business_group'),
  company: text('company'),
  department: text('department'),
  jobGrade: text('job_grade'),
  managerId: integer('manager_id'),
  hodId: integer('hod_id'),
  leftAt: text('left_at'),
  isDemo: smallint('is_demo').notNull().default(0),
  confirmationDate: text('confirmation_date'),
  yearsOfService: doublePrecision('years_of_service'),
  userRoleId: integer('user_role_id'),
  bgceoBg: text('bgceo_bg'),
  jobTitle: text('job_title'),
  // Loader step 4.
  buceoCompany: text('buceo_company'),
  calibBusinessGroup: text('calib_business_group'),
  calibCompany: text('calib_company'),
});

export const onehrYeCycle = pgTable('onehr_ye_cycle', {
  tenantId: tenantId(),
  id: integer('id').notNull(),
  name: text('name').notNull(),
  isActive: smallint('is_active').notNull().default(0),
  year: integer('year'),
  half: integer('half'),
  minValid: integer('min_valid'),
  minJobGrade: integer('min_job_grade'),
  noPotential: integer('no_potential'),
  closedAt: text('closed_at'),
  archivedAt: text('archived_at'),
  tiersJson: text('tiers_json'),
  lowMax: doublePrecision('low_max'),
  midMax: doublePrecision('mid_max'),
  pts360Dc: doublePrecision('pts360_dc'),
  pts360Dn: doublePrecision('pts360_dn'),
  pts360Vc: doublePrecision('pts360_vc'),
  pts360Vn: doublePrecision('pts360_vn'),
  ptsTcDc: doublePrecision('ptstc_dc'),
  ptsTcDn: doublePrecision('ptstc_dn'),
  ptsTcVc: doublePrecision('ptstc_vc'),
  ptsTcVn: doublePrecision('ptstc_vn'),
});

export const onehrYeUserRole = pgTable('onehr_ye_user_role', {
  tenantId: tenantId(),
  id: integer('id').notNull(),
  builtin: text('builtin'),
});

export const onehrYeUserRoleModule = pgTable('onehr_ye_user_role_module', {
  tenantId: tenantId(),
  roleId: integer('role_id').notNull(),
  module: text('module').notNull(),
});

export const onehrYeCycleExclusion = pgTable('onehr_ye_cycle_exclusion', {
  tenantId: tenantId(),
  cycleId: integer('cycle_id').notNull(),
  businessGroup: text('business_group').notNull(),
  company: text('company').notNull(),
  department: text('department').notNull().default(''),
});

export const onehrYeCycleParticipant = pgTable('onehr_ye_cycle_participant', {
  tenantId: tenantId(),
  cycleId: integer('cycle_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  mode: text('mode').notNull(),
  via: text('via'),
  confPotential: text('conf_potential'),
});

export const onehrYeOfflineResult = pgTable('onehr_ye_offline_result', {
  tenantId: tenantId(),
  id: integer('id').generatedByDefaultAsIdentity(),
  cycleId: integer('cycle_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  scope: text('scope').notNull(),
  status: text('status').notNull(),
});

export const onehrYeAppSetting = pgTable('onehr_ye_app_setting', {
  tenantId: tenantId(),
  key: text('key').notNull(),
  value: text('value').notNull(),
});

export const onehrYeAssignment = pgTable('onehr_ye_assignment', {
  tenantId: tenantId(),
  id: integer('id').generatedByDefaultAsIdentity(),
  cycleId: integer('cycle_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  assessorId: integer('assessor_id').notNull(),
  status: text('status').notNull().default('pending'),
  archived: integer('archived').notNull().default(0),
});

export const onehrYeCycleModule = pgTable('onehr_ye_cycle_module', {
  tenantId: tenantId(),
  cycleId: integer('cycle_id').notNull(),
  moduleKey: text('module_key').notNull(),
  active: integer('active').notNull().default(1),
});

export const onehrYePbtAchievement = pgTable('onehr_ye_pbt_achievement', {
  tenantId: tenantId(),
  cycleId: integer('cycle_id').notNull(),
  businessGroup: text('business_group').notNull(),
  company: text('company').notNull(),
  achievementPct: doublePrecision('achievement_pct').notNull(),
});

export const onehrYeBuceoSeat = pgTable('onehr_ye_buceo_seat', {
  tenantId: tenantId(),
  seq: integer('seq').generatedByDefaultAsIdentity(),
  businessGroup: text('business_group').notNull(),
  company: text('company').notNull(),
  userId: integer('user_id').notNull(),
});

export const onehrYeChairLock = pgTable('onehr_ye_chair_lock', {
  tenantId: tenantId(),
  cycleId: integer('cycle_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  axis: text('axis').notNull(),
  // Loader step 4.
  band: text('band'),
  lockedAt: text('locked_at'),
  // 20026: whether he moved the band, and who locked it.
  moved: smallint('moved').notNull().default(0),
  lockedBy: integer('locked_by'),
});

export const onehrYeReportRelease = pgTable('onehr_ye_report_release', {
  tenantId: tenantId(),
  cycleId: integer('cycle_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  releasedAt: text('released_at').notNull().default(sql`to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  releasedBy: integer('released_by'),
  releasedByUser: uuid('released_by_user'),
});

export const onehrYeResultRelease = pgTable('onehr_ye_result_release', {
  tenantId: tenantId(),
  cycleId: integer('cycle_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  kind: text('kind').notNull(),
  releasedAt: text('released_at').notNull().default(sql`to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  releasedBy: integer('released_by'),
  releasedByUser: uuid('released_by_user'),
});

/** OneHR `talent_status_history`: HR's imported talent status by year. Private (`talent_status_for`). */
export const onehrYeTalentHistory = pgTable('onehr_ye_talent_history', {
  tenantId: tenantId(),
  id: integer('id').notNull(),
  subjectId: integer('subject_id').notNull(),
  year: integer('year').notNull(),
  category: text('category').notNull(),
  performanceBand: text('performance_band'),
  potentialBand: text('potential_band'),
  source: text('source').notNull(),
  endedAt: text('ended_at'),
});

export const onehrYeTalentRelease = pgTable('onehr_ye_talent_release', {
  tenantId: tenantId(),
  cycleId: integer('cycle_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  releasedAt: text('released_at').notNull().default(sql`to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  releasedBy: integer('released_by'),
  releasedByUser: uuid('released_by_user'),
});

export const onehrYeLeaderRelease = pgTable('onehr_ye_leader_release', {
  tenantId: tenantId(),
  cycleId: integer('cycle_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  kind: text('kind').notNull(),
  releasedAt: text('released_at').notNull().default(sql`to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  releasedBy: integer('released_by'),
  releasedByUser: uuid('released_by_user'),
});

export const onehrYeResultPin = pgTable('onehr_ye_result_pin', {
  tenantId: tenantId(),
  cycleId: integer('cycle_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  kind: text('kind').notNull(),
  band: text('band'),
  stage: text('stage'),
  businessGroup: text('business_group'),
  company: text('company'),
  hodId: integer('hod_id'),
  groupId: integer('group_id'),
  pinnedAt: text('pinned_at').notNull().default(sql`to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  detail: text('detail'),
});

export const onehrYeRatingRecord = pgTable('onehr_ye_rating_record', {
  tenantId: tenantId(),
  cycleId: integer('cycle_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  employeeId: text('employee_id').notNull(),
  frozenAt: text('frozen_at'),
  orgFrozenAt: text('org_frozen_at'),
  jobTitle: text('job_title'),
  businessGroup: text('business_group'),
  company: text('company'),
});

export const onehrYePmGroupMember = pgTable('onehr_ye_pm_group_member', {
  tenantId: tenantId(),
  id: integer('id').generatedByDefaultAsIdentity(),
  groupId: integer('group_id').notNull(),
  subjectId: integer('subject_id').notNull(),
});

export const onehrYeTbRound = pgTable('onehr_ye_tb_round', {
  tenantId: tenantId(),
  id: integer('id').notNull(),
  periodId: integer('period_id').notNull(),
  cycleId: integer('cycle_id').notNull(),
  businessGroup: text('business_group').notNull(),
  company: text('company').notNull(),
  forecastPct: doublePrecision('forecast_pct'),
  actualPct: doublePrecision('actual_pct'),
  curveBefore: text('curve_before'),
  curveAfter: text('curve_after'),
  r1TakenAt: text('r1_taken_at'),
  actualSetAt: text('actual_set_at'),
  actualSetBy: integer('actual_set_by'),
  actualRemark: text('actual_remark'),
  mode: text('mode'),
  openedAt: text('opened_at'),
  openedBy: integer('opened_by'),
  remark: text('remark'),
  dueAt: text('due_at'),
  clearedBgLock: integer('cleared_bg_lock').default(0),
  emailedAt: text('emailed_at'),
  remindedAt: text('reminded_at'),
  lockedAt: text('locked_at'),
  lockedBy: integer('locked_by'),
});

export const onehrYeCalibUnitJoin = pgTable('onehr_ye_calib_unit_join', {
  tenantId: tenantId(),
  cycleId: integer('cycle_id').notNull(),
  businessGroup: text('business_group').notNull(),
  company: text('company').notNull(),
  lead: text('lead').notNull(),
  curveOf: text('curve_of'),
});

export const onehrYeActivityLog = pgTable('onehr_ye_activity_log', {
  tenantId: tenantId(),
  id: integer('id').generatedByDefaultAsIdentity(),
  userId: integer('user_id'),
  userAccount: uuid('user_account'),
  action: text('action').notNull(),
  detail: text('detail'),
  targetUserId: integer('target_user_id'),
  createdAt: text('created_at').notNull().default(sql`to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

// Loader step 1 (migration 12020): the rows behind OverallRows.

export const onehrYePmBgConfig = pgTable('onehr_ye_pm_bg_config', {
  tenantId: tenantId(),
  businessGroup: text('business_group').notNull(),
  mechanism: text('mechanism').notNull(),
  variant: text('variant'),
});

export const onehrYeKpiTarget = pgTable('onehr_ye_kpi_target', {
  tenantId: tenantId(),
  id: integer('id').generatedByDefaultAsIdentity(),
  cycleId: integer('cycle_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  businessGroup: text('business_group').notNull(),
  company: text('company'),
  department: text('department'),
  weightage: doublePrecision('weightage').notNull(),
  bgPending: integer('bg_pending').notNull().default(0),
  method: text('method').notNull(),
  rate1: doublePrecision('rate1'),
  rate2: doublePrecision('rate2'),
  rate3: doublePrecision('rate3'),
  rate4: doublePrecision('rate4'),
  rate5: doublePrecision('rate5'),
  threshold: doublePrecision('threshold'),
  target: doublePrecision('target'),
  excellence: doublePrecision('excellence'),
  multiple: integer('multiple'),
  ratingLine: integer('rating_line').notNull().default(0),
});

export const onehrYeKpiTargetApprover = pgTable('onehr_ye_kpi_target_approver', {
  tenantId: tenantId(),
  kpiTargetId: integer('kpi_target_id').notNull(),
  seq: integer('seq').notNull(),
  approverId: integer('approver_id').notNull(),
});

export const onehrYeKpiApproval = pgTable('onehr_ye_kpi_approval', {
  tenantId: tenantId(),
  kpiTargetId: integer('kpi_target_id').notNull(),
  seq: integer('seq').notNull(),
  action: text('action').notNull(),
  originalValue: doublePrecision('original_value'),
  adjustedValue: doublePrecision('adjusted_value'),
});

export const onehrYeKpiResult = pgTable('onehr_ye_kpi_result', {
  tenantId: tenantId(),
  kpiTargetId: integer('kpi_target_id').notNull(),
  actualValue: doublePrecision('actual_value').notNull(),
  draft: integer('draft').notNull().default(0),
  adminFilled: integer('admin_filled').notNull().default(0),
});

export const onehrYeKpiNr = pgTable('onehr_ye_kpi_nr', {
  tenantId: tenantId(),
  id: integer('id').generatedByDefaultAsIdentity(),
  cycleId: integer('cycle_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  kpiTargetId: integer('kpi_target_id').notNull(),
  lockedAt: text('locked_at'),
  undoneAt: text('undone_at'),
});

export const onehrYeCycleBand = pgTable('onehr_ye_cycle_band', {
  tenantId: tenantId(),
  cycleId: integer('cycle_id').notNull(),
  businessGroup: text('business_group').notNull().default(''),
  label: text('label').notNull(),
  minValue: doublePrecision('min_value').notNull(),
  sortOrder: integer('sort_order').notNull(),
});

export const onehrYeCycleBandRule = pgTable('onehr_ye_cycle_band_rule', {
  tenantId: tenantId(),
  id: integer('id').generatedByDefaultAsIdentity(),
  cycleId: integer('cycle_id').notNull(),
  minUa: doublePrecision('min_ua').notNull(),
  minBe: doublePrecision('min_be').notNull(),
  minMe: doublePrecision('min_me').notNull(),
  minAe: doublePrecision('min_ae').notNull(),
  minOu: doublePrecision('min_ou').notNull(),
});

export const onehrYeCycleBandRuleDept = pgTable('onehr_ye_cycle_band_rule_dept', {
  tenantId: tenantId(),
  ruleId: integer('rule_id').notNull(),
  cycleId: integer('cycle_id').notNull(),
  businessGroup: text('business_group').notNull(),
  company: text('company').notNull(),
  department: text('department').notNull().default(''),
  seq: integer('seq').generatedByDefaultAsIdentity(),
});

export const onehrYeCycleBandRulePerson = pgTable('onehr_ye_cycle_band_rule_person', {
  tenantId: tenantId(),
  ruleId: integer('rule_id').notNull(),
  cycleId: integer('cycle_id').notNull(),
  businessGroup: text('business_group').notNull(),
  company: text('company').notNull(),
  userId: integer('user_id').notNull(),
});

export const onehrYeRatingBand = pgTable('onehr_ye_rating_band', {
  tenantId: tenantId(),
  id: integer('id').generatedByDefaultAsIdentity(),
  businessGroup: text('business_group'),
  label: text('label').notNull(),
  minValue: doublePrecision('min_value').notNull(),
  sortOrder: integer('sort_order').notNull(),
});

export const onehrYeBandRule = pgTable('onehr_ye_band_rule', {
  tenantId: tenantId(),
  id: integer('id').generatedByDefaultAsIdentity(),
  minUa: doublePrecision('min_ua').notNull(),
  minBe: doublePrecision('min_be').notNull(),
  minMe: doublePrecision('min_me').notNull(),
  minAe: doublePrecision('min_ae').notNull(),
  minOu: doublePrecision('min_ou').notNull(),
});

export const onehrYeBandRuleDept = pgTable('onehr_ye_band_rule_dept', {
  tenantId: tenantId(),
  ruleId: integer('rule_id').notNull(),
  businessGroup: text('business_group').notNull(),
  company: text('company').notNull(),
  department: text('department').notNull().default(''),
  seq: integer('seq').generatedByDefaultAsIdentity(),
});

export const onehrYeSplitYear = pgTable('onehr_ye_split_year', {
  tenantId: tenantId(),
  id: integer('id').generatedByDefaultAsIdentity(),
  cycleId: integer('cycle_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  midCycleId: integer('mid_cycle_id').notNull(),
  weightMid: integer('weight_mid').notNull(),
  weightYe: integer('weight_ye').notNull(),
  roleFrom: text('role_from'),
  removedAt: text('removed_at'),
  remark: text('remark'),
  setBy: integer('set_by'),
  setAt: text('set_at').default(sql`to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS')`),
  removedBy: integer('removed_by'),
});

// Loader step 4 (migration 12020): the rows behind LiveRows and the BU-level calibration. OneHR's pm_ twins share a table, by axis.

export const onehrYeCalibSession = pgTable('onehr_ye_calib_session', {
  businessGroup: text('business_group').notNull().default(''),
  tenantId: tenantId(),
  axis: text('axis').notNull(),
  id: integer('id').generatedByDefaultAsIdentity(),
  cycleId: integer('cycle_id').notNull(),
  tier: text('tier').notNull(),
  scopeKey: text('scope_key').notNull(),
  lockedAt: text('locked_at'),
  lockedBy: integer('locked_by'),
});

export const onehrYeCalibAdjustment = pgTable('onehr_ye_calib_adjustment', {
  tenantId: tenantId(),
  axis: text('axis').notNull(),
  id: integer('id').generatedByDefaultAsIdentity(),
  sessionId: integer('session_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  adjustedBand: text('adjusted_band').notNull(),
  justification: text('justification'),
  gpSet: integer('gp_set'),
  // Written only by the functions in 12700. The calculation login reads none of these, so name the columns in every select.
  originalBand: text('original_band'),
  seenBand: text('seen_band'),
  adjustedBy: integer('adjusted_by'),
  adjustedByUser: uuid('adjusted_by_user'),
  adjustedAt: text('adjusted_at'),
  pinned: text('pinned'),
  gpPrev: text('gp_prev'),
});

export const onehrYeGroupLock = pgTable('onehr_ye_group_lock', {
  tenantId: tenantId(),
  axis: text('axis').notNull(),
  id: integer('id').generatedByDefaultAsIdentity(),
  cycleId: integer('cycle_id').notNull(),
  groupId: integer('group_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  lockedAt: text('locked_at').notNull().default(sql`to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  lockedBy: integer('locked_by'),
});

export const onehrYeBuLock = pgTable('onehr_ye_bu_lock', {
  tenantId: tenantId(),
  id: integer('id').generatedByDefaultAsIdentity(),
  periodId: integer('period_id').notNull(),
  cycleId: integer('cycle_id').notNull(),
  businessGroup: text('business_group').notNull(),
  company: text('company').notNull(),
  lockedAt: text('locked_at').notNull().default(sql`to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  lockedBy: integer('locked_by'),
});

export const onehrYeLateBandPin = pgTable('onehr_ye_late_band_pin', {
  tenantId: tenantId(),
  id: integer('id').generatedByDefaultAsIdentity(),
  cycleId: integer('cycle_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  axis: text('axis').notNull(),
  band: text('band').notNull(),
  locks: text('locks'),
});

export const onehrYePmGroup = pgTable('onehr_ye_pm_group', {
  tenantId: tenantId(),
  id: integer('id').generatedByDefaultAsIdentity(),
  calibratorId: integer('calibrator_id').notNull(),
});

export const onehrYeCalibBuGroup = pgTable('onehr_ye_calib_bu_group', {
  tenantId: tenantId(),
  id: integer('id').generatedByDefaultAsIdentity(),
  businessGroup: text('business_group').notNull(),
  company: text('company').notNull(),
  name: text('name').notNull(),
  calibratorId: integer('calibrator_id').notNull(),
  active: integer('active').notNull().default(1),
  panelId: integer('panel_id'),
});

export const onehrYeCalibBuGroupUnit = pgTable('onehr_ye_calib_bu_group_unit', {
  tenantId: tenantId(),
  groupId: integer('group_id').notNull(),
  businessGroup: text('business_group').notNull(),
  company: text('company').notNull(),
  department: text('department').notNull(),
});

export const onehrYeCalibBuGroupPerson = pgTable('onehr_ye_calib_bu_group_person', {
  tenantId: tenantId(),
  groupId: integer('group_id').notNull(),
  businessGroup: text('business_group').notNull(),
  userId: integer('user_id').notNull(),
});

export const onehrYeCalibBuGroupLeft = pgTable('onehr_ye_calib_bu_group_left', {
  tenantId: tenantId(),
  groupId: integer('group_id').notNull(),
  businessGroup: text('business_group').notNull(),
  company: text('company').notNull(),
});

export const onehrYeCalibBuGroupOut = pgTable('onehr_ye_calib_bu_group_out', {
  tenantId: tenantId(),
  groupId: integer('group_id').notNull(),
  businessGroup: text('business_group').notNull(),
  userId: integer('user_id').notNull(),
});

export const onehrYeCalibBuPanel = pgTable('onehr_ye_calib_bu_panel', {
  tenantId: tenantId(),
  id: integer('id').generatedByDefaultAsIdentity(),
  businessGroup: text('business_group').notNull(),
  company: text('company').notNull(),
  name: text('name').notNull(),
  active: integer('active').notNull().default(1),
  tag: text('tag').notNull().default('CG'),
});

export const onehrYeCalibBuPanelUnit = pgTable('onehr_ye_calib_bu_panel_unit', {
  tenantId: tenantId(),
  panelId: integer('panel_id').notNull(),
  businessGroup: text('business_group').notNull(),
  company: text('company').notNull(),
});

export const onehrYeCalibBuPanelWeight = pgTable('onehr_ye_calib_bu_panel_weight', {
  tenantId: tenantId(),
  panelId: integer('panel_id').notNull(),
  combo: text('combo').notNull(),
  groupId: integer('group_id').notNull(),
  weight: integer('weight').notNull(),
});

export const onehrYeResponse = pgTable('onehr_ye_response', {
  tenantId: tenantId(),
  assignmentId: integer('assignment_id').notNull(),
  statementId: integer('statement_id').notNull(),
  answer: text('answer'),
});

export const onehrYeCycleStatement = pgTable('onehr_ye_cycle_statement', {
  tenantId: tenantId(),
  id: integer('id').notNull(),
  cycleId: integer('cycle_id').notNull(),
  tierN: integer('tier_n'),
  isFuture: integer('is_future').notNull().default(0),
});

export const onehrYeTcAssessment = pgTable('onehr_ye_tc_assessment', {
  tenantId: tenantId(),
  id: integer('id').notNull(),
  cycleId: integer('cycle_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  status: text('status').notNull(),
});

export const onehrYeTcAssignment = pgTable('onehr_ye_tc_assignment', {
  tenantId: tenantId(),
  id: integer('id').notNull(),
  cycleId: integer('cycle_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  skillId: integer('skill_id').notNull(),
  isFuture: integer('is_future').notNull().default(0),
});

export const onehrYeTcScore = pgTable('onehr_ye_tc_score', {
  tenantId: tenantId(),
  assignmentId: integer('assignment_id').notNull(),
  assessmentId: integer('assessment_id').notNull(),
  answer: text('answer'),
  managerAnswer: text('manager_answer'),
});

export const onehrYeTcBandWeight = pgTable('onehr_ye_tc_band_weight', {
  tenantId: tenantId(),
  jobGrade: text('job_grade').notNull(),
  w360: doublePrecision('w_360').notNull(),
  wTech: doublePrecision('w_tech').notNull(),
});

/** Slice 8d (migration 12030): "look again at this person's released result". The app role only adds; `ai_hr_ye_calc` drains. */
export const onehrYeRepinQueue = pgTable('onehr_ye_repin_queue', {
  tenantId: tenantId(),
  id: bigint('id', { mode: 'number' }).generatedAlwaysAsIdentity(),
  cycleId: integer('cycle_id').notNull(),
  subjectId: integer('subject_id').notNull(),
  event: text('event').notNull(),
  axes: text('axes').array(),
  configCycleId: integer('config_cycle_id'),
  requestedBy: uuid('requested_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
  lastError: text('last_error'),
});

export const onehrYeCurvePass = pgTable('onehr_ye_curve_pass', {
  tenantId: tenantId(),
  id: integer('id').generatedByDefaultAsIdentity(),
  cycleId: integer('cycle_id').notNull(),
  businessGroup: text('business_group').notNull(),
  company: text('company').notNull(),
  reason: text('reason').notNull(),
  givenBy: integer('given_by'),
  givenAt: text('given_at').notNull().default(sql`to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  endedAt: text('ended_at'),
  endedBy: integer('ended_by'),
  usedBuceoAt: text('used_buceo_at'),
  usedBgceoAt: text('used_bgceo_at'),
});

export const onehrYeTboxPerson = pgTable('onehr_ye_tbox_person', {
  tenantId: tenantId(),
  userId: integer('user_id').notNull(),
  addedBy: integer('added_by'),
  addedAt: text('added_at').notNull().default(sql`to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const onehrYeTboxSaved = pgTable('onehr_ye_tbox_saved', {
  tenantId: tenantId(),
  cycleId: integer('cycle_id').notNull(),
  scopeKey: text('scope_key').notNull(),
  businessGroup: text('business_group').notNull().default(''),
  axis: text('axis').notNull(),
  savedBy: integer('saved_by'),
  savedAt: text('saved_at').notNull().default(sql`to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});
