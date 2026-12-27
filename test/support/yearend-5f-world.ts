import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { localPath } from '../../packs/performance/onehr/yearend-release-route';
import * as v from '../../packs/performance/onehr/yearend-viewed-cycle';

// Year-End slice 5f: the oracle's cases (scripts/onehr-parity/yearend_5f.py) over the pure viewed-cycle rules and `localPath`. No vitest import.
export interface Case { id: string; guards: string[]; cycles?: v.CycleRec[]; user?: { role: string } | null; session?: number | null; setting?: string | null; next?: string }
const read = <T,>(p: string): T => JSON.parse(readFileSync(resolve(__dirname, '../../scripts/onehr-parity', p), 'utf8')) as T;
export const loadCases = (): Case[] => read<{ cases: Case[] }>('cases-yearend-5f.json').cases;
export const loadExpected = (): Map<string, unknown> => new Map(read<{ results: { id: string; expected: unknown }[] }>('fixtures/yearend-5f-f17ddf0.json').results.map((r) => [r.id, r.expected]));

export function run(c: Case): unknown {
  if (c.next !== undefined) return { path: localPath(c.next, '/admin/subjects') };
  const cycles = c.cycles ?? []; const user = c.user ?? null; const session = c.session ?? null; const setting = c.setting ?? null;
  const id = (x: { id: number } | null): number | null => x?.id ?? null;
  return {
    viewed: id(v.viewedCycle(cycles, session)), active: id(v.activeCycle(cycles)), lastClosed: id(v.lastClosedCycle(cycles)),
    config: id(v.configCycle(cycles, user, session)), minValid: v.minValid(cycles, user, session, setting), defaultMinValid: v.defaultMinValid(setting),
  };
}
