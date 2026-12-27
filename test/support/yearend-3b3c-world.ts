import * as read from '../../packs/performance/onehr/yearend-tbox-round2-read-service';
import * as admin from '../../packs/performance/onehr/yearend-tbox-round2-admin-service';
import { MemoryRound2Store, type Round2Env, type Round2World } from '../../packs/performance/onehr/yearend-tbox-round2-service';
import { run as run2a, copy, type Case, type Ext, type World } from './yearend-3b3b-world';

// Year-End slice 3b-3 part 2b: the runner of the decorate / admin-toggle cases. It reuses 2a's world, seed and call options (yearend-3b3b-world.ts) and adds
// the two new argument kinds ($r2: a round-bg-view with its _marks keyed by int; $rs: the real tbRoundsForBg of the case's world, a unit field patched by hand)
// and the two functions. No vitest import: the sweep transpiles this file's text with the mutated service passed in.
export { copy, type Case };
export type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const PERIOD = 7;
function r2env(w: World): Round2Env {
  const st = w.c.stubs as { bg_names?: Record<string, string> };
  return {
    nowMyt: () => w.env.nowMyt(), activeCycleId: () => w.env.activeCycleId(), activePeriod: () => w.env.activePmPeriod(), companyShort: (c) => w.env.companyShort(c),
    displayBg: (b) => (b ? st.bg_names?.[b] || b : b), displayCompany: (b, c) => w.env.displayCompany(b, c), orgMap: () => ({}), resolve: (u, bg) => w.env.resolve(u as never, bg),
    superRemark: () => null,
  };
}
export function ext(svc: typeof admin, readSvc: typeof read = read): Ext {
  return {
    arg: async (a, w) => {
      if (!a || typeof a !== 'object' || Array.isArray(a) || Object.keys(a as object).length !== 1) return undefined;
      const k = Object.keys(a as object)[0];
      if (k === '$r2') {
        const spec = copy((a as Record<string, Row>).$r2);
        const marks = Object.fromEntries(Object.entries(spec.marks ?? {}).map(([i, v]) => [Number(i), v]));
        delete spec.marks;
        return { v: { ...spec, _marks: marks } };
      }
      if (k === '$rs') {
        const spec = (a as Record<string, Row>).$rs;
        const rs = await readSvc.tbRoundsForBg(w.store, w.env, spec.period ?? PERIOD, spec.bg);
        for (const [key, fields] of Object.entries((spec.patch ?? {}) as Record<string, Row>)) {
          const u = rs.units.find((x: Row) => x.key === key);
          if (!u) throw new Error(`no unit ${key}`);
          Object.assign(u, fields);
        }
        return { v: rs };
      }
      return undefined;
    },
    fn: async (name, w, args, a) => {
      if (name === '_tb_round_decorate') return { ret: await svc.tbRoundDecorate(w.store, a[1], a[2]) };
      if (name === '_tb_admin_round') {
        const r2s = new MemoryRound2Store(w.store.t as unknown as Round2World);
        return { ret: await svc.tbAdminRound(w.store, r2s, r2env(w), a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8]) };
      }
      return undefined;
    },
  };
}
export const run = (c: Case, seed: Record<string, Row[]>, svc: typeof admin = admin, readSvc: typeof read = read): Promise<unknown> => run2a(c, seed, undefined, ext(svc, readSvc));
