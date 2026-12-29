'use client';

/**
 * Board 59c30760: the Work email field with its Generate Email button and the one line under it. The new employee form (the
 * page and the prompt), a draft and an existing employee all use this. Where the generator is off, or no template covers any
 * company the form offers, the form does not use it at all and is what it was.
 *
 * THREE RULES IT KEEPS
 *  - An address HR typed is never replaced, except by pressing the button.
 *  - An answer that comes late is dropped: every question, every key HR types and every refused save starts a new turn.
 *  - Nothing moves. The button and the line have their space from the start, and the line's height never depends on its text.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Button, inputCls } from '@/components/ui';
import type { WorkEmailSuggestion } from '@/core/work-email-generator';
import type { WorkEmailRefusal } from '@/lib/work-email-rule';

type Problem = Extract<WorkEmailSuggestion, { ok: false }>['reason'] | 'failed';
type Note =
  | { kind: 'filled'; template: string; taken: string | null }
  | { kind: 'problem'; problem: Problem }
  | { kind: 'replaced'; email: string; button: string }
  | { kind: 'taken' };

/** How long HR may keep typing the name before the address is asked for. */
const FOLLOW_AFTER_MS = 400;

export type WorkEmail = {
  /** The address on the form is the one this field filled in. The server decides whether that is so. */
  generated: boolean;
  /** An answer for the company and the name on the form is still to come: a save would send the address of the old ones. */
  settling: boolean;
  asking: boolean;
  note: Note | null;
  generate: () => void;
  /** HR changed the address by hand. */
  typed: () => void;
  /** The server refused the save because somebody has the address. `button`: the words on the button to press again. */
  refused: (refusal: WorkEmailRefusal, button: string) => void;
};

/**
 * @param about  what the address is for, read when the question is asked and again when the answer comes: an answer for a name
 *               or a company that has changed since is dropped
 * @param ask    the question for what is on the form now
 * @param fill   puts an address into the form; the empty text takes out one that no longer fits
 * @param follow the new employee form only: a text that changes with the company and the name, or null while there is nothing to
 *               ask for. Left out, the address changes only when HR presses the button.
 */
export function useWorkEmail({ about, ask, fill, follow, typedAtFirst = false }: {
  about: () => string;
  ask: () => Promise<WorkEmailSuggestion>;
  fill: (email: string) => void;
  follow?: string | null;
  typedAtFirst?: boolean;
}): WorkEmail {
  const [byHand, setByHand] = useState(typedAtFirst);
  const [filled, setFilled] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [asking, setAsking] = useState(false);
  const [answeredFor, setAnsweredFor] = useState<string | null>(null);
  const turn = useRef(0);
  const now = useRef({ about, ask, fill, follow });
  useEffect(() => { now.current = { about, ask, fill, follow }; });

  const put = (email: string | null) => { now.current.fill(email ?? ''); setFilled(email); };

  const question = async (pressed: boolean): Promise<void> => {
    const mine = ++turn.current;
    const [askedAbout, askedFor] = [now.current.about(), now.current.follow ?? null];
    let answer: WorkEmailSuggestion | null;
    try { answer = await now.current.ask(); } catch { answer = null; }
    if (mine !== turn.current) return;
    // The name or the company changed while the question was out. HR pressed for what is there now, so it is asked again.
    if (now.current.about() !== askedAbout) return pressed && now.current.follow !== null ? question(true) : setAsking(false);
    setAsking(false);
    setAnsweredFor(askedFor);
    if (answer?.ok) {
      put(answer.email);
      setByHand(false);
      setNote({ kind: 'filled', template: answer.template, taken: answer.taken });
      return;
    }
    // While it follows the form, an address of the old name or company would be wrong. After a press, what is there stays.
    if (!pressed) put(null);
    setNote({ kind: 'problem', problem: answer ? answer.reason : 'failed' });
  };

  const due = !byHand && typeof follow === 'string' && follow !== answeredFor;
  useEffect(() => {
    if (!due) return;
    const timer = setTimeout(() => void question(false), FOLLOW_AFTER_MS);
    return () => { clearTimeout(timer); turn.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asks again for a new company or name only; `question` reads the rest when it runs
  }, [due, follow]);

  // The company has no template, or the name is empty: an address filled in for the old ones goes, one HR typed stays.
  useEffect(() => {
    if (follow !== null || byHand) return;
    turn.current += 1;
    setAsking(false);
    setNote(null);
    setAnsweredFor(null);
    if (filled !== null) put(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the form stops having something to follow
  }, [follow]);

  return {
    generated: filled !== null, settling: due, asking, note,
    generate: () => { setAsking(true); void question(true); },
    typed: () => { turn.current += 1; setAsking(false); setByHand(true); setFilled(null); setNote(null); },
    refused: ({ email, suggestion }, button) => {
      turn.current += 1;
      setAsking(false);
      setAnsweredFor(now.current.follow ?? null);
      if (suggestion) { put(suggestion); setByHand(false); setNote({ kind: 'replaced', email, button }); }
      else { setByHand(true); setFilled(null); setNote({ kind: 'taken' }); }
    },
  };
}

/** What the row gives the input inside it: the text that describes it, the example in the empty box, and the red border when the
 *  address was refused. */
export type WorkEmailInputProps = { 'aria-describedby': string; 'aria-invalid'?: true; placeholder: string; className: string };

/**
 * The layout. `children` is the field as the form draws it; the button stands beside its input and the line below both.
 * `use` 'ready': a template covers the company. 'waiting': no company or no name yet. 'none': no template covers the company
 * that is chosen, so the button and the line are not there, and only their space is.
 */
export function WorkEmailRow({ workEmail, use = 'ready', hint, className = '', children }: {
  workEmail: WorkEmail;
  use?: 'ready' | 'waiting' | 'none';
  /** What the line says before anything happened: how a new employee's address comes, or what the button does to an existing one. */
  hint: 'start' | 'press';
  className?: string;
  children: (input: WorkEmailInputProps) => ReactNode;
}) {
  const t = useTranslations('people.workEmail');
  const lineId = useId();
  const { note } = workEmail;
  const problems: Record<Problem, string> = {
    none: t('noTemplate'), permission: t('notAllowed'), no_free: t('noFree'), name_missing: t('nameMissing'),
    no_letters: t('noLetters'), needs_two_names: t('needsTwoNames'), failed: t('failed'),
  };
  const line = use === 'none' && !note ? { text: '', tone: 'plain' }
    : !note ? { text: hint === 'start' ? t('start') : t('onlyWhenPressed'), tone: 'plain' }
    : note.kind === 'filled' ? { text: note.taken ? t('fromTemplateTaken', { template: note.template, taken: note.taken }) : t('fromTemplate', { template: note.template }), tone: 'plain' }
    : note.kind === 'replaced' ? { text: t('replaced', { email: note.email, button: note.button }), tone: 'warn' }
    : note.kind === 'taken' ? { text: t('taken'), tone: 'error' }
    : { text: problems[note.problem], tone: 'warn' };
  const tone = { plain: 'text-muted-foreground', warn: 'text-amber-700 dark:text-amber-400', error: 'text-red-600 dark:text-red-400' }[line.tone as 'plain' | 'warn' | 'error'];
  return (
    <div className={className} data-work-email={use}>
      {/* On a phone the button is under the box, so that HR can read the whole address. */}
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 grow basis-full sm:basis-36">
          {children({
            'aria-describedby': lineId, placeholder: t('placeholder'),
            ...(note?.kind === 'taken' ? { 'aria-invalid': true, className: `${inputCls} border-red-500 dark:border-red-400` } : { className: inputCls }),
          })}
        </div>
        {/* The spinner has its room before the word from the start, so the box beside the button keeps its width while it asks. */}
        <Button type="button" variant="outline" aria-busy={workEmail.asking} disabled={use !== 'ready' || workEmail.asking} onClick={workEmail.generate}
          className={`relative shrink-0 whitespace-nowrap px-8 monolith:px-8 [&>.action-spinner]:absolute [&>.action-spinner]:left-2.5 [&>.action-spinner]:me-0! ${use === 'none' ? 'invisible' : ''}`}>
          {t('generate')}
        </Button>
      </div>
      {/* Four lines on a phone and two elsewhere, always. A longer text (a long template name, a long address) scrolls in place. */}
      <p id={lineId} aria-live="polite" data-work-email-line className={`mt-1 h-20 overflow-y-auto text-xs leading-5 [overflow-wrap:anywhere] sm:h-10 ${tone}`}>{line.text}</p>
    </div>
  );
}
