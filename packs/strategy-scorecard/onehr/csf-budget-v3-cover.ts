// OneHR CSF port: the signing cover's key budget tiles and the version 3 rounding note, with the optional keys:
//   u02: a v3 file's own tile label ("tile_labels") names its tile; the full label (on hover / page 1) is then the file's own words too,
//               and the tile is marked `own` (by tile key, never by its words).
//   u03: on a page by company the tiles read the Total (`values`); the rounding note checks each company, the Total, and the Total against
//               its companies as printed.
// Source: OneHR @ rev-f, source_module_commit_pdf: TILE_LABELS 1408, TILE_FULL 1409, key_tiles 1413, tiles_with_change 1425,
// BUDGET_ROUNDING 1533, v3_rounds_off 1536, BUDGET_LEGEND_COLS 1549, _v3_rounds_off_one 1552, _v3_fig 1583.
// Parity oracle: scripts/onehr-parity/csf/csf_budget_v3.py (fixture fixtures/csf-budget-v3-rev-f.json).
// Not ported: the ReportLab layout (_budget_cols_story, budget_page_pdf's story) and the page's CSS (.cc-gl-hl-t.is-own).
import { fixedHalfEven, pyRound, truthy, type Dict } from "./csf-py";
import { budgetK, budgetKeyValues, isV3, v3ColumnViews, V3_TILE_KEYS, type AnyLines, type V3Lines } from "./csf-budget-v3";
import { figText } from "./csf-budget-v3-edit";

export const TILE_KEYS = V3_TILE_KEYS;
export const TILE_LABELS: Readonly<Record<string, string>> = { revenue: "Revenue", gp: "Gross profit", pbt: "PBT", pat: "PAT" };
export const TILE_FULL: Readonly<Record<string, string>> = { Revenue: "Revenue", "Gross profit": "Gross profit", PBT: "Profit before tax (PBT)", PAT: "Profit after tax (PAT)" };
export const BUDGET_ROUNDING = "Totals may differ by 1 (rounding).";
export const BUDGET_LEGEND_COLS = "– no line or nil.";

/** _v3_fig (S 1583): fig_text, a nil figure as a dash. */
export const v3Fig = (v: number | null | undefined): string => figText(v === 0 ? null : v);

const first = (p: readonly (number | null)[] | undefined): number | null => (p && p.length ? p[0] ?? null : null);
const ownLabels = (lines: AnyLines | null | undefined): Record<string, string> =>
  (truthy(lines) && isV3(lines) ? (lines.tile_labels || {}) : {});

/** key_tiles (S L1413): [label, text] of Revenue, Gross profit, PBT, PAT; [] when the file has none of the four. */
export function keyTiles(lines: AnyLines | null | undefined): Array<[string, string]> {
  const kv = budgetKeyValues(lines);
  if (!TILE_KEYS.some((k) => first(kv[k]) !== null)) return [];
  const v3 = truthy(lines) && isV3(lines);
  const show = v3 ? v3Fig : figText;
  const own = ownLabels(lines);
  return TILE_KEYS.map((k) => [own[k] || (TILE_LABELS[k] as string), show(first(kv[k]))]);
}

export interface Tile { label: string; full: string; value: string; delta: string | null; own: boolean }
/** tiles_with_change (S 1425): key_tiles, each with its growth on the earlier year when that is above zero and this year has a figure. */
export function tilesWithChange(lines: AnyLines | null | undefined, fy: number): Tile[] {
  const tiles = keyTiles(lines);
  if (!tiles.length) return [];
  const kv = budgetKeyValues(lines);
  const own = new Set(Object.keys(ownLabels(lines)));
  return TILE_KEYS.map((key, i) => {
    const [lab, val] = tiles[i] as [string, string];
    const pr = [...(kv[key] ?? [null, null]), null, null];
    const b = pr[0] ?? null, a = pr[1] ?? null;
    let delta: string | null = null;
    if (a !== null && a > 0 && b !== null) {
      const g = pyRound((b - a) / a * 100.0, 1) + 0.0;
      delta = (g >= 0 ? `+${fixedHalfEven(g, 1)}%` : `−${fixedHalfEven(-g, 1)}%`) + ` on FY${fy - 1}`;
    }
    const mine = own.has(key);
    return { label: lab, full: mine ? lab : (TILE_FULL[lab] ?? lab), value: val, delta, own: mine };
  });
}

/** _v3_rounds_off_one (S 1552): a printed subtotal differs from the printed figures above it by rounding alone. */
export function v3RoundsOffOne(lines: V3Lines): boolean {
  for (const col of [0, 1] as const) {
    let run: number | null = null, n = 0, comp = 0, ncomp = 0;
    for (const r of lines.rows) {
      const v = r.values[col] ?? null;
      const k = v === null ? null : budgetK(v);
      if (r.block === "opex") { comp += k ?? 0; ncomp += 1; continue; }
      if (r.kind === "block") {
        if (ncomp && k !== null && 0 < Math.abs(comp - k) && Math.abs(comp - k) <= ncomp) return true;
        const tot = k !== null ? k : (ncomp ? comp : null);
        if (run === null || tot === null) { run = null; n = 0; } else { run += tot; n += 1; }
        comp = 0; ncomp = 0;
      } else if (r.kind === "total") {
        if (k === null) continue;
        if (run !== null && 0 < Math.abs(run - k) && Math.abs(run - k) <= n) return true;
        run = k; n = 1;
      } else if (truthy(r.key)) {
        if (run === null || k === null) { run = null; n = 0; } else { run += k; n += 1; }
      } else if (run !== null) {
        run += k ?? 0; n += 1;
      }
    }
  }
  return false;
}

/** v3_rounds_off (S 1536): any column view (each company and the Total), or a row's Total against its companies, as printed. */
export function v3RoundsOff(lines: V3Lines): boolean {
  if (v3ColumnViews(lines).some(([, v]) => v3RoundsOffOne(v))) return true;
  for (const r of truthy((lines as unknown as Dict)["columns"]) ? lines.rows : []) {
    for (const col of [0, 1] as const) {
      const parts = (r.by ?? []).map((p) => p[col] ?? null).filter((x): x is number => x !== null);
      const t = r.values[col] ?? null;
      if (parts.length && t !== null) {
        const d = Math.abs((budgetK(t) as number) - parts.reduce((s, v) => s + (budgetK(v) as number), 0));
        if (0 < d && d <= parts.length) return true;
      }
    }
  }
  return false;
}
