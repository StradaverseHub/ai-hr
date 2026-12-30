'use server';
/** Opens a named list. Who may read which list is decided in the service, never here. */
import { requireOnehrAdminAccess } from '@/lib/authz';
import { getSession } from '@/lib/session';
import { publicErrorMessage } from '@/lib/public-error';
import * as perf from '@/packs/performance/service';
import type { AdminList, AdminListArgs } from '@/packs/performance/onehr/admin-lists';

export async function loadAdminList(key: string, args: AdminListArgs): Promise<{ list: AdminList | null } | { error: string }> {
  try {
    await requireOnehrAdminAccess();
    return { list: await perf.getAdminList(await getSession(), key, args) };
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

export async function findCompetencies(reviewId: string, query: string): Promise<{ finds: perf.CompetencyFinds } | { error: string }> {
  try {
    await requireOnehrAdminAccess();
    return { finds: await perf.findPersonCompetencies(await getSession(), reviewId, query) };
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

export async function addCompetency(input: Parameters<typeof perf.addPersonCompetency>[1]): Promise<{ submitted: boolean } | { error: string }> {
  try {
    await requireOnehrAdminAccess();
    return await perf.addPersonCompetency(await getSession(), input);
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}
