import Link from 'next/link';
import type { AgentLine } from '@/packs/performance/onehr/competency-journey-model';

/** The agent's opening, in the conversation and straight before the card. */
export function Greeting({ lines, links }: { lines: readonly AgentLine[]; links: Readonly<Record<string, string>> }) {
  if (!lines.length) return null;
  return <div data-greeting className="space-y-4 px-5 py-4">{lines.map((line) => <article key={line.say} className="max-w-3xl border-l-2 border-primary pl-3 text-sm leading-relaxed">
    <p>{line.say}</p>
    {line.chips.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{line.chips.map((chip) => links[chip]
      ? <Link key={chip} href={links[chip]} className="inline-flex min-h-11 items-center rounded-full border border-border bg-card px-3.5 text-sm hover:border-primary hover:bg-muted">{chip}</Link>
      : null)}</div>}
  </article>)}</div>;
}
