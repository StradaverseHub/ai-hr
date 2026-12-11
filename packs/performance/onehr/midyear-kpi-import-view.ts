/**
 * Mid-Year slice 13d: the KPI targets import's views, OneHR's `_kti_load` (48114) and `_kti_view` (48269) at cc994df2.
 *
 * Only these two are ported here. The helpers they call (`ktiChangesFp`, `ktiChoice`, `ktiChoiceLabel`, `ktiNewPlan`, `ktiUndecided`,
 * `ktiRouting`, `ktiAfter`, `ktiTargetSig`, `ktiSigId`) are slice 8's, in `midyear-kpi-import-model.ts`, and are imported, never copied.
 * Not here: `_kti27_*` (2027 mode) is its own later slice.
 *
 * Nothing touches the database. The kept upload and the three upstream owners are typed hooks (`LoadHooks`); a caller passes the SAME
 * objects along (records -> check, chk -> classify / quality / matches, cls -> quality / matches), as OneHR does.
 */
import { createHash } from 'node:crypto';
import {
  ktiAfter, ktiChangesFp, ktiChoice, ktiChoiceLabel, ktiNewPlan, ktiRouting, ktiSigId, ktiTargetSig, ktiUndecided,
  type Rec,
} from './midyear-kpi-import-model';
import { pyTruthy } from './source-rules';

/** What a Python `dict[...]` miss raises; the port throws it where OneHR raises `KeyError`. */
export class KeyError extends Error {}

export type Classification = { current: Map<number, Rec> } & Rec;
export type LoadHooks = {
  /** `_imp_staged(KTI_KIND, me, token)`: the kept upload, or null. */
  staged: (kind: string, me: Rec, token: string) => { meta: Rec; data: unknown } | null;
  /** `_read_records(filename, data)`: may throw. */
  readRecords: (filename: string, data: unknown) => Rec[];
  /** `_kti_check` (13b). */
  check: (me: Rec, period: Rec, records: Rec[]) => Rec;
  /** `_kti_classify` (13a). */
  classify: (period: Rec, chk: Rec) => Classification;
  /** `_kti_quality` (13b). */
  quality: (period: Rec, chk: Rec, cls: Classification) => Rec;
  /** `_kti_bu_matches` (13a). */
  buMatches: (period: Rec, chk: Rec, cls: Classification, me: Rec) => Rec;
};
export type Loaded = [Rec, Rec, Classification, Rec, Rec];

const KTI_KIND = 'kpi_targets';
const sha1 = (s: string): string => createHash('sha1').update(s, 'utf8').digest('hex');
const dget = (d: Rec, k: string): unknown => (Object.hasOwn(d, k) ? d[k] : null);
const nz = (v: unknown): unknown => (v === undefined ? null : v);

/** 48114: re-check a kept file against today's OneHR, or null (expired, someone else's, another cycle). */
export function ktiLoad(me: Rec, period: Rec | null, token: string, h: LoadHooks): Loaded | null {
  const st = h.staged(KTI_KIND, me, token);
  if (st === null || !pyTruthy(period)) return null;
  const meta = st.meta;
  if (nz(meta.cycle_id) !== (period as Rec).id) return null;
  let records: Rec[];
  try {
    if (!Object.hasOwn(meta, 'filename')) throw new KeyError('filename'); // meta["filename"]
    records = h.readRecords(meta.filename, st.data);
  } catch {
    return null; // it was read once at step 1
  }
  const chk = h.check(me, period as Rec, records);
  const cls = h.classify(period as Rec, chk);
  const q = h.quality(period as Rec, chk, cls);
  const m = h.buMatches(period as Rec, chk, cls, me);
  return [meta, chk, cls, q, m];
}

/** Python compares str by code point; JS `<` compares UTF-16 units. */
function cpCmp(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
}
const KIND_ORDER: Record<string, number> = { own: 0, other: 1, new: 2, info: 3 };
const kindOrder = (k: unknown): number => {
  if (typeof k !== 'string' || !Object.hasOwn(KIND_ORDER, k)) throw new KeyError(String(k));
  return KIND_ORDER[k]!;
};
const lower = (v: unknown): string => (pyTruthy(v as never) ? String(v) : '').toLowerCase();

/** 48269: the page's data for a kept file at one step; a later step only once the earlier one has been seen on these same findings. */
export function ktiView(me: Rec, period: Rec | null, token: string, step: string | null | undefined, h: LoadHooks): Rec | null {
  const got = ktiLoad(me, period, token, h);
  if (got === null) return null;
  const [meta, chk, cls, q, m] = got;
  const decisions: Rec = pyTruthy(meta.decisions) ? meta.decisions : {};
  const seenQ = !pyTruthy(chk.errors) && nz(meta.quality) === q.fingerprint;
  const fp = ktiChangesFp(chk, m);
  const seenC = seenQ && nz(meta.changes) === fp && ktiUndecided(m, decisions).length === 0;
  let st = step;
  if (st === 'apply' && !seenC) st = 'changes';
  if (st === 'changes' && !seenQ) st = 'quality';
  if (st !== 'quality' && st !== 'changes' && st !== 'apply') st = 'quality';
  const valid = chk.valid as Rec[];
  const appl = valid.filter((r) => !pyTruthy(r.skip));
  const byField = new Map<string, number>();
  const changes: Rec[] = [];
  for (const r of appl) {
    for (const [field, a, b] of r.changes as [string, unknown, unknown][]) {
      byField.set(field, (byField.get(field) ?? 0) + 1);
      changes.push({ eid: r.eid, name: r.subject_name, kpi: r.kpi_name, field, from: a, to: b });
    }
  }
  // the step-3 table's groups: one per BU KPI the lines follow (the unit's own, another unit's, a new one), then the info rows
  const groups: Rec[] = [];
  const byG = new Map<string, Rec>();
  const rowOf = new Map<string, Rec>(valid.map((r) => [JSON.stringify([r.eid, r.kpi_name]), r]));
  const plan = ktiNewPlan(m, decisions);
  const planBy = new Map<string, Rec>(plan.map((g) => [g.gkey, g]));
  for (const item of m.items as Rec[]) {
    const ch = ktiChoice(item, dget(decisions, item.key));
    const it: Rec = {
      ...item, choice: ch ? ch.value : null, ch, ch_label: ktiChoiceLabel(item, ch),
      sel: ch ? ch.value : (pyTruthy(item.rec) ? item.rec : ''), fid: `d_${sha1(item.key).slice(0, 10)}`,
    };
    let g = byG.get(it.gkey);
    if (g === undefined) {
      g = { gkey: it.gkey, kind: it.kind, unit: it.target_unit, kpi: it.setup_name, target: it.unit_target, weight_rule: it.weight_rule,
        lines: [], gid: `g${groups.length + 1}`, new: null };
      byG.set(it.gkey, g);
      groups.push(g);
    }
    g.lines.push(it);
  }
  // a new BU KPI's head carries the target pick, even when only a line naming two units offers it
  for (const [gk, ng] of Object.entries(pyTruthy(m.new_groups) ? (m.new_groups as Rec) : {})) {
    let g = byG.get(gk);
    if (g === undefined) {
      g = { gkey: gk, kind: 'new', unit: ng.unit, kpi: ng.kpi, target: '', weight_rule: '', lines: [], gid: `g${groups.length + 1}`, new: null };
      byG.set(gk, g);
      groups.push(g);
    }
    const dk = dget(decisions, `target|${gk}`);
    const ids = (ng.targets as Rec[]).map((t) => t.id);
    const dv = ids.includes(dk) ? dk : null;
    const picked = pyTruthy(dv as never) ? dv : ng.default;
    g.new = { ...ng, picked, tid: `t_${sha1(gk).slice(0, 10)}`, used: planBy.has(gk), why: ng.why };
    for (const it of g.lines as Rec[]) {
      if (picked === null || picked === undefined) { it.same_target = false; continue; } // a tie never reads the line's file row
      const row = rowOf.get(JSON.stringify([it.eid, it.kpi_name]));
      if (row === undefined) throw new KeyError(`${it.eid}|${it.kpi_name}`);
      it.same_target = ktiSigId(ktiTargetSig(row)) === picked;
    }
  }
  const keys = new Map<Rec, [number, string, string]>(groups.map((g) => [g, [kindOrder(g.kind), lower(g.unit), lower(g.kpi)]]));
  groups.sort((a, b) => {
    const x = keys.get(a)!;
    const y = keys.get(b)!;
    return x[0] - y[0] || cpCmp(x[1], y[1]) || cpCmp(x[2], y[2]);
  });
  groups.forEach((g, i) => { g.gid = `g${i + 1}`; });
  const items = m.items as Rec[];
  const nDecide = items.filter((i) => i.status === 'decide').length;
  const nOpen = ktiUndecided(m, decisions).filter((i) => i.kind !== 'target');
  const nDone = nDecide - nOpen.length;
  const chs = items.filter((i) => i.status === 'decide').map((i) => ktiChoice(i, dget(decisions, i.key))).filter((c): c is Rec => c !== null);
  const toBu = chs.filter((c) => c.kind === 'saved' && pyTruthy(c.own_unit)).length;
  const toX = chs.filter((c) => c.kind === 'saved' && !pyTruthy(c.own_unit)).length;
  const toNew = chs.filter((c) => c.kind === 'new').length;
  const nOwn = chs.filter((c) => c.kind === 'own').length;
  const after = st === 'apply' ? ktiAfter(chk, cls, m, decisions) : [];
  const left = valid.filter((r) => pyTruthy(r.skip));
  return {
    token, filename: meta.filename, step: st, quality: q, seen_q: seenQ,
    counts: {
      add: appl.filter((r) => !pyTruthy(r.existing_id)).length,
      update: appl.filter((r) => pyTruthy(r.existing_id) && pyTruthy(r.changes)).length,
      same: appl.filter((r) => pyTruthy(r.existing_id) && !pyTruthy(r.changes)).length,
      left: left.length, skipped: (chk.not_part as unknown[]).length, people: new Set(appl.map((r) => r.subject_id)).size,
    },
    left: left.slice(0, 30), n_left: left.length,
    by_field: [...byField.entries()].sort((x, y) => y[1] - x[1]), changes: changes.slice(0, 12),
    n_changes: changes.length, routing: ktiRouting(chk), bu: m, groups,
    n_decide: nDecide, n_done: nDone, to_bu: toBu, to_x: toX, to_new: toNew, plan,
    n_own: nOwn, after: after.slice(0, 30), n_after: after.length,
    weights_off: after.filter((p) => p.weight_off).length, blank_rows: chk.blank_rows,
  };
}
