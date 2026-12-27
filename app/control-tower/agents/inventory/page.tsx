import { permanentRedirect } from 'next/navigation';
import { requireAdmin } from '@/lib/authz';
import { aiSettingsHref } from '../sections';

/** The inventory and its audit columns are part of the full technical list of AI settings (owner, 27 December 2026). This address stays for old links and for lib/permissions.ts
 * (test/function-access.test.ts needs every registered route on disk as a guarded route): requireAdmin() is the unchanged
 * guard, core/ai-inventory.ts still narrows a company HR administrator to the read-only registry view there, and this
 * page reads nothing. */
export default async function AiManagementInventoryPage() {
  await requireAdmin();
  permanentRedirect(aiSettingsHref('list',{anchor:'#ai-inventory'}));
}
