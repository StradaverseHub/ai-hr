import { notFound } from 'next/navigation';
import { requireModule } from '@/lib/authz';
import { requireCsf } from '@/app/performance/csf/gate';
import { isSuperSession } from '@/packs/performance/onehr/role-admin-service';
import { loadBudgetPage } from '@/packs/strategy-scorecard/onehr/csf-budget-store';
import { BudgetScreen } from './screen';

/** Uploading the Budget PDFs of a year. Not found for anyone with none to upload. */
export default async function CsfBudgetPage({ searchParams }: { searchParams: Promise<{ fy?: string | string[] }> }) {
  const session = await requireModule('performance');
  await requireCsf(session, '/csf/commit/budget');
  const { fy } = await searchParams;
  const view = await loadBudgetPage(session, typeof fy === 'string' && /^\d{4}$/.test(fy) ? Number(fy) : undefined);
  if (!view) notFound();
  return <BudgetScreen view={view} history={isSuperSession(session)} />;
}
