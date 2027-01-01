/**
 * The source's four-card dashboard frame: the agent on the left, then the role's cards in two columns
 * (6fr | 3.8fr, stacked below lg). The frame holds no rule about who sees what: it draws the slots it is given.
 *   a3   next | side, then `third` across both columns (history lives inside the side card)
 *   cols next + third | side + history; with no `third`, next + history | side
 */
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export type DashboardSlots = { next: ReactNode; side: ReactNode; third?: ReactNode; history?: ReactNode };

export function DashboardFrame({ agent, layout, next, side, third, history }: { agent: ReactNode; layout: 'a3' | 'cols' } & DashboardSlots) {
  const column = 'flex min-w-0 flex-col gap-[18px]';
  return (
    <div data-dashboard-frame={layout} className="grid min-w-0 grid-cols-1 gap-[18px] lg:grid-cols-[minmax(0,240px)_minmax(0,1fr)]">
      {agent}
      <div className={cn('grid min-w-0 grid-cols-1 gap-[18px] lg:min-h-[max(calc(100dvh-12rem),500px)] lg:grid-cols-[minmax(0,6fr)_minmax(0,3.8fr)]', layout === 'a3' && 'lg:grid-rows-[auto_minmax(0,1fr)]')}>
        {layout === 'a3' ? (
          <>
            <div data-slot="next" className={cn(column, '*:flex-1')}>{next}</div>
            <div data-slot="side" className={cn(column, '*:flex-1')}>{side}</div>
            {third && <div data-slot="third" className={cn(column, 'lg:col-span-2 *:flex-1')}>{third}</div>}
          </>
        ) : (
          <>
            <div data-slot="main" className={column}>{next}{third ?? history}</div>
            <div data-slot="rail" className={column}>{side}{third ? history : null}</div>
          </>
        )}
      </div>
    </div>
  );
}
