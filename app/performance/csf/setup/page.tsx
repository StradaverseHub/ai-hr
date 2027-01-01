import { notFound } from 'next/navigation';
import { requireModule } from '@/lib/authz';
import { requireCsf } from '@/app/performance/csf/gate';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { readCsfState } from '@/packs/strategy-scorecard/onehr/csf-gate';
import { loadSetupPage } from '@/packs/strategy-scorecard/onehr/csf-setup-store';
import { SetupScreen } from './screen';

/** Setting a CSF year up. Each part shows only to whoever may change or read it; not found for everyone else. */
export default async function CsfSetupPage({ searchParams }: { searchParams: Promise<{ fy?: string | string[] }> }) {
  const session = await requireModule('performance');
  await requireCsf(session, '/admin/csf/plan');
  const { fy: sent } = await searchParams;
  const fy = typeof sent === 'string' && /^20[234]\d$/.test(sent) && Number(sent) <= 2040 ? Number(sent) : Number(todayInKualaLumpur().slice(0, 4));
  const [state, found] = await Promise.all([readCsfState(session), loadSetupPage(session, fy)]);
  // the set-up dates belong to the full CSF, not to signing only
  const view = found && !state.full ? { ...found, dates: null } : found;
  if (!view || (!view.year && !view.dates && !view.units && !view.roles)) notFound();
  return <SetupScreen key={fy} fy={fy} view={view} />;
}
