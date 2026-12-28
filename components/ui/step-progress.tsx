'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Check } from 'lucide-react';
import Link from '@/components/intent-link';
import { cn } from '@/lib/utils';

/**
 * One step of the bar. `summary` is what was chosen in it ("Annual Leave"), shown once the step is finished.
 *
 * ef42c78b — a step that is a PAGE OF ITS OWN carries its address in `href` (it is a link then, open whatever its state)
 * and one line about itself in `description`; the line under that says its state in words (Completed, Current, Upcoming,
 * Not completed). A step with neither is drawn exactly as before.
 */
export type ProgressStep = { key: string; label: string; summary?: string | null; href?: string; description?: string };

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
 * 565e61c4 — STEPS WITH A DESCRIPTION ARE READ IN FULL: their names, descriptions and states wrap instead of being cut. The
 * steps share three rows (name, description, state; a subgrid), each as tall as its longest text, so the states stand in one
 * line across the bar. The room of every name is that of its bold form, which only the current step shows, and the room of
 * every state is that of the longest one, so the bar is as tall on one step as on another and the page under it does not
 * move. Below `lg` the number stands over the name, which has the whole width of a narrow step to itself.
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
  const worded = steps.some((s) => s.description);
  /** Every state a step with an address can say. */
  const stateWords = [t('stateCurrent'), t('stateCompleted'), t('stateNotCompleted'), t('stateUpcoming')];
  const threeRows = 'sm:row-span-3 sm:grid sm:grid-cols-1 sm:grid-rows-subgrid';
  return (
    <nav aria-label={ariaLabel} className={className} data-testid="step-progress">
      <ol className={cn('grid', worded ? 'gap-x-2 lg:gap-x-4' : 'gap-2 sm:gap-4')} style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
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
            worded && threeRows,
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
              <span aria-hidden className={cn('flex min-w-0 gap-1.5', worded ? 'min-h-6 items-center sm:flex-col sm:items-start sm:gap-0 lg:flex-row lg:gap-1.5' : 'h-6 items-center')}>
                <span className={cn('flex w-4 shrink-0 justify-center tabular-nums', worded && 'sm:h-5 sm:items-center', isCurrent && 'font-semibold')}>
                  {done ? <Check className="size-4" /> : i + 1}
                </span>
                {worded ? (
                  <span className="hidden w-full min-w-0 grid-cols-1 break-words *:col-start-1 *:row-start-1 sm:grid lg:w-auto lg:flex-1">
                    <span className={cn('min-w-0', isCurrent && 'font-semibold')}>{step.label}</span>
                    {/* Unseen: the room this name takes in bold. */}
                    <span data-label={step.label} className="invisible min-w-0 font-semibold before:content-[attr(data-label)]" />
                  </span>
                ) : (
                  <span title={step.label} className={cn('hidden truncate sm:block', isCurrent && 'font-semibold')}>
                    {step.label}
                  </span>
                )}
              </span>
              {worded ? (
                <span aria-hidden className={cn('hidden break-words pb-0.5 text-xs sm:block', !isCurrent && 'text-muted-foreground')}>
                  {step.description}
                </span>
              ) : null}
              {worded ? (
                <span aria-hidden className="hidden min-h-5 grid-cols-1 break-words text-xs *:col-start-1 *:row-start-1 sm:grid">
                  <span className={cn('min-w-0', isCurrent && 'font-semibold')}>{note}</span>
                  {/* Unseen: the room of the longest state. */}
                  {stateWords.map((label) => (
                    <span key={label} data-label={label} className="invisible min-w-0 font-semibold before:content-[attr(data-label)]" />
                  ))}
                </span>
              ) : (
                <span aria-hidden title={note ?? undefined} className={cn('hidden h-5 truncate text-xs sm:block', page && isCurrent && 'font-semibold')}>
                  {note}
                </span>
              )}
            </>
          );
          return (
            <li key={step.key} data-step={step.key} data-state={state} className={worded ? threeRows : undefined}>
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
