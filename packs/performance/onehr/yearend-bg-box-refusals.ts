import { sql } from 'drizzle-orm';
import { properName } from './source-guards';
import { calibGroupMode, calibGroupModeFor, calibGroupModeKey, calibHasNoBgceo, calibNobgceoKey, gcChiefShare } from './yearend-calibration-group-model';
import { gcReadsOnlyMsg, talentCategory } from './yearend-talent-move-model';
import { ratioScopes } from './yearend-tbox-limits-service';
import { ratioSettingsFor } from './yearend-tbox-limits-model';
import { tbRatioMoveRefusal, type TbPorts, type TbRow } from './yearend-tbox-enforce-model';
import type { TbSettingsStore } from './yearend-tbox-limits-service';
import type { Host, Row, Tx } from './yearend-calib-host';
import type { BoxDeps, BoxPerson } from './yearend-talent-box-service';

/** The refusals only a BG CEO's box has. */
export type BgRefusals = Pick<BoxDeps, 'offlineRefusal' | 'superTake' | 'groupRefusal' | 'fullRefusal'>;

/** Where the unit's curve comes from; with none, a ratio that is on refuses rather than guesses. */
export interface BgRatioWiring { curveKey?: (periodId: number, bg: string, company: string) => string }

const NOT_A_MOVE = 'Nothing was changed.';
export const NO_RATIO = 'The talent status ratio is not set up for this lock, so it is refused.';
export const NO_LOCKED_R1_MOVE = `Group People's move on a locked Round 1 is not set up yet. ${NOT_A_MOVE}`;

const rowsOf = async (tx: Tx, query: ReturnType<typeof sql>): Promise<Row[]> => {
  const res: unknown = await tx.execute(query);
  return ((res as { rows?: Row[] }).rows ?? res) as Row[];
};

export function settingsStore(rows: readonly Row[]): TbSettingsStore {
  return {
    read: async (keys: string[], prefix: string) => rows
      .filter((r) => keys.includes(String(r.key)) || String(r.key).startsWith(prefix))
      .map((r) => ({ key: String(r.key), value: r.value as string })),
    write: async () => { throw new Error('read only'); },
    remove: async () => { throw new Error('read only'); },
  } as unknown as TbSettingsStore;
}

export function bgRefusals(tx: Tx, h: Host, bg: string, deps: () => BoxDeps, ratio: BgRatioWiring = {}): BgRefusals {
  const cycle = h.cycle.id;
  const settings = new Map(h.w.onehr_ye_app_setting.map((r) => [String(r.key), r.value as string]));
  const userOf = (id: number) => h.users.find((u) => Number(u.id) === id);
  const offline = new Set(h.w.onehr_ye_offline_result
    .filter((r) => Number(r.cycle_id) === cycle && r.scope === 'pmtm' && r.status === 'current')
    .map((r) => Number(r.subject_id)));

  const bgCeoSeats = () => {
    const seats = new Map<string, Set<number>>();
    for (const u of h.users) {
      const of = String(u.bgceo_bg ?? '').trim();
      if (!of || u.left_at || u.role === 'admin') continue;
      if (!seats.has(of)) seats.set(of, new Set());
      seats.get(of)!.add(Number(u.id));
    }
    return seats;
  };

  const ports: TbPorts = {
    calibJoin: (cid, group, company) => {
      const rows = h.w.onehr_ye_calib_unit_join.filter((r) => Number(r.cycle_id) === cid && r.business_group === group);
      const mine = rows.find((r) => r.company === company);
      if (!cid || !mine) return null;
      const members = rows.filter((r) => r.lead === mine.lead);
      return {
        lead: String(mine.lead), members: members.map((r) => String(r.company)),
        curve_of: (members.find((r) => r.curve_of)?.curve_of ?? null) as string | null,
      };
    },
    pmCurveKey: (periodId, group, company) => ratio.curveKey!(periodId, group, company),
    curvePass: () => [],
    buLocks: () => [],
    buLabel: (_bg, company) => String(properName(company as never)),
    resolve: () => null,
    countedRows: () => [],
  };

  return {
    offlineRefusal: (subjectId, name) => (offline.has(subjectId)
      ? `${name || 'This person'} was rated offline by Group People, so they show on the Talent Box as a record only and can't be moved here. ${NOT_A_MOVE}`
      : null),

    groupRefusal: async (subjectId, name) => {
      const [member] = await rowsOf(tx, sql`SELECT group_id FROM onehr_ye_pm_group_member
        WHERE tenant_id = ${h.tenantId} AND subject_id = ${subjectId}
          AND group_id IN (SELECT id FROM onehr_ye_pm_group) ORDER BY id LIMIT 1`);
      const subject = userOf(subjectId);
      if (!member || !subject) return null;
      const gid = Number(member.group_id);
      const mode = calibGroupModeFor(gid, calibGroupMode(settings.get(calibGroupModeKey(gid))),
        settings.get(calibNobgceoKey(gid)) === '1', calibHasNoBgceo(bgCeoSeats(), String(subject.business_group ?? ''), subjectId));
      return gcChiefShare(mode) < 100 ? null : gcReadsOnlyMsg(name, 'their calibration group');
    },

    superTake: async (subjectId) => {
      const company = String(userOf(subjectId)?.company ?? '');
      if (!company) return null;
      const locked = await rowsOf(tx, sql`SELECT 1 FROM onehr_ye_bu_lock
        WHERE tenant_id = ${h.tenantId} AND cycle_id = ${cycle} AND business_group = ${bg} AND company = ${company}`);
      if (!locked.length && !(await bothLocked(tx, cycle, bg, deps().people.map((p) => p.id)))) return null;
      const rounds = await rowsOf(tx, sql`SELECT company, locked_at, actual_pct FROM onehr_ye_tb_round
        WHERE tenant_id = ${h.tenantId} AND cycle_id = ${cycle} AND business_group = ${bg}`);
      const join = ports.calibJoin(cycle, bg, company);
      const unit = rounds.filter((r) => (join?.members ?? [company]).includes(String(r.company)));
      if (unit.some((r) => r.locked_at)) return "This unit's Round 2 is locked, so its bands can't be moved.";
      if (unit.some((r) => r.actual_pct !== null && r.actual_pct !== undefined)) {
        return 'Round 1 is locked as a record now the actual PAT is in: move people on Round 2.';
      }
      if (await deps().releasedRefusal?.()) return "Results for this unit are released, so its bands can't be moved.";
      return NO_LOCKED_R1_MOVE;
    },

    fullRefusal: async (subjectId, perf, potential, people: BoxPerson[]) => {
      const sc = await ratioScopes(settingsStore(h.w.onehr_ye_app_setting), 'bg');
      const rows: TbRow[] = people.map((p) => ({
        user: { id: String(p.id), company: p.company }, perf_band: p.pm.band, pot_band: p.pot.band,
        category: talentCategory(p.pm.band, p.pot.band),
      }));
      const row = rows.find((r) => r.user.id === String(subjectId));
      if (!row || !sc.master) return null;
      const cat = talentCategory(perf, potential);
      if (!cat || (cat === row.category && row.perf_band && row.pot_band)) return null;
      const unit = ports.calibJoin(cycle, bg, String(row.user.company))?.lead ?? String(row.user.company);
      if (!ratioSettingsFor(sc, bg, unit).on) return null;
      if (!ratio.curveKey) return NO_RATIO;
      return tbRatioMoveRefusal(ports, sc, { business_group: bg, period: { id: cycle }, cycle_id: cycle }, 'bgceo',
        rows, String(subjectId), perf, potential) || null;
    },
  };
}

async function bothLocked(tx: Tx, cycle: number, bg: string, ids: number[]): Promise<boolean> {
  if (!ids.length) return false;
  const list = sql`ARRAY[${sql.join(ids.map((id) => sql`${id}`), sql`, `)}]::integer[]`;
  for (const axis of ['pm', 'pot']) {
    const [row] = await rowsOf(tx, sql`SELECT app.onehr_ye_bg_tbox_locked(${cycle}::integer, ${axis}::text, ${bg}::text, ${list}) AS locked`);
    if (row?.locked !== true) return false;
  }
  return true;
}
