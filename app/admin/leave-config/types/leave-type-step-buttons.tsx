'use client';

import { useTranslations } from 'next-intl';
import Link from '@/components/intent-link';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** The step before or after the one on screen: its page and its name. */
export type StepLink = { href: string; name: string };

/**
 * 10581fd1 — PREVIOUS STEP AND NEXT STEP, at the left of the bar on every step. They are links, as the ones at the foot of the
 * page were: they only move, and unsaved changes are asked about first (components/leave-type-unsaved-guard.tsx). At the first
 * and the last step the one that leads nowhere stays in its place, greyed out. The step's name is in the title.
 */
export function LeaveTypeStepButtons({ previous, next }: { previous: StepLink | null; next: StepLink | null }) {
  const t = useTranslations('admin.leaveConfigMap');
  const look = cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'max-[641px]:min-h-11 pointer-coarse:min-h-11');
  const button = (to: StepLink | null, words: string) =>
    to ? (
      <Link href={to.href} title={to.name} className={look}>{words}</Link>
    ) : (
      // A link without an address: not in the tab order, and said to be unavailable.
      <a role="link" aria-disabled="true" className={cn(look, 'pointer-events-none opacity-50')}>{words}</a>
    );
  return (
    <nav aria-label={t('stepLinksLabel')} data-testid="leave-type-step-links" className="flex shrink-0 items-center gap-2">
      {button(previous, `← ${t('previousStep')}`)}
      {button(next, `${t('nextStep')} →`)}
    </nav>
  );
}
