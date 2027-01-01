'use client';
/** The Talent Box with no move and no lock; nothing but the words where the pick has nothing released. */
import type { ReactNode } from 'react';
import type { TalentBox } from '@/packs/performance/onehr/yearend-talent-box-service';
import { YearendTalentBox } from '../../../onehr/yearend-talent-box';
import { ChairPersonSummary } from './summary';

export function ChairTalentBoxScreen({ title, unit, nav, box, notReleased, download }: {
  title: string; unit: string; nav: ReactNode; box: TalentBox; notReleased: { status: string; text: string } | null;
  download: { href: string; label: string; title: string };
}) {
  if (!notReleased) return (
    <YearendTalentBox title={title} unit={unit} nav={nav} box={box} summary={(p) => (p.tag ? <p role="status" className="mt-1 text-sm">{p.tag}</p> : <ChairPersonSummary id={p.id} />)}
      actions={<a href={download.href} download title={download.title} className="rounded border px-3 py-1.5 text-sm">{download.label}</a>} />
  );
  return (
    <section className="rounded-xl border p-4">
      <header className="flex flex-wrap items-center gap-3">
        <h2 className="font-semibold">{title}</h2>
        <span className="text-sm text-muted-foreground">{notReleased.status}</span>
      </header>
      {nav}
      <p role="status" className="my-2 text-sm">{notReleased.text}</p>
    </section>
  );
}
