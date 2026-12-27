import * as board from '../../packs/performance/onehr/yearend-release-board-service';
import type { BoardSeatHolder, BoardUser, ReleaseBoardPorts, ReleaseBoardStore, Stamp } from '../../packs/performance/onehr/yearend-release-board-service';
import { run as run5a, loadCases as lc, loadFixture as lf, norm, type Case, type Row, type WorldExt, type WorldEnv } from './yearend-5a-world';
import type { RealReplay } from './yearend-release-db';

// Year-End slice 5d: the result-release board rows over the 5a world. The oracle is scripts/onehr-parity/yearend_5d.py (its shims are the ports below, hook for hook).
// Shared by the replay (test/onehr-yearend-5d.test.ts) and the TS mutant sweep. No vitest import.
export { norm };
export type { Case, Row };
export const loadCases = (): Case[] => lc('5d');
export const loadFixture = () => lf('5d');

/** The board's store and ports over the case's world (slice 5e reads through the same). */
export function boardParts(env: WorldEnv) {
    const { t, st } = env;
    const stamps = (rows: Row[], cycleId: number, kind?: string): Stamp[] => rows.filter((r) => r.cycle_id === cycleId && (kind === undefined || r.kind === kind))
      .map((r) => ({ subject_id: r.subject_id as number, released_at: (r.released_at as string) ?? null }));
    const store: ReleaseBoardStore = {
      async resultReleases(c, k) { return stamps(t.result_releases, c, k); },
      async talentReleases(c) { return stamps(t.talent_releases, c); },
      async reportReleases(c) { return stamps(t.report_releases, c); },
      async leaderReleases(c, k) { return stamps(t.leader_releases, c, k); },
      async submittedRatingCounts(c) {
        const n = new Map<number, number>();
        for (const a of t.assignments) if (a.cycle_id === c && a.status === 'submitted' && Number(a.archived ?? 0) === 0) n.set(a.subject_id as number, (n.get(a.subject_id as number) ?? 0) + 1);
        return [...n].map(([subject_id, v]) => ({ subject_id, n: v }));
      },
      async userNames(ids) { const set = new Set(ids); return t.users.filter((u) => set.has(u.id as number)).map((u) => ({ id: u.id as number, full_name: (u.full_name as string) ?? null })); },
      async buceoSeatHolders() {
        const out: BoardSeatHolder[] = [];
        for (const s of t.buceo_seats) { const u = t.users.find((x) => x.id === s.user_id); if (u) out.push({ business_group: s.business_group as string, company: s.company as string, full_name: (u.full_name as string) ?? null, left_at: (u.left_at as string) ?? null }); }
        return out;
      },
    };
    const ports: ReleaseBoardPorts<{ ov: true }> = {
      async pmFinalOveralls(c, ids) { env.push('pmFinalOveralls', c, [...ids]); return { ov: true }; },
      async finalResult(u, c, kind, usePin, ovMap) {
        env.push('finalResult', u.id, c, kind, usePin, ovMap !== undefined);
        const got = (st.final as Record<string, Row> | undefined)?.[`${u.id}|${kind}`];
        return got ? ({ ...got } as never) : null;
      },
      minValid: () => (st.min_valid as number | undefined) ?? 3,
    };
    return { store, ports };
}

export const EXT: WorldExt = {
  suite: '5d',
  tables: ['buceo_seats', 'users'],
  shown: [],
  install(env: WorldEnv) {
    const parts = boardParts(env);
    const ports = parts.ports;
    const store: ReleaseBoardStore = env.real?.store ?? parts.store;
    const norm1 = (u: Row): BoardUser => ({ id: u.id as number, job_grade: (rawGrades.has(u.id as number) ? rawGrades.get(u.id as number) : u.job_grade) as number | string | null ?? null, manager_id: (u.manager_id as number) ?? null,
      hod_id: (u.hod_id as number) ?? null, business_group: (u.business_group as string) ?? null, company: (u.company as string) ?? null });
    return {
      async rows_for(a) {
        const users = (a[2] as number[]).map((i) => norm1(env.userRow(i)));
        const out = await board.resultReleaseRows(store, ports, a[0] as { id: number }, a[1] as { id: number }, users);
        return out.map((r) => ({ ...r, u: r.u.id }));
      },
    };
  },
};
// A text store hands the grade back as it was filed: the shared world applies INTEGER affinity (OneHR's column), so the service is given the case's own value.
let rawGrades = new Map<number, unknown>();
export const run = (c: Case, real?: RealReplay): Promise<unknown> => {
  rawGrades = new Map(((c.world.users ?? []) as Row[]).filter((u) => 'job_grade' in u).map((u) => [u.id as number, u.job_grade]));
  return run5a(c, EXT, real);
};
