'use client';

import { useTranslations } from 'next-intl';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

/** One step of the bar. `summary` is what was chosen in it ("Annual Leave"), shown once the step is finished. */
export type ProgressStep = { key: string; label: string; summary?: string | null };

/**
 * THE STEP BAR OF A FULL-PAGE FLOW (boards 864b2f2d and ae9af453): finished, current and coming steps across the page.
 * `SubStepBar` (components/leave-sub-step-bar.tsx) is the small bar for a flow nested inside a panel, and stays that.
 *
 * THE PARENT DECIDES WHAT IS FINISHED. The bar never infers it from the order of the steps: a step can lose its tick when
 * an earlier choice changes. A finished step can always be opened again; `allowUpcoming` lets a coming one be opened too.
 *
 * IT HOLDS STILL. Equal columns, and two lines of text in every state (a long label or summary is cut short, with the full
 * words in its title), so nothing on the page moves when a step is finished. On a phone the four columns carry only the
 * number or the tick, and one line below names the step HR is on.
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
  /** Key of the step on screen. */
  current: string;
  /** Keys of the steps that carry a tick. */
  finished: readonly string[];
  onSelect: (key: string) => void;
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
          const note = isCurrent ? t('current') : done ? step.summary || t('finished') : i === at + 1 ? t('next') : null;
          return (
            <li key={step.key} data-step={step.key} data-state={state}>
              <button
                type="button"
                onClick={() => onSelect(step.key)}
                disabled={state === 'upcoming' && !allowUpcoming}
                aria-current={isCurrent ? 'step' : undefined}
                className={cn(
                  'relative block w-full border-t-4 pt-2 text-left text-sm transition-colors disabled:cursor-default',
                  state === 'finished' && 'border-emerald-700 text-emerald-700 dark:border-emerald-400 dark:text-emerald-400',
                  state === 'current' && 'border-foreground text-foreground',
                  state === 'upcoming' && 'border-border text-muted-foreground',
                  !isCurrent && 'enabled:hover:text-foreground',
                )}
              >
                <span className="sr-only">
                  {step.label}: {isCurrent ? t('current') : done ? [t('finished'), step.summary].filter(Boolean).join(', ') : t('upcoming')}
                </span>
                <span aria-hidden className="flex h-6 min-w-0 items-center gap-1.5">
                  <span className={cn('flex w-4 shrink-0 justify-center tabular-nums', isCurrent && 'font-semibold')}>
                    {done ? <Check className="size-4" /> : i + 1}
                  </span>
                  <span title={step.label} className={cn('hidden truncate sm:block', isCurrent && 'font-semibold')}>
                    {step.label}
                  </span>
                </span>
                <span aria-hidden title={note ?? undefined} className="hidden h-5 truncate text-xs sm:block">
                  {note}
                </span>
              </button>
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
