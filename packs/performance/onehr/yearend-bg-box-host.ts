// The BG CEO's Talent Box: the seat, checked on the server, and the whole group but its BG CEO, by group and unit.
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { loadCalibFacts } from './yearend-calib-facts';
import { asPerson, byName, leaderSeatsOf, NO_LOCK, partOn, patOf, RELEASED, withHost, type CalibWiring, type Host } from './yearend-calib-host';
import { bgceoBox, pmPopulation } from './yearend-calibration-unit-model';
import { dbRound2ReadStore } from './yearend-tbox-round2-read-db';
import { round2Refusal } from './yearend-tbox-round2-gate';
import type { R2Ctx, R2Ports, R2User } from './yearend-tbox-round2-model';
import { bgRefusals } from './yearend-bg-box-refusals';
import type { BoxDeps } from './yearend-talent-box-service';
import { properName } from './source-guards';
import { curveKeyForPct } from './source-rules';

type Row = Record<string, any>;

export interface BgSeatPick { seat: 'bg'; bg?: string }
export interface BgSeatOption { key: string; label: string; pick: BgSeatPick }

export const unitLockedByBg = (unit: string): string => `${unit} is locked — its people can't be moved now.`;

/** The viewer's own group, or every group with a BG CEO for the super admin. */
function bgSeats(h: Host): string[] {
  const own = leaderSeatsOf(h.users, h.w.onehr_ye_pm_group, h.viewerId, h.access.isSuper).bgCeoOf;
  const groups = h.access.isSuper ? h.users.map((u) => String(u.bgceo_bg ?? '')) : [own ?? ''];
  return [...new Set(groups.filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

async function round2Ports(tx: Tx, h: Host, bg: string): Promise<R2Ports> {
  const store = dbRound2ReadStore(tx, { tenantId: h.tenantId, bg, populationCounts: new Map() });
  const [rounds, joins] = await Promise.all([store.roundsOfBg(h.cycle.id, bg), store.joinRows()]);
  const no = (n: string) => (): never => { throw new Error(`port ${n} not loaded`); };
  return {
    nowMyt: () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 19).replace('T', ' '),
    joinRows: () => joins, rounds: (pid: number) => (pid === h.cycle.id ? rounds : no('rounds')()),
    activeCycleId: () => h.cycle.id, companyShort: () => null,
    displayCompany: (_bg: string, company: string) => String(properName(company as never)),
  } as unknown as R2Ports;
}

/** The BG CEO's box. Null without that seat for the group asked. */
export function withBgBoxDeps<T>(
  pick: BgSeatPick, wiring: CalibWiring,
  fn: (tx: Tx, deps: BoxDeps, options: BgSeatOption[]) => Promise<T>,
): Promise<T | null> {
  return withHost(async (tx, h) => {
    const groups = bgSeats(h);
    const bg = pick.bg === undefined ? groups[0] : groups.find((g) => g === pick.bg);
    if (!bg) return null;
    const inPopulation = pmPopulation(h.facts as never, h.targets as never) as unknown as (u: Row[]) => Row[];
    const pool = inPopulation(h.users.filter((u) => u.business_group === bg && bgceoBox(u))).sort(byName);
    const people = pool.map(asPerson);
    const unitOf = (id: number) => String(pool.find((u) => Number(u.id) === id)?.company ?? '');
    const closedEach = async (axis: string, those: readonly { id: number }[]) => {
      const ids = those.map((p) => p.id);
      const rows = ids.length ? (await tx.execute(sql`SELECT c.subject_id AS id, c.reason
        FROM app.onehr_ye_calib_closed(${h.cycle.id}::integer, ${axis}::text, 'bgceo'::text, ARRAY[${sql.join(ids.map((id) => sql`${id}`), sql`, `)}]::integer[]) c`)) as unknown as Row[] : [];
      const read = new Map(rows.map((r) => [Number(r.id), r.reason as string | null]));
      return new Map(ids.map((id) => {
        const why = read.get(id);
        // Not read is never open.
        const said = why === undefined || why === 'released' ? RELEASED
          : why === 'bg' ? unitLockedByBg(String(properName((unitOf(id) || bg) as never))) : null;
        return [id, said] as const;
      }));
    };
    let ports: R2Ports | null = null;
    const me = h.users.find((u) => Number(u.id) === h.viewerId);
    const user = { id: h.viewerId, role: h.access.isSuper ? 'admin' : me?.role ?? null, admin_bg: me?.admin_bg ?? null, bgceo_bg: me?.bgceo_bg ?? null } as R2User;
    const ctx = {
      business_group: bg, period: { id: h.cycle.id }, cycle_id: h.cycle.id, tier: 'bgceo', scope_key: bg,
      population: people.map((p) => ({ id: p.id, company: p.company, business_group: bg })),
    } as R2Ctx;
    const deps = {
      tenantId: h.tenantId, cycle: h.cycle, calcTx: h.calcTx, live: h.live, facts: loadCalibFacts,
      access: {
        isSuper: h.access.isSuper, viewerId: h.viewerId,
        module: (k: 'pm' | 'calibration') => partOn(h, k),
        leaderRefusal: (a: 'bg.move', c: { name: string | null; unitOut: null }) => h.access.leaderRefusal(a, c),
      },
      seatHeld: true, seat: 'bg', scopeKey: bg, memberKeys: [bg], people, pat: null, businessGroup: bg,
      closedByBg: async (axis: string, person?: { id: number }) =>
        (person ? (await closedEach(axis, [person])).get(person.id) ?? null : null),
      closedEach,
      windowClosed: (axis: string) => wiring.windowClosed ? wiring.windowClosed(axis) : h.dates.refusal('tb_bgceo'),
      joinReadOnly: null,
      moveRefusal: async (subjectId: number) => {
        ports ??= await round2Ports(tx, h, bg);
        return round2Refusal({ seat: 'bgceo', action: 'move', ports, user, ctx, subjectId });
      },
      releasedRefusal: () => Promise.resolve([...h.w.onehr_ye_result_release, ...h.w.onehr_ye_talent_release]
        .some((r) => Number(r.cycle_id) === h.cycle.id && people.some((p) => p.id === Number(r.subject_id))) ? RELEASED : null),
      waitingOn: () => Promise.resolve([]), lockedOnTalentBox: false,
      curveRefusal: wiring.curveRefusal ?? (() => Promise.resolve(NO_LOCK)), textRefusal: h.textRefusal,
    } as unknown as BoxDeps;
    deps.wholeRefusal = async () => {
      ports ??= await round2Ports(tx, h, bg);
      return round2Refusal({ seat: 'bgceo', action: 'wholeLock', ports, ctx });
    };
    Object.assign(deps, bgRefusals(tx, h, bg, () => deps, {
      curveKey: (_period, group, company) => curveKeyForPct(patOf(h, group, company)),
    }));
    return fn(tx, deps, groups.map((g) => ({ key: g, label: String(properName(g as never)), pick: { seat: 'bg' as const, bg: g } })));
  });
}
