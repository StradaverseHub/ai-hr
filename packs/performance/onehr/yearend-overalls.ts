/**
 * OneHR's three result calculations as pure functions: `pm_final_overalls` (the line manager's approved KPI overall,
 * with the split-year blend), `final_result` and `talent_status_for`. The caller loads the rows; nothing here reads or
 * writes a database. Band order, pins and the Talent Box band itself live in core-bands / core-live-result.
 */
import { finalResult, pmEffectiveBand, type Band, type ResultKind } from './core-bands';
import { potBandPlaces, potEffectiveBand, type LivePerson } from './core-live-result';
import { effectiveValue, pyTruthy, scoreKpiLine, type Approval, type KpiLine, type MechanismCfg } from './source-rules';
import { talentCategory } from './source-scorers';
import { blendHalves, type SplitSide } from './split-year-model';

export type Mechanism = 'A' | 'B';
export type SplitHalf = SplitSide;
export type SplitInfo = {
  mid: SplitHalf; ye: SplitHalf; weight_mid: number; weight_ye: number; mixed: boolean; role_from: string; role_to: string;
};
export type Overall = { mechanism: Mechanism; value: number | null; label: string | null; split?: SplitInfo };

/** One pm_kpi_targets row with what attach_pm_chains reads about it. */
export type OverallLine = KpiLine & {
  id: number; weightage: number; businessGroup: string; bgPending?: unknown;
  /** Approver steps whose approver still has a users row (the others are dropped). */
  chainLength: number;
  /** In seq order. */
  approvals: readonly Approval[];
  result: { actual_value: number | null; draft?: unknown; removed_at?: unknown; admin_filled?: unknown } | null;
  /** A locked, not undone "not relevant" event names this line. */
  nrLocked?: boolean;
};

export type BandStarts = readonly (readonly [string, number])[];
/** A cycle's band set as OneHR resolves it: its own rows, else its source cycle's, else the template. */
export type BandConfig = {
  tables: Readonly<Record<string, BandStarts>>;
  /** pm_rating_bands: used for a group the set has no table for. */
  templateTables: Readonly<Record<string, BandStarts>>;
  rules: readonly { businessGroup: string; company: string; department: string; starts: BandStarts }[];
  people: readonly { userId: number; businessGroup: string; company: string; starts: BandStarts }[];
};

export type OverallUser = { businessGroup?: string | null; company?: string | null; department?: string | null; jobTitle?: string | null };
export type OverallCycle = { lines: ReadonlyMap<number, readonly OverallLine[]>; bands: BandConfig };
export type SplitRow = { midCycleId: number; weightMid: number; weightYe: number; roleFrom: string | null };
export type OverallData = {
  /** pm_bg_config by business group. */
  config: Readonly<Record<string, MechanismCfg>>;
  cycles: ReadonlyMap<number, OverallCycle>;
  /** pm_split_year rows not removed: cycle id -> subject id -> row. */
  splits: ReadonlyMap<number, ReadonlyMap<number, SplitRow>>;
  users: ReadonlyMap<number, OverallUser>;
  names: { properName(title: string): string; displayCompany(businessGroup: string | null, company: string): string };
};

type BandRow = { businessGroup: string | null; label: string; minValue: number; sortOrder: number };
type RuleRow = { id: number; minUa: number; minBe: number; minMe: number; minAe: number; minOu: number };
type RuleDept = { ruleId: number; businessGroup: string; company: string; department: string | null };

/** The rows behind OverallData, named as OneHR's tables are. */
export type OverallRows = {
  config: readonly (MechanismCfg & { businessGroup: string })[];
  cycleIds: readonly number[];
  targets: readonly (KpiLine & {
    id: number; cycleId: number; subjectId: number; businessGroup: string; weightage: number; bgPending?: unknown;
  })[];
  approvers: readonly { targetId: number; approverId: number; seq: number }[];
  approvals: readonly (Approval & { targetId: number; seq: number })[];
  results: readonly (NonNullable<OverallLine['result']> & { targetId: number })[];
  notRelevant: readonly { cycleId: number; subjectId: number; targetId: number; lockedAt: unknown; undoneAt: unknown }[];
  cycleBands: readonly (BandRow & { cycleId: number })[];
  cycleBandRules: readonly (RuleRow & { cycleId: number })[];
  cycleBandRuleDepts: readonly RuleDept[];
  cycleBandRulePeople: readonly { ruleId: number; businessGroup: string; company: string; userId: number }[];
  ratingBands: readonly BandRow[];
  bandRules: readonly RuleRow[];
  bandRuleDepts: readonly RuleDept[];
  splits: readonly (SplitRow & { cycleId: number; subjectId: number; removedAt?: unknown })[];
  users: readonly (OverallUser & { id: number })[];
};

function tablesOf(rows: readonly BandRow[]): Record<string, (readonly [string, number])[]> {
  const out: Record<string, (readonly [string, number])[]> = Object.create(null) as Record<string, (readonly [string, number])[]>;
  for (const r of [...rows].sort((a, b) => a.sortOrder - b.sortOrder)) (out[r.businessGroup ?? ''] ??= []).push([r.label, r.minValue]);
  return out;
}
const startsOf = (r: RuleRow): BandStarts => [['UA', r.minUa], ['BE', r.minBe], ['ME', r.minMe], ['AE', r.minAe], ['OU', r.minOu]];
function rulesOf(rules: readonly RuleRow[], depts: readonly RuleDept[]): BandConfig['rules'][number][] {
  return depts.flatMap((d) => {
    const r = rules.find((x) => x.id === d.ruleId);
    return r ? [{ businessGroup: d.businessGroup, company: d.company, department: trimmed(d.department), starts: startsOf(r) }] : [];
  });
}

/**
 * _pm_cycle_load: the cycle's own band rows; with none, those of the highest other cycle holding any; with none at all,
 * the template (which names no people).
 */
export function bandConfigFor(rows: OverallRows, cycleId: number): BandConfig {
  const templateTables = tablesOf(rows.ratingBands);
  const has = rows.cycleBands.some((r) => r.cycleId === cycleId);
  const src = has ? cycleId : Math.max(0, ...rows.cycleBands.map((r) => r.cycleId)) || null;
  if (src === null) return { tables: templateTables, templateTables, rules: rulesOf(rows.bandRules, rows.bandRuleDepts), people: [] };
  const mine = rows.cycleBandRules.filter((r) => r.cycleId === src);
  return {
    tables: tablesOf(rows.cycleBands.filter((r) => r.cycleId === src)),
    templateTables,
    rules: rulesOf(mine, rows.cycleBandRuleDepts),
    people: rows.cycleBandRulePeople.flatMap((p) => {
      const r = mine.find((x) => x.id === p.ruleId);
      return r ? [{ userId: p.userId, businessGroup: p.businessGroup, company: p.company, starts: startsOf(r) }] : [];
    }),
  };
}

/** attach_pm_chains and the loaders pm_final_overalls reads through, over the rows. */
export function overallData(rows: OverallRows, names: OverallData['names']): OverallData {
  const known = new Set(rows.users.map((u) => u.id));
  const line = (t: OverallRows['targets'][number]): OverallLine => ({
    ...t,
    chainLength: rows.approvers.filter((a) => a.targetId === t.id && known.has(a.approverId)).length,
    approvals: rows.approvals.filter((a) => a.targetId === t.id).sort((a, b) => a.seq - b.seq),
    result: rows.results.find((r) => r.targetId === t.id) ?? null,
    nrLocked: rows.notRelevant.some((e) => !pyTruthy(e.undoneAt) && pyTruthy(e.lockedAt)
      && e.targetId === t.id && e.cycleId === t.cycleId && e.subjectId === t.subjectId),
  });
  const cycles = new Map<number, OverallCycle>();
  for (const id of rows.cycleIds) {
    const lines = new Map<number, OverallLine[]>();
    for (const t of rows.targets) {
      if (t.cycleId !== id) continue;
      const mine = lines.get(t.subjectId);
      if (mine) mine.push(line(t));
      else lines.set(t.subjectId, [line(t)]);
    }
    cycles.set(id, { lines, bands: bandConfigFor(rows, id) });
  }
  const splits = new Map<number, Map<number, SplitRow>>();
  for (const s of rows.splits) {
    if (s.removedAt !== null && s.removedAt !== undefined) continue;
    const mine = splits.get(s.cycleId) ?? new Map<number, SplitRow>();
    splits.set(s.cycleId, mine.set(s.subjectId, s));
  }
  const config: Record<string, MechanismCfg> = Object.create(null) as Record<string, MechanismCfg>;
  for (const c of rows.config) config[c.businessGroup] = c;
  return { config, cycles, splits, users: new Map(rows.users.map((u) => [u.id, u])), names };
}

const own = <T>(o: Readonly<Record<string, T>>, k: string): T | undefined => (Object.hasOwn(o, k) ? o[k] : undefined);
const trimmed = (v: string | null | undefined): string => (v ?? '').trim();

/** pm_bands_for: a named person, else the department rule, else the unit rule, else the group's table. */
function bandsFor(b: BandConfig, bg: string, userId?: number, user?: OverallUser): BandStarts {
  const company = trimmed(user?.company), department = trimmed(user?.department);
  if (company && bg) {
    const named = b.people.find((p) => p.userId === userId);
    if (named && named.businessGroup === bg && named.company === company) return named.starts;
    // Departments that differ only in surrounding spaces are one key once trimmed: OneHR's dict keeps the last row SQLite returns (rowid order, the rows' order here).
    const rule = (d: string) => b.rules.filter((r) => r.businessGroup === bg && r.company === company && r.department === d).at(-1);
    const hit = (department ? rule(department) : undefined) ?? rule('');
    if (hit) return hit.starts;
  }
  return bandTable(b, bg);
}
function bandTable(b: BandConfig, bg: string): BandStarts {
  const rows = own(b.tables, bg);
  return rows?.length ? rows : own(b.templateTables, bg) ?? [];
}
function labelIn(rows: BandStarts, value: number): string | null {
  let label: string | null = null;
  for (const [lab, lo] of rows) {
    if (lo <= value) label = lab;
    else break;
  }
  return label;
}

type Scored = { line: OverallLine; mechanism: Mechanism | null; locked: boolean; value: number | null };

function scoreLine(data: OverallData, t: OverallLine): Scored {
  const r = t.result;
  const visible = !r || pyTruthy(r.draft) || pyTruthy(r.removed_at) ? null : r;
  const locked = (t.chainLength > 0 && t.approvals.length >= t.chainLength) || pyTruthy(visible?.admin_filled) || Boolean(t.nrLocked);
  const cfg = own(data.config, t.businessGroup);
  const rating = pyTruthy(t.rating_line);
  const mechanism = rating ? 'A' : cfg?.mechanism ?? null;
  const score = cfg || rating
    ? scoreKpiLine(cfg ?? { mechanism: 'A', variant: 'base' }, t, effectiveValue({ approvals: [...t.approvals], result: visible }))
    : null;
  return { line: t, mechanism, locked, value: score ? score.value : null };
}

function weighted(lines: readonly Scored[]): number | null {
  let total = 0, sum = 0;
  for (const s of lines) {
    total += s.line.weightage;
    sum += (s.value as number) * s.line.weightage;
  }
  return total <= 0 ? null : sum / total;
}

/**
 * _pm_overall_lines over one person's lines, every line locked and scored: else null, never a partial total.
 * `requireLocked` false is OneHR's provisional figure (the lines that have a score), for the split-year preview only.
 */
function overallOfLines(
  data: OverallData, cycle: OverallCycle, subjectId: number, lines: readonly OverallLine[], requireLocked = true,
): Overall | null {
  if (!lines.length) return null;
  let scored = [...lines].sort((a, b) => a.id - b.id).map((t) => scoreLine(data, t));
  const real = scored.filter((s) => !pyTruthy(s.line.rating_line));
  if (real.length && (new Set(real.map((s) => s.mechanism)).size > 1 || real.some((s) => pyTruthy(s.line.bgPending)))) return null;
  if (requireLocked && (scored.some((s) => !s.locked) || scored.some((s) => s.value === null))) return null;
  if (!requireLocked) scored = scored.filter((s) => s.value !== null);
  if (!scored.length) return null;
  // a rating line is mechanism A in every group, and A wins over B when both are present
  const a = scored.filter((s) => s.mechanism === 'A');
  const mechanism: Mechanism = a.length ? 'A' : 'B';
  const value = weighted(a.length ? a : scored.filter((s) => s.mechanism === 'B'));
  if (value === null) return null;
  const rows = mechanism === 'A' ? bandTable(cycle.bands, '')
    : bandsFor(cycle.bands, scored[0].line.businessGroup, subjectId, data.users.get(subjectId));
  return { mechanism, value, label: labelIn(rows, value) };
}

const BANDS = ['UA', 'BE', 'ME', 'AE', 'OU'] as const;
const half = (o: Overall): SplitHalf => ({ value: o.value, label: o.label, mechanism: o.mechanism });
const unitName = (data: OverallData, bg: string | null, company: string) => (company ? data.names.displayCompany(bg, company) : '');
const roleText = (parts: readonly (string | null | undefined)[]) => parts.filter(Boolean).join(', ') || 'Not recorded';

function roleFrom(data: OverallData, raw: string | null, bg: string | null): string {
  if (!raw) return 'Not recorded';
  let d: unknown;
  try {
    d = JSON.parse(raw);
  } catch {
    return raw;
  }
  if (!d || typeof d !== 'object' || Array.isArray(d)) return 'Not recorded';
  const o = d as { title?: string; bg?: string; company?: string };
  return roleText([data.names.properName(trimmed(o.title)), unitName(data, o.bg || bg, trimmed(o.company))]);
}

/** _pm_split_blend: the two halves' figures and roles around `blendHalves`. */
function blend(data: OverallData, cycle: OverallCycle, sid: number, row: SplitRow, ye: Overall, mid: Overall): Overall | null {
  const user = data.users.get(sid);
  const bg = user?.businessGroup ?? null;
  const wm = Math.trunc(row.weightMid), wy = Math.trunc(row.weightYe);
  const split: SplitInfo = {
    mid: half(mid), ye: half(ye), weight_mid: wm, weight_ye: wy, mixed: false,
    role_from: roleFrom(data, row.roleFrom, bg),
    role_to: roleText([data.names.properName(trimmed(user?.jobTitle)), unitName(data, bg, trimmed(user?.company))]),
  };
  const mechanism = ye.mechanism;
  const out = blendHalves(split.mid, split.ye, wm, wy,
    (v) => labelIn(mechanism === 'A' ? bandTable(cycle.bands, '') : bandsFor(cycle.bands, bg ?? '', sid, user), v));
  if (!out) return null;
  split.mixed = out.mixed;
  return { mechanism, value: out.value, label: out.label, split };
}

export type Overalls = {
  overalls: Map<number, Overall | null>;
  /** Why a split-year person has no figure. */
  why: Map<number, string>;
};

/** `pm_final_overalls`: every asked-for person, null where there is no complete figure. */
export function finalOveralls(data: OverallData, cycleId: number, subjectIds: readonly number[], split = true): Overalls {
  const overalls = new Map<number, Overall | null>(), why = new Map<number, string>();
  const cycle = data.cycles.get(cycleId);
  for (const sid of subjectIds) overalls.set(sid, cycle ? overallOfLines(data, cycle, sid, cycle.lines.get(sid) ?? []) : null);
  const rows = split ? data.splits.get(cycleId) : undefined;
  if (!cycle || !rows) return { overalls, why };
  for (const [sid, ye] of overalls) {
    const row = rows.get(sid);
    if (!row || !ye) continue;
    const mid = finalOveralls(data, row.midCycleId, [sid], false).overalls.get(sid);
    if (!mid) {
      overalls.set(sid, null);
      why.set(sid, 'Their Mid-Year KPI score is not available');
      continue;
    }
    const out = blend(data, cycle, sid, row, ye, mid);
    if (!out) why.set(sid, "A half's band is missing");
    overalls.set(sid, out);
  }
  return { overalls, why };
}

/** OneHR's `final_result` dict. */
/** `_split_figures`: what a weighting would give, before or after every Year-End line is moderated. */
export function splitFigures(data: OverallData, cycleId: number, subjectId: number, row: SplitRow) {
  const cycle = data.cycles.get(cycleId);
  const mid = finalOveralls(data, row.midCycleId, [subjectId], false).overalls.get(subjectId) ?? null;
  const locked = finalOveralls(data, cycleId, [subjectId], false).overalls.get(subjectId) ?? null;
  const ye = locked ?? (cycle ? overallOfLines(data, cycle, subjectId, cycle.lines.get(subjectId) ?? [], false) : null);
  const blended = cycle && mid && ye ? blend(data, cycle, subjectId, row, ye, mid) : null;
  return { mid, ye, yeFinal: locked !== null, blended };
}

export type FinalRead = { band: string; final: boolean; stage: string; score_valid: boolean };
export type OverallLabels = ReadonlyMap<number, { label: string | null } | null>;

/**
 * `final_result(subject, cycle, kind, use_pin, ov_map)`. `person` is liveSnapshots' entry for them. `ovMap`, when given,
 * replaces the overall figures (a person missing from it has no line manager rating).
 */
export function finalResultFor(
  person: LivePerson, data: OverallData, cycleId: number, subjectId: number, kind: ResultKind,
  usePin = true, ovMap?: OverallLabels,
): FinalRead | null {
  // the pm snapshot carries both kinds' pins and the potential's live result
  const base = person.pm;
  let snapshot = usePin ? base : { ...base, pins: {} };
  if (kind === 'pm' && !(usePin && base.pins.pm)) {
    const map = ovMap ?? finalOveralls(data, cycleId, [subjectId]).overalls;
    snapshot = { ...snapshot, lmOverall: (map.get(subjectId)?.label ?? null) as Band | null };
  }
  const r = finalResult(snapshot, kind);
  return r ? { band: r.band as string, final: r.final, stage: r.stage as string, score_valid: r.scoreValid } : null;
}

export type TalentStatus = { name: string; slug: string; perf: string | null; pot: string | null; imported?: true };
export type TalentCycle = { name?: string | null; year?: number | string | null; half?: number | string | null };
export type ImportedTalent = { category: string; performanceBand: string | null; potentialBand: string | null };

export const SLUG: Readonly<Record<string, string>> = { 'PIP/Improvement': 'pip-improvement', 'Solid Core': 'solid-core', Star: 'star', 'Super Star': 'super-star' };
const POTENTIALS = ['Low', 'Mid', 'High'];

/** _cycle_year_half: [year, half 0 Early / 1 Mid / 2 Year-End], from the columns, else from the name. */
export function cycleYearHalf(c: TalentCycle | null): [number | null, 0 | 1 | 2 | null] {
  if (!c) return [null, null];
  const name = c.name || '';
  let year: number | null = null;
  if (typeof c.year === 'number') year = Math.trunc(c.year);
  else if (c.year && /^\s*[+-]?\d+\s*$/.test(c.year)) year = Number(c.year);
  if (!year) {
    const m = /(?<![\p{L}\p{N}_])(20\d\d)(?![\p{L}\p{N}_])/u.exec(name);
    year = m ? Number(m[1]) : null;
  }
  const h = String(c.half ?? '').trim().toUpperCase();
  let hf: 0 | 1 | 2 | null = ['0', 'EY'].includes(h) ? 0 : ['1', 'HY1', 'H1'].includes(h) ? 1 : ['2', 'HY2', 'H2'].includes(h) ? 2 : null;
  if (hf === null) hf = /early/i.test(name) ? 0 : /mid/i.test(name) ? 1 : /year[- ]?end/i.test(name) ? 2 : null;
  return [year, hf];
}

export type TalentInput = {
  person: LivePerson;
  data: OverallData;
  cycleId: number;
  subjectId: number;
  cycle: TalentCycle | null;
  /** A talent_releases row exists for them in this cycle. */
  released: boolean;
  /** The result_pins 'talent' row's detail. */
  pinDetail: string | null;
  /** The live `source='import'` talent_status_history row for a year. */
  imported(year: number): ImportedTalent | null;
};

/** `talent_status_for`. A pinned detail is returned as stored (any JSON). */
export function talentStatusFor(input: TalentInput, releasedOnly = true, usePin = true): TalentStatus | null {
  const { data, cycleId, subjectId } = input;
  return talentStatusOver({ ...input, overall: () => finalOveralls(data, cycleId, [subjectId]).overalls.get(subjectId) ?? null }, releasedOnly, usePin);
}

/** The same over a `_dash_overall` the caller already holds (the batched loader); read only once the gate and the pin are past. */
export function talentStatusOver(
  input: Omit<TalentInput, 'data' | 'subjectId'> & { overall(): { label: string | null } | null }, releasedOnly = true, usePin = true,
): TalentStatus | null {
  const { person, cycleId } = input;
  if (!cycleId || (releasedOnly && !input.released)) return null;
  if (usePin && input.pinDetail) {
    try {
      return JSON.parse(input.pinDetail) as TalentStatus | null;
    } catch {
      // unreadable: work it out
    }
  }
  const fallback = (): TalentStatus | null => {
    const [year, hf] = cycleYearHalf(input.cycle);
    if (!year || hf !== 2) return null;
    const r = input.imported(year);
    if (!r || !Object.hasOwn(SLUG, r.category)) return null;
    const known = (BANDS as readonly string[]).includes(r.performanceBand ?? '') && POTENTIALS.includes(r.potentialBand as string);
    return {
      name: r.category, slug: SLUG[r.category], imported: true,
      perf: known ? r.performanceBand : null, pot: known ? r.potentialBand : null,
    };
  };
  const overall = input.overall();
  const pe = pmEffectiveBand(person.pm, (overall?.label ?? null) as Band | null);
  if (!overall && pe.source === 'raw') return fallback();
  const pot = potEffectiveBand(person.pot, person.potInput);
  const potBand = potBandPlaces(pot, Boolean(person.potInput.raw360?.scoreValid));
  const perf = pe.band;
  const category = perf && potBand ? talentCategory(perf, potBand) : null;
  if (!category) return fallback();
  return { name: category, slug: SLUG[category] ?? '', perf, pot: potBand };
}
