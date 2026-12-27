import { requireAdmin } from '@/lib/authz';
import type { AiManagementSearch } from './parts';
import { AiSettingsScreen } from './screen';

/** AI settings: who can use AI, what is on, spending and history (./screen.tsx). */
export default async function AiSettingsPage({searchParams}:{searchParams:Promise<AiManagementSearch>}) {
  const session = await requireAdmin();
  return AiSettingsScreen({session,searchParams});
}
