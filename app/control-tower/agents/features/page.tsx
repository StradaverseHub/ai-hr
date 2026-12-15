import {AiCentreControls} from '../centre-controls';
import {AiStrictDisclosureControl} from '../disclosure-control';
import {AiHelpersAdminCards} from '../helpers-section';
import { isGroupAdmin, requireAdmin } from '@/lib/authz';
import { agentStatuses } from '@/core/control-domains';
import { listWorkers, workerDetail } from '@/core/agent-registry/views';
import { outcomeSummary } from '@/core/agent-registry/export';
import { operatorChatAvailable } from '@/core/ai-provider-snapshot';
import { AiManagementScreen, type AiManagementSearch } from '../screen';

/** AI centre › Workers. The built-in checks' state is read from the system here (core/control-domains.ts);
 * a failed read shows "unavailable" rather than a declared status. A group administrator also gets the
 * worker registry (step 5): the registry services refuse anyone else, and any failed read leaves it out.
 * AI-native S8: `chatHeld` marks the conversation row when the AI Centre chat cannot run on AI HR's account. */
export default async function AiManagementFeaturesPage({searchParams}:{searchParams:Promise<AiManagementSearch>}) {
  const session = await requireAdmin();
  const sp = await searchParams;
  const builtInChecks = await agentStatuses(session).catch(() => null);
  const registry = isGroupAdmin(session) ? await Promise.all([
    listWorkers(session),
    outcomeSummary(session).catch(() => null),
    typeof sp.worker === 'string' && /^[a-z_]{1,64}$/.test(sp.worker) ? workerDetail(session, sp.worker).catch(() => null) : Promise.resolve(null),
  ]).then(([rows, summary, detail]) => ({ rows, summary, detail, chatHeld: !operatorChatAvailable() })).catch(() => null) : null;
  // AI-native S6b: the strict disclosure switch sits beside the company's AI controls, for the same group administrator.
  // AI-native S7: so do AI helpers (key 1 for agent skills, beside the other job types' keys, and the Leave agent).
  return AiManagementScreen({session,section:'features',searchParams:Promise.resolve(sp),builtInChecks,registry,children:isGroupAdmin(session)?<>{await AiCentreControls({session})}{await AiStrictDisclosureControl({session})}{await AiHelpersAdminCards({session})}</>:undefined});
}
