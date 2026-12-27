import { permanentRedirect } from 'next/navigation';
import { requireAdmin } from '@/lib/authz';
import { aiManagementHref } from '../sections';

/** Recent runs is part of AI settings (owner, 27 December 2026). This address stays for old links and for lib/permissions.ts
 * (test/function-access.test.ts needs every registered route on disk as a guarded route). The dates and filters of an
 * old link are kept; History checks them. It reads nothing. */
export default async function AiManagementRunsForward({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  await requireAdmin();
  const asked = await searchParams, kept = new URLSearchParams();
  for(const key of ['from','to','runs','feature','page'] as const){const value = asked[key]; if(typeof value==='string')kept.set(key,value.slice(0,64));}
  permanentRedirect(`${aiManagementHref('runs')}${kept.size?`&${kept}`:''}`);
}
