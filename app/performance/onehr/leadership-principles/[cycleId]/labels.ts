import type { getTranslations } from 'next-intl/server';
import type { LpPdfLabels } from '@/lib/leadership-principles-pdf';
import type { LpReport } from '@/packs/performance/onehr/leadership-principles-model';

type Words = Awaited<ReturnType<typeof getTranslations<'performanceAdmin.leadershipPrinciples'>>>;

/** The page's own words, and under the title what was chosen, so a filtered file says so. */
export function leadershipPrinciplesLabels(r: LpReport, t: Words, now: Date): LpPdfLabels {
  const when = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'medium', timeStyle: 'short', hour12: false }).format(now);
  const chosen = [r.groups.find((g) => g.id === r.chosen.group)?.name, r.companies.find((c) => c.id === r.chosen.company)?.name,
    r.chosen.grade && `${t('grade')} ${r.chosen.grade}`].filter(Boolean);
  return {
    title: t('title'), generated: [t('generated', { cycle: r.cycle, when }), ...chosen].join(' · '),
    strongest: t('strongest'), weakest: t('weakest'), rankNote: t('rankNote', { count: r.scored }), noRank: t('noRank'),
    people: t('people', { count: r.people.length }), principle: t('principle'), score: t('score'), share: t('share'), band: t('band'),
    withheld: t('withheld'), notesTitle: t('notesTitle'),
    notes: [t('noteNumbers'), t('noteBands', { low: r.lowMaxPct, mid: r.midMaxPct }), t('noteScope')],
    bands: { Low: t('bands.Low'), Mid: t('bands.Mid'), High: t('bands.High') },
    outOf: (score, max) => t('outOf', { score, max }), percent: (pct) => t('percent', { pct }),
    withheldNote: (p) => t('withheldNote', { submitted: p.submitted, minimum: p.minimum }),
    raters: (p) => (r.namesRaters && p.raters.length ? t('ratersNamed', { names: p.raters.join(', ') }) : t('ratersCount', { count: p.submitted })),
    page: (page, pages) => t('page', { page, pages }),
  };
}
