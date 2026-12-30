/**
 * The tabs across the top of the journey: which modules a person has in this view, where each one stands and where its
 * tab goes. OneHR: _journey_modtabs.html and _team_tab_status (app.py) at 5abb2e42.
 *
 * It reads only the worklist the server already narrowed to what this person may open, so it never decides who sees what.
 * Pure and client-safe: type-only imports, no database, no server code.
 */
import type { WorkspaceModule, WorkspaceView } from './workspace-model';

export type TabItem = {
  module: WorkspaceModule; view: WorkspaceView; stage: string; locked: boolean;
  state: 'open' | 'waiting' | 'done' | 'later';
  /** How far one card is, when the worklist read it: the competencies answered on the person's own card. */
  count?: { answered: number; total: number };
};
/** Two parts of Talent Management are two tabs of their own. */
export type TabPart = { stage: string; done: number; total: number; complete: boolean; unit: 'colleagues' | 'answers' | 'people' };
export type ModuleTab = {
  module: WorkspaceModule; locked: boolean;
  /** Where the tab goes: the first part still to do, or the first part when nothing is. */
  stage: string;
  parts: TabPart[];
  /** A leader's own position on the module; null on their own review. */
  team: TeamStatus | null;
};
export type TeamStatus = { kind: 'done' | 'turn' | 'wait' | 'none'; n: number; of: number };

const PART_ORDER = ['feedback', 'competency', 'department_review', 'calibration', 'department_potential_review', 'potential_calibration', 'talent_box', 'group_calibration'];
const MODULE_ORDER: WorkspaceModule[] = ['pm', 'tm', 'idp', 'cal'];

export function stageOrder(a: string, b: string): number { return PART_ORDER.indexOf(a) - PART_ORDER.indexOf(b); }

/** Someone is waiting on you, or you are waiting on them; a finished module says so only when everyone is finished. */
export function teamStatus(items: Pick<TabItem, 'state'>[]): TeamStatus {
  const of = items.length, done = items.filter((i) => i.state === 'done').length, turn = items.filter((i) => i.state === 'open').length;
  if (!of) return { kind: 'none', n: 0, of };
  if (done === of) return { kind: 'done', n: done, of };
  return turn ? { kind: 'turn', n: turn, of } : { kind: 'wait', n: of - done, of };
}

function tabPart(stage: string, items: TabItem[]): TabPart {
  const done = items.filter((i) => i.state === 'done').length, complete = done === items.length, own = items[0].view === 'mine';
  const count = own && items.length === 1 ? items[0].count : undefined;
  if (count) return { stage, done: count.answered, total: count.total, complete, unit: 'answers' };
  return { stage, done, total: items.length, complete, unit: own ? 'colleagues' : 'people' };
}

/** `items` are the ones in the view on screen. */
export function moduleTabs(items: TabItem[]): ModuleTab[] {
  return MODULE_ORDER.flatMap((module): ModuleTab[] => {
    const mine = items.filter((i) => i.module === module);
    if (!mine.length) return [];
    const stages = [...new Set(mine.map((i) => i.stage))].sort(stageOrder);
    const at = (test: (i: TabItem) => boolean) => stages.find((s) => mine.some((i) => i.stage === s && !i.locked && test(i)));
    return [{
      module, locked: mine.every((i) => i.locked),
      stage: at((i) => i.state === 'open') ?? at((i) => i.state === 'waiting') ?? stages[0],
      parts: module === 'tm' && stages.length > 1 ? stages.map((s) => tabPart(s, mine.filter((i) => i.stage === s))) : [],
      team: mine[0].view === 'team' ? teamStatus(mine) : null,
    }];
  });
}
