'use server';

import { requireModule } from '@/lib/authz';
import { releaseCommand, type ReleaseCommand } from '@/packs/performance/onehr/yearend-release-host';

export type ReleaseMessage = { message: string; category: string };

/** One release or revoke for one kind of result. The host checks the super admin and the arguments. */
export async function sendRelease(command: ReleaseCommand): Promise<ReleaseMessage[]> {
  await requireModule('performance');
  try {
    return await releaseCommand(command);
  } catch (e) {
    console.error('release board', e);
    return [{ message: 'Nothing changed: something went wrong. Reload the page and try again.', category: 'error' }];
  }
}
