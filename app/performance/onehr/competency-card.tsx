'use client';
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  answerOf, cardCounts, competencyPages, focusPage, pageBlank, pageFull, PAGE_TURN_MS, remarkTone,
  type CardAnswer, type CardPage, type CompetencyCardData, type PendingAnswers,
} from '@/packs/performance/onehr/competency-card-model';
import { CARD_TEXT, headLine, todoLine, turnLine, unsavedLine } from '@/packs/performance/onehr/competency-card-text';
import { REMARK_ROW } from '@/packs/performance/onehr/competency-journey-model';
import { CompetencyLevel } from './competency-level';
import { CompetencyRemark, REMARK_FIELD, useRemarkDraft, type RemarkSave } from './competency-remark';

export type AnswersSaved = { ok: true; data: CompetencyCardData; refused: string[] } | { ok: false; error: string };
/** What was still only on the page when the person left it. */
export type LeftBehind = { answers: PendingAnswers; remark: string | null };
export type CompetencyCardProps = {
  data: CompetencyCardData;
  saveAnswers: (answers: PendingAnswers) => Promise<AnswersSaved>;
  saveRemark: RemarkSave;
  /** Save went through: what is now saved, and whether answers were part of it. The agent's next line. */
  onSaved: (data: CompetencyCardData, answers: boolean) => void;
  /** A page to open, asked for outside the card (the left panel, the pop-up's Go to). A new `seq` asks again. */
  goTo?: { page: string; seq: number };
  /** Asked to submit from outside the card (the reminder): a new number saves it and opens the pop-up. */
  signOffAsk?: number;
  /** The page now on screen. */
  onPage?: (key: string) => void;
  /** Everything on the card is saved: open the confirm pop-up. Nothing is submitted here. */
  onSignOff: () => void;
  /** They are leaving with work not saved: send it as a draft, by a request that outlives the page. */
  onLeave: (left: LeftBehind) => void;
  /** The answers picked and not saved yet, so the left panel counts them as they are made. */
  onPicks?: (picks: PendingAnswers) => void;
  /** The page to open on, when it isn't the first one still open. */
  startOn?: string;
};

const startPage = (data: CompetencyCardData, on?: string) => {
  const pages = competencyPages(data.groups), named = pages.findIndex((p) => p.key === on);
  return named >= 0 ? named : Math.max(0, focusPage(pages, data.focusId));
};

/** leaveSaves (journey_chat.js 1912): leaving by any way out saves the ticks and the remark. Nothing is submitted. */
function useLeaveSave(editable: boolean, left: () => LeftBehind, onLeave: CompetencyCardProps['onLeave']) {
  const leave = useRef(() => {});
  useEffect(() => {
    leave.current = () => {
      const now = left();
      if (editable && (Object.keys(now.answers).length || now.remark !== null)) onLeave(now);
    };
  });
  useEffect(() => {
    const go = () => leave.current();
    window.addEventListener('pagehide', go);
    return () => { window.removeEventListener('pagehide', go); go(); };
  }, []);
}

/** The card's ticks, paging and saving (tcWidget and saveCompetencyAnswers, journey_chat.js 3295, 3468). */
function useCompetencyCard(props: CompetencyCardProps) {
  const [data, setData] = useState(props.data);
  const [at, setAt] = useState(() => startPage(props.data, props.startOn));
  const [pending, setPending] = useState<PendingAnswers>({});
  const [arrivedBlank, setArrivedBlank] = useState(() => pageBlank(competencyPages(props.data.groups)[startPage(props.data, props.startOn)] ?? { key: '', category: '', title: '', items: [] }, {}));
  const [turned, setTurned] = useState<number | null>(null);
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remark = useRemarkDraft(props.data.overallRemark, props.saveRemark);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pages = competencyPages(data.groups);
  useLeaveSave(data.editable, () => ({ answers: pending, remark: data.addedOnly ? null : remark.unsent() }), props.onLeave);

  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  useEffect(() => stop, []);
  const show = (next: number, list: CardPage[], ticks: PendingAnswers, from: number | null) => {
    stop(); setAt(next); setTurned(from);
    setArrivedBlank(list[next] ? pageBlank(list[next], ticks) : false);
  };
  const go = (next: number) => { if (pages[next]) show(next, pages, pending, null); };
  const tick = (id: string, answer: CardAnswer) => {
    if (busy || !data.editable) return;
    const next = { ...pending, [id]: answer };
    setPending(next); setTurned(null); stop();
    // A page that was blank when they arrived and is now full turns by itself, a beat later.
    if (arrivedBlank && at < pages.length - 1 && pageFull(pages[at], next)) {
      timer.current = setTimeout(() => show(at + 1, pages, next, at), PAGE_TURN_MS);
    }
  };
  const store = async (): Promise<CompetencyCardData | null> => {
    stop(); setAsked(true); setBusy(true); setError(null);
    try {
      if (!data.addedOnly && !(await remark.flush())) return null;
      const words = data.addedOnly ? data.overallRemark : remark.text.trim();
      if (!Object.keys(pending).length) return { ...data, overallRemark: words };
      const done = await props.saveAnswers(pending);
      if (!done.ok) { setError(done.error || CARD_TEXT.answersFailed); return null; }
      const kept = Object.fromEntries(Object.entries(pending).filter(([id]) => done.refused.includes(id)));
      const list = competencyPages(done.data.groups);
      const focus = focusPage(list, done.data.focusId);
      setData(done.data); setPending(kept);
      show(focus >= 0 ? focus : Math.min(at, Math.max(0, list.length - 1)), list, kept, null);
      if (done.refused.length) { setError(CARD_TEXT.answersRefused); return null; }
      return done.data;
    } catch { setError(CARD_TEXT.answersFailed); return null; } finally { setBusy(false); }
  };
  const asking = props.goTo?.seq;
  useEffect(() => {
    if (!props.goTo) return;
    const want = props.goTo.page === REMARK_ROW ? pages.length - 1 : pages.findIndex((p) => p.key === props.goTo?.page);
    const toRemark = props.goTo.page === REMARK_ROW;
    const turn = requestAnimationFrame(() => {
      if (want >= 0) go(want);
      if (toRemark) requestAnimationFrame(() => document.getElementById(REMARK_FIELD)?.focus());
    });
    return () => cancelAnimationFrame(turn);
    // Only a new ask moves the card; a save or a tick never does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asking]);
  const key = pages[at]?.key, { onPage } = props;
  useEffect(() => { if (key) onPage?.(key); }, [key, onPage]);
  const { onPicks } = props;
  useEffect(() => { onPicks?.(pending); }, [pending, onPicks]);
  const save = async () => {
    const nothing = !Object.keys(pending).length && (data.addedOnly || !remark.text.trim());
    if (nothing) { setAsked(true); return; }
    const answers = Object.keys(pending).length > 0, kept = await store();
    if (kept) props.onSaved(kept, answers);
  };
  const submit = async () => { if (await store()) props.onSignOff(); };
  const { signOffAsk } = props;
  useEffect(() => {
    if (!signOffAsk) return;
    const turn = requestAnimationFrame(() => { void submit(); });
    return () => cancelAnimationFrame(turn);
    // Only a new ask submits; a save or a tick never does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signOffAsk]);
  return { data, pages, at, pending, turned, asked, busy, error, remark, go, tick, save, submit };
}

function Bezel({ side, disabled, onClick }: { side: 'Previous' | 'Next'; disabled: boolean; onClick: () => void }) {
  const Icon = side === 'Previous' ? ChevronLeft : ChevronRight;
  return (
    <button type="button" aria-label={side} disabled={disabled} onClick={onClick}
      className={`flex w-[22px] flex-none items-center justify-center bg-muted text-muted-foreground enabled:hover:text-primary disabled:opacity-40 max-sm:order-last max-sm:flex-1 max-sm:border-x-0 max-sm:border-t ${side === 'Previous' ? 'border-r' : 'border-l'} border-border`}>
      <Icon className="size-4" aria-hidden />
    </button>
  );
}

function PageHead({ page, at, count }: { page: CardPage; at: number; count: number }) {
  return (
    <div className="border-b border-border px-1 pb-2">
      {page.category && <p className="text-[0.7rem] font-bold uppercase tracking-wider text-muted-foreground">{page.category}</p>}
      <h3 className="text-[0.9rem] font-bold">{page.title}<span className="ml-1.5 text-[0.74rem] font-normal text-muted-foreground">({at + 1} of {count})</span></h3>
    </div>
  );
}

function TurnNote({ from, to, onBack }: { from: string; to: string; onBack: () => void }) {
  return (
    <div role="status" className="flex items-center gap-2.5 rounded-lg bg-primary py-1.5 pl-3 pr-2 text-[0.82rem] text-primary-foreground">
      <Check className="size-4 flex-none" aria-hidden />
      <span className="min-w-0 flex-auto">{turnLine(from, to)}</span>
      <button type="button" onClick={onBack} className="flex-none rounded-md border border-current px-2.5 py-0.5 text-[0.78rem] font-semibold">{CARD_TEXT.goBack}</button>
    </div>
  );
}

function LockedFoot({ remark }: { remark: string | null }) {
  return (
    <>
      {remark && (
        <div className="rounded-lg bg-muted px-2.5 py-2">
          <p className="text-[0.7rem] font-semibold uppercase text-muted-foreground">{CARD_TEXT.remarkLabel}</p>
          <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{remark}</p>
        </div>
      )}
      <p className="text-right text-[0.86rem] font-semibold text-emerald-700 dark:text-emerald-300">{CARD_TEXT.locked}</p>
    </>
  );
}

export function CompetencyCard(props: CompetencyCardProps) {
  const card = useCompetencyCard(props);
  const { data, pages, at, pending } = card;
  const page = pages[at];
  if (!page) return <p className="rounded-xl border border-border bg-card p-4 text-sm">{CARD_TEXT.none}</p>;
  const counts = cardCounts(pages, at, pending);
  const unsaved = Object.keys(pending).length;
  const last = at === pages.length - 1;
  // Red marks only once Save was pressed or something is saved (tcTodoOn, 2916).
  const todo = data.editable && (card.asked || data.answered > 0);
  return (
    <section aria-label={headLine(counts.answered, data.total)} className="flex w-full items-stretch overflow-hidden rounded-xl border border-border bg-card max-sm:flex-wrap">
      {pages.length > 1 && <Bezel side="Previous" disabled={at === 0} onClick={() => card.go(at - 1)} />}
      <div className="flex min-w-0 flex-auto flex-col gap-2.5 px-3.5 py-2.5 max-sm:basis-full max-sm:px-2">
        <h2 className="border-b border-border pb-2 text-[0.9rem] font-semibold">{headLine(counts.answered, data.total)}</h2>
        {card.turned !== null && <TurnNote from={pages[card.turned].title} to={page.title} onBack={() => card.go(at - 1)} />}
        <PageHead page={page} at={at} count={pages.length} />
        {todo && counts.missing > 0 && <p role="status" className="text-[0.82rem] text-destructive">{todoLine(counts.missing, counts.missingHere)}</p>}
        <div className={`grid gap-2 rounded-xl bg-muted p-2 max-sm:p-1 ${page.items.length > 1 ? 'sm:grid-cols-2' : ''}`}>
          {page.items.map((item) => (
            <CompetencyLevel key={item.assignmentId} item={item} answer={answerOf(item, pending)} todo={todo}
              disabled={!data.editable || card.busy} onAnswer={(answer) => card.tick(item.assignmentId, answer)} />
          ))}
        </div>
        {data.editable && last && !data.addedOnly && <CompetencyRemark draft={card.remark} tone={remarkTone(data, pending)} />}
        {card.error && <p role="alert" className="text-[0.82rem] text-destructive">{card.error}</p>}
        {data.editable && last && (
          <div className="flex flex-wrap items-center justify-end gap-2.5">
            <button type="button" disabled={card.busy} onClick={() => void card.save()} className="rounded-lg border border-border bg-card px-4 py-2 text-sm enabled:hover:bg-muted">{CARD_TEXT.save}</button>
            <button type="button" disabled={card.busy} onClick={() => void card.submit()} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-55">{card.busy ? CARD_TEXT.saving : CARD_TEXT.submit}</button>
          </div>
        )}
        {data.editable && !last && unsaved > 0 && <p className="text-right text-[0.78rem] text-muted-foreground">{unsavedLine(unsaved)}</p>}
        {!data.editable && data.status === 'submitted' && <LockedFoot remark={last ? data.overallRemark : null} />}
      </div>
      {pages.length > 1 && <Bezel side="Next" disabled={last} onClick={() => card.go(at + 1)} />}
    </section>
  );
}
