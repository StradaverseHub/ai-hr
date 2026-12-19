'use client';

import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import Link from '@/components/intent-link';
import { leaveConfigTabHref, selectedLeaveTypeFrom } from '@/lib/leave-configuration-tabs';

/**
 * 9fc1a7ab — a Leave Configuration tab that keeps the selected leave type. The tab row is a server component and
 * cannot know which leave type the rail has selected (that lives in the `#type-<id>` fragment), so this link reads
 * it at the moment of the click and opens the next tab on the same type. Without JavaScript it is a plain link to
 * the tab, as before.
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
