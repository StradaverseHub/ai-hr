/**
* Generated from OneHR the platform by the C4a1 deriver data dump: the KPI unit tables kpi_unit_normalise reads.
* The aliases are keyed by `_kpi_unit_key` (lower case, no spaces). Pure data.
*/

import { B, S, pyHead, pySplit } from "./csf-pytext";

export const KPI_UNIT_MAX = 40;
export const KPI_UNITS: readonly string[] = ["RM", "RM ('000)", "RM (mil)", "RM (bil)", "RM per m\u00b3", "RM per tonne", "RM per sq ft", "Number", "Number ('000)", "Number (mil)", "m\u00b3", "m\u00b3 ('000)", "m\u00b3 (mil)", "Tonnes", "Tonnes ('000)", "Tonnes (mil)", "Units", "Units ('000)", "Units (mil)", "Pieces", "Pieces ('000)", "Pieces (mil)", "Tonnes per worker", "%", "Ratio (x)", "Minutes", "Hours", "Days", "Working days", "Weeks", "Months", "Date", "Rating", "Score", "Cases", "Cases per month", "Cases per audit", "Incidents"];
export const KPI_UNIT_ALIASES: Readonly<Record<string, string>> = {
 "rm": "RM",
 "rm('000)": "RM ('000)",
 "rm(mil)": "RM (mil)",
 "rm(bil)": "RM (bil)",
 "rmperm3": "RM per m³",
 "rmpertonne": "RM per tonne",
 "rmpersqft": "RM per sq ft",
 "number": "Number",
 "number('000)": "Number ('000)",
 "number(mil)": "Number (mil)",
 "m3": "m³",
 "m3('000)": "m³ ('000)",
 "m3(mil)": "m³ (mil)",
 "tonnes": "Tonnes",
 "tonnes('000)": "Tonnes ('000)",
 "tonnes(mil)": "Tonnes (mil)",
 "units": "Units",
 "units('000)": "Units ('000)",
 "units(mil)": "Units (mil)",
 "pieces": "Pieces",
 "pieces('000)": "Pieces ('000)",
 "pieces(mil)": "Pieces (mil)",
 "tonnesperworker": "Tonnes per worker",
 "%": "%",
 "ratio(x)": "Ratio (x)",
 "minutes": "Minutes",
 "hours": "Hours",
 "days": "Days",
 "workingdays": "Working days",
 "weeks": "Weeks",
 "months": "Months",
 "date": "Date",
 "rating": "Rating",
 "score": "Score",
 "cases": "Cases",
 "casespermonth": "Cases per month",
 "casesperaudit": "Cases per audit",
 "incidents": "Incidents",
 "rm(k)": "RM ('000)",
 "rm'000": "RM ('000)",
 "rm(thousand)": "RM ('000)",
 "rm('000s)": "RM ('000)",
 "rm(m)": "RM (mil)",
 "rm(million)": "RM (mil)",
 "rmmil": "RM (mil)",
 "rm(mn)": "RM (mil)",
 "rm(mln)": "RM (mil)",
 "rmmillion": "RM (mil)",
 "rm(b)": "RM (bil)",
 "rm(billion)": "RM (bil)",
 "rm(bn)": "RM (bil)",
 "rmbil": "RM (bil)",
 "rmbillion": "RM (bil)",
 "rm/m3": "RM per m³",
 "rm/ton": "RM per tonne",
 "rm/mt": "RM per tonne",
 "rm/tonne": "RM per tonne",
 "rmperton": "RM per tonne",
 "rm/sft": "RM per sq ft",
 "rm/sqft": "RM per sq ft",
 "rmpsf": "RM per sq ft",
 "#": "Number",
 "no": "Number",
 "no.": "Number",
 "nos": "Number",
 "nos.": "Number",
 "numbers": "Number",
 "count": "Number",
 "times": "Number",
 "cubicmetre": "m³",
 "cubicmeter": "m³",
 "mt": "Tonnes",
 "ton": "Tonnes",
 "tons": "Tonnes",
 "tonne": "Tonnes",
 "metrictonne": "Tonnes",
 "metricton": "Tonnes",
 "mt/worker": "Tonnes per worker",
 "tonnes/worker": "Tonnes per worker",
 "ton/worker": "Tonnes per worker",
 "unit": "Units",
 "pcs": "Pieces",
 "pc": "Pieces",
 "piece": "Pieces",
 "percent": "%",
 "percentage": "%",
 "pct": "%",
 "ratio": "Ratio (x)",
 "multiplier": "Ratio (x)",
 "x": "Ratio (x)",
 "minute": "Minutes",
 "min": "Minutes",
 "mins": "Minutes",
 "hour": "Hours",
 "hr": "Hours",
 "hrs": "Hours",
 "byhour": "Hours",
 "time(hour)": "Hours",
 "day": "Days",
 "day(s)": "Days",
 "byday": "Days",
 "daysbeforedue": "Days",
 "calendardays": "Days",
 "workingday": "Working days",
 "workday": "Working days",
 "workdays": "Working days",
 "week": "Weeks",
 "month": "Months",
 "bymonth": "Months",
 "mth": "Months",
 "mths": "Months",
 "dd": "Date",
 "ddmm": "Date",
 "dd/mm": "Date",
 "dateline": "Date",
 "deadline": "Date",
 "timeline": "Date",
 "dayinthemonth": "Date",
 "beforemonthend": "Date",
 "closingday": "Date",
 "rating(1-5)": "Rating",
 "rate": "Rating",
 "qualitativebyrate": "Rating",
 "internalauditrating": "Rating",
 "case": "Cases",
 "justifiedcases": "Cases",
 "justifiedcases-yearly": "Cases",
 "cases/month": "Cases per month",
 "case/month": "Cases per month",
 "case/mth": "Cases per month",
 "cases/month(average)": "Cases per month",
 "cases/audit": "Cases per audit",
 "incident": "Incidents"
};
/** [pattern, unit]; compiled with the JS flags "iu" (the source: re.I, Unicode). */
export const KPI_UNIT_RULES: readonly (readonly [string, string])[] = [["^(no|nos|number|#)\\.?\\s*(of\\s*)?working\\s*days?\\b", "Working days"], ["^(no|nos|number|#)\\.?\\s*(of\\s*)?days?\\b", "Days"], ["^(no|nos|number|#)\\.?\\s*(of\\s*)?months?\\b", "Months"], ["^(no|nos|number|#)\\.?\\s*(of\\s*)?cases?\\b", "Cases"], ["^(no|nos|number|#)\\.?\\s*(of\\s*)?incidents?\\b", "Incidents"], ["^(no|nos|number|#)\\.?\\s*of\\b", "Number"], ["^(?!.*\\blevel\\b).*%", "%"], ["\\bscore\\b", "Score"]];

const RULES_RX: readonly (readonly [RegExp, string])[] = KPI_UNIT_RULES.map(
  ([p, u]) => [new RegExp(p.replace(/\\s/g, S).replace(/\\b/g, B), "iu"), u] as const,
);
const SPACES = new RegExp(`${S}+`, "gu");

/** `_kpi_unit_key` (the platform): lower case, "³" as "3", "’" as "'", no whitespace. */
export function kpiUnitKey(s: unknown): string {
  const t = typeof s === "string" ? s : s === null || s === undefined || s === "" ? "" : String(s);
  return t.toLowerCase().replace(/³/g, "3").replace(/’/g, "'").replace(SPACES, "");
}

/**
 * `kpi_unit_normalise` (the platform): the standard unit a spelling means ("RM(Mil)" -> "RM (mil)",
 * "No. of days" -> "Days"), else what was typed with its spaces tidied (at most KPI_UNIT_MAX characters); null for nothing.
 */
export function kpiUnitNormalise(raw: unknown): string | null {
  const s = pySplit(typeof raw === "string" ? raw : raw === null || raw === undefined || raw === "" || raw === false || raw === 0 ? "" : String(raw)).join(" ");
  if (!s) return null;
  const key = kpiUnitKey(s);
  const hit = Object.hasOwn(KPI_UNIT_ALIASES, key) ? KPI_UNIT_ALIASES[key] : undefined;
  if (hit) return hit;
  for (const [rx, u] of RULES_RX) if (rx.test(s)) return u;
  return pyHead(s, KPI_UNIT_MAX);
}
