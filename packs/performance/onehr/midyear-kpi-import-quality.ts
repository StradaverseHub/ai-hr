/**
 * Mid-Year slice 13b part 2: the KPI targets import's quality step, ported from OneHR's own code (cc994df2, app.py 48059-48113).
 *
 *  - `ktiQuality` (48059)  what the admin should fix (the checked file's refusals, by kind) and look at (weights not 100%,
 *    linked IDs, people not taking part, units written another way, KPIs not in the library), the clean-row count, and a
 *    fingerprint (`_imp_fp`, 47084: `impFp` in the model) so later steps know whether what was looked at still holds.
 *
 * Reuses the model's `KTI_LOOK` (47477), `kpiKey` (49415), `impFp`, `fmtG`, `pyRound2` and `pySplit`; nothing is redefined. The two SQL
 * reads (`SELECT business_group, kpi_name FROM pm_kpi_library WHERE active=1` and `SELECT business_group, alias_key FROM
 * pm_kpi_aliases`) are typed hooks, one call each; the `active=1` filter stays HERE (a NULL or 0 active row is not a library KPI).
 *
 * Quirks kept on purpose: the fix groups sort by (-count, kind) with the kind by code point (Python's), the rows by number; a
 * person's weights are a Map in insertion order (the person's current lines, then the file's rows overlaying by KPI name; a later row
 * wins; a skipped row neither adds nor overrides) summed left to right (Python 3.11's plain `sum`, as production runs it); the total is
 * rounded half-to-even to 2 places (`round(100.125, 2)` is 100.12) and printed with `%g`; "not taking part" and "linked" rows never
 * mark a row as flagged.
 */
import { KTI_LOOK, fmtG, impFp, kpiKey, pyStr, type Rec } from './midyear-kpi-import-model';
import { pyRound2, pyTruthy } from './source-rules';
import { cpCmp } from './midyear-kpi-import-classify';

export type QualityHooks = {
  /** SELECT business_group, kpi_name, active FROM pm_kpi_library: ALL rows; the port keeps `active = 1`. */
  libraryRows(): { business_group: unknown; kpi_name: unknown; active: unknown }[];
  /** SELECT business_group, alias_key FROM pm_kpi_aliases. */
  aliasRows(): { business_group: unknown; alias_key: unknown }[];
};
/** The classification's per-person current lines (name -> target, insertion order), as `ktiClassify` returns them. */
export type QualityCls = { current: Map<unknown, Map<string, Rec>> };

const pair = (a: unknown, b: unknown): string => JSON.stringify([a ?? null, b ?? null]);
/** Python `round(x, 2)` (half-even on the double's exact value), for either sign. */
const round2 = (x: number): number => (x < 0 ? -pyRound2(-x) : pyRound2(x));

/** 48059: the quality of a checked file. Reads only. */
export function ktiQuality(chk: Rec, cls: QualityCls, h: QualityHooks): Rec {
  const errors = chk.errors as Rec[];
  const valid = chk.valid as Rec[];
  // fix: the refused rows by kind
  const fix = new Map<string, unknown[]>();
  for (const e of errors) {
    if (!fix.has(e.kind)) fix.set(e.kind, []);
    fix.get(e.kind)!.push(e.row);
  }
  const fixL = [...fix.entries()]
    .map(([kind, v]) => ({ kind, n: v.length, rows: [...new Set(v)].sort((a, b) => (a as number) - (b as number)) }))
    .sort((a, b) => b.n - a.n || cpCmp(a.kind, b.kind));
  const look: Record<string, Rec[]> = Object.fromEntries(KTI_LOOK.map(([k]) => [k, []]));
  // weights: each person's total after the import
  const byPerson = new Map<unknown, Rec[]>();
  for (const r of valid) {
    if (!byPerson.has(r.subject_id)) byPerson.set(r.subject_id, []);
    byPerson.get(r.subject_id)!.push(r);
  }
  for (const [sid, rs] of byPerson) {
    const weights = new Map<string, number>();
    for (const [n, t] of cls.current.get(sid) ?? []) weights.set(n, pyTruthy(t.weightage) ? t.weightage : 0);
    for (const r of rs) if (!pyTruthy(r.skip)) weights.set(r.kpi_name, r.weightage);
    let total = 0;
    for (const w of weights.values()) total += w;
    if (Math.abs(total - 100) > 0.005) {
      look.weights!.push({ row: rs[0]!.row, eid: rs[0]!.eid, rows: rs.map((r) => r.row),
        detail: `${pyStr(rs[0]!.eid)} totals ${fmtG(round2(total))}% after the import` });
    }
  }
  // linked IDs (informational)
  for (const x of (chk.linked ?? []) as Rec[]) {
    look.linked!.push({ row: x.row, eid: x.eid, rows: [x.row],
      detail: `Row ${x.row}: ${pyStr(x.eid)} is ${pyStr(x.name)} (main ID ${pyStr(x.main)})` });
  }
  // not taking part, by Employee ID
  const np = new Map<unknown, unknown[]>();
  for (const x of chk.not_part as Rec[]) {
    if (!np.has(x.eid)) np.set(x.eid, []);
    np.get(x.eid)!.push(x.row);
  }
  for (const [eid, rws] of np) {
    look.not_part!.push({ row: rws[0], eid, rows: rws, detail: `${pyStr(eid)}: ${rws.length} row${rws.length === 1 ? '' : 's'} skipped` });
  }
  // units written another way, and KPIs the library does not hold (by business group and folded name)
  const lib = new Set<string>();
  for (const r of h.libraryRows()) if (Number(r.active) === 1) lib.add(pair(r.business_group, kpiKey(r.kpi_name as string | null)));
  for (const r of h.aliasRows()) lib.add(pair(r.business_group, r.alias_key));
  const seenLib = new Map<string, Rec>();
  for (const r of valid) {
    if (pyTruthy(r.unit_typed) && r.unit_typed !== (pyTruthy(r.unit) ? r.unit : '')) {
      look.units!.push({ row: r.row, eid: r.eid, rows: [r.row],
        detail: `"${pyStr(r.unit_typed)}" is stored as ${pyTruthy(r.unit) ? pyStr(r.unit) : '(no unit)'}` });
    }
    const k = pair(r.business_group, kpiKey(r.base_name));
    if (!lib.has(k)) {
      const seen = seenLib.get(k);
      if (seen) seen.rows.push(r.row);
      else {
        const f = { row: r.row, eid: r.eid, rows: [r.row], detail: `"${pyStr(r.base_name)}"` };
        seenLib.set(k, f);
        look.library!.push(f);
      }
    }
  }
  const lookL = KTI_LOOK.filter(([k]) => look[k]!.length)
    .map(([k, one, many, y]) => ({ key: k, what: look[k]!.length === 1 ? one : many, why: y, n: look[k]!.length, found: look[k]! }));
  const flagged = new Set<unknown>();
  for (const g of lookL) if (g.key !== 'not_part' && g.key !== 'linked') for (const f of g.found) for (const rw of f.rows) flagged.add(rw);
  const fingerprint = impFp([fixL, lookL.map((g) => [g.key, g.found.map((f) => [f.eid ?? null, f.detail])])]);
  return {
    fix: fixL, look: lookL, rows: chk.rows, n_fix: new Set(errors.map((e) => e.row)).size,
    n_look: lookL.reduce((s, g) => s + g.n, 0), clean: valid.filter((r) => !flagged.has(r.row)).length, fingerprint,
  };
}
