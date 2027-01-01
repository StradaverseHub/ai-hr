'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';

/** How often a job page is drawn again while its job runs. */
export const BULK_JOB_WATCH_MS = 3_000;

/**
 * Keeps a background job's page current while the job runs (Form TP3 imports, invitation batches).
 *
 * Each tick draws the PAGE again below the app frame (redrawPageKeepingFrame, ADR 0181 rule 4), never the frame:
 * router.refresh() would re-read the menus, access checks and badges on every tick for every open page. The page's
 * own read is its one job row, so its progress, counts and rows stay live. Ticks are chained, never overlapped, and
 * skipped while the browser tab is hidden. Once the page renders the job as finished (`running` false), it stops.
 */
export function BulkJobWatch({ running, everyMs = BULK_JOB_WATCH_MS }: { running: boolean; /** For work of many minutes on a page that reads more than its job. */ everyMs?: number }) {
  const router = useRouter();
  // Read through a ref, so a new router object never restarts the chain.
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  useEffect(() => {
    if (!running) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      if (document.visibilityState !== 'hidden') redrawPageKeepingFrame(routerRef.current);
      timer = setTimeout(tick, everyMs);
    };
    timer = setTimeout(tick, everyMs);
    return () => clearTimeout(timer);
  }, [running, everyMs]);

  return null;
}
