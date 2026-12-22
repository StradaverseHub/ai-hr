import 'server-only';
import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import type { SessionContext } from '@/db/client';
import type { ApprovalTemplate } from '@/core/leave-approval-template';
import type { ApprovalLevel } from '@/lib/leave-approval-kinds';
import { previewApprovalTemplateAction, saveApprovalTemplateAction } from '../../leave-approval/actions';
import { approvalTemplateLabels } from './labels';
import { leaveTypeNames, loadTemplateEmployees } from './page-data';
import { ApprovalTemplateForm, type TemplateFormLabels } from './template-form';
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
  companyIds,
  editing,
  source,
}: {
  s: SessionContext;
  companyIds: string[];
  editing: ApprovalTemplate | null;
  source: ApprovalTemplate | null;
}) {
  const p = await getTranslations('leaveApprovalTemplates');
  const tc = await getTranslations('common');
  const [{ employees, endedEmploymentIds }, shared, typeNames] = await Promise.all([
    loadTemplateEmployees(s, companyIds, { ended: true }),
    approvalTemplateLabels(),
    editing ? leaveTypeNames(s) : Promise.resolve(new Map<string, string>()),
  ]);
  const base = editing ?? source;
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
        employees={employees}
        endedEmploymentIds={endedEmploymentIds}
        labels={labels}
        levelLabels={shared.level}
        searchLabels={shared.employeeSearch}
        ccLabels={shared.cc}
        previewLabels={shared.preview}
        saveAction={saveApprovalTemplateAction}
        previewAction={previewApprovalTemplateAction}
      />
    </div>
  );
}
