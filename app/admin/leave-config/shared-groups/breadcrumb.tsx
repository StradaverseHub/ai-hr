'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { LEAVE_SETTINGS_HREF } from '@/packs/leave';
import { useUiTheme } from '@/components/ui-theme-context';
import { sharedGroupsRoot } from './navigation';

/**
 * 0fad018e — the path at the top of the Create and Edit pages: Leave Settings / Shared Leave Groups / Create. The Atelier
 * theme already draws the path in the shell, so it is not repeated there (as components/leave/leave-types-breadcrumb.tsx).
 */
export function SharedGroupBreadcrumb({ list, current }: { list: string; current: string }) {
  const settings = useTranslations('leaveSettingsHub');
  const topbar = useTranslations('topbar');
  if (useUiTheme() === 'atelier') return null;
  return (
    <nav aria-label={topbar('breadcrumb')} data-testid="shared-group-breadcrumb" className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
      <Link href={LEAVE_SETTINGS_HREF} className="hover:text-foreground hover:underline">{settings('title')}</Link>
      <span aria-hidden>/</span>
      <Link href={sharedGroupsRoot} className="hover:text-foreground hover:underline">{list}</Link>
      <span aria-hidden>/</span>
      <span aria-current="page" className="font-medium text-foreground">{current}</span>
    </nav>
  );
}
