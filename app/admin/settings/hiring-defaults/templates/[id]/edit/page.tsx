import { scopedAdmin } from '@/lib/scope';
import { HiringTemplatePage } from '../../form-page';

/** Board 85115f2d: Edit a Hiring Default Template. */
export default async function EditHiringTemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const { s, scopeIds } = await scopedAdmin();
  return <HiringTemplatePage s={s} scopeIds={scopeIds} mode="edit" id={(await params).id} />;
}
