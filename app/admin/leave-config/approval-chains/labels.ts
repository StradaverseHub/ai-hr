import 'server-only';
import { getTranslations } from 'next-intl/server';
import type { DropReason } from '@/core/leave';
import type { LeaveLevelKind, OlderSource, SuperiorLevelKind } from '@/lib/leave-approval-kinds';
import type { LevelWords } from './level-words';

/** fda51b37 — the level cards' words for the mode and the tick box, for a line that describes a whole level. */
export async function levelWords(): Promise<LevelWords> {
  const t = await getTranslations('leaveApproval');
  const p = await getTranslations('leaveApprovalTemplates');
  return {
    or: t('orLabel'), and: t('andLabel'), then: p('preview.then'), anyOne: p('level.modeAnyOne'), all: p('level.modeAll'),
    sequential: p('level.sequential'), atOnce: p('level.atOnce'),
  };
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
    // bf9cab9e — the higher superiors by level: a level or a preview in one line has no second select to say it.
    manager_manager: t('managerManager'),
    third_level_manager: t('thirdLevelManager'),
    fourth_level_manager: t('fourthLevelManager'),
    fifth_level_manager: t('fifthLevelManager'),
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
    third_level_manager: t('hintManagerManager'),
    fourth_level_manager: t('hintManagerManager'),
    fifth_level_manager: t('hintManagerManager'),
    department_head: t('hintDepartmentHead'),
    business_unit_head: t('hintBusinessUnitHead'),
    hr_admin: t('hintHr'),
    hr_manager: t('hintHrManager'),
    payroll: t('hintPayroll'),
    custom_role: t('hintCustomRole'),
    specific_employee: t('hintSpecificEmployee'),
  };
  /** bf9cab9e — the choices of the Superior level list, and what a Direct Superior card says under its title. */
  const superiorLevels: Record<SuperiorLevelKind, string> = {
    direct_manager: t('firstLevelManager'),
    manager_manager: kindLabels.manager_manager,
    third_level_manager: kindLabels.third_level_manager,
    fourth_level_manager: kindLabels.fourth_level_manager,
    fifth_level_manager: kindLabels.fifth_level_manager,
  };
  const noSuperior = (kind: SuperiorLevelKind) => t('previewSkippedNoSuperiorLevel', { superior: superiorLevels[kind] });
  const skippedReasons: Record<DropReason, string> = {
    no_manager: t('previewSkippedNoManager'),
    no_manager_manager: noSuperior('manager_manager'),
    no_third_level_manager: noSuperior('third_level_manager'),
    no_fourth_level_manager: noSuperior('fourth_level_manager'),
    no_fifth_level_manager: noSuperior('fifth_level_manager'),
    no_department_head: t('previewSkippedNoDepartmentHead'),
    no_business_unit_head: t('previewSkippedNoBusinessUnitHead'),
  };
  const employeeSearch = {
    placeholder: t('previewSearchPlaceholder'),
    ariaLabel: t('previewSearchAria'),
    resultsLabel: t('previewSearchResults'),
    noMatches: t('previewSearchNoMatches'),
    clear: t('previewSearchClear'),
  };
  const levelTemplate = p('level.title', { n: '{n}' });
  // fda51b37 — what the level cards need as plain strings; their own words are read from the catalogue in the browser.
  const level = {
    levelTemplate,
    kindLabels,
    superiorLevels,
    hints,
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
    skippedReasons,
    orLabel: t('orLabel'),
    andLabel: t('andLabel'),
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
    remove: p('cc.remove'),
    limit: p('cc.limit'),
    none: p('list.ccNone'),
  };
  return { kindLabels, level, words, employeeSearch, preview, cc, levelTemplate };
}

/** bf9cab9e — why a workflow was not saved: the older sources that were added, each with its level. */
export async function olderSourceRefusal(sources: readonly OlderSource[]): Promise<string> {
  const t = await getTranslations('leaveApprovalTemplates.level');
  const { kindLabels } = await approvalTemplateLabels();
  return t('olderSourceRefused', { sources: sources.map(({ kind, level }) => t('olderSourceAt', { source: kindLabels[kind], level })).join(', ') });
}

export type ApprovalTemplateLabels = Awaited<ReturnType<typeof approvalTemplateLabels>>;
export type ApprovalLevelLabels = ApprovalTemplateLabels['level'];
export type ApprovalPreviewLabels = ApprovalTemplateLabels['preview'];
export type ApprovalCcLabels = ApprovalTemplateLabels['cc'];
