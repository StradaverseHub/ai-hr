import Link from 'next/link';
import type { AgentLine } from '@/packs/performance/onehr/competency-journey-model';
import { ChatBubble } from '../journey/chat-bubble';
import { FRAME_TEXT } from '../journey/journey-text';

/** The agent's opening, in the conversation and straight before the card. */
export function Greeting({ lines, links }: { lines: readonly AgentLine[]; links: Readonly<Record<string, string>> }) {
  if (!lines.length) return null;
  return <div data-greeting className="flex flex-col gap-3 px-5 py-4">{lines.map((line) => <ChatBubble key={line.say} who="agent" label={FRAME_TEXT.agent}
    below={line.chips.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{line.chips.map((chip) => links[chip]
      ? <Link key={chip} href={links[chip]} className="inline-flex min-h-11 items-center rounded-full border border-border bg-card px-3.5 text-sm hover:border-primary hover:bg-muted">{chip}</Link>
      : null)}</div>}>{line.say}</ChatBubble>)}</div>;
}
