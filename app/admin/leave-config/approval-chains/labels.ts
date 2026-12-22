import 'server-only';
import { getTranslations } from 'next-intl/server';
import type { LeaveLevelKind } from '@/lib/leave-approval-kinds';
import type { LevelWords } from './level-words';

/** fda51b37 — the level cards' words for the mode and the tick box, for a line that describes a whole level. */
export async function levelWords(): Promise<LevelWords> {
  const t = await getTranslations('leaveApproval');
  const p = await getTranslations('leaveApprovalTemplates');
  return { or: t('orLabel'), then: p('preview.then'), anyOne: p('level.modeAnyOne'), all: p('level.modeAll'), sequential: p('level.sequential') };
}

/**
 * d2736b4c — the captions the Approval Workflow pages share, read once per request from the existing
 * `leaveApproval` namespace and the `leaveApprovalTemplates` namespace (the list and the full-page form). Plain strings only: they cross into client components.
 *
 * `kindLabels` is a full Record over LeaveLevelKind, so a kind added to the vocabulary without a label
 * cannot compile (the r293 phase 3 lesson recorded on the old page).
 */
export async function approvalTemplateLabels() {
  const t = await getTranslations('leaveApproval');
  const p = await getTranslations('leaveApprovalTemplates');
  const kindLabels: Record<LeaveLevelKind, string> = {
    // fda51b37 — the template screens name these two as the Attendance workflow does: Direct Superior, Selected Employees.
    direct_manager: t('directSuperior'),
    manager_manager: t('managerManager'),
    department_head: t('departmentHead'),
    business_unit_head: t('businessUnitHead'),
    hr_admin: t('hr'),
    hr_manager: t('hrManager'),
    payroll: t('payroll'),
    custom_role: t('customRole'),
    specific_employee: t('selectedEmployees'),
  };
  const hints: Record<LeaveLevelKind, string> = {
    direct_manager: t('hintDirectManager'),
    manager_manager: t('hintManagerManager'),
    department_head: t('hintDepartmentHead'),
    business_unit_head: t('hintBusinessUnitHead'),
    hr_admin: t('hintHr'),
    hr_manager: t('hintHrManager'),
    payroll: t('hintPayroll'),
    custom_role: t('hintCustomRole'),
    specific_employee: t('hintSpecificEmployee'),
  };
  const employeeSearch = {
    placeholder: t('previewSearchPlaceholder'),
    ariaLabel: t('previewSearchAria'),
    resultsLabel: t('previewSearchResults'),
    noMatches: t('previewSearchNoMatches'),
    clear: t('previewSearchClear'),
  };
  const levelTemplate = t('levelN', { n: '{n}' });
  // fda51b37 — what the level cards need as plain strings; their own words are read from the catalogue in the browser.
  const level = {
    levelTemplate,
    kindLabels,
    hints,
    badgeDynamic: t('badgeDynamic'),
    badgeFixed: t('badgeFixed'),
    fixedWarning: t('fixedWarning'),
  };
  const words = await levelWords();
  const preview = {
    title: p('form.preview'),
    help: p('form.previewHelp'),
    employee: t('previewEmployee'),
    run: p('preview.run'),
    idle: p('preview.idle'),
    failed: p('preview.failed'),
    levelTemplate,
    role: p('preview.role'),
    left: p('preview.left'),
    skipped: t('previewSkipped'),
    skippedReasons: {
      no_manager: t('previewSkippedNoManager'),
      no_manager_manager: t('previewSkippedNoManagerManager'),
      no_department_head: t('previewSkippedNoDepartmentHead'),
      no_business_unit_head: t('previewSkippedNoBusinessUnitHead'),
    },
    orLabel: t('orLabel'),
    cc: p('preview.cc'),
    noCc: p('preview.noCc'),
    ccNoSuperior: p('preview.ccNoSuperior'),
    oneLevel: p('preview.oneLevel'),
    kindLabels,
  };
  const cc = {
    directSuperior: p('list.ccSuperior'),
    directSuperiorOption: p('cc.directSuperiorOption'),
    employees: p('cc.employees'),
    addEmployee: p('cc.addEmployee'),
    remove: p('cc.remove'),
    limit: p('cc.limit'),
    none: p('list.ccNone'),
  };
  return { kindLabels, level, words, employeeSearch, preview, cc, levelTemplate };
}

export type ApprovalTemplateLabels = Awaited<ReturnType<typeof approvalTemplateLabels>>;
export type ApprovalLevelLabels = ApprovalTemplateLabels['level'];
export type ApprovalPreviewLabels = ApprovalTemplateLabels['preview'];
export type ApprovalCcLabels = ApprovalTemplateLabels['cc'];
