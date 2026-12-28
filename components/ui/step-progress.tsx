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
 * IT HOLDS STILL. Equal columns, and two lines of text in every state (three where every step has a description), so
 * nothing on the page moves when a step is finished: a long label or summary is cut short, with the full words in its title.
 * On a phone the columns carry only the number or the tick, and one line below names the step HR is on.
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
              <span aria-hidden className="flex h-6 min-w-0 items-center gap-1.5">
                <span className={cn('flex w-4 shrink-0 justify-center tabular-nums', isCurrent && 'font-semibold')}>
                  {done ? <Check className="size-4" /> : i + 1}
                </span>
                <span title={step.label} className={cn('hidden truncate sm:block', isCurrent && 'font-semibold')}>
                  {step.label}
                </span>
              </span>
              {step.description ? (
                <span aria-hidden title={step.description} className={cn('hidden h-5 truncate text-xs sm:block', !isCurrent && 'text-muted-foreground')}>
                  {step.description}
                </span>
              ) : null}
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
