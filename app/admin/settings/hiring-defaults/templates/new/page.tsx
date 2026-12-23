import { scopedAdmin } from '@/lib/scope';
import { HiringTemplatePage } from '../form-page';

/** Board 85115f2d: Create Default Template. */
export default async function NewHiringTemplatePage() {
  const { s, scopeIds } = await scopedAdmin();
  return <HiringTemplatePage s={s} scopeIds={scopeIds} mode="new" id={null} />;
}
