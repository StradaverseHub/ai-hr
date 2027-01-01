'use server';
/** The BU KPIs page's writes. Access, the checks and the audit row are the writer service's; this only reads the form. */
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { getSession } from '@/lib/session';
import { publicErrorMessage } from '@/lib/public-error';
import { saveBuKpi, takeOffBuKpi } from '@/packs/performance/onehr/bu-kpi-write-service';

const place = z.object({ cycleId: z.uuid(), companyId: z.uuid(), group: z.uuid(), kpi: z.uuid() });

async function run(form: FormData, write: (session: Awaited<ReturnType<typeof getSession>>, values: Record<string, string>) => Promise<{ kpi: string; note: string }>) {
  const values = Object.fromEntries([...form].filter((e): e is [string, string] => typeof e[1] === 'string'));
  const at = place.parse(values);
  const base = `/performance/${at.cycleId}/bu-kpis`;
  let kpi = at.kpi, error = '', note = '';
  try {
    ({ kpi, note } = await write(await getSession(), values));
    revalidatePath(base);
  } catch (caught) {
    error = publicErrorMessage(caught);
  }
  redirect(`${base}?${new URLSearchParams({ group: at.group, company: at.companyId, kpi, ...(error ? { error } : {}), ...(note ? { note } : {}) })}`);
}

export async function saveBuKpiAction(form: FormData) {
  await run(form, async (session, v) => {
    const many = (name: string) => form.getAll(name).filter((x): x is string => typeof x === 'string');
    const saved = await saveBuKpi(session, {
      ...v, rates: [1, 2, 3, 4, 5].map((n) => v[`rate${n}`] ?? ''),
      // The Early Year fields; outside one the form posts none of them.
      weightPct: v.weightPct ?? '', departments: many('departments'), people: many('people'),
      bands: [0, 1, 2, 3, 4].map((i) => ({ min: v[`bandMin${i}`] ?? '', max: v[`bandMax${i}`] ?? '', weight: v[`bandWeight${i}`] ?? '' })),
    });
    return { kpi: saved.id, note: saved.note };
  });
}

export async function takeOffBuKpiAction(form: FormData) {
  await run(form, async (session, v) => {
    const { note } = await takeOffBuKpi(session, v);
    return { kpi: v.libraryId || v.kpi, note };
  });
}
