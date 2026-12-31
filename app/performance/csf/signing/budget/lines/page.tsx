import { notFound } from 'next/navigation';
import { requireModule } from '@/lib/authz';
import { isSuperSession } from '@/packs/performance/onehr/role-admin-service';
import { loadBudgetLines } from '@/packs/strategy-scorecard/onehr/csf-budget-lines-store';
import { budgetScopeOf } from '../links';
import { LinesScreen } from './screen';

/** One Budget's one-page figures. Not found for anyone who doesn't read that Budget. */
export default async function CsfBudgetLinesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireModule('performance');
  const at = budgetScopeOf(await searchParams);
  const view = at && await loadBudgetLines(session, at);
  if (!at || !view) notFound();
  return <LinesScreen key={view.version} at={at} view={view} history={isSuperSession(session)} />;
}
