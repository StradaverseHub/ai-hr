'use server';

import { requireModule } from '@/lib/authz';
import { finalBandCommand, type FinalBandCommand } from '@/packs/performance/onehr/yearend-final-band-host';

export async function sendFinalBand(command: FinalBandCommand): Promise<{ ok: boolean; message: string }> {
  await requireModule('performance');
  try {
    return await finalBandCommand(command);
  } catch {
    return { ok: false, message: 'Nothing changed. Reload the page and try again.' };
  }
}
