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

export async function readKpis(reviewId: string): Promise<{ card: perf.PersonKpiCard } | { error: string }> {
  try {
    await requireOnehrAdminAccess();
    return { card: await perf.personKpiCard(await getSession(), reviewId) };
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

export async function findKpis(reviewId: string, query: string): Promise<{ finds: perf.KpiFinds } | { error: string }> {
  try {
    await requireOnehrAdminAccess();
    return { finds: await perf.findPersonKpis(await getSession(), reviewId, query) };
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

export async function addKpi(input: Parameters<typeof perf.addPersonKpi>[1]): Promise<{ title: string; submitted: boolean; ofUnit: boolean } | { error: string }> {
  try {
    await requireOnehrAdminAccess();
    return await perf.addPersonKpi(await getSession(), input);
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

export async function takeOffKpi(input: Parameters<typeof perf.takeOffPersonKpi>[1]): Promise<{ title: string; returned: boolean } | { error: string }> {
  try {
    await requireOnehrAdminAccess();
    return await perf.takeOffPersonKpi(await getSession(), input);
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

export async function stopEmails(input: Parameters<typeof perf.setOptOut>[1]): Promise<{ done: true } | { error: string }> {
  try {
    await requireOnehrAdminAccess();
    await perf.setOptOut(await getSession(), input);
    return { done: true };
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

export async function restartEmails(input: Parameters<typeof perf.endOptOut>[1]): Promise<{ done: true } | { error: string }> {
  try {
    await requireOnehrAdminAccess();
    await perf.endOptOut(await getSession(), input);
    return { done: true };
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}
