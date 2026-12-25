import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { LeaveConfigMap, type MappedLeaveConfigScreenId } from '@/components/leave-config-map';
import type { LeaveTypeScreenIdentity } from '@/core/read';
import { duplicateDropsEarnedMethod } from '@/core/leave-policy-review';
import { LEAVE_TYPE_HREF } from '@/lib/leave-configuration-tabs';
import { replacementSetupOf } from './leave-type-identity';
import { LeaveTypeHeaderControls } from './leave-type-header-controls';
import { LeaveTypeIcon } from './leave-type-icon';

/**
 * a32e894e revision 4 — THE HEADER OF A LEAVE TYPE'S SCREEN, the same on all five tabs: the way back to the list, the leave
 * type's icon, name and code, its Status switch, Duplicate and Delete, and the tabs, each carrying this leave type.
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
  current: MappedLeaveConfigScreenId;
  /** An older `?duplicate=` link: the Duplicate prompt is open on arrival. */
  duplicateNow?: boolean;
  /** The page is a column the height of the window on large screens (it spaces its own parts); the other tabs scroll. */
  fill?: boolean;
}) {
  // b3a88b4c — Replacement Leave whose days come from credits, with no table of its own, has no Entitlement Table tab.
  const setup = await replacementSetupOf(type);
  const [tNav, tabs] = await Promise.all([
    getTranslations('nav'),
    setup && setup.tables.length === 0
      ? LeaveConfigMap({ current, leaveTypeId: type.id, without: ['entitlementTables'] })
      : LeaveConfigMap({ current, leaveTypeId: type.id }),
  ]);
  return (
    // `contents`: the header is pinned while its page scrolls (`data-page-header`, app/globals.css), and a pinned element
    // stops at the end of the box it is in. So the page itself holds it, and the spacing is set here, for both kinds of
    // page, so that the header and its tabs stand at the same place on all five.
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
      <div className={`mb-6 ${fill ? 'lg:mb-0 lg:shrink-0' : ''}`}>{tabs}</div>
    </div>
  );
}
