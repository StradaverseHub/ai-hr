'use client';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Check, ChevronDown, Clock } from 'lucide-react';
import type { JourneyQueue, QueueRow } from '@/packs/performance/onehr/competency-journey-model';
import { initials } from '@/packs/performance/onehr/journey-list-model';
import { FRAME_TEXT, LIST_TEXT, moreRows } from './journey-text';

type Go = (id: string) => void;
/** A row either moves within the page (`onGo`) or is a link to its own page (`hrefs`, by row id). */
type Move = { onGo?: Go; hrefs?: Record<string, string> };
/** Past this many, one mark a card would be thinner than a line: neighbours alike share one length. */
const MARKS = 24;

function Target({ id, onGo, hrefs, children, ...props }: Move & { id: string; children: ReactNode; className: string; title?: string; 'aria-label'?: string; 'aria-current'?: true }) {
  const href = hrefs?.[id];
  return href ? <Link href={href} {...props} aria-current={props['aria-current'] ? 'page' : undefined}>{children}</Link> : <button type="button" onClick={() => onGo?.(id)} {...props}>{children}</button>;
}

const TONE = { turn: 'bg-amber-500', waiting: 'bg-muted-foreground/40', done: 'bg-emerald-600' } as const;

function Row({ row, here, person, ...move }: Move & { row: QueueRow; here: boolean; person?: boolean }) {
  return (
    <Target {...move} id={row.id} aria-current={here || undefined} title={row.name}
      className={`flex min-h-[34px] w-full flex-none items-center gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-muted ${here ? 'bg-accent' : ''}`}>
      {person
        ? <span aria-hidden className={`grid size-7 flex-none place-items-center rounded-full text-[max(10px,0.6875rem)] font-semibold ${row.state === 'done' ? 'bg-emerald-600 text-white' : 'bg-muted text-foreground'}`}>{row.state === 'done' ? <Check className="size-3.5" /> : initials(row.name)}</span>
        : <span aria-hidden className={`mx-1 size-2.5 flex-none rounded-[3px] ${TONE[row.state]}`} />}
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className={`line-clamp-2 text-[0.8125rem] leading-[1.3] [overflow-wrap:anywhere] ${row.state === 'done' ? 'text-muted-foreground' : ''}`}>{row.name}</span>
        <span className="line-clamp-2 text-[max(10px,0.6875rem)] leading-[1.3] text-muted-foreground">{row.line}</span>
      </span>
    </Target>
  );
}

/** The coloured progress marks and their legend, for every left list. */
export function Bar({ queue }: { queue: Pick<JourneyQueue, 'toDo' | 'waiting' | 'later' | 'done' | 'turnKey' | 'segs' | 'on'> }) {
  const keys = [
    { n: queue.toDo, label: queue.turnKey ?? FRAME_TEXT.toDoKey, tone: TONE.turn },
    { n: queue.waiting?.length ?? 0, label: FRAME_TEXT.waitingKey, tone: TONE.waiting },
    { n: queue.later?.length ?? 0, label: LIST_TEXT.laterKey, tone: TONE.waiting },
    { n: queue.done.length, label: FRAME_TEXT.doneKey, tone: TONE.done },
  ].filter((k) => k.n);
  const marks: (JourneyQueue['segs'][number] & { n: number })[] = [];
  for (const s of queue.segs) {
    const last = marks.at(-1);
    if (queue.segs.length > MARKS && last && !s.here && !last.here && last.state === s.state) last.n += 1;
    else marks.push({ ...s, n: 1 });
  }
  const said = `${queue.segs.length} in all: ${keys.map((k) => `${k.n} ${k.label}`).join(', ')}${queue.on.id ? `; ${queue.on.name} on screen` : ''}`;
  return (
    <>
      <span role="img" aria-label={said} className="mt-1.5 flex h-2.5 items-center gap-0.5">
        {marks.map((s, i) => (
          <i key={i} title={s.n > 1 ? undefined : s.name} style={{ flexGrow: s.n }} className={`min-w-0.5 basis-0 rounded-sm ${s.here ? 'h-2.5 bg-primary' : `h-1.5 ${TONE[s.state]}`}`} />
        ))}
      </span>
      <span aria-hidden className="flex flex-wrap gap-x-2.5 gap-y-1 text-[max(10px,0.6875rem)] text-muted-foreground">
        {keys.map((k) => <span key={k.label} className="inline-flex items-center gap-1"><i className={`size-2 rounded-sm ${k.tone}`} />{k.n} {k.label}</span>)}
      </span>
    </>
  );
}

function Step({ side, row, ...move }: Move & { side: 'previous' | 'next'; row: QueueRow | null }) {
  const words = side === 'previous' ? <>&larr; {FRAME_TEXT.previous}</> : <>{FRAME_TEXT.next} &rarr;</>;
  const cls = `flex min-h-[30px] items-center justify-center rounded-[7px] border bg-card px-1.5 text-xs font-semibold ${row ? `text-primary hover:bg-muted ${side === 'next' ? 'border-primary' : 'border-border'}` : 'border-border text-muted-foreground opacity-60'}`;
  return row
    ? <Target {...move} id={row.id} title={row.name} aria-label={`${FRAME_TEXT[side]}: ${row.name}`} className={cls}>{words}</Target>
    : <button type="button" disabled className={cls}>{words}</button>;
}

const kicker = 'mb-1.5 text-[max(10px,0.71875rem)] text-muted-foreground';

/** The left panel of a journey part (_journey_nav.html, its queue form): where they are, what is on screen, what is
 * next, what is done. It lists and moves; it never saves. */
export function JourneyQueuePanel({ title, queue, switcher, ...move }: Move & { title: string; queue: JourneyQueue | null; switcher?: ReactNode }) {
  if (!queue) return <div className="p-3"><p className="text-sm font-semibold">{title}</p>{switcher}<p className="mt-2 text-xs text-muted-foreground">{FRAME_TEXT.nothing}</p></div>;
  const row = (r: QueueRow) => <Row key={r.id} row={r} here={r.id === queue.on.id} person={queue.people} {...move} />;
  const fold = (label: string, rows: QueueRow[], icon: ReactNode, open?: boolean) => rows.length > 0 && (
    <details open={open} className="group border-t border-border">
      <summary className="flex min-h-[38px] cursor-pointer list-none items-center gap-2 px-1 text-[0.78125rem] [&::-webkit-details-marker]:hidden">
        {icon}<span className="flex-1">{label}</span><span className="text-xs text-muted-foreground">{rows.length}</span><ChevronDown aria-hidden className="size-3.5 group-open:rotate-180" />
      </summary>
      {rows.map(row)}
    </details>
  );
  const start = queue.summary?.start;
  return (
    <div className="flex min-h-full flex-col gap-3.5 p-3">
      <div className="flex flex-col gap-1 px-0.5">
        <h2 className="text-sm font-semibold">{title}</h2>
        <span className="text-[0.78rem] text-muted-foreground">{queue.progress}</span>
        <Bar queue={queue} />
      </div>
      {switcher}
      <div>
        <p className={kicker}>{queue.summary ? queue.on.name : FRAME_TEXT.onScreen}</p>
        <div className="flex flex-col gap-2.5 rounded-[10px] bg-accent p-2.5">
          {queue.summary ? (
            <>
              <span className="text-[0.8125rem] leading-[1.4]">{queue.summary.text}</span>
              {start && (
                <Target {...move} id={start.id} title={`${FRAME_TEXT.startWith} ${start.name}`} aria-label={`${FRAME_TEXT.startWith} ${start.name}`}
                  className="flex min-h-[30px] items-center justify-center self-start rounded-[7px] border border-primary bg-card px-3 text-xs font-semibold text-primary hover:bg-muted">
                  {FRAME_TEXT.start} &rarr;
                </Target>
              )}
            </>
          ) : (
            <>
              <span className="flex min-w-0 flex-col">
                <span title={queue.on.name} className="text-sm font-semibold leading-[1.3] text-primary [overflow-wrap:anywhere]">{queue.on.name}</span>
                <span className="text-[max(10px,0.71875rem)] text-muted-foreground">{queue.on.line}</span>
              </span>
              <div className="grid grid-cols-2 gap-1.5"><Step side="previous" row={queue.prev} {...move} /><Step side="next" row={queue.next} {...move} /></div>
            </>
          )}
        </div>
      </div>
      {queue.up.length > 0 ? (
        <div className="flex flex-col gap-0.5">
          <p className={kicker}>{FRAME_TEXT.upNext}</p>
          {queue.up.map(row)}
          {queue.more.length > 0 && (
            <details className="group">
              <summary className="ml-1.5 mt-0.5 cursor-pointer list-none text-xs font-semibold text-primary [&::-webkit-details-marker]:hidden">
                <span className="group-open:hidden">{moreRows(queue.more.length)}</span><span className="hidden group-open:inline">{FRAME_TEXT.less}</span>
              </summary>
              {queue.more.map(row)}
            </details>
          )}
        </div>
      ) : !queue.summary && queue.toDo > 1 && <p className="text-xs text-muted-foreground">{FRAME_TEXT.nothingElse}</p>}
      {((queue.waiting?.length ?? 0) > 0 || (queue.later?.length ?? 0) > 0 || queue.done.length > 0) && (
        <div className="mt-auto">
          {fold(FRAME_TEXT.waiting, queue.waiting ?? [], <Clock aria-hidden className="size-3.5 text-muted-foreground" />)}
          {fold(LIST_TEXT.later, queue.later ?? [], <Clock aria-hidden className="size-3.5 text-muted-foreground" />)}
          {fold(FRAME_TEXT.done, queue.done, <Check aria-hidden className="size-3.5 text-emerald-600" />, queue.openDone)}
        </div>
      )}
    </div>
  );
}
