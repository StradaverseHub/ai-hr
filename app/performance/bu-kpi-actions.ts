'use server';
/** The BU KPIs page's writes. Access, the checks and the audit row are the writer service's; this only reads the form. */
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { getSession } from '@/lib/session';
import { publicErrorMessage } from '@/lib/public-error';
import { saveBuKpi, takeOffBuKpi } from '@/packs/performance/onehr/bu-kpi-write-service';

const place = z.object({ cycleId: z.uuid(), companyId: z.uuid(), group: z.uuid(), kpi: z.uuid() });

async function run(form: FormData, write: (session: Awaited<ReturnType<typeof getSession>>, values: Record<string, string>) => Promise<string>) {
  const values = Object.fromEntries([...form].filter((e): e is [string, string] => typeof e[1] === 'string'));
  const at = place.parse(values);
  const base = `/performance/${at.cycleId}/bu-kpis`;
  let kpi = at.kpi, error = '';
  try {
    kpi = await write(await getSession(), values);
    revalidatePath(base);
  } catch (caught) {
    error = publicErrorMessage(caught);
  }
  redirect(`${base}?${new URLSearchParams({ group: at.group, company: at.companyId, kpi, ...(error ? { error } : {}) })}`);
}

export async function saveBuKpiAction(form: FormData) {
  await run(form, async (session, v) => (await saveBuKpi(session, { ...v, rates: [1, 2, 3, 4, 5].map((n) => v[`rate${n}`] ?? '') })).id);
}

export async function takeOffBuKpiAction(form: FormData) {
  await run(form, async (session, v) => {
    await takeOffBuKpi(session, v);
    return v.libraryId || v.kpi;
  });
}
