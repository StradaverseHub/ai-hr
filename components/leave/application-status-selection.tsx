'use client';

/**
 * Board 46df174c — Leave > HR > Application History: the ticked requests of the page that is shown, the bar with Approve
 * Selected and Reject Selected, the window that asks once more, and what became of each request.
 *
 * Ticking is state of this page only and asks the server nothing. The ticks belong to one address (its box, filters and page):
 * another address starts without any. A ticked request that is no longer on the page, or that waits for another step than the one
 * HR saw, is not ticked any more. Which rows can be ticked is what the server offered; it checks every request again.
 *
 * The selection goes out in parts, one after another, so that no request to the server is long and HR sees how far it is. What was
 * decided stays decided: when a part gets no answer, the later ones are not sent, and the results say which is which.
 *
 * After a decision the page is read once more, below the frame of the app, and the badges of the menu once.
 */
import * as Dialog from '@radix-ui/react-dialog';
import { unstable_rethrow, useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { decideLeaveApplicationsAction } from '@/app/leave/application-status/actions';
import { useDatabaseErrorText } from '@/components/database-error-text';
import { useShellApprovalFacts } from '@/components/shell-approval-facts';
import { Badge, Button, Card, btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { SameSpace } from '@/components/ui/same-space';
import { SteadySubmit } from '@/components/ui/steady-submit';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import type { ApplicationDecisionLine, ApplicationSelectionAnswer } from '@/lib/leave-application-status';
import { cn } from '@/lib/utils';

/** A request the page offers a tick box for, in the words the window and the results print. */
export type TickableApplication = {
  id: string;
  /** The step a decision would close, as the page showed it; null without steps. */
  stepIndex: number | null;
  name: string;
  type: string;
  dates: string;
  /** The approver whose turn it is when HR decides in their place. */
  insteadOf: { kind: string; label: string } | null;
};
type Decision = 'approved' | 'rejected';
/** What the results say of one request: the answer of the server, that its answer never came, or that it was not sent. */
type ResultLine = (ApplicationDecisionLine | { id: string; status: 'unconfirmed' | 'unsent' }) & { of: TickableApplication };
/** A line for each request, or why nothing was decided at all. */
type Outcome = { lines: ResultLine[] } | { problem: string };

type Selection = {
  rows: readonly TickableApplication[];
  chosen: readonly TickableApplication[];
  tick: (rows: readonly TickableApplication[], on: boolean) => void;
  ask: (decision: Decision, trigger: HTMLButtonElement) => void;
  outcome: Outcome | null;
  forget: () => void;
  heading: RefObject<HTMLHeadingElement | null>;
  /** Reads the page again after decisions on it. `gone`: how many of its rows are decided for good; `closing`: the open panel closes with it. */
  follow: (after: { gone: number; closing?: boolean }) => void;
};
const SelectionContext = createContext<Selection | null>(null);
function useSelection(): Selection {
  const selection = useContext(SelectionContext);
  if (!selection) throw new Error('A tick box of Application History must render inside <ApplicationSelection>');
  return selection;
}
export const useFollowDecision = () => useSelection().follow;

const NONE: ReadonlyMap<string, number | null> = new Map();

/** The whole screen: its boxes, results, list and panel stand inside it. */
export function ApplicationSelection({ view, firstPage, shown, rows, children }: {
  /** The address of what is listed, without the open panel. */
  view: string;
  /** The same list from its first row. */
  firstPage: string;
  /** How many rows the page lists. */
  shown: number;
  /** Those that can be ticked. */
  rows: readonly TickableApplication[];
  children: ReactNode;
}) {
  const router = useRouter(), shell = useShellApprovalFacts();
  const [ticks, setTicks] = useState(NONE);
  const [seen, setSeen] = useState(view);
  if (view !== seen) {
    setSeen(view);
    setTicks(NONE);
  }
  const [asked, setAsked] = useState<{ decision: Decision; of: readonly TickableApplication[] } | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const heading = useRef<HTMLHeadingElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const chosen = useMemo(() => rows.filter((row) => ticks.has(row.id) && ticks.get(row.id) === row.stepIndex), [rows, ticks]);

  const follow: Selection['follow'] = ({ gone, closing = false }) => {
    // A page whose every row is decided has nothing more to show: the list starts again from its first row.
    if (gone >= shown && firstPage !== view) router.replace(firstPage, { scroll: false });
    else if (closing) router.push(view, { scroll: false });
    else redrawPageKeepingFrame(router);
    void shell?.refresh();
  };
  const selection: Selection = {
    rows, chosen, outcome, heading, follow,
    tick: (which, on) => setTicks((now) => {
      const next = new Map(now);
      for (const { id, stepIndex } of which) { if (on) next.set(id, stepIndex); else next.delete(id); }
      return next;
    }),
    ask: (decision, button) => { trigger.current = button; setAsked({ decision, of: chosen }); },
    forget: () => setOutcome(null),
  };
  return (
    <SelectionContext.Provider value={selection}>
      <div className="w-full space-y-4">{children}</div>
      <DecisionWindow
        asked={asked}
        onClose={() => setAsked(null)}
        onDone={(next) => {
          setOutcome(next);
          setAsked(null);
          setTicks(NONE);
          follow({ gone: 'lines' in next ? next.lines.filter((line) => line.status === 'approved' || line.status === 'rejected').length : 0 });
        }}
        onLeft={() => void shell?.refresh()}
        // To the results when there are any, otherwise back to the button that opened the window.
        onClosed={(done) => {
          const target = done ? heading.current : trigger.current;
          target?.focus({ preventScroll: true });
          if (done) target?.scrollIntoView({ block: 'nearest' });
        }}
      />
    </SelectionContext.Provider>
  );
}

/** A larger place to press than the box itself, which moves nothing around it. */
const boxCls = 'size-4 shrink-0 accent-[var(--color-primary)] disabled:opacity-40';
const reachCls = '-m-2.5 inline-flex p-2.5 pointer-coarse:-m-3.5 pointer-coarse:p-3.5';

/** The tick box of one request. One that cannot be ticked is grey, and names the words that say why. */
export function TickApplication({ id, label, why }: { id: string; label: string; why?: string }) {
  const { rows, chosen, tick } = useSelection();
  const row = rows.find((r) => r.id === id);
  return (
    <label className={cn(reachCls, row && 'cursor-pointer')}>
      <input type="checkbox" aria-label={label} aria-describedby={why} disabled={!row} checked={chosen.some((r) => r.id === id)}
        onChange={(event) => { if (row) tick([row], event.target.checked); }} className={boxCls} />
    </label>
  );
}

/** The box that ticks every request of the page that can be ticked. `words`: with its label beside it, for the cards of a phone. */
export function TickPage({ words = false }: { words?: boolean }) {
  const t = useTranslations('leaveApplicationStatus.decide');
  const { rows, chosen, tick } = useSelection();
  const box = useRef<HTMLInputElement>(null);
  const all = rows.length > 0 && chosen.length === rows.length, some = chosen.length > 0 && !all;
  useEffect(() => { if (box.current) box.current.indeterminate = some; }, [some]);
  return (
    <label className={words ? 'flex min-h-8 items-center gap-2.5 text-sm pointer-coarse:min-h-11' : cn(reachCls, 'align-middle')}>
      <input ref={box} type="checkbox" aria-label={words ? undefined : t('selectPage')} disabled={rows.length === 0} checked={all}
        onChange={() => tick(rows, !all)} className={boxCls} />
      {words && t('selectPage')}
    </label>
  );
}

/** Between the head of the list and the table. Always there under Pending and always as high: ticking changes a number and the
 *  colour of two buttons, never a place. */
export function SelectionBar() {
  const t = useTranslations('leaveApplicationStatus.decide');
  const { rows, chosen, ask } = useSelection();
  return (
    <div className="@container border-b border-border" data-testid="application-selection-bar">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
        <div className="w-full @3xl:hidden"><TickPage words /></div>
        <span role="status" className="text-sm font-semibold tabular-nums" data-testid="application-selection-count">
          <SameSpace show="now" options={[{ key: 'now', text: t('selected', { count: chosen.length }) }, { key: 'most', text: t('selected', { count: Math.max(rows.length, 100) }) }]} />
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {/* In the main colour also in Atelier, which draws the main button of a card with a table in ink. */}
          <button type="button" disabled={chosen.length === 0} onClick={(event) => ask('approved', event.currentTarget)}
            className={cn(btnPrimary, 'bg-(--primary) atelier:rounded-lg disabled:pointer-events-none disabled:opacity-50')}>{t('approveSelected')}</button>
          <button type="button" disabled={chosen.length === 0} onClick={(event) => ask('rejected', event.currentTarget)}
            className={cn(btnGhost, 'disabled:pointer-events-none disabled:opacity-50')}>{t('rejectSelected')}</button>
        </div>
      </div>
    </div>
  );
}

/** More names than the window shows without scrolling: the list can then be reached and scrolled with the keyboard. */
const SCROLLS = 4;
/** How many requests go to the server together: a part takes a second or two, and the window counts them. */
const PART = 20;

function DecisionWindow({ asked, onClose, onDone, onLeft, onClosed }: {
  asked: { decision: Decision; of: readonly TickableApplication[] } | null;
  onClose: () => void;
  onDone: (outcome: Outcome) => void;
  /** The page was left while requests were being decided. */
  onLeft: () => void;
  onClosed: (done: boolean) => void;
}) {
  const t = useTranslations('leaveApplicationStatus.decide'), errorText = useDatabaseErrorText();
  const [sending, setSending] = useState(false), [answered, setAnswered] = useState(0), [ended, setEnded] = useState<{ error: unknown } | null>(null);
  const inFlight = useRef(false), done = useRef(false), here = useRef(true);
  const { decision, of } = asked ?? { decision: 'approved' as const, of: [] };
  // Another page of the application was opened, with Back for example: nothing more is sent.
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  // Thrown while drawing, where the application catches it: a session that ended goes to the sign-in page.
  if (ended) throw ended.error;

  /** One part after another, in the order of the list, until one of them ends it or the page is left. */
  const decide = async (reason: string): Promise<Outcome> => {
    const lines: ResultLine[] = [];
    /** What is not sent any more, from this request on. */
    const stop = (from: number): Outcome => ({ lines: [...lines, ...of.slice(from).map((row) => ({ id: row.id, status: 'unsent' as const, of: row }))] });
    for (let from = 0; from < of.length; from += PART) {
      const part = of.slice(from, from + PART), next = from + part.length;
      let answer: ApplicationSelectionAnswer;
      try {
        answer = await decideLeaveApplicationsAction({ items: part.map(({ id, stepIndex }) => ({ id, stepIndex })), decision, reason });
      } catch (error) {
        // A session that ended ends this too. Anything else leaves open what the server did with this part.
        unstable_rethrow(error);
        lines.push(...part.map((row) => ({ id: row.id, status: 'unconfirmed' as const, of: row })));
        return stop(next);
      }
      if ('refused' in answer) {
        const problem = errorText(answer.refused);
        if (lines.length === 0) return { problem };
        lines.push(...part.map((row) => ({ id: row.id, status: 'failed' as const, reason: problem, of: row })));
        return stop(next);
      }
      const byId = new Map(answer.lines.map((line) => [line.id, line]));
      lines.push(...part.map((row): ResultLine => {
        const line = byId.get(row.id) ?? { id: row.id, status: 'unconfirmed' as const };
        return { ...line, ...(line.status === 'failed' ? { reason: errorText(line.reason) } : {}), of: row };
      }));
      // The login or its roles changed: the server would refuse every later request too.
      if (answer.lines.some((line) => line.status === 'failed' && line.reason === t('errors.accessChanged'))) return stop(next);
      if (!here.current) return stop(next);
      setAnswered(next);
    }
    return { lines };
  };
  /** Not a React transition: one that lasts as long as a selection would hold back every other one, the Back button's too. */
  const send = async (reason: string) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setAnswered(0);
    setSending(true);
    let outcome: Outcome;
    try {
      outcome = await decide(reason);
    } catch (error) {
      setEnded({ error });
      return;
    }
    inFlight.current = false;
    if (!here.current) return onLeft();
    done.current = true;
    setSending(false);
    onDone(outcome);
  };
  return (
    <Dialog.Root open={asked !== null} onOpenChange={(open) => { if (!open && !inFlight.current) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content
          onOpenAutoFocus={() => { done.current = false; }}
          onCloseAutoFocus={(event) => { event.preventDefault(); onClosed(done.current); }}
          onEscapeKeyDown={(event) => { if (sending) event.preventDefault(); }}
          onInteractOutside={(event) => { if (sending) event.preventDefault(); }}
          data-testid="application-selection-window"
          className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-lg"
        >
          <Dialog.Title className="text-base font-semibold">{t(decision === 'approved' ? 'approveTitle' : 'rejectTitle', { count: of.length })}</Dialog.Title>
          <WindowForm decision={decision} of={of} sending={sending} answered={answered} onSend={(reason) => void send(reason)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function WindowForm({ decision, of, sending, answered, onSend }: {
  decision: Decision;
  of: readonly TickableApplication[];
  sending: boolean;
  /** How many of them the server has answered. */
  answered: number;
  onSend: (reason: string) => void;
}) {
  const t = useTranslations('leaveApplicationStatus.decide'), tError = useTranslations('leaveOnBehalf.errors'), locale = useLocale(), id = useId();
  const [reason, setReason] = useState(''), [missing, setMissing] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const others = of.flatMap((row) => row.insteadOf ?? []);
  return (
    <form
      noValidate
      aria-busy={sending || undefined}
      onSubmit={(event) => {
        event.preventDefault();
        if (decision === 'rejected' && !reason.trim()) {
          setMissing(true);
          field.current?.focus();
          return;
        }
        onSend(reason.trim());
      }}
    >
      <ul tabIndex={of.length > SCROLLS ? 0 : undefined} aria-label={t('selected', { count: of.length })} data-testid="application-selection-names"
        className="mt-3 max-h-56 divide-y divide-border overflow-y-auto text-sm">
        {of.map((row) => (
          <li key={row.id} className="py-2 [overflow-wrap:anywhere]"><span className="font-semibold">{row.name}</span> · {row.type}, {row.dates}</li>
        ))}
      </ul>
      {others.length > 0 && (
        <p className="mt-3 text-sm text-amber-700 dark:text-amber-400" data-testid="application-selection-instead">
          {others.every(({ kind }) => kind === 'direct_manager') ? t('insteadOfSuperior', { count: others.length })
            : t('insteadOf', { count: others.length, kinds: new Intl.ListFormat(locale, { type: 'conjunction' }).format(new Set(others.map(({ label }) => label))) })}
        </p>
      )}
      {decision === 'approved' ? <Dialog.Description className="mt-3 text-sm text-muted-foreground">{t('eachChecked')}</Dialog.Description> : (
        <div className="mt-3">
          <label htmlFor={id} className="block text-sm font-medium">{t('reason')} <span aria-hidden className="text-destructive">*</span></label>
          <textarea ref={field} id={id} rows={3} maxLength={1000} required value={reason} readOnly={sending} onChange={(event) => setReason(event.target.value)}
            aria-invalid={(missing && !reason.trim()) || undefined} aria-describedby={`${id}-hint`} className={cn(inputCls, 'mt-1 h-auto w-full resize-none')} />
          <Dialog.Description id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground">
            <SameSpace show={missing && !reason.trim() ? 'missing' : 'hint'} options={[{ key: 'hint', text: t('reasonHint') }, { key: 'missing', text: <span className="text-destructive">{tError('rejectReason')}</span> }]} />
          </Dialog.Description>
        </div>
      )}
      {/* One part is over in a moment. More than one are counted, in a place that is there from the start. */}
      {of.length > PART && (
        <p role="status" className="mt-4 text-sm font-semibold tabular-nums" data-testid="application-selection-progress">
          <SameSpace show={sending ? 'now' : 'idle'} options={[
            { key: 'idle', text: '' },
            { key: 'now', text: t('deciding', { done: answered, total: of.length }) },
            { key: 'most', text: t('deciding', { done: of.length, total: of.length }) },
          ]} />
        </p>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Dialog.Close asChild><Button type="button" variant="outline" disabled={sending}>{t('cancel')}</Button></Dialog.Close>
        {/* As long as it works, the browser asks before the page is closed or loaded again. Said here, because the guard of the
            application takes a form without a method for one that only reads (components/ui/action-button.tsx). */}
        <SteadySubmit guardNavigation aria-busy={sending || undefined} className={cn(btnPrimary, 'relative')}>{t(decision === 'approved' ? 'approve' : 'reject')}</SteadySubmit>
      </div>
    </form>
  );
}

/** What became of each request, above the list until HR closes it or decides again. */
export function DecisionResults() {
  const t = useTranslations('leaveApplicationStatus.decide'), tStatus = useTranslations('leave.status');
  const { outcome, heading, forget } = useSelection(), title = useId();
  if (!outcome) return null;
  const lines = 'lines' in outcome ? outcome.lines : [];
  /** The dates are printed only where the name and the leave type do not tell two requests apart. */
  const twice = new Set(lines.map(({ of }) => `${of.name} ${of.type}`).filter((key, i, every) => every.indexOf(key) !== i));
  const [unconfirmed, unsent] = (['unconfirmed', 'unsent'] as const).map((which) => lines.filter(({ status }) => status === which).length) as [number, number];
  const word = (line: ResultLine) => line.status === 'approved' ? <Badge variant="success" className="normal-case">{tStatus('approved')}</Badge>
    : line.status === 'rejected' ? <Badge variant="danger" className="normal-case">{tStatus('rejected')}</Badge>
    : line.status === 'pending' ? <Badge variant="info" className="normal-case">{t('next', { kind: line.next })}</Badge>
    : line.status === 'unconfirmed' ? <Badge variant="warning" className="normal-case">{t('notConfirmed')}</Badge>
    : line.status === 'unsent' ? <Badge variant="default" className="normal-case">{t('notSent')}</Badge>
    : <Badge variant="danger" className="normal-case">{t('notDecided')}</Badge>;
  return (
    <Card className="p-4" data-testid="application-decision-results">
      <section aria-labelledby={title}>
        <h2 id={title} ref={heading} tabIndex={-1} className="text-base font-semibold focus-visible:outline-2 focus-visible:outline-ring">{t('results')}</h2>
        {('problem' in outcome || unconfirmed + unsent > 0) && (
          <div role="alert" className="mt-2 space-y-1 text-sm text-destructive">
            {'problem' in outcome && <p>{outcome.problem}</p>}
            {unconfirmed > 0 && <p>{t('lost', { count: unconfirmed })}</p>}
            {unsent > 0 && <p>{t('unsent', { count: unsent })}</p>}
          </div>
        )}
        {lines.length > 0 && (
          <ul tabIndex={lines.length > SCROLLS ? 0 : undefined} aria-labelledby={title} className="mt-2 max-h-80 divide-y divide-border overflow-y-auto text-sm">
            {lines.map((line) => (
              <li key={line.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2" data-result={line.status}>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="font-semibold">{line.of.name}</span> · {line.of.type}{twice.has(`${line.of.name} ${line.of.type}`) && `, ${line.of.dates}`}
                  {line.status === 'failed' && <span className="block text-destructive">{line.reason}</span>}
                </span>
                {word(line)}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 flex justify-end"><button type="button" onClick={forget} className={btnGhost}>{t('close')}</button></div>
      </section>
    </Card>
  );
}
