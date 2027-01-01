import { notFound } from 'next/navigation';
import { requireModule } from '@/lib/authz';
import { requireCsf } from '@/app/performance/csf/gate';
import { loadResetPage } from '@/packs/strategy-scorecard/onehr/csf-reset-store';
import { ResetScreen } from './screen';

/** The super admin's Reset of the CSF signing. Not found for everyone else. */
export default async function CsfResetPage({ searchParams }: { searchParams: Promise<{ fy?: string | string[] }> }) {
  const session = await requireModule('performance');
  await requireCsf(session, '/admin/csf/commit/reset');
  const { fy } = await searchParams;
  const view = await loadResetPage(session, typeof fy === 'string' && /^\d{4}$/.test(fy) ? Number(fy) : undefined);
  if (!view) notFound();
  return <ResetScreen view={view} />;
}
