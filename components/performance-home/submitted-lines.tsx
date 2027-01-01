/** "Who has submitted" on a leader's cards: counts of the people they lead, never a name. */
import { getTranslations } from 'next-intl/server';
import type { SubmittedHodLine, SubmittedLine } from '@/packs/performance/onehr/submitted-model';

/** The status card's strip: the first two parts of the unit or group it shows. */
export async function SubmittedStrip({ lines }: { lines: readonly SubmittedLine[] }) {
  if (!lines.length) return null;
  const t = await getTranslations('performanceDashboard.submitted');
  return (
    <section data-submitted="strip" aria-label={t('title')} className="space-y-1 text-sm">
      <h3 className="text-xs text-muted-foreground">{t('ownParts')}</h3>
      {lines.map((l) => (
        <p key={l.part} data-submitted-part={l.part} className="flex items-baseline justify-between gap-3.5">
          <span>{t(`parts.${l.part}`)}</span><b className="font-semibold">{t('count', { done: l.done, total: l.n })}</b>
        </p>
      ))}
    </section>
  );
}

/** An HOD's one row: their department and its first part. */
export async function SubmittedRowLine({ line }: { line: SubmittedHodLine }) {
  const t = await getTranslations('performanceDashboard.submitted');
  const name = line.department || t('noDepartment');
  return (
    <p data-submitted="row">
      <span className="block text-sm font-medium">{t('title')}</span>
      <span className="text-[0.78rem] text-muted-foreground">
        {t('line', { scope: line.company ? `${name} · ${line.company}` : name, done: line.done, total: line.n, part: t(`parts.${line.part}`) })}
      </span>
    </p>
  );
}
