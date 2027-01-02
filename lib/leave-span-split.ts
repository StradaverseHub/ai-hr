/**
 * How a span of leave falls apart when some of its dates are taken out (ADR-0065). Pure date math, no database: the one split of
 * approved leave (core/leave.ts splitApprovedLeaveTx), the preview of a replacement (a57a182b) and their tests share it.
 */
const round2 = (n: number) => Math.round(n * 100) / 100;

/** A counted date paired with its leave-deduction weight — 1 for a calendar-counted date or Full working day,
 *  0.5/1.0 for a Half day per the company toggle. */
export type WeightedDate = { date: string; weight: number };
export type SpanSegment = { from: string; to: string; days: number };

/** Given the request's full ordered
 *  list of counted dates (each optionally carrying its deduction WEIGHT — Feedback 31474452 4e) and the set of
 *  dates to cancel, partition the working dates into maximal contiguous runs such that every cancelled date
 *  sits in its own single-date segment. Returns the segments (each `{ from, to, days }`, days = the SUM of the
 *  run's weights — 1 per date when no weights are supplied, so callers passing a plain `string[]` see exactly
 *  today's behaviour) in date order, plus the indexes of the segments that are fully cancelled. Cancelling ALL
 *  working dates yields every segment cancelled — the "cancel-all == cancel request" case falls out with no
 *  special path.
 *
 *  Accepts either a plain `string[]` (back-compat — every date weighs 1) or `WeightedDate[]` (the caller
 *  supplies each date's real weight, e.g. from dayWeight/resolveSchedule).
 *
 *  a57a182b — `joinCancelled` keeps cancelled dates that follow each other in ONE segment: approved Sick Leave takes a run of
 *  dates in one decision, and the history shows it as one row. */
export function splitSpanForCancellation(
  allWorkingDates: readonly string[] | readonly WeightedDate[],
  cancelDates: readonly string[],
  p: { joinCancelled?: boolean } = {},
): { segments: SpanSegment[]; cancelledSegmentIndexes: number[] } {
  const weighted: WeightedDate[] = allWorkingDates.map((d) =>
    typeof d === 'string' ? { date: d, weight: 1 } : d,
  );
  const cancelSet = new Set(cancelDates);
  const ordered = [...weighted].sort((a, b) => a.date.localeCompare(b.date));
  const segments: SpanSegment[] = [];
  const cancelledSegmentIndexes: number[] = [];
  let run: WeightedDate[] = [];
  let runCancelled: boolean | null = null;
  const flush = () => {
    if (run.length === 0) return;
    const idx = segments.length;
    const days = round2(run.reduce((s, r) => s + r.weight, 0));
    segments.push({ from: run[0].date, to: run[run.length - 1].date, days });
    if (runCancelled) cancelledSegmentIndexes.push(idx);
    run = [];
    runCancelled = null;
  };
  for (const wd of ordered) {
    const isCancelled = cancelSet.has(wd.date);
    const alone = isCancelled && !p.joinCancelled;
    // A cancelled date is always its own single-date segment; a surviving date extends the current surviving
    // run. So flush whenever the cancelled-ness flips OR the current date is cancelled (force a new segment).
    if (run.length > 0 && (alone || runCancelled !== isCancelled)) flush();
    run.push(wd);
    runCancelled = isCancelled;
    if (alone) flush(); // a cancelled date never merges with a following date
  }
  flush();
  return { segments, cancelledSegmentIndexes };
}
