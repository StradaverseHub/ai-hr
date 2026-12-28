import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import IntentLink from '@/components/intent-link';
import type { LeaveTypeScreenIdentity } from '@/core/read';
import { duplicateDropsEarnedMethod } from '@/core/leave-policy-review';
import { leaveTypeScreenHref, LEAVE_TYPE_HREF } from '@/lib/leave-configuration-tabs';
import { LeaveTypeHeaderControls } from './leave-type-header-controls';
import { LeaveTypeIcon } from './leave-type-icon';
import { LeaveTypeStepBar, type LeaveTypeScreenPlace } from './leave-type-steps';

/**
 * a32e894e revision 4 — THE HEADER OF A LEAVE TYPE'S SCREEN, the same on all its pages: the way back to the list, the leave
 * type's icon, name and code, the way to Review & Activate, its Status switch, Duplicate and Delete, and (ef42c78b) the
 * step bar, each step carrying this leave type (leave-type-steps.tsx).
 *
 * THE HEADING IS THE LEAVE TYPE'S NAME. Everywhere else in Leave Config the heading is the menu label of the row that
 * opened the page (components/leave-config-map.tsx, 10b59703). This screen is about one leave type, so naming the menu
 * row would leave the reader to find out which one; the list keeps the menu label, and the back link says it here.
 */
export async function LeaveTypeScreenHeader({
  type,
  current,
  duplicateNow,
  fill = false,
}: {
  type: LeaveTypeScreenIdentity;
  current: LeaveTypeScreenPlace;
  /** An older `?duplicate=` link: the Duplicate prompt is open on arrival. */
  duplicateNow?: boolean;
  /** The page is a column the height of the window on large screens (it spaces its own parts); the other steps scroll. */
  fill?: boolean;
}) {
  // Drawn here rather than left as an async child, so the header is one resolved node for whoever renders it.
  const [tNav, tSteps, steps] = await Promise.all([
    getTranslations('nav'),
    getTranslations('admin.leaveConfigMap'),
    LeaveTypeStepBar({ type, current }),
  ]);
  const review = 'inline-flex min-h-9 items-center text-sm font-medium pointer-coarse:min-h-11';
  return (
    // `contents`: the header is pinned while its page scrolls (`data-page-header`, app/globals.css), and a pinned element
    // stops at the end of the box it is in. So the page itself holds it, and the spacing is set here, for both kinds of
    // page, so that the header and its steps stand at the same place on all four.
    <div className="contents">
      <div
        data-page-header
        data-testid="leave-type-header"
        className={`space-y-2 mb-6 ${fill ? 'lg:mt-3 lg:mb-0 lg:shrink-0' : 'lg:mb-3'}`}
      >
        <Link
          href={LEAVE_TYPE_HREF}
          data-testid="leave-type-back"
          className="inline-flex min-h-9 w-fit items-center gap-1 text-sm text-muted-foreground underline underline-offset-4 transition-colors hover:text-foreground pointer-coarse:min-h-11"
        >
          ← {tNav('leaveEntitlements')}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 items-center gap-3">
            <LeaveTypeIcon icon={type.icon} color={type.color} size="lg" />
            <div className="min-w-0">
              <h1 className="text-xl font-semibold tracking-tight [overflow-wrap:anywhere]">{type.name}</h1>
              <p className="text-sm text-muted-foreground">{type.code}</p>
            </div>
          </div>
          <div className="flex w-full flex-wrap items-center gap-x-5 gap-y-2 sm:w-auto">
            {/* Its place is the same on Review & Activate itself, where it is not a link to where the reader already is. */}
            {current === 'review' ? (
              <span aria-current="page" className={`${review} text-foreground`}>{tSteps('reviewActivate')}</span>
            ) : (
              <IntentLink href={leaveTypeScreenHref(type.id, 'review')} className={`${review} text-primary underline underline-offset-4`}>
                {tSteps('reviewActivate')}
              </IntentLink>
            )}
            <LeaveTypeHeaderControls
              type={{
                id: type.id,
                name: type.name,
                code: type.code,
                archived: type.archivedAt != null,
                balanceSourceName: type.balanceSourceName,
                earnedNotCopied: duplicateDropsEarnedMethod(type.accrualMethod),
              }}
              duplicateNow={duplicateNow}
            />
          </div>
        </div>
      </div>
      <div className={`mb-6 ${fill ? 'lg:mb-0 lg:shrink-0' : ''}`}>{steps}</div>
    </div>
  );
}
