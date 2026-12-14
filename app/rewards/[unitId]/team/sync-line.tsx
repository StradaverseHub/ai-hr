'use client';
import { useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { HR_LOCAL_TZ } from '@/lib/hr-date';
import { REWARD_SYNC_POLL_MS, type RewardReviewSyncLine } from '@/packs/rewards/data-sync-model';
import type { RewardDataRefreshRequest } from '@/packs/rewards/service';

type RequestAction = (unitId: string) => Promise<{ ok: true; request: RewardDataRefreshRequest } | { ok: false; error: string }>;
type StatusAction = (unitId: string) => Promise<{ ok: true; line: RewardReviewSyncLine | null } | { ok: false; error: string }>;

/**
 * Board fc1ce5ce — the Team Review sync line beside the People tools: when the review's data was last checked against
 * Employee Core, whether it is provisional (as at a date before 31 December) or the final 31 December snapshot, and the
 * viewer's one Refresh action. "Refresh data" asks the worker for one update of this review (it never runs in this
 * request); while it is open the line asks for its status every few seconds (one statement each) and redraws the page
 * below the frame when it has finished. Group Rewards, the CTRO and HR Admin (Rewards) correct a review past the BU CEO
 * with a reason instead (the preview opens on this page).
 */
export function TeamSyncLine({ unitId, line: initial, correctHref, request, status }: {
  unitId: string; line: RewardReviewSyncLine | null; correctHref: string; request: RequestAction; status: StatusAction;
}) {
  const t = useTranslations('rewardTeamReview.sync'), locale = useLocale(), router = useRouter();
  const tag = locale === 'en' ? 'en-GB' : locale;
  const [line, setLine] = useState(initial);
  const [note, setNote] = useState<string | null>(null), [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const busy = !!line?.busy;
  useEffect(() => {
    if (!busy) return;
    let stop = false;
    const timer = setInterval(async () => {
      const result = await status(unitId);
      if (stop) return;
      if (!result.ok) { setError(result.error); return; }
      setLine(result.line);
      if (!result.line?.busy) { clearInterval(timer); redrawPageKeepingFrame(router); }
    }, REWARD_SYNC_POLL_MS);
    return () => { stop = true; clearInterval(timer); };
  }, [busy, status, unitId, router]);
  if (!line) return null;
  const at = (iso: string) => new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: HR_LOCAL_TZ }).format(new Date(iso));
  const day = (iso: string) => new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
  const refresh = () => start(async () => {
    setError(null); setNote(null);
    const result = await request(unitId);
    if (!result.ok) { setError(result.error); return; }
    if (result.request.state === 'fresh') { setNote(t('fresh', { at: at(result.request.checkedAt ?? new Date().toISOString()) })); return; }
    setLine({ ...line, busy: true, failed: false });
  });
  return <div className="flex flex-wrap items-center gap-2 text-xs" data-team-sync data-status={line.status} data-busy={busy ? '1' : '0'}>
    <span className="text-muted-foreground">{line.lastSynced ? t('lastSynced', { at: at(line.lastSynced) }) : t('notSynced')}</span>
    <span data-sync-status className={`rounded-full px-2 py-0.5 font-semibold ${line.status === 'final' ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-200' : line.status === 'legacy' ? 'bg-muted text-muted-foreground' : 'bg-amber-100 text-amber-950 dark:bg-amber-500/15 dark:text-amber-100'}`}>
      {line.status === 'final' ? t('final', { date: day(line.asOf) }) : line.status === 'legacy' ? t('legacy') : t('provisional', { date: day(line.asOf) })}
    </span>
    {line.refresh === 'request' && <button type="button" data-sync-refresh disabled={busy || pending} onClick={refresh}
      className="inline-flex h-8 items-center rounded-md border border-border px-3 text-[13px] font-semibold hover:bg-muted disabled:cursor-wait disabled:opacity-60">
      {busy ? t('updating') : t('refresh')}
    </button>}
    {line.refresh === 'correct' && <Link data-sync-correct href={correctHref} scroll={false} className="inline-flex h-8 items-center rounded-md border border-border px-3 text-[13px] font-semibold hover:bg-muted">{t('refresh')}</Link>}
    <span aria-live="polite" className="text-muted-foreground">{busy ? t('busyHelp') : note ?? (line.failed ? t('failed') : '')}</span>
    {error && <span role="alert" className="text-destructive">{error}</span>}
  </div>;
}
