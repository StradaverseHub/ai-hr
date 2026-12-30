'use client';

import type { ComponentProps, ReactNode } from 'react';
import { useActionFeedbackLabels } from '@/components/action-feedback';
import { cn } from '@/lib/utils';
import { ActionButton } from './action-button';

/**
 * ef42c78b — A SAVE BUTTON THAT KEEPS ITS WIDTH. An ActionButton swaps its label for a spinner and "Saving…" while the save
 * runs, and some labels follow what was typed; either moves the button beside it. Unseen copies of every label it can show
 * hold the room of the widest, from the start.
 */
export function SteadySubmit({
  children,
  labels = [],
  className,
  ...props
}: Omit<ComponentProps<typeof ActionButton>, 'actionKind' | 'type' | 'children'> & {
  children: ReactNode;
  /** The other labels this button can show. */
  labels?: readonly string[];
}) {
  const saving = useActionFeedbackLabels().saving;
  return (
    <span className="inline-grid max-w-full">
      <span aria-hidden className="invisible col-start-1 row-start-1 grid h-0 overflow-hidden">
        <span className={className}>{children}</span>
        {labels.map((label) => (
          <span key={label} className={className}>
            {label}
          </span>
        ))}
        <span className={className}>
          {/* Its size only: nothing turns on the page while nothing is being saved. */}
          <span className="action-spinner" style={{ animation: 'none' }} />
          {saving}
        </span>
      </span>
      <ActionButton {...props} actionKind="saving" type="submit" className={cn(className, 'col-start-1 row-start-1 justify-center')}>
        {children}
      </ActionButton>
    </span>
  );
}
