/**
 * 45febbb2 — one section of the drawer that makes and edits an entitlement table (./table-drawer.tsx, ./create-table.tsx): a heading and
 * what belongs to it, the same look in both.
 */
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export function DrawerSection({ id, title, testId, className, children }: {
  /** The heading's. */
  id: string;
  title: ReactNode;
  testId: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className={cn('min-w-0 space-y-3 rounded-lg border border-border p-3 sm:p-4', className)} data-testid={testId}>
      <h3 id={id} className="text-sm font-semibold">
        {title}
      </h3>
      {children}
    </section>
  );
}
