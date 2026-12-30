import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import type { LeaveTypeScreenIdentity } from '@/core/read';
import { LEAVE_TYPE_HREF } from '@/lib/leave-configuration-tabs';

/**
 * a32e894e revision 4 — THE HEADER OF A LEAVE TYPE'S SCREEN, the same on all its pages: the way back to the list, and the leave
 * type's name and code. 10581fd1 made it one compact block: the Status switch, Duplicate and Delete are on the leave type's row
 * in the list alone, and the buttons and the steps stand below it (leave-type-workspace.ts).
 *
 * THE HEADING IS THE LEAVE TYPE'S NAME. Everywhere else in Leave Config the heading is the menu label of the row that
 * opened the page (components/leave-config-map.tsx, 10b59703). This screen is about one leave type, so naming the menu
 * row would leave the reader to find out which one; the list keeps the menu label, and the way back says it here.
 */
export async function LeaveTypeScreenHeader({ type }: { type: LeaveTypeScreenIdentity }) {
  const tNav = await getTranslations('nav');
  return (
    <div data-testid="leave-type-header" className="min-w-0 shrink-0">
      <nav aria-label={tNav('leaveEntitlements')}>
        <ol className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <li className="shrink-0">
            <Link
              href={LEAVE_TYPE_HREF}
              data-testid="leave-type-back"
              className="inline-flex min-h-6 items-center underline-offset-4 transition-colors hover:text-foreground hover:underline pointer-coarse:min-h-11"
            >
              {tNav('leaveEntitlements')}
            </Link>
          </li>
          <li aria-hidden>›</li>
          <li aria-current="page" className="min-w-0 truncate font-medium text-foreground">{type.name}</li>
        </ol>
      </nav>
      <div className="flex flex-wrap items-baseline gap-x-2.5">
        <h1 className="min-w-0 text-xl font-semibold leading-7 tracking-tight [overflow-wrap:anywhere]">{type.name}</h1>
        <p className="text-sm text-muted-foreground">{type.code}</p>
      </div>
    </div>
  );
}
