'use server';
/**
 * Performance Core slice E — the super admin's KPI record correction (OneHR `admin_person_kpi`, app.py:141998 at
 * cc994df2). The action only opens the tenant transaction; the ability, the reach, the reason and the audit row are
 * decided in `correctForViewer` (packs/performance/onehr/core-admin-correction.ts); the viewer's roles come from slice F's
 * intake (`core-views-runtime.ts`), so only a tenant-wide super admin gets past it.
 */
import { revalidatePath } from 'next/cache';
import { withTenant } from '@/db/client';
import { requireModule } from '@/lib/authz';
import { correctForViewer, correctionInputOf, createDrizzleCorrectionStore } from '@/packs/performance/onehr/core-admin-correction';
import { coreViewsRuntime } from '@/packs/performance/onehr/core-views-runtime';

export type CorrectionActionState = { ok: true; message: string } | { error: string } | null;

export async function correctKpiRecordAction(_prev: CorrectionActionState, form: FormData): Promise<CorrectionActionState> {
  const s = await requireModule('performance');
  const input = correctionInputOf(form);
  const r = await withTenant(s, async (tx) =>
    correctForViewer(await coreViewsRuntime(tx, s), s.userId ?? null, createDrizzleCorrectionStore(tx, s.tenantId), input));
  if ('refused' in r) return { error: r.refused };
  revalidatePath('/performance/core/kpi-list');
  return { ok: true, message: 'Corrected.' };
}
