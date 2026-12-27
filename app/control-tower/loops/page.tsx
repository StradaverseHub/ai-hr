import { permanentRedirect } from 'next/navigation';
import { requireAdmin } from '@/lib/authz';

/** The Loops list is part of Teams (owner, 27 December 2026): each loop shows in its team, with its switch and last run.
 * This address keeps working: the unchanged guard, then a permanent forward. It reads nothing. A loop's own page stays at
 * /control-tower/loops/[loop]. */
export default async function LoopsPage() {
  await requireAdmin();
  permanentRedirect('/control-tower/teams');
}
