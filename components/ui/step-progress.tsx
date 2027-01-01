'use client';

import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Check } from 'lucide-react';
import Link from '@/components/intent-link';
import { cn } from '@/lib/utils';

/**
 * One step of the bar. `summary` is what was chosen in it ("Annual Leave"), shown once the step is finished.
 *
 * ef42c78b — a step that is a PAGE OF ITS OWN carries its address in `href` (it is a link then, open whatever its state).
 * 10581fd1 — steps with a `description` are drawn as boxes (`DescribedSteps` below). A step with neither is drawn exactly as
 * before.
 *
 * On a step with a description only: `mark` is a dot after its name, for a change that is not saved yet or a Save that was refused
 * there. `onOpen` opens the step without loading its address: a click on the link calls it, and a click that asks for a new tab or
 * window still gets the address.
 */
export type StepMark = 'unsaved' | 'failed';
export type ProgressStep = {
  key: string;
  label: string;
  summary?: string | null;
  href?: string;
  description?: string;
  mark?: StepMark;
  onOpen?: () => void;
};

/**
 * THE STEP BAR OF A FULL-PAGE FLOW (boards 864b2f2d and ae9af453): finished, current and coming steps across the page.
 * `SubStepBar` (components/leave-sub-step-bar.tsx) is the small bar for a flow nested inside a panel, and stays that.
 *
 * THE PARENT DECIDES WHAT IS FINISHED. The bar never infers it from the order of the steps: a step can lose its tick when
 * an earlier choice changes. A finished step can always be opened again; `allowUpcoming` lets a coming one be opened too.
 *
 * IT HOLDS STILL. Equal columns, and two lines of text in every state, so nothing on the page moves when a step is finished:
 * a long label or summary is cut short, with the full words in its title. On a phone the columns carry only the number or the
 * tick, and one line below names the step HR is on.
 *
 * Steps with a description are drawn by `DescribedSteps`, which shares nothing with the drawing below, so neither can change
 * the other.
 */
export function StepProgress({
  steps,
  current,
  finished,
  onSelect,
  allowUpcoming = false,
  ariaLabel,
  className,
}: {
  steps: readonly ProgressStep[];
  /** Key of the step on screen. A key that is not among the steps: a page after them all, and no step is current. */
  current: string;
  /** Keys of the steps that carry a tick. */
  finished: readonly string[];
  /** Opens a step that has no address of its own. */
  onSelect?: (key: string) => void;
  /** Whether a step that is not finished yet can be clicked. */
  allowUpcoming?: boolean;
  ariaLabel: string;
  className?: string;
}) {
  const t = useTranslations('components.stepProgress');
  const at = steps.findIndex((s) => s.key === current);
  if (steps.some((s) => s.description)) {
    return <DescribedSteps steps={steps} current={current} finished={finished} ariaLabel={ariaLabel} className={className} />;
  }
  return (
    <nav aria-label={ariaLabel} className={className} data-testid="step-progress">
      <ol className="grid gap-2 sm:gap-4" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
        {steps.map((step, i) => {
          const isCurrent = i === at;
          const done = !isCurrent && finished.includes(step.key);
          const state = isCurrent ? 'current' : done ? 'finished' : 'upcoming';
          const page = step.href != null;
          const word = isCurrent ? t('stateCurrent') : done ? t('stateCompleted') : at < 0 || i < at ? t('stateNotCompleted') : t('stateUpcoming');
          const note = page
            ? word
            : isCurrent ? t('current') : done ? step.summary || t('finished') : i === at + 1 ? t('next') : null;
          const look = cn(
            'relative block w-full border-t-4 pt-2 text-left text-sm transition-colors disabled:cursor-default',
            state === 'finished' && 'border-emerald-700 text-emerald-700 dark:border-emerald-400 dark:text-emerald-400',
            state === 'current' && 'border-foreground text-foreground',
            state === 'upcoming' && 'border-border text-muted-foreground',
            !isCurrent && (page ? 'hover:text-foreground' : 'enabled:hover:text-foreground'),
          );
          const body: ReactNode = (
            <>
              <span className="sr-only">
                {step.label}: {page
                  ? word
                  : isCurrent ? t('current') : done ? [t('finished'), step.summary].filter(Boolean).join(', ') : t('upcoming')}
              </span>
              <span aria-hidden className="flex min-w-0 gap-1.5 h-6 items-center">
                <span className={cn('flex w-4 shrink-0 justify-center tabular-nums', isCurrent && 'font-semibold')}>
                  {done ? <Check className="size-4" /> : i + 1}
                </span>
                <span title={step.label} className={cn('hidden truncate sm:block', isCurrent && 'font-semibold')}>
                  {step.label}
                </span>
              </span>
              <span aria-hidden title={note ?? undefined} className={cn('hidden h-5 truncate text-xs sm:block', page && isCurrent && 'font-semibold')}>
                {note}
              </span>
            </>
          );
          return (
            <li key={step.key} data-step={step.key} data-state={state}>
              {page ? (
                // The step on screen is not a link to itself.
                isCurrent ? (
                  <span aria-current="step" className={look}>{body}</span>
                ) : (
                  <Link href={step.href!} className={look}>{body}</Link>
                )
              ) : (
                <button
                  type="button"
                  onClick={() => onSelect?.(step.key)}
                  disabled={state === 'upcoming' && !allowUpcoming}
                  aria-current={isCurrent ? 'step' : undefined}
                  className={look}
                >
                  {body}
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {at >= 0 ? (
        <p aria-hidden className="mt-1 truncate text-sm font-semibold sm:hidden">
          {t('position', { step: at + 1, total: steps.length, label: steps[at].label })}
        </p>
      ) : null}
    </nav>
  );
}

/** The look of a step with a description, by its state: the box, and the circle with the number or the tick. */
const DESCRIBED_LOOK = {
  current: {
    box: 'border-blue-700 bg-blue-50 text-blue-950 ring-1 ring-inset ring-blue-700 dark:border-blue-400 dark:bg-blue-500/15 dark:text-blue-50 dark:ring-blue-400',
    circle: 'bg-blue-700 text-white dark:bg-blue-300 dark:text-blue-950',
    note: 'text-blue-900 dark:text-blue-100',
  },
  finished: {
    box: 'border-emerald-700/30 bg-emerald-50 text-foreground hover:border-emerald-700 hover:bg-emerald-100 dark:border-emerald-400/35 dark:bg-emerald-500/10 dark:hover:border-emerald-400 dark:hover:bg-emerald-500/20',
    circle: 'bg-emerald-700 text-white dark:bg-emerald-400 dark:text-emerald-950',
    note: 'text-foreground/75',
  },
  upcoming: {
    box: 'border-border bg-card text-foreground hover:border-muted-foreground hover:bg-accent',
    circle: 'bg-muted text-foreground ring-1 ring-inset ring-border',
    note: 'text-muted-foreground',
  },
} as const;

/**
 * 10581fd1 — THE STEPS OF A LEAVE TYPE (steps that carry a description): one row of boxes. The open step is blue, a completed
 * one green with a tick, the rest grey with their number. The state is also a word, in what a screen reader says and in the
 * box's title, so it never depends on colour. Every other step is a link, whatever its state.
 *
 * BY THE ROOM THE BAR HAS (not the window's: the left menu may be wide or narrow): each description under its name; with less
 * room the names alone, and the open step's description on a line below; then the number over the name; and on a phone the
 * number or tick alone, with the open step's name below. All the steps stay in the row.
 *
 * IT HOLDS STILL. Every name is equally bold, a border never changes its thickness (the open step's second pixel is drawn
 * inside), and the line below keeps the room of the longest description, so the bar is as tall on one step as on another. The room of
 * the dot is kept beside every name.
 */
const MARK_LOOK: Record<StepMark, string> = { unsaved: 'bg-amber-500', failed: 'bg-destructive' };
function DescribedSteps({
  steps,
  current,
  finished,
  ariaLabel,
  className,
}: Pick<Parameters<typeof StepProgress>[0], 'steps' | 'current' | 'finished' | 'ariaLabel' | 'className'>) {
  const t = useTranslations('components.stepProgress');
  const at = steps.findIndex((s) => s.key === current);
  const bar = useRef<HTMLElement>(null);
  /** The step just opened from this bar: its link is no link any more, so the focus goes to what stands in its place. */
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (opened.current !== current) return;
    opened.current = null;
    bar.current?.querySelector<HTMLElement>('[aria-current="step"]')?.focus({ preventScroll: true });
  }, [current]);
  const open = (step: ProgressStep) => (event: MouseEvent) => {
    if (!step.onOpen || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    opened.current = step.key;
    step.onOpen();
  };
  return (
    <nav ref={bar} aria-label={ariaLabel} className={cn('@container', className)} data-testid="step-progress">
      <ol className="grid gap-1.5 @min-[60rem]:gap-2.5" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
        {steps.map((step, i) => {
          const isCurrent = i === at;
          const done = !isCurrent && finished.includes(step.key);
          const state = isCurrent ? 'current' : done ? 'finished' : 'upcoming';
          const word = isCurrent ? t('stateCurrent') : done ? t('stateCompleted') : at < 0 || i < at ? t('stateNotCompleted') : t('stateUpcoming');
          const look = DESCRIBED_LOOK[state];
          const marked = step.mark ? t(step.mark === 'failed' ? 'markFailed' : 'markUnsaved') : null;
          const title = marked ? `${word} · ${marked}` : word;
          const box = cn(
            'relative flex h-full min-h-10 w-full min-w-0 items-center justify-center gap-1.5 rounded-lg border p-1.5 text-left transition-colors pointer-coarse:min-h-11',
            'flex-col @md:items-start @md:justify-start @min-[38rem]:flex-row @min-[38rem]:items-center @min-[38rem]:gap-2 @min-[38rem]:px-2',
            '@min-[60rem]:items-start @min-[60rem]:gap-2.5 @min-[60rem]:px-3 @min-[60rem]:py-2',
            look.box,
          );
          const body: ReactNode = (
            <>
              <span className="sr-only">{step.label}: {[word, marked].filter(Boolean).join(', ')}</span>
              {step.mark ? <span aria-hidden className={cn('absolute right-1.5 top-1.5 size-2 rounded-full @md:hidden', MARK_LOOK[step.mark])} /> : null}
              <span aria-hidden className={cn('grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold tabular-nums', look.circle)}>
                {done ? <Check className="size-3.5" strokeWidth={3} /> : i + 1}
              </span>
              <span aria-hidden className="hidden w-full min-w-0 @md:block @min-[38rem]:w-auto @min-[38rem]:flex-1">
                <span className="block break-words pr-3.5 text-xs font-semibold leading-4 @min-[60rem]:text-sm @min-[60rem]:leading-5">
                  {step.label}
                  {/* Out of the flow, right after the last word: it can never take a line of its own. */}
                  {step.mark ? (
                    <span data-step-mark={step.mark} className={cn('absolute ml-1.5 mt-1 size-2 rounded-full @min-[60rem]:mt-1.5', MARK_LOOK[step.mark])} />
                  ) : null}
                </span>
                <span className={cn('hidden break-words text-xs leading-4 @min-[60rem]:block', look.note)}>{step.description}</span>
              </span>
            </>
          );
          return (
            <li key={step.key} data-step={step.key} data-state={state} className="min-w-0">
              {/* The step on screen is not a link to itself. */}
              {isCurrent || !step.href ? (
                <span aria-current={isCurrent ? 'step' : undefined} tabIndex={step.onOpen ? -1 : undefined} title={title} className={box}>{body}</span>
              ) : (
                <Link href={step.href} title={title} className={box} {...(step.onOpen ? { prefetch: false, onClick: open(step) } : {})}>{body}</Link>
              )}
            </li>
          );
        })}
      </ol>
      {at >= 0 ? (
        <p aria-hidden className="mt-1.5 truncate text-sm font-semibold leading-5 @md:hidden">
          {t('position', { step: at + 1, total: steps.length, label: steps[at].label })}
        </p>
      ) : null}
      {/* The open step's description, in the room of the longest one (drawn unseen, never read out). */}
      <p aria-hidden data-testid="step-progress-description" className="mt-1 grid grid-cols-1 text-xs leading-4 text-muted-foreground *:col-start-1 *:row-start-1 @min-[60rem]:hidden">
        <span className="min-w-0">{at >= 0 ? steps[at].description : null}</span>
        {steps.map((step) => (
          <span key={step.key} data-label={step.description} className="invisible min-w-0 before:content-[attr(data-label)]" />
        ))}
      </p>
    </nav>
  );
}
