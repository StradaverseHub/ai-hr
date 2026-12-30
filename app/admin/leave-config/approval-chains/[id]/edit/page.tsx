import { notFound, redirect } from 'next/navigation';
import { scopedAdmin } from '@/lib/scope';
import { readLeaveWorkflowDetail } from '@/core/leave-workflow-list';
import { pageWideCls } from '@/components/ui';
import { TemplateFormPage, WorkflowFormPage } from '../../form-page';
import { isTemplateId, templateHref } from '../../navigation';

/** d2736b4c — Edit approval template. Saving changes approvals for requests submitted afterwards only. */
export default async function EditLeaveApprovalTemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const { s } = await scopedAdmin();
  const { id } = await params;
  if (!isTemplateId(id)) notFound();
  const detail = await readLeaveWorkflowDetail(s, id);
  if (detail.inUse) {
    const { workflow } = detail;
    if (!workflow) notFound();
    // 86f2a191 — an archived workflow, or one of companies this administrator does not look after, is read on its View page.
    if (!workflow.active || !workflow.mine) redirect(templateHref(id));
    return <div className={pageWideCls}><WorkflowFormPage key={id} s={s} detail={detail} editing={workflow} source={null} /></div>;
  }
  if (!detail.template) notFound();
  return (
    <div className={pageWideCls}>
      <TemplateFormPage key={id} s={s} editing={detail.template} source={null} />
    </div>
  );
}
