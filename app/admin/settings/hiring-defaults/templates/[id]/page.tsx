import { scopedAdmin } from '@/lib/scope';
import { HiringTemplatePage } from '../form-page';

/** Board 85115f2d: View a Hiring Default Template. */
export default async function ViewHiringTemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const { s, scopeIds } = await scopedAdmin();
  return <HiringTemplatePage s={s} scopeIds={scopeIds} mode="view" id={(await params).id} />;
}
