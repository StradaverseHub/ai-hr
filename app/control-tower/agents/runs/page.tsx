import { requireAdmin } from '@/lib/authz';
import { AiManagementScreen, type AiManagementSearch } from '../screen';
import { AiHelperRunsSection } from '../helpers-section';

export default async function AiManagementRunsPage({searchParams}:{searchParams:Promise<AiManagementSearch>}) {
  const session = await requireAdmin();
  // AI-native S7: helper runs below the model runs, for any administrator (the runs reader decides whose runs they see).
  // An element, not an awaited call: it reads only when the screen draws it.
  return AiManagementScreen({session,section:'runs',searchParams,children:<AiHelperRunsSection session={session} searchParams={searchParams}/>});
}
