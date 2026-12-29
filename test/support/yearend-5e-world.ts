import * as board from '../../packs/performance/onehr/yearend-release-board-service';
import { ReleaseAbort } from '../../packs/performance/onehr/yearend-result-release-service';
import type { ReleaseViewPorts, ReleaseViewStore, ViewCycle, ViewUser } from '../../packs/performance/onehr/yearend-release-board-service';
import { boardParts } from './yearend-5d-world';
import { run as run5a, loadCases as lc, loadFixture as lf, norm, type Case, type Row, type WorldExt, type WorldEnv } from './yearend-5a-world';
import type { RealReplay } from './yearend-release-db';

// Year-End slice 5e: the release board's GET over the 5d world. The oracle is scripts/onehr-parity/yearend_5e.py (its shims are the ports below, hook for hook).
// Shared by the replay (test/onehr-yearend-5e.test.ts) and the TS mutant sweep. No vitest import.
export { norm };
export type { Case, Row };
export const loadCases = (): Case[] => lc('5e');
export const loadFixture = () => lf('5e');

const num = (v: unknown): number => (v === null || v === undefined ? -Infinity : (v as number)); // SQLite: NULL sorts last under DESC
const code = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export const EXT: WorldExt = {
  suite: '5e',
  tables: ['buceo_seats', 'users', 'chair_locks'],
  shown: [],
  install(env: WorldEnv) {
    const { t, st, push } = env;
    const parts = boardParts(env);
    const cyc = (r: Row | undefined): ViewCycle | null => (r ? { id: r.id as number, name: r.name as string, is_active: (r.is_active as number) ?? null } : null);
    const byId = () => [...t.cycles].sort((a, b) => (a.id as number) - (b.id as number));
    const viewUser = (u: Row): ViewUser => ({ id: u.id as number, job_grade: (u.job_grade as number | string) ?? null, manager_id: (u.manager_id as number) ?? null, hod_id: (u.hod_id as number) ?? null,
      business_group: (u.business_group as string) ?? null, company: (u.company as string) ?? null, department: (u.department as string) ?? null,
      full_name: u.full_name as string, employee_id: (u.employee_id as string) ?? null, email: (u.email as string) ?? null });
    const fake: ReleaseViewStore = {
      ...parts.store,
      async periodsNewestFirst() {
        return byId().sort((a, b) => (num(b.year) - num(a.year)) || (num(b.half) - num(a.half)) || 0).map((r) => cyc(r)!);
      },
      async cycleById(id) { return cyc(t.cycles.find((r) => r.id === id)); },
      async cycleByName(name) { return cyc(byId().find((r) => r.name === name)); },
      async activePeriod() { return cyc(byId().find((r) => r.is_active === 1)); },
      async releasePopulation(cycleId, withChairLocked) {
        const pop = st.pop as number[] | undefined;
        const locked = new Set(t.chair_locks.filter((l) => l.cycle_id === cycleId).map((l) => l.subject_id));
        return t.users.filter((u) => pop === undefined || pop.includes(u.id as number)
          || (withChairLocked && u.role !== 'admin' && (u.left_at ?? null) === null && Number(u.is_demo ?? 0) === 0 && locked.has(u.id)))
          .sort((a, b) => code(a.full_name as string, b.full_name as string)).map(viewUser);
      },
    };
    const store: ReleaseViewStore = env.real?.store ?? fake;
    const ports: ReleaseViewPorts<{ ov: true }, unknown, unknown> = {
      ...parts.ports,
      chairOn: () => !!st.chair,
      // The oracle records that people_sql == calibration_population_sql(); the port has no such argument, so the `true` here is hard-coded and TS verifies
      // nothing about it (the real adapter's contract, on the port). Same for releasePopulation's chair-half exclusions above: they are this fake's own.
      async filterRows(meId, endpoint, params) { push('adminFilterRows', meId, endpoint, [...params], true, []); return ['frows']; },
      async releaseEmailWho(rows) {
        push('releaseEmailWho', rows.map((r) => r.u.id));
        return { reach: new Map([[rows[0].u.id, new Map([[99, ['pm']]])]]), who: new Map([[99, ['Lead', true] as [string, boolean]]]) };
      },
      // lands a tick later: a board that does not await it records the kick after the reads that follow
      async outboxKick() { await new Promise((r) => setTimeout(r, 0)); push('outboxKick'); },
      async midYear(c) { push('midYear', c); return !!st.mid; },
      async hasPotential(c) { push('hasPotential', c); return !!(st.has_potential ?? true); },
      async showPotentialBand() { return !!st.show_band; },
      async viewedCycle() { const v = (st.viewed ?? 8) as number; return v ? cyc(t.cycles.find((r) => r.id === v)) : null; },
      mailerConfigured: () => !!(st.mail_on ?? true),
      async outboxStatus() { return st.outbox ?? { queued: 0 }; },
      async ghReleaseCtx() { return st.gh ?? { gh: 1 }; },
    };
    return {
      async view_for(a, cl) {
        const u = t.users.find((x) => x.id === (cl as Row).me); // the actor `current_user()` answers: none = signed out
        const me = u ? { id: u.id as number, role: u.role as string, admin_bg: (u.admin_bg as string) ?? null } : null;
        const r = await board.talentReleaseView(store, ports, me, a[0] as Record<string, string>);
        if (r.aborted !== undefined) throw new ReleaseAbort(r.aborted); // the world records it as the oracle's abort
        if (r.periods === undefined) return r;
        const ident = (c: ViewCycle | null) => (c ? { id: c.id, name: c.name, is_active: c.is_active } : null);
        const shownUser = (u: ViewUser) => ({ id: u.id, full_name: u.full_name, employee_id: u.employee_id, email: u.email, department: u.department, job_grade: u.job_grade });
        const ctx: Row = {
          periods: r.periods.map(ident), period: ident(r.period), cyc: ident(r.cyc), rows: r.rows.map((x) => ({ ...x, u: shownUser(x.u) })),
          mid_year: r.midYear, no_pot: r.noPot, show_band: r.showBand, settings_next: `/${r.settingsNext}`, counts: r.counts, fstatus: r.fstatus, fbg: r.fbg, fbu: r.fbu, fdept: r.fdept,
          bgs: r.bgs, bus: r.bus, frows: r.frows, kinds: r.kinds.map((k) => [...k]), label_names: r.labelNames, top_cyc: ident(r.topCyc), mail_on: r.mailOn,
          lead_reach: Object.fromEntries([...r.leadReach].map(([k, v]) => [String(k), Object.fromEntries([...v].map(([i, x]) => [String(i), x]))])),
          lead_who: Object.fromEntries([...r.leadWho].map(([k, v]) => [String(k), v])), outbox: r.outbox, gh_release: r.ghRelease,
        };
        return { template: 'admin_talent_release.html', keys: Object.keys(ctx).sort(), ctx };
      },
    };
  },
};
export const run = (c: Case, real?: RealReplay): Promise<unknown> => run5a(c, EXT, real);
