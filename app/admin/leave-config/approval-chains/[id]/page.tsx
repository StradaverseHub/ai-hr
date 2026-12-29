import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { scopedAdmin } from '@/lib/scope';
import { readLeaveWorkflowDetail } from '@/core/leave-workflow-list';
import { Badge, Card, PageHeader, pageWideCls } from '@/components/ui';
import { readEmployeePicks } from '@/packs/leave/service';
import { previewApprovalTemplateAction } from '../../../leave-approval/actions';
import { searchEmployeePicksAction } from '../../employee-picker-actions';
import { approvalTemplateLabels } from '../labels';
import { choosingLeaveTypeWords, leaveTypeNames, levelsSummary, namedInTemplates } from '../page-data';
import { TemplatePreviewPanel } from '../template-preview';
import { WorkflowView } from '../workflow-view';
import { approvalTemplatesRoot, copyTemplateHref, editTemplateHref, isTemplateId } from '../navigation';

/**
 * d2736b4c — View approval template: what it is, who it copies, where it is used, and a Preview for a real
 * employee (the list's "Preview" lands on `#template-preview`). Read-only; changes go through Edit.
 * 86f2a191 — an account whose ordered list decides gets ../workflow-view.tsx.
 */
export default async function LeaveApprovalTemplatePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const { s } = await scopedAdmin();
  const { id } = await params;
  const { notice } = await searchParams;
  if (!isTemplateId(id)) notFound();
  const detail = await readLeaveWorkflowDetail(s, id);
  if (detail.inUse) {
    if (!detail.workflow) notFound();
    return <WorkflowView s={s} detail={detail} workflow={detail.workflow} notice={notice} />;
  }
  const { template } = detail;
  if (!template) notFound();
  const p = await getTranslations('leaveApprovalTemplates');
  const [people, shared, typeNames] = await Promise.all([
    readEmployeePicks(s, namedInTemplates([template])),
    approvalTemplateLabels(),
    leaveTypeNames(s),
  ]);
  const employeeName = new Map(people.map((e) => [e.id, e.name]));
  // ba72bef2 — the leave types its assignments cover, then those that chose it themselves.
  const { nameOf } = await choosingLeaveTypeWords();
  const assignedTypes = template.allLeaveTypes ? [] : template.leaveTypeIds;
  const usedBy = [
    ...(template.allLeaveTypes ? [p('list.usedByAll')] : assignedTypes.map((x) => typeNames.get(x) ?? p('list.unknownType'))),
    ...template.chosenBy.filter((y) => !assignedTypes.includes(y.id)).map(nameOf),
  ].join(', ') || p('list.usedByNone');
  const ccNames = template.cc.map((c) =>
    c.kind === 'direct_manager' ? p('list.ccSuperior') : (employeeName.get(c.employmentId) ?? p('view.unavailableEmployee')),
  );
  const row = (label: string, value: ReactNode) => (
    <div className="grid gap-1 py-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm">{value}</dd>
    </div>
  );
  return (
    <div className={pageWideCls}>
      <PageHeader
        title={template.name}
        description={template.description ?? undefined}
        back={{ href: approvalTemplatesRoot, label: p('form.back') }}
        actions={
          <div className="flex flex-wrap gap-3">
            <Link className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground" href={editTemplateHref(template.id)}>
              {p('list.edit')}
            </Link>
            <Link className="inline-flex min-h-11 items-center rounded-lg border border-border px-4 text-sm font-medium" href={copyTemplateHref(template.id)}>
              {p('list.copy')}
            </Link>
          </div>
        }
      />
      {notice === 'saved' && <p role="status" className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">{p('form.saved')}</p>}
      <Card className="p-5">
        <dl className="divide-y divide-border">
          {row(p('list.status'), (
            <span className="flex flex-wrap gap-1">
              <Badge variant={template.active ? 'success' : 'default'}>{template.active ? p('list.active') : p('list.inactive')}</Badge>
              {template.isTenantDefault && <Badge variant="info">{p('list.default')}</Badge>}
            </span>
          ))}
          {row(p('list.levels'), levelsSummary(template, shared.kindLabels, shared.words, (x) => employeeName.get(x) ?? null))}
          {row(p('list.cc'), ccNames.length ? ccNames.join(', ') : p('list.ccNone'))}
          {row(p('list.usedBy'), (
            <>
              {usedBy}
              {template.assignedCount > 0 && <span className="block text-xs text-muted-foreground">{p('list.usedByRules', { count: template.assignedCount })}</span>}
            </>
          ))}
        </dl>
      </Card>
      <Card id="template-preview" className="scroll-mt-4 space-y-3 p-5">
        <div>
          <h2 className="text-base font-semibold">{shared.preview.title}</h2>
          <p className="text-xs text-muted-foreground">{shared.preview.help}</p>
        </div>
        <TemplatePreviewPanel
          levels={template.levels}
          cc={template.cc}
          search={searchEmployeePicksAction}
          labels={shared.preview}
          searchLabels={shared.employeeSearch}
          action={previewApprovalTemplateAction}
        />
      </Card>
    </div>
  );
}
