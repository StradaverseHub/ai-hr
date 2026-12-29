import * as pinSvc from '../../packs/performance/onehr/yearend-result-pin-service';
import type { RepinHooks, PinOrg, PinRow } from '../../packs/performance/onehr/yearend-result-pin-service';
import * as relSvc from '../../packs/performance/onehr/yearend-result-release-service';
import type { ReleaseStore, ReleasePorts, RelCycle, RelUser, ReleaseRedirect } from '../../packs/performance/onehr/yearend-result-release-service';
import { parseWhen, type R2Ports, type R2Row } from '../../packs/performance/onehr/yearend-tbox-round2-model';
import { fmtSec } from './yearend-4a-world';
import { buildTables, norm, DEFAULT_NOW, type Row, type Call } from './yearend-4d-world';
import { loadCases, loadFixture, type Case } from './yearend-4e-world';
import type { RealReplay } from './yearend-release-db';

// Year-End slice 5a: the world -> PinStore adapter and the case runner for the result pin, its unpin / repin / org freeze and the release holds. Shared by the
// replay (test/onehr-yearend-5a.test.ts) and the TS mutant sweep. No vitest import. The world is the oracle's (scripts/onehr-parity/yearend_5a.py).
export { loadCases, loadFixture, norm };
export type { Case, Row, Call };
const HOUR = 3600_000;
const copy = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const cmp = (a: unknown, b: unknown): number => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);
const TABLES = ['result_pins', 'rating_records', 'leader_releases', 'result_releases', 'talent_releases', 'pm_calibration_group_members', 'tb_rounds', 'calib_unit_joins', 'report_releases', 'assignments', 'activity_log', 'cycles'];
const SHOWN: [string, string[]][] = [['result_pins', ['cycle_id', 'subject_id', 'kind']], ['rating_records', ['cycle_id', 'subject_id']], ['leader_releases', ['cycle_id', 'subject_id', 'kind']],
  ['result_releases', ['cycle_id', 'subject_id', 'kind']], ['talent_releases', ['cycle_id', 'subject_id']],
  ['report_releases', ['cycle_id', 'subject_id']], ['activity_log', ['id']]];
const R2_COLS = ['id', 'period_id', 'cycle_id', 'business_group', 'company', 'forecast_pct', 'actual_pct', 'curve_before', 'curve_after', 'r1_taken_at', 'actual_set_at', 'actual_set_by', 'actual_remark', 'mode', 'opened_at', 'opened_by', 'remark', 'due_at', 'cleared_bg_lock', 'emailed_at', 'reminded_at', 'locked_at', 'locked_by'];

/** A later slice's extension of this world (5c: the release e-mail queue): its fixture suite, extra tables, the tables it shows and the functions it adds. */
export interface WorldEnv { real?: RealReplay; t: Record<string, Row[]>; st: Record<string, any>; store: ReleaseStore; rp: ReleasePorts; nowUtc: string; userRow: (id: number) => Row; push: (...h: unknown[]) => void; call: () => Call } // eslint-disable-line @typescript-eslint/no-explicit-any
export interface WorldExt { suite: string; tables: string[]; shown: [string, string[]][]; install: (env: WorldEnv) => Record<string, (a: unknown[], cl: Call) => Promise<unknown>> }

export async function run(c: Case, ext?: WorldExt, real?: RealReplay): Promise<unknown> {
  const seed = loadFixture(ext?.suite).seed;
  const t = buildTables(c as never, seed);
  for (const k of [...TABLES, ...(ext?.tables ?? [])]) t[k] = t[k] ?? [];
  const missing = new Set<string>();
  const st = (c.stubs ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const nowMyt = st.now ?? DEFAULT_NOW;
  const nowUtc = fmtSec((parseWhen(nowMyt) as number) - 8 * HOUR);
  let hooks: unknown[][] = [];
  let dirty = false;
  const live = (n: string): Row[] => { if (missing.has(n)) throw Object.assign(new Error(`no such table: ${n}`), { name: 'OperationalError' }); return t[n]; };
  const same = (a: Row, cy: number, sid: number): boolean => a.cycle_id === cy && a.subject_id === sid;
  const fake: ReleaseStore = {
    async pin(cy, sid, kind) { const r = t.result_pins.find((x) => same(x, cy, sid) && x.kind === kind); return r ? (r as unknown as PinRow) : null; },
    async anyPin(cy, sid) { return t.result_pins.some((x) => same(x, cy, sid)); },
    async insertPin(cy, sid, kind, band, stage, org, detail) {
      dirty = true;
      if (t.result_pins.some((x) => same(x, cy, sid) && x.kind === kind)) return;
      t.result_pins.push({ cycle_id: cy, subject_id: sid, kind, band, stage, business_group: org.business_group, company: org.company, hod_id: org.hod_id, group_id: org.group_id, detail });
    },
    async updatePin(cy, sid, kind, band, stage, detail) { dirty = true; for (const r of t.result_pins.filter((x) => same(x, cy, sid) && x.kind === kind)) Object.assign(r, { band, stage, detail }); },
    async updateTalentPin(cy, sid, band, detail) { dirty = true; for (const r of t.result_pins.filter((x) => same(x, cy, sid) && x.kind === 'talent')) Object.assign(r, { band, detail }); },
    async orgNow(sid): Promise<PinOrg> {
      const u = t.users.find((x) => x.id === sid); const g = t.pm_calibration_group_members.filter((x) => x.subject_id === sid).sort((x, y) => (y.group_id as number) - (x.group_id as number))[0];
      return { business_group: u ? (u.business_group as string) ?? null : null, company: u ? (u.company as string) ?? null : null, hod_id: u ? (u.hod_id as number) ?? null : null, group_id: g ? (g.group_id as number) : null };
    },
    async recordExists(cy, sid) { return live('rating_records').some((x) => same(x, cy, sid)); },
    async freezeRecord(cy, sid) { live('rating_records'); dirty = true; for (const r of t.rating_records.filter((x) => same(x, cy, sid) && (x.org_frozen_at ?? null) === null)) r.org_frozen_at = nowUtc; },
    async deleteUnreleasedPins(cy, kind, ids) {
      dirty = true; const set = new Set(ids);
      const held = (p: Row): boolean => t.leader_releases.some((l) => same(l, cy, p.subject_id as number) && l.kind === p.kind)
        || (kind === 'talent' ? t.talent_releases.some((e) => same(e, cy, p.subject_id as number)) : t.result_releases.some((e) => same(e, cy, p.subject_id as number) && e.kind === p.kind));
      t.result_pins = t.result_pins.filter((p) => !(p.cycle_id === cy && p.kind === kind && set.has(p.subject_id as number) && !held(p)));
    },
    async clearFreezeWithoutPins(cy, ids) {
      live('rating_records'); dirty = true; const set = new Set(ids);
      for (const r of t.rating_records.filter((x) => x.cycle_id === cy && (x.frozen_at ?? null) === null && (x.org_frozen_at ?? null) !== null && set.has(x.subject_id as number)
        && !t.result_pins.some((p) => p.cycle_id === cy && p.subject_id === x.subject_id))) r.org_frozen_at = null;
    },
    async releasedPm(cy, ids) {
      const set = new Set(ids);
      return [...new Set([...t.result_releases.filter((r) => r.cycle_id === cy && r.kind === 'pm' && set.has(r.subject_id as number)), ...t.leader_releases.filter((r) => r.cycle_id === cy && ['pm', 'talent'].includes(r.kind as string) && set.has(r.subject_id as number))].map((r) => r.subject_id as number))];
    },
    async rounds(pid) { return t.tb_rounds.filter((r) => r.period_id === pid).map((r) => Object.fromEntries(R2_COLS.map((k) => [k, r[k] ?? null])) as unknown as R2Row); },
    // ---- slice 5b: the release route's store
    async cycleById(id) { const r = t.cycles.find((x) => x.id === id); return r ? ({ id: r.id, name: r.name } as RelCycle) : null; },
    async cycleByName(name) { const r = [...t.cycles].sort((a, b) => (a.id as number) - (b.id as number)).find((x) => x.name === name); return r ? ({ id: r.id, name: r.name } as RelCycle) : null; },
    async activePeriod() { const r = [...t.cycles].sort((a, b) => (a.id as number) - (b.id as number)).find((x) => x.is_active === 1); return r ? ({ id: r.id, name: r.name } as RelCycle) : null; },
    // the service gets the case's own raw job_grade, not buildTables' integer-affinity one: the store contract (asStoredGrade) is the service's to apply
    async nonAdminUsers(ids) { return t.users.filter((u) => ids.includes(u.id as number) && u.role !== 'admin').sort((a, b) => (a.id as number) - (b.id as number)).map((u) => { const raw = (c.world.users ?? []).find((r) => r.id === u.id); return raw && 'job_grade' in raw ? { ...u, job_grade: raw.job_grade } : u; }) as unknown as RelUser[]; },
    async submittedCounts(cy, ids) {
      const m = new Map<number, number>();
      for (const a of t.assignments) if (a.cycle_id === cy && (a.status ?? 'pending') === 'submitted' && (a.archived ?? 0) === 0 && ids.includes(a.subject_id as number)) m.set(a.subject_id as number, (m.get(a.subject_id as number) ?? 0) + 1);
      return m;
    },
    async deleteReportReleases(cy, ids) { dirty = true; t.report_releases = t.report_releases.filter((r) => !(r.cycle_id === cy && ids.includes(r.subject_id as number))); },
    async upsertReportRelease(cy, sid, by) { dirty = true; const r = t.report_releases.find((x) => same(x, cy, sid)); if (r) r.released_by = by; else t.report_releases.push({ cycle_id: cy, subject_id: sid, released_by: by }); },
    async employeeReleased(kind, cy, ids) { const rows = kind === 'talent' ? t.talent_releases : t.result_releases.filter((r) => r.kind === kind); return new Set(rows.filter((r) => r.cycle_id === cy && ids.includes(r.subject_id as number)).map((r) => r.subject_id as number)); },
    async deleteEmployeeReleases(kind, cy, ids) {
      dirty = true; const gone = (r: Row): boolean => r.cycle_id === cy && ids.includes(r.subject_id as number);
      if (kind === 'talent') t.talent_releases = t.talent_releases.filter((r) => !gone(r)); else t.result_releases = t.result_releases.filter((r) => !(r.kind === kind && gone(r)));
    },
    async deleteLeaderReleases(cy, kind, ids) { dirty = true; t.leader_releases = t.leader_releases.filter((r) => !(r.cycle_id === cy && r.kind === kind && ids.includes(r.subject_id as number))); },
    async leaderReleasedIds(kind, cy) { return cy ? new Set(t.leader_releases.filter((r) => r.cycle_id === cy && r.kind === kind).map((r) => r.subject_id as number)) : new Set<number>(); },
    async insertLeaderRelease(cy, sid, kind, by) { dirty = true; if (!t.leader_releases.some((r) => same(r, cy, sid) && r.kind === kind)) t.leader_releases.push({ cycle_id: cy, subject_id: sid, kind, released_by: by }); },
    async insertEmployeeRelease(kind, cy, sid, by) {
      dirty = true;
      if (kind === 'talent') { if (!t.talent_releases.some((r) => same(r, cy, sid))) t.talent_releases.push({ cycle_id: cy, subject_id: sid, released_by: by }); }
      else if (!t.result_releases.some((r) => same(r, cy, sid) && r.kind === kind)) t.result_releases.push({ cycle_id: cy, subject_id: sid, kind, released_by: by });
    },
    async commit() { dirty = false; },
    async logActivity(userId, action, detail, target) { t.activity_log.push({ id: t.activity_log.reduce((m, r) => Math.max(m, r.id as number), 0) + 1, user_id: userId, action, detail, target_user_id: target }); },
  };
  // Over a real store (the Postgres replay) the writes still mark `dirty`, as the fake's do.
  const WRITES = /^(insert|update|delete|freeze|clear|upsert)/;
  const store: ReleaseStore = !real ? fake : new Proxy(fake, { get: (_f, key: keyof ReleaseStore) => (...args: unknown[]) => {
    if (key === 'commit') dirty = false; else if (WRITES.test(key)) dirty = true;
    return (real.store[key] as (...a: unknown[]) => unknown)(...args);
  } });
  const hk: RepinHooks = {
    invalidate() {},
    async finalResult(subject, cy, kind, usePin, ovMap) { hooks.push(['finalResult', subject.id, cy, kind, usePin, ovMap !== undefined && ovMap !== null]); return st.final?.[`${subject.id}|${kind}`] ?? null; },
    async talentStatus(subject, cy) { hooks.push(['talentStatus', subject.id, cy, false]); return st.talent?.[String(subject.id)] ?? null; },
    async ratingRefresh(cy, ids, event) {
      hooks.push(['ratingRefresh', cy, [...ids].sort((a, b) => a - b), event, null, null]);
      if (st.refresh_creates) { dirty = true; for (const i of ids) { if (real) await real.createRecord(cy, i, `E${i}`); else if (!t.rating_records.some((x) => same(x, cy, i))) t.rating_records.push({ cycle_id: cy, subject_id: i, employee_id: `E${i}` }); } }
    },
    warn(m) { hooks.push(['warn', m]); },
  };
  const R2: R2Ports = {
    nowMyt: () => nowMyt, hasRequestContext: () => false, joinRows: () => t.calib_unit_joins.map((r) => ({ curve_of: null, ...r })) as never,
    rounds: (pid: number) => t.tb_rounds.filter((r) => r.period_id === pid).map((r) => Object.fromEntries(R2_COLS.map((k) => [k, r[k] ?? null])) as unknown as R2Row),
    displayCompany: (_bg: string, co: string) => co, displayBg: (b: string) => b, companyShort: () => null,
  } as unknown as R2Ports;

  const rp: ReleasePorts = {
    ...hk,
    flash(m, c) { hooks.push(['flash', m, c]); },
    async pmFinalOveralls(cy, ids) { hooks.push(['pmFinalOveralls', cy, [...ids]]); return { ov: true }; },
    roundHold: (pid, subs) => pinSvc.tbRoundReleaseHold(store, R2, pid, subs as never),
    minValid: () => (st.min_valid as number | undefined) ?? 3,
    async emailQueue(period, cyc, done, to) { hooks.push(['emailQueue', period.id, cyc.id, Object.fromEntries(done), to]); return st.email ? { ...st.email } : null; },
    waveRules: () => ({ size: (st.wave_size as number | undefined) ?? 200, gap: 30 }),
    outboxPerMin: 30,
    canAccess: () => (st.access as boolean | undefined) ?? true,
    async viewedCycle() { const v = (st.viewed as number | undefined) ?? 8; return v ? store.cycleById(v) : null; },
    safeNext: () => '/next',
  };
  const url = (r: ReleaseRedirect): string => ('next' in r ? r.next : `/admin_talent_release${Object.entries(r.back).filter(([, v]) => v !== null).length ? '?' : ''}${Object.entries(r.back).filter(([, v]) => v !== null).map(([k, v]) => `${k}=${v}`).join('&')}`);
  const FILL: Record<string, Row> = { rating_records: { org_frozen_at: null }, leader_releases: { released_by: null }, result_releases: { released_by: null }, talent_releases: { released_by: null } };
  const dump = (): Row => {
    const out: Row = {};
    for (const [name, key] of [...SHOWN, ...(ext?.shown ?? [])]) {
      if (missing.has(name)) { out[name] = [{ missing: true }]; continue; }
      const rs = [...t[name]].sort((a, b) => { for (const k of key) { const d = cmp(a[k], b[k]); if (d) return d; } return 0; });
      if (rs.length) out[name] = rs.map((r) => { const { created_at: _c, pinned_at: _p, released_at: _r, ...rest } = { ...(FILL[name] ?? {}), ...r }; void _c; void _p; void _r; if (name === 'rating_records') { const { cycle_id, subject_id, employee_id, org_frozen_at } = rest as Row; return { cycle_id, subject_id, employee_id, org_frozen_at }; } return rest; });
    }
    return out;
  };
  const userRow = (id: number): Row => ({ ...(t.users.find((u) => u.id === id) as Row) });
  const arg = (a: unknown): unknown => (a && typeof a === 'object' && !Array.isArray(a) && '$user' in (a as object) ? userRow((a as Row).$user as number) : a && typeof a === 'object' && !Array.isArray(a) && '$db' in (a as object) ? '$db' : copy(a));

  let curCall: Call = c.calls[0];
  const extFns = ext ? ext.install({ real, t, st, store, rp, nowUtc, userRow, push: (...h) => { hooks.push(h); }, call: () => curCall }) : {};
  const out: unknown[] = [];
  if (real) await real.seed(t, st, nowUtc);
  const shown = [...SHOWN, ...(ext?.shown ?? [])].map(([name]) => name);
  for (const cl of c.calls) {
    curCall = cl;
    const cs = (cl as Row).stubs as Row | undefined; if (cs) Object.assign(st, cs);
    hooks = []; dirty = false;
    const a = (cl.args ?? []).map(arg).filter((x) => x !== '$db');
    let res: Row;
    const answer = async (): Promise<unknown> => {
      let ret: unknown;
      if ('exec' in cl) { const m = /^DROP TABLE (\w+)$/.exec(cl.exec as string); if (!m) throw new Error(`unsupported statement: ${cl.exec}`); missing.add(m[1]); ret = 'exec'; }
      else {
        switch (cl.fn) {
          case '_result_pin': ret = await pinSvc.resultPin(store, hk, a[0] as number, a[1] as never, a[2] as string, a[3]); hooks.push(['txOpen', dirty]); break;
          case '_result_unpin_if_unreleased': ret = await pinSvc.resultUnpinIfUnreleased(store, a[0] as number, a[1] as unknown[], a[2] as string); hooks.push(['txOpen', dirty]); break;
          case '_result_repin': ret = await pinSvc.resultRepin(store, hk, a[0] as number, a[1] as never, a[2] as string[], a[3] as boolean); hooks.push(['txOpen', dirty]); break;
          case '_repin_axes': ret = [...pinSvc.repinAxes(a[0] as string)]; break;
          case '_release_ids': ret = [...(await pinSvc.pmReleaseHold(store, a[0] as number, a[1] as number[]))].sort((x, y) => x - y); break;
          case '_hold_ids': { const r = await pinSvc.pmCalibrationHold(store, a[0] as number, (a[1] as number[]).map((i) => ({ id: i })), a[2] as boolean); ret = Object.fromEntries(Object.entries(r)); break; }
          case '_round_hold': ret = await pinSvc.tbRoundReleaseHold(store, R2, a[0] as number, (a[1] as number[]).map((i) => userRow(i)) as never); break;
          case '_rel_post': case '_rel_one': {
            const form = a[0] as Row; const args = (cl.fn === '_rel_post' ? a[1] : {}) as Row;
            const req = { values: { ...form, ...args }, form, formIds: Array.isArray(form.ids) ? (form.ids as unknown[]) : form.ids === undefined ? [] : [form.ids] };
            const u = t.users.find((x) => x.id === (cl as Row).me);   // the actor `current_user()` answers: none = signed out
            const me = u ? { id: u.id as number, role: (u.role as string) ?? null, admin_bg: (u.admin_bg as string) ?? null } : null;
            const r = await (cl.fn === '_rel_post' ? relSvc.adminTalentRelease : relSvc.adminRelease)(store, rp, me, req);
            ret = { redirect: url(r) }; break;
          }
          default: { const f = extFns[cl.fn as string]; if (!f) throw new Error(`unknown fn ${cl.fn}`); ret = await f(a, cl); }
        }
      }
      return ret;
    };
    try {
      const ret = real ? await real.call(answer) : await answer();
      if (real) await real.read(t, shown);
      res = { ret: ret === undefined ? null : ret };
    } catch (e) {
      if (real) await real.read(t, shown);
      if (e instanceof relSvc.ReleaseAbort) { res = { raised: 'Abort', code: e.code }; res.hooks = hooks; res.txOpen = false; res.tables = dump(); out.push(norm(res)); continue; }
      const n = (e as Error).name !== 'Error' ? (e as Error).name : (e as Error).message;
      if (['KeyError', 'TypeError', 'ValueError', 'ZeroDivisionError', 'AttributeError', 'RuntimeError'].includes(n)) res = { raised: n };
      else throw e;
    }
    res.hooks = hooks; res.txOpen = false; res.tables = dump();
    out.push(norm(res));
  }
  return { calls: out };
}
