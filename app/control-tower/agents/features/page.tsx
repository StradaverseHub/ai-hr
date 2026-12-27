import { permanentRedirect } from 'next/navigation';
import { requireAdmin } from '@/lib/authz';
import { aiManagementHref, aiSettingsHref } from '../sections';

/** Workers is part of AI settings (owner, 27 December 2026). This address stays for old links and for lib/permissions.ts
 * (test/function-access.test.ts needs every registered route on disk as a guarded route). A link to one worker's details opens
 * the full technical list, which holds them. It reads nothing. */
export default async function AiManagementFeaturesForward({searchParams}:{searchParams:Promise<{worker?:string|string[]}>}) {
  await requireAdmin();
  const {worker} = await searchParams;
  permanentRedirect(typeof worker==='string'?`${aiSettingsHref('list')}&worker=${encodeURIComponent(worker.slice(0,100))}`:aiManagementHref('features'));
}
