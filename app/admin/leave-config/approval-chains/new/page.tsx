import { scopedAdmin } from '@/lib/scope';
import { readLeaveWorkflowDetail } from '@/core/leave-workflow-list';
import { pageWideCls } from '@/components/ui';
import { TemplateFormPage, WorkflowFormPage } from '../form-page';
import { isTemplateId } from '../navigation';

/** d2736b4c — Add approval template; `?copyFrom=<id>` opens it prefilled from that template (Copy). */
export default async function NewLeaveApprovalTemplatePage({ searchParams }: { searchParams: Promise<{ copyFrom?: string }> }) {
  const { s } = await scopedAdmin();
  const { copyFrom } = await searchParams;
  // An unknown or unreadable source opens a blank form rather than an error: nothing has been saved yet.
  const detail = await readLeaveWorkflowDetail(s, isTemplateId(copyFrom) ? copyFrom : null);
  return (
    <div className={pageWideCls}>
      {detail.inUse
        ? <WorkflowFormPage s={s} detail={detail} editing={null} source={detail.workflow} />
        : <TemplateFormPage s={s} editing={null} source={detail.template} />}
    </div>
  );
}
