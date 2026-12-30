import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui';
import type { JoinedScope } from '@/packs/performance/onehr/joined-units-model';

/** Units calibrated together, as the other units' BU CEOs see them: the people and bands, with nothing to change. */
export function JoinedScopes({ scopes }: { scopes: JoinedScope[] }) {
  const t = useTranslations('onehr.calibrationList');
  if (!scopes.length) return null;
  return (
    <div className="mx-auto max-w-5xl space-y-3">
      {scopes.map((s) => (
        <Card key={s.id} className="space-y-3 p-5">
          <section aria-labelledby={`joined-scope-${s.id}`} className="space-y-3">
            <h2 id={`joined-scope-${s.id}`} className="font-semibold">{s.units.join(' + ')} · {s.cycleName} · {t(`lock.${s.lock}`)}</h2>
            <p className="text-sm text-muted-foreground">{t('joined.readOnly', { leader: s.leadCeo ?? s.leadName })}</p>
            <div className="max-h-96 overflow-auto">
              <table className="w-full text-left text-sm">
                <thead><tr>{(['person', 'unit', 'performance', 'potential'] as const).map((k) => <th key={k} className="whitespace-nowrap p-3">{t(`joined.${k}`)}</th>)}</tr></thead>
                <tbody className="divide-y divide-border">
                  {s.people.map((p) => (
                    <tr key={p.id}><td className="p-3">{p.name}</td><td className="p-3">{p.unit}</td><td className="p-3">{p.performance ?? t('joined.notMoved')}</td><td className="p-3">{p.potential ?? t('joined.notMoved')}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </Card>
      ))}
    </div>
  );
}
