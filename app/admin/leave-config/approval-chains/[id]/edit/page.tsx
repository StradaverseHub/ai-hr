import { notFound } from 'next/navigation';
import { scopedAdmin } from '@/lib/scope';
import { getApprovalTemplate } from '@/core/leave-approval-template';
import { pageWideCls } from '@/components/ui';
import { TemplateFormPage } from '../../form-page';
import { isTemplateId } from '../../navigation';

/** d2736b4c — Edit approval template. Saving changes approvals for requests submitted afterwards only. */
export default async function EditLeaveApprovalTemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const { s, scopeIds } = await scopedAdmin();
  const { id } = await params;
  if (!isTemplateId(id)) notFound();
  const template = await getApprovalTemplate(s, id);
  if (!template) notFound();
  return (
    <div className={pageWideCls}>
      <TemplateFormPage key={id} s={s} companyIds={scopeIds} editing={template} source={null} />
    </div>
  );
}
