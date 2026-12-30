import Link from 'next/link';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { Card, ErrorBanner } from '@/components/ui';
import { CheckinRefused, STATUS_LABEL, itemLabel } from '@/packs/performance/onehr/idp27-checkin-model';
import { listIdp27Checkins, readTheirIdp27Checkins } from '@/packs/performance/onehr/idp27-feedback-service';
import { Idp27FeedbackForm } from './form';

const PAGE = '/performance/team/checkin27';

export default async function TeamCheckin27Page({ searchParams }: { searchParams: Promise<{ person?: string }> }) {
  await requireModule('performance');
  const { s } = await scopedSession();
  const { person } = await searchParams;
  const team = await listIdp27Checkins(s);
  // Only someone on the list can be opened; the service checks the seat again on every read and write.
  const picked = team.find((p) => p.employmentId === person);
  let view: Awaited<ReturnType<typeof readTheirIdp27Checkins>> | null = null;
  let refused = person && !picked ? "That person isn't on your list." : '';
  if (picked) {
    try { view = await readTheirIdp27Checkins(s, picked.employmentId); }
    catch (e) { if (!(e instanceof CheckinRefused)) throw e; refused = e.message; }
  }
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4">
      {refused && <ErrorBanner message={refused} />}
      {picked && view ? (
        <>
          <p className="text-sm"><Link href={PAGE} className="text-muted-foreground hover:text-foreground">Back to your people</Link></p>
          <h1 className="text-lg font-semibold">{picked.name} · {view.year} check-ins</h1>
          {view.shut && <p className="text-sm text-muted-foreground">{view.shut}</p>}
          {!view.cards.length && <p className="text-sm text-muted-foreground">No check-in yet. You&apos;ll read each one here and can add your feedback.</p>}
          {view.cards.map((c) => (
            <Card key={c.q}>
              <div className="flex flex-col gap-2 p-4 text-sm">
                <div className="flex flex-wrap items-baseline gap-3">
                  <b>Q{c.q}</b><span className="text-muted-foreground">Submitted {c.submittedOn}</span>
                </div>
                <ul className="flex flex-col divide-y divide-border">
                  {c.items.map(({ item, answer }) => answer?.status && (
                    <li key={item.id} className="flex flex-col gap-1 py-2">
                      <div className="flex flex-wrap justify-between gap-3">
                        <b className="min-w-0 break-words">{itemLabel(item)}</b>
                        <span>{STATUS_LABEL[answer.status]}</span>
                      </div>
                      {answer.measure && <span className="break-words text-muted-foreground">KPI now: {answer.measure}</span>}
                      {answer.remark && <p className="whitespace-pre-wrap break-words">{answer.remark}</p>}
                    </li>
                  ))}
                </ul>
                {c.inTime && !view.shut ? (
                  <Idp27FeedbackForm key={`${picked.employmentId}-${c.q}`} employmentId={picked.employmentId} q={c.q}
                    until={c.until} saved={{ body: c.feedback?.body ?? '', revision: c.revision }} />
                ) : c.feedback ? (
                  <div className="flex flex-col gap-1 border-t border-border pt-2">
                    <span className="text-muted-foreground">Your feedback · {c.feedback.on}</span>
                    <p className="whitespace-pre-wrap break-words">{c.feedback.body}</p>
                  </div>
                ) : !c.inTime && (
                  <p className="text-muted-foreground">No feedback added (it closed {c.until}).</p>
                )}
              </div>
            </Card>
          ))}
        </>
      ) : (
        <Card>
          <div className="flex flex-col gap-2 p-4">
            <h1 className="text-lg font-semibold">Your people&apos;s check-ins</h1>
            {!team.length && <p className="text-sm text-muted-foreground">No check-ins to follow yet.</p>}
            <ul className="flex max-h-[60vh] flex-col divide-y divide-border overflow-auto">
              {team.map((p) => (
                <li key={p.employmentId} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
                  <span className="min-w-0 flex-1 break-words">{p.name}</span>
                  <span className="text-muted-foreground">{p.department}</span>
                  <span className="w-36 text-muted-foreground">{p.quarter}</span>
                  <Link href={`${PAGE}?person=${p.employmentId}`} className="w-32 rounded-md border border-input px-3 py-1 text-center hover:bg-muted">
                    {p.waitingUntil ? 'Add feedback' : p.hasCheckin ? 'Read' : 'Open'}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </Card>
      )}
    </main>
  );
}
