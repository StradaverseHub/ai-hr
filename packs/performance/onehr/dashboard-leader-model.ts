/** The leaders' dashboard cards, shaped from the worklist the leader may already read. Who is in it is not decided here. */
import type { PartDays } from './calibration-list-model';
import type { PerformanceWorkspaceItem } from './service';

export type TeamPerson = { id: string; name: string; href: string };
export type TeamPart = { key: string; stage: string; turn: TeamPerson[]; wait: TeamPerson[]; done: number; total: number; days?: PartDays; shut: boolean };
export type LeadView = 'dept' | 'bu' | 'bg' | 'group';
export type LeadRow = {
  key: string;
  view: LeadView;
  stage: string;
  state: 'turn' | 'waiting' | 'shut' | 'done';
  /** Open parts: people still to do. Talent Box: sessions still to lock. */
  count: number;
  href: string;
  days?: PartDays;
};

export function itemHref(item: Pick<PerformanceWorkspaceItem, 'cycleId' | 'view' | 'module' | 'stage' | 'kind' | 'id'>): string {
  return `/performance/workspace?${new URLSearchParams({ cycle: item.cycleId, view: item.view, module: item.module, stage: item.stage, [item.kind]: item.id })}`;
}

export function teamParts(items: readonly PerformanceWorkspaceItem[]): TeamPart[] {
  const parts = new Map<string, TeamPart>();
  for (const item of items) {
    if (item.kind !== 'review' || item.view !== 'team') continue;
    const key = `${item.module}.${item.stage}`;
    const part = parts.get(key) ?? { key, stage: item.stage, turn: [], wait: [], done: 0, total: 0, days: item.days, shut: true };
    parts.set(key, part);
    const person = { id: item.id, name: item.title, href: itemHref(item) };
    part.total += 1;
    if (!item.shut) part.shut = false;
    if (item.state === 'done') part.done += 1;
    else if (item.state === 'open' && !item.shut) part.turn.push(person);
    else part.wait.push(person);
  }
  for (const part of parts.values()) for (const list of [part.turn, part.wait]) list.sort((a, b) => a.name.localeCompare(b.name));
  return [...parts.values()];
}

/** The team row: how many reviews wait on the leader, a chip for each part, and the one person when there is only one. */
export type TeamCalls = { count: number; chips: { key: string; stage: string; count: number; href: string }[]; only: (TeamPerson & { stage: string }) | null };
export function teamCalls(parts: readonly TeamPart[], cycleId?: string): TeamCalls | null {
  const open = parts.filter((p) => p.turn.length > 0);
  if (!open.length) return null;
  const count = open.reduce((n, p) => n + p.turn.length, 0);
  const chips = open.map((p) => ({
    key: p.key, stage: p.stage, count: p.turn.length,
    href: `/performance/workspace?${new URLSearchParams({ ...(cycleId ? { cycle: cycleId } : {}), view: 'team', module: p.key.split('.')[0]!, stage: p.stage })}`,
  }));
  return { count, chips, only: count === 1 ? { ...open[0]!.turn[0]!, stage: open[0]!.stage } : null };
}

const VIEWS: readonly LeadView[] = ['dept', 'bu', 'bg', 'group'];

export function leadRows(items: readonly PerformanceWorkspaceItem[]): LeadRow[] {
  const groups = new Map<string, PerformanceWorkspaceItem[]>();
  for (const item of items) {
    if (item.kind !== 'calibration') continue;
    const key = `${item.view}.${item.stage}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const rows = [...groups].map(([key, list]): LeadRow => {
    const first = list[0]!;
    const open = list.filter((i) => i.state === 'open' && !i.shut);
    const state = open.length ? 'turn' : list.every((i) => i.state === 'done') ? 'done' : list.some((i) => i.shut) ? 'shut' : 'waiting';
    const count = first.stage === 'talent_box' ? open.length : open.reduce((n, i) => n + (i.pending ?? 0), 0);
    const days = (open[0] ?? list.find((i) => i.shut) ?? first).days;
    return { key, days, view: first.view as LeadView, stage: first.stage, state, count, href: `/performance/assessment/calibration/${(open[0] ?? first).id}` };
  });
  return rows.sort((a, b) => VIEWS.indexOf(a.view) - VIEWS.indexOf(b.view));
}
