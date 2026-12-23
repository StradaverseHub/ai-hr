import { requireAdmin } from '@/lib/authz';
import { SharedGroupFormPage } from '../../form-page';

/** 0fad018e — the same page as Create, opened with the group's own values. */
export default async function EditLeaveSharedGroupPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireAdmin();
  const { id } = await params;
  return <SharedGroupFormPage key={id} s={s} id={id} />;
}
