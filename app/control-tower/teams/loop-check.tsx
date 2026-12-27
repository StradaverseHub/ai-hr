import type { getFormatter } from 'next-intl/server';
import { ActionButton } from '@/components/ui/action-button';
import Link from '@/components/intent-link';
import { Card, btnGhost } from '@/components/ui';
import { cn } from '@/lib/utils';
import type { LoopsOverview } from '@/core/loops/views';
import { setLoopSwitchAction } from '../loops/actions';
import { ATTENTION } from '../loops/payroll-cycle/loop-states';
import { AUDIT_LOOP, type TeamCheckId } from './team-choice';
import { LINK, type Words } from './team-parts';

/** One loop as its team shows it (owner, 27 December 2026: Loops is part of Teams): on or off, when it last ran, what
 * waits, its switch for a group administrator, and its own page. A loop that is on and has never run says so: on is not
 * the same as working. The figures are the loop's own record (core/loops/views.ts loopsOverview, and the Audit loop's own
 * summary), read under the viewer's row-level security. The switch is the registry's own command, unchanged.
 * `t`: aiCentre.teams; `tl`: aiCentre.loops. Plain functions, so the page renders them in place. */
export type TeamCheck = Readonly<{ id: TeamCheckId; on: boolean; stopped: boolean; lastAt: Date | null; lastStatus: string | null; open: number; waiting: number; paused: number }>;
type Formatter = Awaited<ReturnType<typeof getFormatter>>;
type Shown = Readonly<{ canSwitch: boolean; t: Words; tl: Words; f: Formatter }>;

/** A loop's check from the loops' overview, or null for a loop the overview does not hold (the Audit loop). */
export function checkOf(overview: LoopsOverview, id: TeamCheckId): TeamCheck | null {
  const row = overview.rows.find(item => item.id === id);
  return row ? Object.freeze({ id, on: row.on, stopped: row.stopped, lastAt: row.lastRun?.at ?? null, lastStatus: row.lastRun?.status ?? null,
    open: row.openNow, waiting: row.waitingNow, paused: row.pausedCompanies }) : null;
}

export function LoopCheck({ check, name, canSwitch, href, className, t, tl, f }: Shown & Readonly<{ check: TeamCheck; name: string; href?: string; className?: string }>) {
  const running = check.on && !check.stopped, never = running && !check.lastAt;
  const failed = running && (check.lastStatus === 'failed' || check.lastStatus === 'sponsor_lost');
  const status = check.stopped ? tl('stopped') : !check.on ? tl('off') : never ? t(check.id === AUDIT_LOOP ? 'check.noAudit' : 'check.never')
    : failed ? tl(`runStatus.${check.lastStatus}`) : t('check.ran', { when: f.dateTime(check.lastAt!, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kuala_Lumpur' }) });
  const extra = [check.open || check.waiting ? tl('openWaiting', { open: check.open, waiting: check.waiting }) : null, check.paused ? tl('pausedIn', { count: check.paused }) : null].filter(Boolean);
  return (
    <div data-loop-check={check.id} className={cn('flex flex-wrap items-center justify-between gap-x-3 gap-y-1', className)}>
      <p className="min-w-0 text-xs text-muted-foreground">
        <span data-loop-switch={check.on ? 'on' : 'off'} data-loop-never-ran={never || undefined}
          className={cn('font-medium', (never && check.id !== AUDIT_LOOP) || failed || check.stopped ? ATTENTION : 'text-foreground')}>{status}</span>
        {extra.length > 0 && <span className="block">{extra.join(' · ')}</span>}
      </p>
      <div className="flex items-center gap-3">
        <Link href={href ?? `/control-tower/loops/${check.id}`} aria-label={t('openLoop', { loop: name })} className={LINK}>{t('open')}</Link>
        {canSwitch && (
          <form action={setLoopSwitchAction}>
            <input type="hidden" name="loop" value={check.id} /><input type="hidden" name="enabled" value={String(!check.on)} />
            <ActionButton type="submit" className={cn(btnGhost, 'pointer-coarse:min-h-11')} aria-label={`${tl(check.on ? 'turnOff' : 'turnOn')} · ${name}`}>{tl(check.on ? 'turnOff' : 'turnOn')}</ActionButton>
          </form>
        )}
      </div>
    </div>
  );
}

/** A team's loops that have no column of steps: what each keeps true, and its line. */
export function LoopChecks({ checks, ...shown }: Shown & Readonly<{ checks: readonly TeamCheck[] }>) {
  if (!checks.length) return null;
  const { t, tl } = shown;
  return (
    <Card data-team-checks className="p-4">
      <h3 className="text-sm font-semibold">{t('check.title')}</h3>
      <ul className="mt-1 list-none divide-y divide-border p-0">
        {checks.map(check => (
          <li key={check.id} className="py-2 last:pb-0">
            <h4 className="text-sm font-medium">{tl(`names.${check.id}`)}</h4>
            <p className="text-sm text-muted-foreground">{tl(`doneMeans.${check.id}`)}</p>
            <LoopCheck check={check} name={tl(`names.${check.id}`)} {...shown} />
          </li>
        ))}
      </ul>
    </Card>
  );
}
