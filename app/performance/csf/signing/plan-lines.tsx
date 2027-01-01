'use client';
import { useTranslations } from 'next-intl';
import { StackedBody, StackedHead, StackedRow, StackedTable, StackedTd, StackedTh } from '@/components/ui/stacked-table';
import type { PlanLines } from '@/packs/strategy-scorecard/onehr/csf-signing-page';

/** One plan as the signer reads it: its factors, their KPIs and action plans. */
export function PlanBody({ plan }: { plan: PlanLines }) {
  const t = useTranslations('csfSigning');
  const columns = [t('kpi'), t('measure'), t('baseline'), t('target'), t('stretch'), t('weight')];
  return (
    <details className="rounded-lg border border-border p-3">
      <summary className="cursor-pointer text-sm font-medium">{plan.unit} · {plan.title || t('plan')} · {t('version', { n: plan.version })}</summary>
      {plan.factors.map((f) => (
        <div key={f.id} className="space-y-2 pt-4">
          <h3 className="text-sm font-semibold">{f.number}. {f.name}{f.weight !== null && ` (${f.weight}%)`}</h3>
          {f.definition && <p className="text-sm text-muted-foreground">{f.definition}</p>}
          <StackedTable label={f.name}>
            <StackedHead>{columns.map((c) => <StackedTh key={c} className="px-3 py-2">{c}</StackedTh>)}</StackedHead>
            <StackedBody>
              {f.kpis.map((k) => (
                <StackedRow key={k.id}>
                  {[`${k.number} ${k.name}`, k.unit, k.baseline, k.target, k.stretch, k.weight].map((v, i) => (
                    <StackedTd key={columns[i]} label={columns[i]} role={i === 0 ? 'full' : undefined}>{v ?? ''}</StackedTd>
                  ))}
                </StackedRow>
              ))}
            </StackedBody>
          </StackedTable>
          {f.actions.length > 0 && (
            <>
              <p className="text-sm font-medium">{t('actions')}</p>
              <ul className="list-disc pl-5 text-sm">
                {f.actions.map((a) => <li key={a.id}>{a.number} {a.name}{a.start && a.end ? ` (${a.start} – ${a.end})` : ''}</li>)}
              </ul>
            </>
          )}
        </div>
      ))}
    </details>
  );
}
