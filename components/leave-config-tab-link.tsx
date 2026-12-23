'use client';

import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import Link from '@/components/intent-link';
import { leaveConfigTabHref, selectedLeaveTypeFrom } from '@/lib/leave-configuration-tabs';

/**
 * 9fc1a7ab — a Leave Configuration tab that keeps the selected leave type, for a page that draws the tab row without
 * naming one (Entitlement Table and Employee Assignment opened for every leave type). A leave type's own screen hands
 * the row its id, so those links carry it already (a32e894e revision 4); an address that names one here (`?leaveType=`, or
 * an older `#type-<id>`) is read at the moment of the click.
 */
export function LeaveConfigTabLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const router = useRouter();
  return (
    <Link
      href={href}
      className={className}
      onClick={(e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        const selected = selectedLeaveTypeFrom({ hash: window.location.hash, search: window.location.search });
        if (!selected) return;
        e.preventDefault();
        router.push(leaveConfigTabHref(href, selected));
      }}
    >
      {children}
    </Link>
  );
}
