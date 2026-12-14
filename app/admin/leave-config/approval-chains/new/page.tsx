import { scopedAdmin } from '@/lib/scope';
import { getApprovalTemplate } from '@/core/leave-approval-template';
import { pageWideCls } from '@/components/ui';
import { TemplateFormPage } from '../form-page';
import { isTemplateId } from '../navigation';

/** d2736b4c — Add approval template; `?copyFrom=<id>` opens it prefilled from that template (Copy). */
export default async function NewLeaveApprovalTemplatePage({ searchParams }: { searchParams: Promise<{ copyFrom?: string }> }) {
  const { s, scopeIds } = await scopedAdmin();
  const { copyFrom } = await searchParams;
  // An unknown or unreadable source opens a blank form rather than an error: nothing has been saved yet.
  const source = isTemplateId(copyFrom) ? await getApprovalTemplate(s, copyFrom) : null;
  return (
    <div className={pageWideCls}>
      <TemplateFormPage s={s} companyIds={scopeIds} editing={null} source={source} />
    </div>
  );
}
