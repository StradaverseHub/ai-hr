import { notFound } from 'next/navigation';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { Card } from '@/components/ui';
import {
  NOTHING_RUNS, NO_PLAN, STATUSES, STATUS_LABEL, day, itemLabel, type QuarterWindow,
} from '@/packs/performance/onehr/idp27-checkin-model';
import { idp27Model } from '@/packs/performance/onehr/idp27-ai';
import { readMyIdp27Checkin } from '@/packs/performance/onehr/idp27-checkin-service';
import { Idp27CheckinForm } from './form';

const span = (w: QuarterWindow) => w.opens && w.due ? `${day(w.opens)} – ${day(w.due)}` : 'date not set';

export default async function Checkin27Page({ searchParams }: { searchParams: Promise<{ person?: string }> }) {
  await requireModule('performance');
  const { s } = await scopedSession();
  const { person } = await searchParams;
  const view = await readMyIdp27Checkin(s);
  // This page is only ever the caller's own; an address naming anyone else does not exist.
  if (person !== undefined && person !== view?.employmentId) notFound();
  if (!view) return <main className="p-4"><p className="text-sm text-muted-foreground">{NO_PLAN}</p></main>;
  const { now, cards } = view;
  const next = view.windows.find((w) => w.state === 'not_yet');
  const ai = !!now && !now.shut && !!await idp27Model(s);
  const opens = next?.opens ? `Q${next.q} check-in opens ${day(next.opens)}.` : '';
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4">
      <h1 className="text-lg font-semibold">{view.year} development plan · set on {view.setOn}</h1>
      {now && !now.submittedOn && (now.asked.length
        ? <Idp27CheckinForm key={`${view.cycleId}-${now.q}`} cycleId={view.cycleId} now={{ ...now, dueLabel: day(now.due) }} ai={ai} />
        : <p className="text-sm text-muted-foreground">{NOTHING_RUNS}</p>)}
      {now?.submittedOn && <p className="text-sm">Your Q{now.q} check-in is in ({now.submittedOn}).{opens && ` Your ${opens}`}</p>}
      {!now && opens && <p className="text-sm">Your {opens}</p>}
      <section className="flex flex-col gap-3" aria-label="Check-ins">
        <h2 className="font-semibold">Check-ins · {cards.length}</h2>
        {!cards.length && <p className="text-sm text-muted-foreground">Each quarter you check in on your plan; what you submit shows here, with your line manager&apos;s feedback.</p>}
        {cards.map((c) => (
          <Card key={c.q}>
            <div className="flex flex-col gap-2 p-4 text-sm">
              <div className="flex flex-wrap items-baseline gap-3">
                <b>Q{c.q}</b>
                <span className="text-muted-foreground">Submitted {c.submittedOn}</span>
                <span className="ml-auto text-muted-foreground">
                  {[...STATUSES].reverse().map(([key, label]) => {
                    const n = c.items.filter((r) => r.answer?.status === key).length;
                    return n ? `${n} ${label.toLowerCase()}` : '';
                  }).filter(Boolean).join(' · ')}
                </span>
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
              {c.feedback && (
                <div className="flex flex-col gap-1 border-t border-border pt-2">
                  <span className="text-muted-foreground">Feedback from {c.feedback.from} · {c.feedback.on}</span>
                  <p className="whitespace-pre-wrap break-words">{c.feedback.body}</p>
                </div>
              )}
            </div>
          </Card>
        ))}
        <p className="text-sm text-muted-foreground">Check-in windows: {view.windows.map((w) => `Q${w.q} ${span(w)}`).join(' · ')}</p>
      </section>
    </main>
  );
}
