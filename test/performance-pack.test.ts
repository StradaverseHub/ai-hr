/**
 * Performance module pack (ADR-0080 D8/D11, retrofit ladder rung 4).
 *
 * Verifies the three mechanical halves of the retrofit with behaviour unchanged:
 *   1. Registry: `packs/performance` registers a module pack the registry resolves by id.
 *   2. Nav parity: the pack's navLink is ROW-FOR-ROW the sidebar's pre-rung-4 performance row —
 *      same labelKey, href, icon ref (Target), the same managerUp gate, same group placement
 *      (Manage) — and components/sidebar.tsx mounts it via the registry instead of hardcoding it
 *      (the EXPECTED table below is the pre-change literal, captured verbatim; any drift is a
 *      rendering change by definition).
 *   3. Facade: `packs/performance/service` re-exports the implementation — outside callers get
 *      the exact same function references, so switching import paths cannot change behaviour.
 *
 * No kernel contract lands this rung by design (one seam per rung; rung 3 landed
 * PayrollInputContributor): the comp-enactment pay seam is DOCUMENTED debt in
 * packs/performance/index.ts with the Payroll rung (7) as its future home.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Target } from 'lucide-react';
import { performancePack } from '../packs/performance';
import { listPacks, modulePackById, packById } from '../packs/registry';
import * as facade from '../packs/performance/service';
import * as corePerformance from '../core/performance';

describe('ADR-0080 rung 4: performance pack registration', () => {
  it('registers as a module pack the registry resolves by id', () => {
    expect(packById('performance')).toBe(performancePack);
    expect(modulePackById('performance')).toBe(performancePack);
    expect(performancePack.kind).toBe('module');
    expect(listPacks('module').map((p) => p.id)).toContain('performance');
  });

  it('declares the audited satellite tables (D11 criterion 2)', () => {
    const tables = (performancePack.satelliteTables ?? []).map((t) => t.table);
    expect(tables).toEqual([
      'review_cycle',
      'performance_review',
      'performance_goal',
      'review_goal',
      'performance_checkin',
      'peer_feedback_request',
      'peer_feedback',
      'calibration_session',
      'calibration_entry',
      'performance_attachment',
      'performance_assessment_catalogue',
      'performance_onehr_cycle',
      'performance_onehr_review',
      'performance_onehr_panel',
      'performance_onehr_calibration',
      'performance_onehr_calibration_entry',
      'performance_onehr_plan',
      'performance_onehr_evidence',
      'performance_onehr_result',
      'performance_assessment_participation',
      'performance_assessment_draft',
      'performance_assessment_conversation',
      'performance_calibration_conversation',
      'performance_assessment_guide_use',
      'performance_assessment_ai_use',
      'performance_assessment_file_text',
      'performance_assessment_summary',
      'performance_assessment_insight',
      'performance_assessment_talent_remark',
      'performance_assessment_reviewer_remark',
      'performance_kpi_library',
      'performance_assessment_attachment_link',
      'performance_assessment_talent',
      'performance_assessment_talent_history',
      'performance_assessment_career_profile',
      'performance_assessment_rating_record',
      'performance_assessment_release',
      'performance_calibration_group',
      'performance_calibration_group_member',
      'performance_onehr_unit_join',
      'performance_onehr_bu_group',
      'performance_onehr_bu_group_member',
      'performance_leader_seat',
      'performance_chair_seat',
      'performance_chair_team',
      'performance_chair_member',
      'performance_hod_assignment',
      'performance_onehr_calibration_entry_retired',
      'performance_assessment_unit_exclusion',
      'performance_assessment_unit_exclusion_pin',
      'performance_assessment_release_notice',
      'performance_onehr_late_pass',
      'performance_onehr_reopen',
      'performance_onehr_bu_kpi',
      'performance_onehr_idp27_plan',
      'performance_onehr_idp27_item',
      'performance_onehr_idp27_point',
      'performance_onehr_idp27_checkin',
      'performance_onehr_idp27_checkin_item',
      'performance_onehr_idp27_feedback',
      'performance_chair_conversation',
    ]);
  });

  it('does NOT claim the employment-spine review tables (the 0110 workflow stays kernel)', () => {
    const tables = (performancePack.satelliteTables ?? []).map((t) => t.table);
    for (const spine of ['employment_review', 'employment_review_reminder', 'review_document']) {
      expect(tables, `${spine} is employment-spine, not a performance satellite`).not.toContain(spine);
    }
  });

  it('declares its service facade path (D11 criterion 3 pointer)', () => {
    expect(performancePack.serviceFacade).toBe('packs/performance/service');
  });
});

describe('ADR-0080 rung 4: nav parity with the pre-retrofit sidebar', () => {
  // components/sidebar.tsx performance row as of the commit before rung 4, captured VERBATIM. A
  // single FLAT row in the Manage group (1b35f17b: per-row managerUp gate after the group's
  // whole-group flag was dropped):
  //   manage group: { href: '/performance', labelKey: 'performance', icon: Target, managerUp: true }
  // D-P1-32 PT-X5 (APR-025 D4): EXACTLY TWO entries replace My Performance, Performance, Calibration, Talent and
  // Development. Neither carries a role flag: Performance & Talent is gated by the module alone, Performance admin
  // by canAdministerOnehr in canSeeChild (pinned below).
  const EXPECTED = [
    { group: 'main', href: '/performance/home', labelKey: 'performanceTalent', icon: Target },
    { group: 'manage', href: '/performance', labelKey: 'performanceAdmin', icon: Target },
  ] as const;

  const links = performancePack.navLinks!;

  it('exposes the employee workspace and the manager administration row with their own gates', () => {
    expect(links).toHaveLength(EXPECTED.length);
    EXPECTED.forEach((want, i) => {
      const got = links[i];
      expect(got.group, `row ${i} group placement`).toBe(want.group);
      expect(got.href, `row ${i} href`).toBe(want.href);
      expect(got.labelKey, `${want.href} labelKey`).toBe(want.labelKey);
      expect(got.icon, `${want.href} icon ref`).toBe(want.icon);
      expect(got.managerUp, `${want.href} managerUp`).toBeUndefined();
      expect(got.adminOnly, `${want.href} adminOnly`).toBeUndefined();
    });
  });

  it('declares no collapsible nav node (performance is a flat row by design)', () => {
    expect(performancePack.navNodes).toBeUndefined();
  });

  it('sidebar.tsx mounts the registry rows without duplicating their destination declarations', () => {
    const sidebar = fs.readFileSync(path.resolve(__dirname, '../lib/navigation/shell-inventory.ts'), 'utf8');
    // The registration moved out of the sidebar into packs/register-all.ts (ADR-0077 slice 1) so that
    // SERVER code can enumerate module packs too — a client-component side effect left listPacks()
    // empty on the server. The property under test is unchanged and still end-to-end: the pack is
    // registered, AND the sidebar pulls in the file that registers it. Asserting only the first half
    // would pass with the sidebar importing nothing at all.
    const registerAll = fs.readFileSync(path.resolve(__dirname, '../packs/register-all.ts'), 'utf8');
    expect(registerAll, 'registers the pack (static side-effect import)').toContain(`import '@/packs/performance'`);
    expect(sidebar, 'sidebar pulls in the shared pack wiring').toContain(`import '@/packs/register-all'`);
    expect(sidebar, 'resolves the row through the registry').toContain(`modulePackById('performance')`);
    expect(sidebar.split('\n').some(line=>line.trim()==='PERFORMANCE_TALENT_ROW,')).toBe(true);
    expect(sidebar.split('\n').some(line=>line.trim()==='PERFORMANCE_ADMIN_ROW,')).toBe(true);
    // Performance admin carries no role flag, so its ONE gate is this predicate in canSeeChild.
    expect(fs.readFileSync(path.resolve(__dirname, '../lib/navigation/shell-resolver.ts'), 'utf8')).toContain('c.href === PERFORMANCE_ADMIN_ROW.href ? canAdministerOnehr :');
    // The retired rows are gone, not hidden: no Calibration, Talent or Development descriptor or gate remains.
    for (const retired of ['CALIBRATION_ROW', 'TALENT_HREF', 'DEVELOPMENT_HREF', 'PERSONAL_PERFORMANCE_ROW', 'canEnterCalibration', 'performanceNavigation']) expect(sidebar, retired).not.toContain(retired);
    for (const { href } of EXPECTED) {
      // Route-intent comparisons may name the path; they must never mint a second nav descriptor.
      const duplicates=[...sidebar.matchAll(/\bhref:\s*'([^']+)'/g)].filter(match=>match[1]===href);
      expect(duplicates, `${href} remains owned by its pack descriptor`).toEqual([]);
    }
  });
});

describe('ADR-0080 rung 4: service facade re-exports the implementation unchanged', () => {
  it('exposes the exact same function references as core/performance', () => {
    // Representatives across the module's slices (cycle lifecycle, reviews, comp seam, goals,
    // check-ins, 360°, calibration, attachments, AI draft, vocabulary); identity (toBe) proves
    // the facade cannot change behaviour for callers that switched paths.
    expect(facade.createCycle).toBe(corePerformance.createCycle);
    expect(facade.openCycle).toBe(corePerformance.openCycle);
    expect(facade.releaseCycle).toBe(corePerformance.releaseCycle);
    expect(facade.closeCycle).toBe(corePerformance.closeCycle);
    expect(facade.submitSelfReview).toBe(corePerformance.submitSelfReview);
    expect(facade.submitManagerReview).toBe(corePerformance.submitManagerReview);
    expect(facade.acknowledgeReview).toBe(corePerformance.acknowledgeReview);
    expect(facade.reassignReviewer).toBe(corePerformance.reassignReviewer);
    expect(facade.enactCompAction).toBe(corePerformance.enactCompAction);
    expect(facade.declineCompAction).toBe(corePerformance.declineCompAction);
    expect(facade.listCycles).toBe(corePerformance.listCycles);
    expect(facade.cycleDetail).toBe(corePerformance.cycleDetail);
    expect(facade.reviewForViewer).toBe(corePerformance.reviewForViewer);
    expect(facade.myReviews).toBe(corePerformance.myReviews);
    expect(facade.managerPendingReviews).toBe(corePerformance.managerPendingReviews);
    expect(facade.createGoal).toBe(corePerformance.createGoal);
    expect(facade.updateGoalProgress).toBe(corePerformance.updateGoalProgress);
    expect(facade.myGoals).toBe(corePerformance.myGoals);
    expect(facade.scheduleCheckIn).toBe(corePerformance.scheduleCheckIn);
    expect(facade.myCheckIns).toBe(corePerformance.myCheckIns);
    expect(facade.requestPeerFeedback).toBe(corePerformance.requestPeerFeedback);
    expect(facade.submitPeerFeedback).toBe(corePerformance.submitPeerFeedback);
    expect(facade.myFeedbackRequests).toBe(corePerformance.myFeedbackRequests);
    expect(facade.peerFeedbackForReview).toBe(corePerformance.peerFeedbackForReview);
    expect(facade.openCalibrationSession).toBe(corePerformance.openCalibrationSession);
    expect(facade.commitCalibration).toBe(corePerformance.commitCalibration);
    expect(facade.calibrationView).toBe(corePerformance.calibrationView);
    expect(facade.addPerformanceAttachment).toBe(corePerformance.addPerformanceAttachment);
    expect(facade.getPerformanceAttachment).toBe(corePerformance.getPerformanceAttachment);
    expect(facade.draftManagerReview).toBe(corePerformance.draftManagerReview);
    // The debt-table helper (core/employment-review.ts's one import) and shared vocabulary.
    expect(facade.currentAdminManager).toBe(corePerformance.currentAdminManager);
    expect(facade.serviceMonths).toBe(corePerformance.serviceMonths);
    expect(facade.evaluateEligibility).toBe(corePerformance.evaluateEligibility);
    expect(facade.cycleStages).toBe(corePerformance.cycleStages);
    expect(facade.DEFAULT_RATING_SCALE).toBe(corePerformance.DEFAULT_RATING_SCALE);
    expect(facade.PerfError).toBe(corePerformance.PerfError);
  });
});
