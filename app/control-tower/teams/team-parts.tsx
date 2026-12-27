import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import type { getTranslations } from 'next-intl/server';
import Link from '@/components/intent-link';
import { Card } from '@/components/ui';
import { cn } from '@/lib/utils';
import type { StageState } from '@/core/teams/payroll-stages';
import { ATTENTION, DONE } from '../loops/payroll-cycle/loop-states';

/** The parts every team on Teams is drawn with: its heading, its agents, and its loops as columns of steps. */
export type Words = Awaited<ReturnType<typeof getTranslations>>;
export const LINK = 'inline-flex min-h-9 items-center text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11';
const TONE: Readonly<Record<StageState, string | undefined>> = { done: DONE, working: undefined, needs_person: ATTENTION, not_yet: undefined, off: undefined };
/** The marker already shows these two (a tick, an empty ring), so their words are for a screen reader alone. */
const MARKED: ReadonlySet<StageState> = new Set(['done', 'not_yet']);

export function TeamHeading({ id, name, job, children }: { id: string; name: string; job: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
      <div className="min-w-0">
        <h2 id={id} className="break-words text-lg font-semibold">{name}</h2>
        <p className="text-sm text-muted-foreground">{job}</p>
      </div>
      {children}
    </div>
  );
}

export function Agents({ agents, label, t }: { agents: readonly Readonly<{ key: string }>[]; label: string; t: Words }) {
  return (
    <Card className="p-4">
      <h3 className="text-sm font-semibold">{t('agents')}</h3>
      <ul aria-label={label} data-team-agents className="mt-2 list-none space-y-2 p-0">
        {agents.map(agent => (
          <li key={agent.key} data-team-agent={agent.key}>
            <h4 className="text-sm font-medium">{t(`agent.${agent.key}.name`)}</h4>
            <p className="text-sm text-muted-foreground">{t(`agent.${agent.key}.role`)}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** A team's loops side by side: as many columns as it has loops, up to three. */
export const Loops = ({ count, children }: { count: number; children: ReactNode }) =>
  <div className={cn('grid items-start gap-3', count === 1 ? 'max-w-md' : 'md:grid-cols-2', count > 2 && 'xl:grid-cols-3')}>{children}</div>;

export function LoopHeading({ name, from }: { name: string; from: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <h3 className="text-base font-semibold">{name}</h3>
      <span className="text-xs text-muted-foreground">{from}</span>
    </div>
  );
}

/** A loop's stages in order, one under the other, joined by a line. A person's step and the payroll engine's say so; an AI
 * agent's says nothing, because every other step is one. `standing` is where each stage is, for a loop that runs; a stage
 * that waits for a person links to where they do it (`hrefs`). */
export function Steps({ stages, at, standing, hrefs, t }: { stages: readonly Readonly<{ key: string; by: string }>[]; at?: string;
  standing?: Readonly<Record<string, Readonly<{ state: StageState; open: number }>>>; hrefs?: Readonly<Record<string, string | undefined>>; t: Words }) {
  return (
    <ol className="mt-3 list-none p-0">
      {stages.map(stage => {
        const now = standing?.[stage.key], current = at !== undefined && stage.key === at;
        const words = now && (now.open ? t('stateCount', { state: t(`state.${now.state}`), count: now.open }) : t(`state.${now.state}`));
        const href = now?.state === 'needs_person' ? hrefs?.[stage.key] : undefined;
        return (
          <li key={stage.key} data-team-stage={stage.key} data-stage-state={now?.state} aria-current={current ? 'step' : undefined}
            className="relative flex gap-2.5 pb-3 last:pb-0 before:absolute before:bottom-0.5 before:left-[0.5625rem] before:top-6 before:w-px before:bg-border last:before:hidden">
            <span aria-hidden className={cn('mt-0.5 grid size-[1.125rem] shrink-0 place-items-center rounded-full border', now?.state === 'done' ? cn('border-transparent', DONE) : current ? 'border-2 border-primary' : 'border-input')}>
              {now?.state === 'done' && <Check className="size-4" />}
            </span>
            <div className="min-w-0">
              <p className={cn('text-sm', current ? 'font-semibold' : 'font-medium')}>{t(`stage.${stage.key}`)}</p>
              <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                {stage.by !== 'agent' && <span>{t(`by.${stage.by}`)}</span>}
                {now && (href
                  ? <Link href={href} aria-label={`${t(`stage.${stage.key}`)} · ${words}`} className={cn('font-medium underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center', TONE[now.state])}>{words}</Link>
                  : <span className={MARKED.has(now.state) ? 'sr-only' : cn('font-medium', TONE[now.state])}>{words}</span>)}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
