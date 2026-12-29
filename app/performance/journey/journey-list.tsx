import { Check, ChevronDown, Clock } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { initials, isPersonRow, listGroups, listLine, type ListItem, type ListLine } from '@/packs/performance/onehr/journey-list-model';
import { countLine, FRAME_TEXT, LIST_TEXT, listProgress } from './journey-text';

/** Past this many, one mark a card would be thinner than a line: the bar shows one length a colour instead. */
const MARKS = 24;
/** Green is done, amber is the reader's to do, grey is with somebody else or not open yet. */
const TONE = { done: 'bg-emerald-600', open: 'bg-amber-500', waiting: 'bg-muted-foreground/40', later: 'bg-muted-foreground/40' } as const;

/** The left list of a part, as OneHR draws it: what is the reader's first, what waits and what is done folded below. */
export function JourneyList<T extends ListItem>({ title, items, current, href, relationships }: {
  title: string; items: T[]; current?: string; href: (item: T) => string; relationships: Record<string, string>;
}) {
  const g = listGroups(items), first = items[0], mine = first?.view === 'mine';
  const turn = !mine ? LIST_TEXT.turn.team : first?.stage === 'feedback' ? LIST_TEXT.turn.feedback : first?.module === 'idp' ? LIST_TEXT.turn.idp : LIST_TEXT.turn.mine;
  const words = (l: ListLine) => 'total' in l ? countLine(l.kind, l.answered, l.total) : l.kind === 'relationship' ? relationships[l.value] ?? LIST_TEXT.matrixReport : LIST_TEXT.line[l.kind];
  const row = (item: T) => {
    const here = item.key === current, done = item.state === 'done';
    return <li key={item.key}><Link href={href(item)} title={item.title} aria-current={here ? 'page' : undefined}
      className={`flex min-h-11 w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left ${here ? 'bg-accent' : 'hover:bg-muted'}`}>
      {isPersonRow(item)
        ? <span aria-hidden="true" className={`grid size-7 flex-none place-items-center rounded-full text-[max(10px,0.6875rem)] font-semibold ${done ? 'bg-emerald-600 text-white' : 'bg-muted text-foreground'}`}>{done ? <Check className="size-3.5"/> : initials(item.title)}</span>
        : <span aria-hidden="true" className={`size-2 flex-none rounded-full ${TONE[item.state]}`}/>}
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-[0.8125rem] leading-[1.3] [overflow-wrap:anywhere]">{item.title}</span>
        <span className="line-clamp-2 text-[max(10px,0.6875rem)] leading-[1.3] text-muted-foreground">{words(listLine(item))}</span>
      </span></Link></li>;
  };
  const group = (label: string, rows: T[]) => rows.length > 0 && <section><p className="mb-1.5 text-[max(10px,0.71875rem)] text-muted-foreground">{label}</p><ul className="space-y-0.5">{rows.map(row)}</ul></section>;
  const fold = (label: string, rows: T[], icon: ReactNode, open: boolean) => rows.length > 0 && <details open={open} className="group border-t border-border">
    <summary className="flex min-h-[38px] cursor-pointer list-none items-center gap-2 px-1 text-[0.78125rem]">{icon}<span className="flex-1">{label} <span className="tabular-nums">{rows.length}</span></span><ChevronDown aria-hidden="true" className="size-3.5 group-open:rotate-180"/></summary>
    <ul className="space-y-0.5 pb-1">{rows.map(row)}</ul>
  </details>;
  const progress = listProgress(g.done, g.total), left = g.total - g.done;
  const own = !mine ? LIST_TEXT.keys.team : first?.stage === 'feedback' ? LIST_TEXT.keys.feedback : { turn: FRAME_TEXT.toDoKey, done: FRAME_TEXT.doneKey };
  const mark = (tone: string, key: number, grow = 1) => <i key={key} style={{ flexGrow: grow }} className={`h-1.5 min-w-0.5 basis-0 rounded-sm ${tone}`}/>;
  const keys = [
    { n: g.done, tone: TONE.done, label: own.done },
    { n: g.turn.length, tone: TONE.open, label: own.turn },
    { n: g.waiting.length, tone: TONE.waiting, label: LIST_TEXT.waitingKey },
    { n: g.later.length, tone: TONE.later, label: LIST_TEXT.laterKey },
  ].filter((k) => k.n > 0);
  return <div className="flex min-h-full flex-col gap-3.5 p-3">
    <div>
      <h2 className="text-sm font-semibold">{title}</h2>
      <p className="text-[0.78rem] text-muted-foreground">{progress}</p>
      {g.total > 0 && <span role="img" aria-label={progress} className="mt-1.5 flex h-2.5 items-center gap-0.5">
        {g.total <= MARKS ? keys.flatMap((k) => Array<string>(k.n).fill(k.tone)).map((tone, n) => mark(tone, n)) : keys.map((k, n) => mark(k.tone, n, k.n))}
      </span>}
      {g.total > 0 && <p className="mt-1 flex flex-wrap gap-x-2.5 gap-y-1 text-[max(10px,0.6875rem)] text-muted-foreground">
        {keys.map((k) => <span key={k.label} className="inline-flex items-center gap-1"><i className={`size-2 rounded-full ${k.tone}`}/>{k.n} {k.label}</span>)}
      </p>}
    </div>
    {group(turn, g.turn)}{group(LIST_TEXT.later, g.later)}
    {(g.waiting.length > 0 || g.done > 0) && <div className="mt-auto">
      {fold(LIST_TEXT.waiting, g.waiting, <Clock aria-hidden="true" className="size-3.5 text-muted-foreground"/>, false)}
      {fold(LIST_TEXT.done, g.finished, <Check aria-hidden="true" className="size-3.5 text-emerald-600"/>, left === 0)}
    </div>}
  </div>;
}
