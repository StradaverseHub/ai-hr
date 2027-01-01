import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { SectionCard } from '@/components/ui/section-card';
import { StackedTable } from '@/components/ui/stacked-table';
import { requireModule } from '@/lib/authz';
import { requireCsf } from '@/app/performance/csf/gate';
import { isSuperSession } from '@/packs/performance/onehr/role-admin-service';
import { loadBudgetHistory } from '@/packs/strategy-scorecard/onehr/csf-budget-lines-store';
import { budgetScopeOf } from '../scope';

/** Every change of one Budget, newest first: the super admin's alone. */
export default async function CsfBudgetHistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireModule('performance');
  await requireCsf(session, '/csf/commit/budget/history');
  const at = isSuperSession(session) ? budgetScopeOf(await searchParams) : null;
  const view = at && await loadBudgetHistory(session, at);
  if (!view) notFound();
  const t = await getTranslations('csfSigning');
  const heads = [t('budgetVersion'), t('budgetWhen'), t('budgetWho'), t('budgetChanged'), t('budgetReason')] as const;
  const title = t('budgetHistoryTitle', { fy: view.fy, unit: view.unit ?? t('wholeGroup', { group: view.group }) });
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{title}</h1>
      <SectionCard title={t('budgetHistory')}>
        <StackedTable label={title}>
          <thead role="rowgroup"><tr role="row">{heads.map((h) => <th key={h} role="columnheader" scope="col" className="p-2 text-left">{h}</th>)}</tr></thead>
          <tbody role="rowgroup">
            {view.rows.map((r) => (
              <tr role="row" key={r.version} className="border-t align-top">
                {[String(r.version), r.on, r.by ?? t('gone'), r.what, r.reason ?? '–'].map((v, i) => <td key={heads[i]} role="cell" data-label={heads[i]} className="p-2">{v}</td>)}
              </tr>
            ))}
          </tbody>
        </StackedTable>
      </SectionCard>
    </div>
  );
}
