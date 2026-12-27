import { permanentRedirect } from 'next/navigation';
import { requireAdmin } from '@/lib/authz';
import { aiManagementHref } from '../sections';

/** Allowances is part of AI settings, as who can use AI (owner, 27 December 2026). This address stays for old links and
 * for lib/permissions.ts (test/function-access.test.ts needs every registered route on disk as a guarded route). A person
 * looked up by an old link is still looked up. It reads nothing. */
export default async function AiManagementAllowancesForward({searchParams}:{searchParams:Promise<{q?:string|string[]}>}) {
  await requireAdmin();
  const {q} = await searchParams;
  permanentRedirect(aiManagementHref('allowances',typeof q==='string'?{q}:{}));
}
