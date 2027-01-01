'use client';
/**
 * 80f9d462 — ALLOW PRORATION, under the Automatic Entitlement Scheduler on Leave Policy: whether New Joiners get only the part of the
 * year from their joining date, and Resignees keep only the part up to their last day. What a tick means is lib/leave-proration.ts.
 *
 * A card form of its own in the leave type's one Save (kind `proration`). The ticks count while the scheduler is off too, because Generate
 * Entitlement and the days given on joining follow them, so the scheduler's switch does not grey them.
 *
 * A tick that decides nothing with the Leave Cycle and Earning Method chosen on the page is grey, and one line says why. It keeps
 * what HR chose. That line has its room from the start, so nothing moves when it changes.
 */
import { useEffect, useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { LeaveTypeProrationView } from '@/core/leave-type-proration';
import type { ProrationBlock } from '@/lib/leave-proration';
import { cn } from '@/lib/utils';
import { OneOf } from './policy-box';
import { TabCardForm } from './tab-save';

type Why = ProrationBlock | 'earned_leavers';
const EVERY_WHY: readonly Why[] = ['anniversary', 'event', 'earned', 'earned_leavers'];

export function AllowProration({
  id,
  stored,
  blocks,
  onJoiners,
}: {
  id: string;
  stored: LeaveTypeProrationView;
  /** Why each tick is grey with what is chosen on the page now (`prorationBlocks`). */
  blocks: { joiners: ProrationBlock | null; leavers: ProrationBlock | null };
  /** The Earning Method card says what new joiners receive, so it follows this tick before it is saved. */
  onJoiners: (ticked: boolean) => void;
}) {
  const t = useTranslations('admin.leaveTypeProration');
  const own = useId();
  const [joiners, setJoiners] = useState(stored.joiners);
  const [leavers, setLeavers] = useState(stored.leavers);
  useEffect(() => onJoiners(joiners), [onJoiners, joiners]);
  const why: Why | null = blocks.joiners ?? (blocks.leavers ? 'earned_leavers' : null);
  // Owner decision D1: a legal minimum shows both ticks off, and it cannot change on this page.
  const words = stored.keepsFullDays ? [] : [t('always'), ...EVERY_WHY.map((key) => t(`why.${key}`))];
  const shown = why ? t(`why.${why}`) : t('always');
  const ticks = [
    { key: 'joiners', name: t('joiners'), what: t('joinersWhat'), ticked: joiners, set: setJoiners, block: blocks.joiners },
    { key: 'leavers', name: t('leavers'), what: t('leaversWhat'), ticked: leavers, set: setLeavers, block: blocks.leavers },
  ];
  return (
    <TabCardForm kind="proration" needsBalance={t('title')} className="rounded-lg">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="prorateJoiners" value={joiners ? '1' : '0'} />
      <input type="hidden" name="prorateLeavers" value={leavers ? '1' : '0'} />
      <fieldset className="min-w-0 border-t border-border pt-3" aria-describedby={`${own}-why`} data-testid="allow-proration">
        <legend className="float-left w-full text-sm font-medium text-foreground">{t('title')}</legend>
        <div id={`${own}-why`} data-testid="allow-proration-why" data-why={why ?? undefined} className={cn('clear-both mb-3 text-xs', why ? 'text-amber-800 dark:text-amber-300' : 'text-muted-foreground')}>
          <OneOf lines={words} shown={shown} />
        </div>
        <div className="space-y-3">
          {ticks.map((tick) => (
            <label key={tick.key} className={cn('flex items-start gap-3', tick.block && 'cursor-not-allowed opacity-60')}>
              <input
                type="checkbox"
                checked={tick.ticked && tick.block !== 'keeps_full_days'}
                disabled={tick.block !== null}
                aria-describedby={`${own}-${tick.key}`}
                onChange={(event) => tick.set(event.target.checked)}
                className="mt-0.5 size-4 shrink-0 rounded border-border"
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-foreground">{tick.name}</span>
                <span id={`${own}-${tick.key}`} className="block text-xs text-muted-foreground">{tick.what}</span>
              </span>
            </label>
          ))}
        </div>
        <div data-testid="allow-proration-explained" className="mt-3 space-y-1.5 rounded-md bg-muted px-3 py-2 text-xs text-foreground">
          <p>{t('without')}</p>
          <p>{t('calculation')}</p>
          <p>{t('example')}</p>
        </div>
      </fieldset>
    </TabCardForm>
  );
}
