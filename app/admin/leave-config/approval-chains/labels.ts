import 'server-only';
import { getTranslations } from 'next-intl/server';
import type { LeaveLevelKind } from '@/lib/leave-approval-kinds';
import type { StepListLabels } from '../../leave-approval/step-list-editor';

/**
 * d2736b4c — the captions the Approval Workflow pages share, read once per request from the existing
 * `leaveApproval` namespace (the level builder's words are unchanged) and the new `leaveApprovalTemplates`
 * namespace (the list and the full-page form). Plain strings only: they cross into client components.
 *
 * `kindLabels` is a full Record over LeaveLevelKind, so a kind added to the vocabulary without a label
 * cannot compile (the r293 phase 3 lesson recorded on the old page).
 */
export async function approvalTemplateLabels() {
  const t = await getTranslations('leaveApproval');
  const p = await getTranslations('leaveApprovalTemplates');
  const kindLabels: Record<LeaveLevelKind, string> = {
    direct_manager: t('manager'),
    manager_manager: t('managerManager'),
    department_head: t('departmentHead'),
    business_unit_head: t('businessUnitHead'),
    hr_admin: t('hr'),
    hr_manager: t('hrManager'),
    payroll: t('payroll'),
    custom_role: t('customRole'),
    specific_employee: t('specificEmployee'),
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
  const step: StepListLabels = {
    chain: t('chain'),
    empty: t('empty'),
    manager: t('manager'),
    departmentHead: t('departmentHead'),
    businessUnitHead: t('businessUnitHead'),
    hr: t('hr'),
    hrManager: t('hrManager'),
    payroll: t('payroll'),
    customRole: t('customRole'),
    managerManager: t('managerManager'),
    specificEmployee: t('specificEmployee'),
    add: t('add'),
    moveUp: t('moveUp'),
    moveDown: t('moveDown'),
    remove: t('remove'),
    dragToReorder: t('dragToReorder'),
    levelTemplate,
    badgeDynamic: t('badgeDynamic'),
    badgeFixed: t('badgeFixed'),
    flowStart: t('flowStart'),
    flowEnd: t('flowEnd'),
    addLevel: t('addLevel'),
    fixedWarning: t('fixedWarning'),
    fixedApproverEnded: t('fixedApproverEnded'),
    fixedApproverMissing: t('fixedApproverMissing'),
    hints,
    employeeSearch,
    modeTitle: t('modeTitle'),
    modeSequential: t('modeSequential'),
    modeSequentialHint: t('modeSequentialHint'),
    modeAnyOne: t('modeAnyOne'),
    modeAnyOneHint: t('modeAnyOneHint'),
    addAlternate: t('addAlternate'),
    orLabel: t('orLabel'),
    badgeAnyOne: t('badgeAnyOne'),
  };
  const preview = {
    title: p('form.preview'),
    help: p('form.previewHelp'),
    employee: t('previewEmployee'),
    run: p('preview.run'),
    idle: p('preview.idle'),
    failed: p('preview.failed'),
    levelTemplate,
    goesToTemplate: p('preview.goesTo', { name: '{name}' }),
    role: p('preview.role'),
    unknown: p('preview.unknown'),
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
    directSuperior: p('cc.directSuperior'),
    directSuperiorOption: p('cc.directSuperiorOption'),
    employees: p('cc.employees'),
    addEmployee: p('cc.addEmployee'),
    remove: p('cc.remove'),
    limit: p('cc.limit'),
    none: p('list.ccNone'),
  };
  return { kindLabels, step, employeeSearch, preview, cc, levelTemplate };
}

export type ApprovalTemplateLabels = Awaited<ReturnType<typeof approvalTemplateLabels>>;
export type ApprovalPreviewLabels = ApprovalTemplateLabels['preview'];
export type ApprovalCcLabels = ApprovalTemplateLabels['cc'];
