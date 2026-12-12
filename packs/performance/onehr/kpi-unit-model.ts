/**
 * A KPI's unit, as OneHR stores it: `kpi_unit_normalise` (app.py 141266 at cc994df2), with `_kpi_unit_key` (141218),
 * `KPI_UNIT_ALIASES` (141224), `_KPI_UNIT_RULES` (141254), `KPI_UNIT_GROUPS` (141196) and `KPI_UNIT_MAX` (141188).
 * The check-in reads it twice: a '%' line may take "41%" (`_agent_figure`) and a 1-5 "Rating" line takes a whole pick
 * (`kpi_is_rating_line`). Mirrored by scripts/onehr-parity/slice_midyear_1.py.
 *
 * One known difference: Python's `\b` is Unicode-aware, JavaScript's is ASCII only, so a rule next to a non-ASCII
 * letter ("No. of daysé") can match in one and not the other. No standard unit or alias has such a letter.
 */

export const KPI_UNIT_MAX = 40;

const SCALES = {
  RM: ['RM', "RM ('000)", 'RM (mil)', 'RM (bil)'],
  Number: ['Number', "Number ('000)", 'Number (mil)'],
  'm³': ['m³', "m³ ('000)", 'm³ (mil)'],
  Tonnes: ['Tonnes', "Tonnes ('000)", 'Tonnes (mil)'],
  Units: ['Units', "Units ('000)", 'Units (mil)'],
  Pieces: ['Pieces', "Pieces ('000)", 'Pieces (mil)'],
} as const;

/** KPI_UNIT_GROUPS (app.py 141196), the pick list in its order. */
export const KPI_UNIT_GROUPS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['Money', [...SCALES.RM, 'RM per m³', 'RM per tonne', 'RM per sq ft']],
  ['Counts and volumes', [...SCALES.Number, ...SCALES['m³'], ...SCALES.Tonnes, ...SCALES.Units, ...SCALES.Pieces, 'Tonnes per worker']],
  ['Share', ['%', 'Ratio (x)']],
  ['Time', ['Minutes', 'Hours', 'Days', 'Working days', 'Weeks', 'Months', 'Date']],
  ['Scores and cases', ['Rating', 'Score', 'Cases', 'Cases per month', 'Cases per audit', 'Incidents']],
];
export const KPI_UNITS: readonly string[] = KPI_UNIT_GROUPS.flatMap(([, us]) => us);

/** `_kpi_unit_key`: lower case, ³ as 3, a curly apostrophe as straight, every space gone. */
export function kpiUnitKey(s: string | null | undefined): string {
  return String(s ?? '').toLowerCase().replaceAll('³', '3').replaceAll('’', "'").replace(/\s+/gu, '');
}

const ALIAS_LIST: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["RM ('000)", ['RM (k)', "RM '000", 'RM (thousand)', "RM ('000s)"]],
  ['RM (mil)', ['RM (m)', 'RM (million)', 'RM mil', 'RM (mn)', 'RM (mln)', 'RM million']],
  ['RM (bil)', ['RM (b)', 'RM (billion)', 'RM (bn)', 'RM bil', 'RM billion']],
  ['RM per m³', ['RM/m3', 'RM per m3']],
  ['RM per tonne', ['RM/ton', 'RM/MT', 'RM/tonne', 'RM per ton']],
  ['RM per sq ft', ['RM/SFT', 'RM/sqft', 'RM psf', 'RM/sq ft']],
  ['Number', ['#', 'No', 'No.', 'Nos', 'Nos.', 'Numbers', 'Count', 'times']],
  ['m³', ['m3', 'cubic metre', 'cubic meter']],
  ['Tonnes', ['MT', 'ton', 'tons', 'tonne', 'metric tonne', 'metric ton']],
  ['Tonnes per worker', ['MT/worker', 'tonnes/worker', 'ton/worker']],
  ['Units', ['Unit']],
  ['Pieces', ['pcs', 'pc', 'piece']],
  ['%', ['percent', 'percentage', 'pct']],
  ['Ratio (x)', ['Ratio', 'multiplier', 'x']],
  ['Minutes', ['Minute', 'min', 'mins']],
  ['Hours', ['Hour', 'hr', 'hrs', 'By hour', 'Time (hour)']],
  ['Days', ['Day', 'Day(s)', 'By day', 'Days before due', 'calendar days']],
  ['Working days', ['Working day', 'workday', 'workdays']],
  ['Weeks', ['Week']],
  ['Months', ['Month', 'By month', 'mth', 'mths']],
  ['Date', ['DD', 'DDMM', 'DD/MM', 'Dateline', 'Deadline', 'Timeline', 'Day in the month', 'before month end', 'Closing day']],
  ['Rating', ['Rating (1-5)', 'rate', 'qualitative by rate', 'internal audit rating']],
  ['Cases', ['Case', 'Justified cases', 'Justified cases-yearly']],
  ['Cases per month', ['Cases/month', 'Case/month', 'Case/mth', 'Cases/month (average)']],
  ['Cases per audit', ['Cases/audit']],
  ['Incidents', ['Incident']],
];

/** KPI_UNIT_ALIASES: every standard unit by its own key, then the spellings (a later key wins, as in the dict). */
export const KPI_UNIT_ALIASES: ReadonlyMap<string, string> = new Map([
  ...KPI_UNITS.map((u) => [kpiUnitKey(u), u] as const),
  ...ALIAS_LIST.flatMap(([u, als]) => als.map((a) => [kpiUnitKey(a), u] as const)),
]);

/** _KPI_UNIT_RULES, in order, case ignored (Python `re.I` + `search`). */
const RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(no|nos|number|#)\.?\s*(of\s*)?working\s*days?\b/iu, 'Working days'],
  [/^(no|nos|number|#)\.?\s*(of\s*)?days?\b/iu, 'Days'],
  [/^(no|nos|number|#)\.?\s*(of\s*)?months?\b/iu, 'Months'],
  [/^(no|nos|number|#)\.?\s*(of\s*)?cases?\b/iu, 'Cases'],
  [/^(no|nos|number|#)\.?\s*(of\s*)?incidents?\b/iu, 'Incidents'],
  [/^(no|nos|number|#)\.?\s*of\b/iu, 'Number'],
  [/^(?!.*\blevel\b).*%/iu, '%'],
  [/\bscore\b/iu, 'Score'],
];

/** `kpi_unit_normalise`: the standard unit a spelling means, else what was typed with its spaces tidied (at most
 * KPI_UNIT_MAX code points, Python's slice); null for nothing. */
export function kpiUnitNormalise(raw: string | null | undefined): string | null {
  const s = String(raw ?? '').split(/\s+/u).filter(Boolean).join(' ');
  if (!s) return null;
  const hit = KPI_UNIT_ALIASES.get(kpiUnitKey(s));
  if (hit) return hit;
  for (const [rx, u] of RULES) if (rx.test(s)) return u;
  return Array.from(s).slice(0, KPI_UNIT_MAX).join('');
}
