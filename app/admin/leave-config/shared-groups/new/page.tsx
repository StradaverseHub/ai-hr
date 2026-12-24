import { requireAdmin } from '@/lib/authz';
import { SharedGroupFormPage } from '../form-page';

/** 0fad018e — Create Shared Leave Group. */
export default async function NewLeaveSharedGroupPage() {
  const s = await requireAdmin();
  return <SharedGroupFormPage s={s} id={null} />;
}
