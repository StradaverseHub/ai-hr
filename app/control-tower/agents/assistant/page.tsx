import { permanentRedirect } from 'next/navigation';
import { requireAdmin } from '@/lib/authz';
import { aiManagementHref } from '../sections';

/** Assistant is part of AI settings (owner, 27 December 2026). This address stays for old links and for lib/permissions.ts
 * (test/function-access.test.ts needs every registered route on disk as a guarded route). It reads nothing. */
export default async function AiManagementAssistantForward() {
  await requireAdmin();
  permanentRedirect(aiManagementHref('assistant'));
}
