// Which greeting a workspace page shows, from what the page already loaded: nothing is stored and no model is asked.
import { BU_CHIP, QUESTION_CHIP, careerOpening, feedbackOpening, kpiOpening, teamOpening, welcomeLines, type Shut, type WelcomePart } from './greeting-model';
import type { AgentLine } from './competency-journey-model';
import { partTimes } from './cycle-window-model';
import { myt, whenDisp } from './midyear-checkin-model';
import type { PerformanceWorkspaceItem } from './service';
import type { Policy } from './model';

type Item = Pick<PerformanceWorkspaceItem, 'module' | 'stage' | 'state' | 'view' | 'title' | 'kind' | 'shut' | 'locked' | 'cycle' | 'cell'>;
export type GreetingFacts<T extends Item> = {
  /** Everything the person holds, then the current view and module's cards. */
  items: readonly T[]; inView: readonly T[]; cards: readonly T[]; selected: T;
  /** The page was opened without naming a part. */
  landing: boolean;
  /** Nothing said or saved here yet. */
  untouched: boolean;
  /** The person asked for the welcome again. */
  replay?: boolean;
  policy: Pick<Policy, 'windows' | 'kind'> | null;
  review: { buOnly: boolean; answered: number; total: number; remark: boolean; submitted: boolean; nextKpi?: string } | null;
  now: Date;
  hrefOf: (item: T) => string;
  composerHref: string;
};
export type PageGreeting = { welcome: boolean; lines: AgentLine[]; links: Record<string, string> };

const NONE: PageGreeting = { welcome: false, lines: [], links: {} };
const PARTS: { name: WelcomePart; is: (i: Item) => boolean }[] = [
  { name: 'KPI check-in', is: (i) => i.module === 'pm' && i.stage !== 'setting' },
  { name: '360 feedback', is: (i) => i.module === 'tm' && i.stage === 'feedback' },
  { name: 'Competency', is: (i) => i.module === 'tm' && i.stage === 'competency' },
];

function shutOf(item: Item, policy: GreetingFacts<Item>['policy'], now: Date): Shut {
  if (!item.shut) return null;
  const { state, opensAt } = partTimes(policy ?? { windows: {} }, item.cell, now);
  return state === 'before'
    ? { state: 'not_open', ...(opensAt ? { opens: whenDisp(myt(new Date(opensAt).toISOString().slice(0, 16))) } : {}) }
    : { state: 'closed' };
}

export function pageGreeting<T extends Item>(f: GreetingFacts<T>): PageGreeting {
  const { selected, policy, review } = f;
  // KPI setting and the quarterly review have no OneHR words here yet; calibration has no greeting.
  if (policy?.kind === 'quarterly' || selected.stage === 'setting' || selected.module === 'cal') return NONE;
  const mine = f.items.filter((i) => i.view === 'mine');
  const own = mine.find((i) => i.kind === 'review')?.title ?? '';
  const firstName = own.trim().split(/\s+/)[0] ?? '';
  const one = (line: AgentLine): PageGreeting => ({ welcome: false, lines: [line], links: {} });
  if (selected.view === 'team') {
    if (selected.kind !== 'review') return NONE;
    return one(teamOpening(firstName, selected.module, f.cards.map((i) => ({ name: i.title, state: i.state, shut: i.shut }))));
  }
  if (selected.view !== 'mine') return NONE;

  const todo = PARTS.flatMap(({ name, is }) => {
    const item = mine.find((i) => is(i) && !i.shut && !i.locked && i.state === 'open');
    return item ? [{ name, item }] : [];
  });
  const has = { pm: mine.some(PARTS[0]!.is), tm: mine.some((i) => i.module === 'tm'), idp: mine.some((i) => i.module === 'idp') };
  if (f.replay || (f.landing && f.untouched && todo.length && !mine.some((i) => i.state === 'done'))) {
    const links: Record<string, string> = { [QUESTION_CHIP]: f.composerHref };
    for (const { name, item } of todo) links[name] = f.hrefOf(item);
    links['KPI check-in (recommended)'] = links['KPI check-in'] ?? '';
    if (todo[0]) links["Yes, let's begin"] = f.hrefOf(todo[0].item);
    const pm = mine.find(PARTS[0]!.is);
    if (pm) links[BU_CHIP] = f.hrefOf(pm);
    return { welcome: true, links, lines: welcomeLines({
      firstName, periodName: selected.cycle, yearEnd: policy?.kind === 'year_end', manages: f.items.some((i) => i.view === 'team'),
      buOnly: selected.module === 'pm' && !!review?.buOnly, has, todo: todo.map((t) => t.name),
    }) };
  }

  const shut = shutOf(selected, policy, f.now);
  if (selected.module === 'idp') return one(careerOpening(firstName, { locked: selected.locked, shared: selected.state === 'waiting' || selected.state === 'done', shut }));
  if (selected.module === 'tm' && selected.stage === 'feedback') {
    const open = f.cards.find((i) => i.state === 'open' && !i.shut);
    return one(feedbackOpening(firstName, { total: f.cards.length, done: f.cards.filter((i) => i.state === 'done').length, next: open?.title, shut }));
  }
  if (selected.module === 'pm' && review) {
    return one(kpiOpening(firstName, { total: review.total, answered: review.answered, remark: review.remark, submitted: review.submitted, next: review.nextKpi, buOnly: review.buOnly, shut }));
  }
  // The competency part opens with its own line (competency-journey-model.ts).
  return NONE;
}
