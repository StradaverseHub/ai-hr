'use server';
/** Add to and remove from the Talent Box step list. The database lets only the super admin. */
import { withTenant } from '@/db/client';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { changeStepPerson } from '@/packs/performance/onehr/yearend-talent-box-step';

export async function changeTalentBoxPerson(userId: number, add: boolean): Promise<string> {
  await requireModule('performance');
  if (!Number.isInteger(userId) || userId <= 0) return 'Pick a person from the list.';
  try {
    const { s } = await scopedSession();
    return await withTenant(s, (tx) => changeStepPerson(tx, userId, add === true));
  } catch {
    return "That change wasn't saved. Refresh the page and try again.";
  }
}
