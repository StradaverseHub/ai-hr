import Link from 'next/link';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { Card, ErrorBanner } from '@/components/ui';
import { PlanRefused } from '@/packs/performance/onehr/idp27-plan-model';
import { idp27Model } from '@/packs/performance/onehr/idp27-ai';
import { readIdp27Plan } from '@/packs/performance/onehr/idp27-plan-service';
import { idp27Cycle, listIdp27Team } from '@/packs/performance/onehr/idp27-team-view';
import { Idp27Editor } from './editor';

const PAGE = '/performance/team/plan27';

export default async function Plan27Page({ searchParams }: { searchParams: Promise<{ person?: string }> }) {
  await requireModule('performance');
  const { s } = await scopedSession();
  const { person } = await searchParams;
  const cycleId = await idp27Cycle(s);
  if (!cycleId) return <main className="p-4"><p className="text-sm text-muted-foreground">No cycle is running.</p></main>;
  const team = await listIdp27Team(s, cycleId);
  // Only someone on the list can be opened; the service checks the seat again on every read and write.
  const picked = team.find((p) => p.employmentId === person);
  let view: Awaited<ReturnType<typeof readIdp27Plan>> | null = null;
  let refused = person && !picked ? "That person isn't on your list." : '';
  if (picked) {
    try { view = await readIdp27Plan(s, cycleId, picked.employmentId); }
    catch (e) { if (!(e instanceof PlanRefused)) throw e; refused = e.message; }
  }
  const ai = !!view?.editable && !!await idp27Model(s);
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4">
      {refused && <ErrorBanner message={refused} />}
      {picked && view ? (
        <>
          <p className="text-sm"><Link href={PAGE} className="text-muted-foreground hover:text-foreground">Back to your people</Link></p>
          <h1 className="text-lg font-semibold">{picked.name}</h1>
          <Idp27Editor key={picked.employmentId} cycleId={cycleId} employmentId={picked.employmentId} view={view} ai={ai} />
        </>
      ) : (
        <Card>
          <div className="flex flex-col gap-2 p-4">
            <h1 className="text-lg font-semibold">Your people&apos;s 70-20-10</h1>
            <p className="text-sm"><Link href="/performance/team/checkin27" className="text-muted-foreground hover:text-foreground">Their quarterly check-ins</Link></p>
            {!team.length && <p className="text-sm text-muted-foreground">No one to plan for.</p>}
            <ul className="flex max-h-[60vh] flex-col divide-y divide-border overflow-auto">
              {team.map((p) => (
                <li key={p.employmentId} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
                  <span className="min-w-0 flex-1 break-words">{p.name}</span>
                  <span className="text-muted-foreground">{p.department}</span>
                  <span className="w-24 text-muted-foreground">{p.standing}</span>
                  <Link href={`${PAGE}?person=${p.employmentId}`} className="rounded-md border border-input px-3 py-1 hover:bg-muted">Open</Link>
                </li>
              ))}
            </ul>
          </div>
        </Card>
      )}
    </main>
  );
}
