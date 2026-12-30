'use server';
/** Grade H results for the page; the service asks the shared access rule. What is switched off or out of reach reads as not found. */
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { PERSON_NOT_FOUND } from '@/packs/performance/onehr/gradeh-people-model';
import { gradehPersonLevels, gradehResults } from '@/packs/performance/onehr/gradeh-results-service';

const pick = z.string().max(300).optional().catch(undefined);
const filterSchema = z.object({ group: pick, company: pick });

export async function gradehResultsAction(filter: unknown) {
  const s = await requireOnehrAdminAccess();
  try {
    return await gradehResults(s, filterSchema.parse(filter));
  } catch (error) {
    if (error instanceof Error && error.message === 'Not found.') notFound();
    throw error;
  }
}

export async function gradehLevelsAction(employmentId: string) {
  const s = await requireOnehrAdminAccess();
  try {
    return await gradehPersonLevels(s, z.uuid().parse(employmentId));
  } catch (error) {
    if (error instanceof Error && (error.message === 'Not found.' || error.message === PERSON_NOT_FOUND)) notFound();
    throw error;
  }
}
