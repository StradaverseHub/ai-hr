'use client';

import { Fragment, useState } from 'react';
import { useTranslations } from 'next-intl';
import { tableAmountCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { Badge } from '@/components/ui/badge';
import { ScrollRegion } from '@/components/ui/scroll-region';
import type { LpPerson } from '@/packs/performance/onehr/leadership-principles-model';

/** The people of the report; a name opens that person's principles under the row. */
export function PrinciplePeople({ people, namesRaters }: { people: LpPerson[]; namesRaters: boolean }) {
  const t = useTranslations('performanceAdmin.leadershipPrinciples');
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className="space-y-2">
      <h2 className="font-semibold">{t('people', { count: people.length })}</h2>
      <div className={tableWrapCls}>
        <ScrollRegion label={t('people', { count: people.length })} className="max-h-[32rem] overflow-auto">
          <table className="w-full min-w-[52rem] text-sm">
            <thead className={`${theadCls} sticky top-0 z-10 bg-muted`}>
              <tr>
                <th className={thCls}>{t('employee')}</th><th className={thCls}>{t('department')}</th><th className={thCls}>{t('jobTitle')}</th>
                <th className={thCls}>{t('jg')}</th><th className={`${thCls} text-right`}>{t('score')}</th><th className={thCls}>{t('band')}</th>
              </tr>
            </thead>
            <tbody className={tbodyCls}>
              {people.map((p) => (
                <Fragment key={p.id}>
                  <tr>
                    <td className="px-3 py-2">
                      <button type="button" className="rounded text-left font-medium hover:text-primary" aria-expanded={open === p.id}
                        aria-label={t('breakdown', { name: p.name })} onClick={() => setOpen(open === p.id ? null : p.id)}>
                        <span aria-hidden className={`mr-2 inline-block text-xs text-muted-foreground transition-transform ${open === p.id ? 'rotate-90' : ''}`}>&#9656;</span>{p.name}
                      </button>
                      <span className="block pl-5 text-xs text-muted-foreground">{p.code}</span>
                    </td>
                    <td className="px-3 py-2">{p.department}</td>
                    <td className="px-3 py-2">{p.title}</td>
                    <td className="whitespace-nowrap px-3 py-2">{p.grade}</td>
                    <td className={`px-3 py-2 ${tableAmountCls}`}>{p.result ? t('outOf', { score: p.result.score.toFixed(2), max: p.result.max.toFixed(2) }) : t('withheld')}</td>
                    <td className="px-3 py-2">{p.result && <Badge className="normal-case">{t(`bands.${p.result.band}`)}</Badge>}</td>
                  </tr>
                  {open === p.id && (
                    <tr>
                      <td colSpan={6} className="bg-muted/30 px-8 py-4">
                        {p.result ? (
                          <ul className="space-y-3">
                            {p.principles.map((x) => (
                              <li key={x.name} className="flex flex-wrap items-center gap-x-4 gap-y-1">
                                <span className="min-w-56 flex-1">
                                  <span className="block font-medium">{x.name}</span>
                                  {x.tagline && <span className="block text-xs text-muted-foreground">{x.tagline}</span>}
                                </span>
                                <span className="h-2 w-40 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-primary" style={{ width: `${x.pct}%` }} /></span>
                                <span className="w-11 text-right tabular-nums text-muted-foreground">{t('percent', { pct: x.pct })}</span>
                                <span className="w-24 whitespace-nowrap text-right tabular-nums">{t('outOf', { score: x.score.toFixed(2), max: x.max.toFixed(2) })}</span>
                                <span className="w-14"><Badge className="normal-case">{t(`bands.${x.band}`)}</Badge></span>
                              </li>
                            ))}
                          </ul>
                        ) : <p>{t('withheldNote', { submitted: p.submitted, minimum: p.minimum })}</p>}
                        <p className="mt-3 text-xs text-muted-foreground">
                          {namesRaters && p.raters.length ? t('ratersNamed', { names: p.raters.join(', ') }) : t('ratersCount', { count: p.submitted })}
                        </p>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      </div>
    </section>
  );
}
