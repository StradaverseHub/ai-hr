import Link from 'next/link';
import type { WorkspaceView } from '@/packs/performance/onehr/workspace-model';
import { journeyMove } from './journey-move';
import { TAB_TEXT } from './journey-text';

/** Mine, Team and the leader views. `views` are the ones the server found work in for this person: Team is on the pill only
 * for someone who has people to review, and a person with their own review alone still sees "Mine". */
export function JourneyViews({ views, view, names, href }: {
  views: WorkspaceView[]; view: WorkspaceView; names: Record<WorkspaceView, string>; href: (view: WorkspaceView) => string;
}) {
  return <nav aria-label={TAB_TEXT.views} className="flex min-h-11 gap-1 rounded-[9px] border border-border bg-muted p-[3px]">{views.map((v) =>
    <Link key={v} href={href(v)} {...(v === view ? {} : journeyMove(null))} title={TAB_TEXT.viewFull[v] ?? names[v]} aria-current={v === view ? 'page' : undefined}
      className={`flex min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-[7px] px-1 text-[0.92rem] ${v === view ? 'bg-card font-semibold text-primary shadow-sm' : 'font-medium text-muted-foreground hover:bg-card/60 hover:text-primary'}`}>{names[v]}</Link>)}</nav>;
}
