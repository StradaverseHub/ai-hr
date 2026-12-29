import 'server-only';
import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import type { SessionContext } from '@/db/client';
import type { ApprovalTemplate } from '@/core/leave-approval-template';
import type { LeaveWorkflow, LeaveWorkflowDetail } from '@/core/leave-workflow-list';
import type { ApprovalLevel } from '@/lib/leave-approval-kinds';
import { readEmployeePicks } from '@/packs/leave/service';
import { previewApprovalTemplateAction, saveApprovalTemplateAction } from '../../leave-approval/actions';
import { searchEmployeePicksAction } from '../employee-picker-actions';
import { checkLeaveWorkflowValuesAction, saveLeaveWorkflowAction, searchLeaveWorkflowCompaniesAction, searchLeaveWorkflowValuesAction } from './actions';
import { approvalTemplateLabels } from './labels';
import { choosingLeaveTypeWords, leaveTypeNames, namedInTemplates } from './page-data';
import { ApprovalTemplateForm, type OrderedWorkflowForm, type TemplateFormLabels } from './template-form';
import { approvalTemplatesRoot, templateHref } from './navigation';

const NEW_LEVELS: ApprovalLevel[] = [{ kind: 'direct_manager', employmentId: null, alternates: [] }];

/**
 * d2736b4c — one server renderer for Add, Edit and Copy. `editing` is the stored template on Edit;
 * `source` is the template being copied on Copy (its id is never posted, so saving creates a new one).
 * A new template opens on one level, Direct Superior: with the one-level rule enforced as written, that is
 * the same behaviour a request gets when no template applies at all.
 */
export async function TemplateFormPage({
  s,
  editing,
  source,
}: {
  s: SessionContext;
  editing: ApprovalTemplate | null;
  source: ApprovalTemplate | null;
}) {
  const p = await getTranslations('leaveApprovalTemplates');
  const tc = await getTranslations('common');
  const base = editing ?? source;
  const [people, shared, typeNames] = await Promise.all([
    readEmployeePicks(s, namedInTemplates(base ? [base] : [])),
    approvalTemplateLabels(),
    editing ? leaveTypeNames(s) : Promise.resolve(new Map<string, string>()),
  ]);
  const initial = {
    name: editing ? editing.name : source ? p('form.copyName', { name: source.name }) : '',
    description: base?.description ?? '',
    levels: base?.levels ?? NEW_LEVELS,
    cc: base?.cc ?? [],
  };
  let affected: string | null = null;
  if (editing && editing.assignedCount > 0) {
    const names = editing.allLeaveTypes ? p('list.usedByAll') : editing.leaveTypeIds.map((id) => typeNames.get(id) ?? p('list.unknownType')).join(', ');
    affected = p('form.affected', { names, count: editing.assignedCount });
  }
  // ba72bef2 — and the leave types that chose this workflow themselves.
  if (editing && editing.chosenBy.length > 0) {
    const chosen = p('chosen.affected', { names: (await choosingLeaveTypeWords()).namesOf(editing.chosenBy) });
    affected = affected ? `${affected} ${chosen}` : chosen;
  }
  const labels: TemplateFormLabels = {
    sections: p('form.sections'),
    details: p('form.details'),
    detailsHelp: p('form.detailsHelp'),
    name: p('form.name'),
    namePlaceholder: p('form.namePlaceholder'),
    description: p('form.description'),
    levels: p('form.levels'),
    levelsHelp: p('form.levelsHelp'),
    cc: p('form.cc'),
    ccHelp: p('form.ccHelp'),
    preview: p('form.preview'),
    save: p('form.save'),
    saveHelp: p('form.saveHelp'),
    saveButton: p('form.saveButton'),
    saving: p('form.saving'),
    cancel: tc('cancel'),
    unsaved: p('form.unsaved'),
    discard: p('form.discard'),
    saved: p('form.saved'),
    requestFailed: p('form.requestFailed'),
    copyBanner: source ? p('form.copyBanner', { name: source.name }) : null,
    affected,
    defaultNote: editing?.isTenantDefault ? p('form.defaultNote') : null,
  };
  const title = editing ? p('form.editTitle', { name: editing.name }) : source ? p('form.copyTitle') : p('form.newTitle');
  return (
    <div className="space-y-5">
      <PageHeader
        title={title}
        description={p('form.pageHelp')}
        back={{ href: editing ? templateHref(editing.id) : approvalTemplatesRoot, label: p('form.back') }}
      />
      <ApprovalTemplateForm
        templateId={editing?.id ?? null}
        initial={initial}
        people={people}
        labels={labels}
        levelLabels={shared.level}
        searchLabels={shared.employeeSearch}
        ccLabels={shared.cc}
        previewLabels={shared.preview}
        saveAction={saveApprovalTemplateAction}
        previewAction={previewApprovalTemplateAction}
        searchAction={searchEmployeePicksAction}
      />
    </div>
  );
}

/**
 * 86f2a191 — the same three forms in an account whose ordered list decides: with the workflow's code and Who it applies to. An
 * administrator of some companies starts a copy with those of its companies that are theirs, and a new workflow with their only one.
 */
export async function WorkflowFormPage({ s, detail, editing, source }: { s: SessionContext; detail: LeaveWorkflowDetail; editing: LeaveWorkflow | null; source: LeaveWorkflow | null }) {
  const p = await getTranslations('leaveApprovalTemplates');
  const w = await getTranslations('leaveApprovalTemplates.workflows.form');
  const tc = await getTranslations('common');
  const base = editing ?? source;
  const [people, shared] = await Promise.all([readEmployeePicks(s, namedInTemplates(base ? [base] : [])), approvalTemplateLabels()]);
  const allCompanies = base?.allCompanies === true && detail.everyCompany;
  const companies = allCompanies ? [] : base?.companies.length ? base.companies : detail.onlyCompany ? [detail.onlyCompany] : [];
  const ordered: OrderedWorkflowForm = {
    code: editing?.code ?? detail.nextCode,
    reach: { allCompanies, companyIds: companies.map((company) => company.id), eligibility: base?.eligibility ?? {} },
    companies,
    names: detail.labels,
    everyCompany: detail.everyCompany,
    checkFirst: !!source && (source.otherCompanies || source.allCompanies !== allCompanies),
    labels: { code: w('code'), codeHelp: w('codeHelp'), codeWrong: w('codeWrong'), who: w('who'), whoHelp: w('whoHelp') },
    save: saveLeaveWorkflowAction,
    actions: { companies: searchLeaveWorkflowCompaniesAction, values: searchLeaveWorkflowValuesAction, check: checkLeaveWorkflowValuesAction },
  };
  const labels: TemplateFormLabels = {
    sections: w('sections'),
    details: w('details'),
    detailsHelp: w('detailsHelp'),
    name: w('name'),
    namePlaceholder: p('form.namePlaceholder'),
    description: p('form.description'),
    levels: p('form.levels'),
    levelsHelp: p('form.levelsHelp'),
    cc: p('form.cc'),
    ccHelp: p('form.ccHelp'),
    preview: w('previewAndSave'),
    save: p('form.save'),
    saveHelp: p('form.saveHelp'),
    saveButton: w('saveButton'),
    saving: p('form.saving'),
    cancel: tc('cancel'),
    unsaved: p('form.unsaved'),
    discard: p('form.discard'),
    saved: w('saved'),
    requestFailed: w('requestFailed'),
    copyBanner: source ? w('copyBanner', { name: source.name }) : null,
    affected: editing?.chosenBy.length ? p('chosen.affected', { names: (await choosingLeaveTypeWords()).namesOf(editing.chosenBy) }) : null,
    defaultNote: null,
  };
  return (
    <div className="space-y-5">
      <PageHeader
        title={editing ? p('form.editTitle', { name: editing.name }) : w(source ? 'copyTitle' : 'newTitle')}
        description={w('pageHelp')}
        back={{ href: editing ? templateHref(editing.id) : approvalTemplatesRoot, label: w('back') }}
      />
      <ApprovalTemplateForm
        templateId={editing?.id ?? null}
        initial={{
          name: editing ? editing.name : source ? p('form.copyName', { name: source.name }) : '',
          description: base?.description ?? '',
          levels: base?.levels ?? NEW_LEVELS,
          cc: base?.cc ?? [],
        }}
        people={people}
        labels={labels}
        levelLabels={shared.level}
        searchLabels={shared.employeeSearch}
        ccLabels={{ ...shared.cc, limit: w('ccLimit') }}
        previewLabels={{ ...shared.preview, help: w('previewHelp') }}
        saveAction={saveApprovalTemplateAction}
        previewAction={previewApprovalTemplateAction}
        searchAction={searchEmployeePicksAction}
        ordered={ordered}
      />
    </div>
  );
}
