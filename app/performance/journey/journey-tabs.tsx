import Link from 'next/link';
import type { ReactNode } from 'react';
import { ClipboardCheck, Lock, SlidersHorizontal, Target, TrendingUp, Users, type LucideIcon } from 'lucide-react';
import type { ModuleTab, TabPart } from '@/packs/performance/onehr/journey-tabs-model';
import { moveWord } from '@/packs/performance/onehr/journey-reminder-model';
import type { WorkspaceModule } from '@/packs/performance/onehr/workspace-model';
import { journeyMove } from './journey-move';
import { partTip, TAB_TEXT, teamWords } from './journey-text';

const ICONS: Record<WorkspaceModule, LucideIcon> = { pm: Target, tm: Users, idp: TrendingUp, cal: SlidersHorizontal };
const box = 'flex min-h-11 items-center whitespace-nowrap rounded-lg border text-sm';
const active = 'flex-none border-primary bg-card px-3 shadow-md lg:min-w-0 lg:flex-1 lg:flex-wrap', idle = 'border-border bg-muted px-3';
const tick = 'flex size-[1.125rem] flex-none items-center justify-center rounded-full bg-emerald-700 text-[max(10px,0.625rem)] font-bold text-white';

export type JourneyTabsProps = {
  tabs: ModuleTab[];
  /** The module and part on screen. */
  module: WorkspaceModule; stage?: string;
  /** Department Review uses the calibration module under its own name. */
  department?: boolean;
  names: Record<WorkspaceModule, string>;
  href: (module: WorkspaceModule, stage: string) => string;
  /** The steps of the part on screen; nothing for a list. */
  steps?: ReactNode;
};

function Part({ part, here, href, to }: { part: TabPart; here: boolean; href: string; to: string | null }) {
  const name = TAB_TEXT.part[part.stage] ?? { short: part.stage, full: part.stage };
  return <Link href={href} {...(here ? {} : journeyMove(to))} title={partTip(name.full, part)} aria-current={here ? 'page' : undefined}
    className={`flex min-h-8 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-[0.8125rem] ${here ? 'bg-card font-semibold text-foreground shadow-sm' : 'text-muted-foreground hover:bg-muted'}`}>
    {part.complete && <><span aria-hidden="true" className={tick}>✓</span><span className="sr-only">{TAB_TEXT.submitted}</span></>}
    {name.short}
    <span className="tabular-nums text-xs font-semibold">{part.done}/{part.total}</span>
  </Link>;
}

/** One tab a module: the one on screen spelled out with its steps on the right, the others an icon and a short code.
 * On a phone the tabs are one line that scrolls sideways.
 * Talent Management with both of its parts is a group, and each part is the tab. */
export function JourneyTabs({ tabs, module, stage, department, names, href, steps }: JourneyTabsProps) {
  return <nav aria-label={TAB_TEXT.parts} className="flex min-w-0 gap-2 overflow-x-auto pb-1 lg:flex-wrap lg:overflow-visible lg:pb-0">{tabs.map((tab) => {
    const here = tab.module === module, dept = tab.module === 'cal' && department, Icon = dept ? ClipboardCheck : ICONS[tab.module];
    const code = dept ? 'DR' : tab.module.toUpperCase(), full = names[tab.module];
    if (tab.locked) return <span key={tab.module} aria-disabled="true" title={`${full} — ${TAB_TEXT.locked}`} className={`${box} ${idle} gap-2 text-muted-foreground opacity-70`}><Icon size={16} aria-hidden /><b>{code}</b><Lock size={14} aria-hidden /></span>;
    const status = tab.team ? teamWords(tab.team) : '', tip = status ? `${full} — ${status}` : full;
    if (!here) return <Link key={tab.module} href={href(tab.module, tab.stage)} {...journeyMove(moveWord(tab.module, tab.stage, !!tab.team))} title={tip} aria-label={tip} className={`${box} ${idle} gap-2 hover:border-primary/40`}>
      <Icon size={16} aria-hidden className="text-muted-foreground" /><b>{code}</b>
      {tab.team?.kind === 'done' && <span aria-hidden="true" className={tick}>✓</span>}
      {tab.team?.kind === 'turn' && <span aria-hidden="true" className="min-w-5 rounded-full bg-primary px-1.5 text-center text-[max(10px,0.6875rem)] font-semibold tabular-nums leading-5 text-primary-foreground">{tab.team.n}</span>}
      {tab.team?.kind === 'wait' && <span aria-hidden="true" className="text-xs">{status.toLowerCase()}</span>}
    </Link>;
    const right = (tab.team || steps) && <div className="ml-auto flex items-center">{tab.team
      ? <span className={`flex items-center gap-1.5 text-xs font-semibold ${tab.team.kind === 'done' ? 'text-emerald-700 dark:text-emerald-300' : tab.team.kind === 'turn' ? 'text-primary' : 'text-muted-foreground'}`}>{tab.team.kind === 'done' && <span aria-hidden="true" className={tick}>✓</span>}{status}</span>
      : steps}</div>;
    if (tab.parts.length) return <div key={tab.module} role="group" aria-label={full} className={`${box} ${active} gap-x-2 gap-y-1 py-1`}>
      <span title={full} className="flex items-center gap-2 text-primary"><Icon size={16} aria-hidden /><b>{code}</b></span>
      <span className="flex items-center gap-1 rounded-lg bg-muted/60 p-0.5">{tab.parts.map((p) => <Part key={p.stage} part={p} here={p.stage === stage} href={href(tab.module, p.stage)} to={moveWord(tab.module, p.stage, !!tab.team)} />)}</span>
      {right}
    </div>;
    return <div key={tab.module} className={`${box} ${active} gap-x-3`}>
      <Link href={href(tab.module, tab.stage)} title={tip} aria-current="page" aria-label={full} className="flex min-h-10 items-center gap-2 text-[1rem] font-bold text-primary"><Icon size={16} aria-hidden /><span className="sm:hidden">{code}</span><span className="max-sm:hidden">{full}</span></Link>
      {right}
    </div>;
  })}</nav>;
}
