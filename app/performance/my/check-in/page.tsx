import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Button, Card, ErrorBanner, PageHeader, inputCls } from '@/components/ui';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { getOnehrReview, performanceWorkspace } from '@/packs/performance/service';
import { askedLines, checkInAnswerWords, checkInState, checkInWords as words, currentLine } from '@/packs/performance/onehr/check-in-model';
import { mayCheckIn } from '@/packs/performance/onehr/check-in-store';
import { checkInAnswers } from '@/packs/performance/onehr/model';
import { assessmentWorkWindowOpen } from '@/packs/performance/onehr/workspace-model';
import { onehrReviewAction } from '../../onehr-actions';

/** The person's own mid-cycle KPI check-in, one line at a time. Opening it writes nothing. */
export default async function CheckInPage({ searchParams }: { searchParams: Promise<{ review?: string; stage?: string; error?: string }> }) {
  await requireModule('performance');
  const { s } = await scopedSession();
  const query = await searchParams;
  if (!(await mayCheckIn(s))) notFound();
  // The workspace list already leaves out what is not asked of this person (a BG leader's own parts).
  const mine = (await performanceWorkspace(s)).filter((i) => i.kind === 'review' && i.view === 'mine' && i.module === 'pm' && i.stage === 'checkin');
  const item = mine.find((i) => i.id === query.review) ?? mine[0];
  const v = item ? await getOnehrReview(s, item.id) : null;
  if (!v || !v.self) notFound();

  const writable = ['open', 'calibration'].includes(v.cycle.status) && !v.finalized && assessmentWorkWindowOpen(v.policy, 'pm_results');
  // `stage` carries the picked line: the return path keeps only the known selectors.
  const lines = askedLines(v.kpis);
  const line = currentLine(v.kpis, query.stage);
  const here = `/performance/my/check-in?review=${v.reviewId}`;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title={words.title} description={`${words.stage} · ${v.cycle.name}`} />
      {query.error && <ErrorBanner message={query.error} />}
      {writable && line ? (
        <Card className="space-y-4 p-5">
          <p className="text-sm">{words.question(line.title)}</p>
          <div className="flex justify-between gap-3">
            <strong>{line.title}</strong>
            <span className="shrink-0 text-sm text-muted-foreground">{words.weight(line.weightBp)}</span>
          </div>
          <form key={`${line.id}.${v.revision}`} action={onehrReviewAction} className="space-y-3">
            <input type="hidden" name="reviewId" value={v.reviewId} />
            <input type="hidden" name="revision" value={v.revision} />
            <input type="hidden" name="action" value="check-in" />
            <input type="hidden" name="kpiId" value={line.id} />
            <input type="hidden" name="returnTo" value={here} />
            <textarea name="note" maxLength={4000} defaultValue={line.checkIn?.note ?? ''} placeholder={words.notePlaceholder} aria-label={words.noteLabel(line.title)} className={inputCls} />
            <div className="flex flex-wrap justify-end gap-3">
              {checkInAnswers.map((answer) => (
                <Button key={answer} type="submit" name="answer" value={answer} variant={line.checkIn?.answer === answer ? undefined : 'secondary'}>
                  {checkInAnswerWords[answer]}
                </Button>
              ))}
            </div>
          </form>
        </Card>
      ) : (
        checkInState(v.kpis) !== 'open' && <Card className="p-5 text-sm">{checkInState(v.kpis) === 'done' ? words.done : words.none}</Card>
      )}
      {lines.length > 0 && (
        <Card className="divide-y divide-border p-5">
          {lines.map((k) => (
            <div key={k.id} className="flex justify-between gap-3 py-2 text-sm">
              {writable ? <Link href={`${here}&stage=${k.id}`}>{k.title}</Link> : <span>{k.title}</span>}
              <span className="shrink-0 text-muted-foreground">{k.checkIn ? checkInAnswerWords[k.checkIn.answer] : ''}</span>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
