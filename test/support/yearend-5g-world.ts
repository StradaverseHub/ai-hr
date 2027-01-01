// Year-End 5g: turns a synthetic OneHR world (the oracle's own SQLite rows) into the pure inputs of the final-result
// calculations. Every unit, person and figure in the cases is invented.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Band } from '../../packs/performance/onehr/core-bands';
import type { Axis } from '../../packs/performance/onehr/midyear-hod-review-model';
import { liveSnapshots, type LiveRows } from '../../packs/performance/onehr/core-live-result';
import { properName } from '../../packs/performance/onehr/source-guards';
import { finalOveralls, finalResultFor, overallData, talentStatusFor, type OverallRows } from '../../packs/performance/onehr/yearend-overalls';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- rows as the oracle's SQLite world holds them
type Row = Record<string, any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- rows as the oracle's SQLite world holds them
export type Case = { id: string; cycle?: number; uid?: number; ids?: number[]; chair?: boolean; ovMap?: Record<string, any>; world: Record<string, Row[]> };

const PARITY = resolve(__dirname, '../../scripts/onehr-parity');
export const loadCases = (): Case[] => JSON.parse(readFileSync(resolve(PARITY, 'cases-yearend-5g.json'), 'utf8')).cases;
export const loadExpected = (): Map<string, unknown> => new Map(
  JSON.parse(readFileSync(resolve(PARITY, 'fixtures/yearend-5g-8665da59.json'), 'utf8')).results.map((r: Row) => [r.id, r.expected]));

export function run(c: Case): unknown {
  const t = (name: string): Row[] => c.world[name] ?? [];
  const cid = c.cycle ?? 1;
  const uid = c.uid ?? 1;
  const ids = c.ids ?? [uid];
  const users = t('users');
  const cycle = t('cycles').find((r) => r.id === cid) ?? null;
  const rows: OverallRows = {
    config: t('pm_bg_config').map((r) => ({ businessGroup: r.business_group, mechanism: r.mechanism, variant: r.variant })),
    cycleIds: t('cycles').map((r) => r.id),
    targets: t('pm_kpi_targets').map((r) => ({
      id: r.id, cycleId: r.cycle_id, subjectId: r.subject_id, businessGroup: r.business_group, weightage: r.weightage,
      method: r.method, rate1: r.rate1 ?? null, rate2: r.rate2 ?? null, rate3: r.rate3 ?? null, rate4: r.rate4 ?? null,
      rate5: r.rate5 ?? null, threshold: r.threshold ?? null, target: r.target ?? null, excellence: r.excellence ?? null,
      multiple: r.multiple ?? null, rating_line: r.rating_line ?? null, bgPending: r.bg_pending ?? null,
    })),
    approvers: t('pm_kpi_target_approvers').map((r) => ({ targetId: r.kpi_target_id, approverId: r.approver_id, seq: r.seq })),
    approvals: t('pm_kpi_approvals').map((r) => ({
      targetId: r.kpi_target_id, seq: r.seq, action: r.action, adjusted_value: r.adjusted_value ?? null, original_value: r.original_value ?? null,
    })),
    results: t('pm_kpi_results').map((r) => ({
      targetId: r.kpi_target_id, actual_value: r.actual_value ?? null, draft: r.draft ?? null, removed_at: r.removed_at ?? null,
      admin_filled: r.admin_filled ?? null,
    })),
    notRelevant: t('pm_kpi_nr').map((r) => ({
      cycleId: r.cycle_id, subjectId: r.subject_id, targetId: r.kpi_target_id, lockedAt: r.locked_at ?? null, undoneAt: r.undone_at ?? null,
    })),
    cycleBands: t('pm_cycle_bands').map((r) => ({ cycleId: r.cycle_id, businessGroup: r.business_group, label: r.label, minValue: r.min_value, sortOrder: r.sort_order })),
    cycleBandRules: t('pm_cycle_band_rules').map((r) => ({ cycleId: r.cycle_id, id: r.id, minUa: r.min_ua, minBe: r.min_be, minMe: r.min_me, minAe: r.min_ae, minOu: r.min_ou })),
    cycleBandRuleDepts: t('pm_cycle_band_rule_depts').map((r) => ({ ruleId: r.rule_id, businessGroup: r.business_group, company: r.company, department: r.department })),
    cycleBandRulePeople: t('pm_cycle_band_rule_people').map((r) => ({ ruleId: r.rule_id, businessGroup: r.business_group, company: r.company, userId: r.user_id })),
    ratingBands: t('pm_rating_bands').map((r) => ({ businessGroup: r.business_group, label: r.label, minValue: r.min_value, sortOrder: r.sort_order })),
    bandRules: t('pm_band_rules').map((r) => ({ id: r.id, minUa: r.min_ua, minBe: r.min_be, minMe: r.min_me, minAe: r.min_ae, minOu: r.min_ou })),
    bandRuleDepts: t('pm_band_rule_depts').map((r) => ({ ruleId: r.rule_id, businessGroup: r.business_group, company: r.company, department: r.department })),
    splits: t('pm_split_year').map((r) => ({
      cycleId: r.cycle_id, subjectId: r.subject_id, midCycleId: r.mid_cycle_id, weightMid: r.weight_mid, weightYe: r.weight_ye,
      roleFrom: r.role_from ?? null, removedAt: r.removed_at ?? null,
    })),
    users: users.map((u) => ({ id: u.id, businessGroup: u.business_group, company: u.company, department: u.department, jobTitle: u.job_title })),
  };
  const data = overallData(rows, {
    properName: (s) => properName(s),
    displayCompany: (bg, company) => (company
      ? t('org_names').find((r) => r.business_group === bg && r.company === company)?.name || properName(company)
      : company),
  });

  const axisRows = <T>(pm: string, pot: string, map: (r: Row, axis: Axis) => T): T[] =>
    [...t(pm).map((r) => map(r, 'pm')), ...t(pot).map((r) => map(r, 'pot'))];
  const live: LiveRows = {
    cycle: { id: cid, midYear: cycle?.half === 1, hasPotential: !cycle?.no_potential },
    people: users.map((u) => ({
      id: u.id, businessGroup: u.business_group, company: u.company, hodId: u.hod_id ?? null, buScopeKey: u.bu_key ?? null,
      buShared: Boolean(u.bu_shared), hodHasRole: Boolean(users.find((h) => h.id === u.hod_id)?.hod_role),
    })),
    groups: t('pm_calibration_group_members').map((m) => ({ subjectId: m.subject_id, groupId: m.group_id, mode: t('calib_groups').find((g) => g.id === m.group_id)?.mode || 'own' })),
    releases: [],
    pins: t('result_pins').filter((r) => r.cycle_id === cid).map((r) => ({ subjectId: r.subject_id, kind: r.kind, band: r.band ?? null, stage: r.stage ?? null, detail: r.detail ?? null })),
    sessions: axisRows('pm_calibration_sessions', 'calibration_sessions', (r, axis) => ({ r, axis }))
      .filter(({ r }) => r.cycle_id === cid)
      .map(({ r, axis }) => ({ axis, id: r.id, tier: r.tier, scopeKey: r.scope_key, lockedAt: r.locked_at ?? null })),
    adjustments: axisRows('pm_calibration_adjustments', 'calibration_adjustments', (r, axis) => ({
      axis, sessionId: r.session_id, subjectId: r.subject_id, band: r.adjusted_band as Band, justification: r.justification ?? null,
    })),
    groupLocks: axisRows('pm_group_locks', 'pot_group_locks', (r, axis) => ({ axis, groupId: r.group_id, subjectId: r.subject_id, lockedAt: r.locked_at ?? null })),
    buLocks: [],
    latePins: t('late_band_pins').filter((r) => r.cycle_id === cid).map((r) => ({ subjectId: r.subject_id, axis: r.axis, band: r.band, locks: r.locks ?? null })),
    lmOverall: [],
    chairLocks: t('chair_locks').map((r) => ({ cycleId: r.cycle_id, subjectId: r.subject_id, axis: r.axis, band: r.band, lockedAt: r.locked_at ?? null })),
    buPanels: t('bu_panel').map((r) => ({ subjectId: r.subject_id, axis: r.axis, band: r.band, note: r.note ?? null, lockedAt: r.locked_at ?? null })),
    pot360: t('pot360').map((r) => ({ subjectId: r.subject_id, band: r.band ?? null, scoreValid: Boolean(r.score_valid) })),
  };
  const person = liveSnapshots(live, Boolean(c.chair)).get(String(uid))!;

  const all = finalOveralls(data, cid, ids);
  const talent = (releasedOnly: boolean, usePin: boolean) => talentStatusFor({
    person, data, cycleId: cid, subjectId: uid, cycle,
    released: t('talent_releases').some((r) => r.cycle_id === cid && r.subject_id === uid),
    pinDetail: t('result_pins').find((r) => r.cycle_id === cid && r.subject_id === uid && r.kind === 'talent')?.detail ?? null,
    imported: (year) => {
      const r = t('talent_status_history').find((h) => h.subject_id === uid && h.year === year && h.source === 'import' && !h.ended_at);
      return r ? { category: r.category, performanceBand: r.performance_band ?? null, potentialBand: r.potential_band ?? null } : null;
    },
  }, releasedOnly, usePin);
  const out: Record<string, unknown> = {
    overalls: Object.fromEntries(all.overalls),
    why: Object.fromEntries(ids.filter((i) => all.why.has(i)).map((i) => [i, all.why.get(i)])),
    unsplit: Object.fromEntries(finalOveralls(data, cid, ids, false).overalls),
    pm: finalResultFor(person, data, cid, uid, 'pm'),
    pot: finalResultFor(person, data, cid, uid, 'pot'),
    pmNoPin: finalResultFor(person, data, cid, uid, 'pm', false),
    talent: talent(true, true),
    talentAny: talent(false, true),
    talentNoPin: talent(false, false),
  };
  if (c.ovMap) {
    out.pmGiven = finalResultFor(person, data, cid, uid, 'pm', true, new Map(Object.entries(c.ovMap).map(([k, v]) => [Number(k), v])));
  }
  return JSON.parse(JSON.stringify(out));
}
