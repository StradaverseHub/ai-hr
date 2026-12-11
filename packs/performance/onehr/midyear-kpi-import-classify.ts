/**
 * Mid-Year slice 13a part 2: the KPI targets import's classify step, ported from OneHR's own code (cc994df2, app.py 47642-48058).
 *
 *  - `ktiIn` (47642)           a query run over many ids in chunks of 500.
 *  - `ktiClassify` (47652)     each valid row's fate: existing_id, skip (nr / approved / bu) and an update's changes.
 *  - `ktiCtx`, `ktiUnits`, `ktiInfo`, `ktiRowOptions` (47799-48005)   the lookups and the options one file row has.
 *  - `ktiBuMatches` (48007)    the rows that match a BU KPI, the new-BU-KPI groups and their targets.
 *
 * Every SQL read is a typed hook (one batched call each; a hook filters the way the SQL in the comment does). The writers' own
 * rules (`_bu_kpi_state`, `_bu_add_cycle_refusal`, `_bu_kpi_weight`, `_bu_kpi_covers`, `_bu_line_locked`, `_bu_guest_refusal`,
 * `pm_bu_level_names`) are slice 13c and arrive as hooks, called with OneHR's own arguments. The unit-name rule is the real
 * `kpiUnitNormalise` (through `defaultDeps`).
 *
 * Quirks kept on purpose: every text sort is by code point (Python's), the name order is OneHR's `_kpi_key`, the `new_groups` tie
 * pre-picks nothing, the `total` held weight is summed left to right.
 */
import {
  BU_SCALE_COLS, KTI_BU_WHY, defaultDeps, fmtG, kpiKey, ktiLibRow, ktiNamedIn, ktiNum, ktiPickSetup, ktiQualifier, ktiNames,
  ktiSameScale, ktiScaleText, ktiSigId, ktiTargetSig, ktiUnitTerms, pySplit, pyStr, pyStrip,
  type Deps, type Rec,
} from './midyear-kpi-import-model';
import { pyTruthy } from './source-rules';

const dep = (d: Partial<Deps>): Deps => ({ ...defaultDeps, ...d });
const tidy = (s: unknown): string => pySplit(String(s ?? '')).join(' ');
/** Python string order: by code point (UTF-8 byte order is the same order). */
export const cpCmp = (a: string, b: string): number => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
const numCmp = (a: number, b: number): number => (a < b ? -1 : a > b ? 1 : 0);
const pair = (a: unknown, b: unknown): string => JSON.stringify([a ?? null, b ?? null]);
const truthyOr = (v: unknown, other: string): string => (pyTruthy(v) ? String(v) : other);

/** 141460: the KPI a line's name stands for, its Focus taken off the end. */
export function kpiLineBase(name: string | null | undefined, focus: string | null | undefined, deps: Partial<Deps> = {}): string {
  const n = name || '';
  const f = tidy(focus || '');
  const suffix = dep(deps).focusSep + f;
  return f && n.endsWith(suffix) ? n.slice(0, n.length - suffix.length) : n;
}
/** 55699: a BU KPI's root: the part of its name before the first ': ' (the whole name when it has none). */
export function buRoot(name: string | null | undefined): string {
  const s = name || '';
  const i = s.indexOf(': ');
  return pyStrip(i < 0 ? s : s.slice(0, i));
}

/** 47642: rows of a query over many ids, in chunks of 500, so a large file never hits SQLite's variable limit. */
export function ktiIn<T>(run: (part: unknown[]) => T[], ids: Iterable<unknown>): T[] {
  const all = [...ids];
  const out: T[] = [];
  for (let i = 0; i < all.length; i += 500) out.push(...run(all.slice(i, i + 500)));
  return out;
}

// ---- classify (47652) --------------------------------------------------------------------------------------------------

export type ClassifyHooks = {
  /** SELECT * FROM pm_kpi_targets WHERE cycle_id=? AND subject_id IN (...). */
  targets(cycleId: unknown, sids: unknown[]): Rec[];
  /** SELECT DISTINCT kpi_target_id FROM pm_kpi_approvals WHERE kpi_target_id IN (...): the ids. */
  actedTargets(tids: unknown[]): unknown[];
  /** SELECT kpi_target_id, approver_id FROM pm_kpi_target_approvers WHERE kpi_target_id IN (...) ORDER BY kpi_target_id, seq. */
  chainRows(tids: unknown[]): [unknown, unknown][];
  /** SELECT id, full_name FROM users WHERE id IN (...). */
  userNames(ids: unknown[]): Rec[];
  /** SELECT id, manager_id FROM users WHERE id IN (...). */
  userManagers(ids: unknown[]): Rec[];
  /** SELECT DISTINCT subject_id FROM pm_kpi_nr WHERE undone_at IS NULL AND cycle_id=? AND subject_id IN (...): the ids. */
  nrPeople(cycleId: unknown, sids: unknown[]): unknown[];
};

/** {subject id: {line name: the line}}; a null-prototype object per person, so a line named "constructor" is only a line. */
export type Current = Map<unknown, Rec>;

/** 47652: each valid row's fate, worked out once (the rows are updated in place); returns the people's current lines. */
export function ktiClassify(period: Rec, chk: { valid: Rec[] }, h: ClassifyHooks, deps: Partial<Deps> = {}): { current: Current } {
  void deps;
  const cid = period.id;
  const valid = chk.valid;
  const sids = [...new Set(valid.map((r) => r.subject_id))].sort(numCmp);
  const current: Current = new Map();
  for (const t of ktiIn((p) => h.targets(cid, p), sids)) {
    let lines = current.get(t.subject_id);
    if (!lines) current.set(t.subject_id, (lines = Object.create(null) as Rec));
    lines[t.kpi_name] = t;
  }
  const tids: unknown[] = [];
  for (const lines of current.values()) for (const k of Object.keys(lines)) tids.push(lines[k].id);
  const acted = new Set(ktiIn((p) => h.actedTargets(p), tids));
  const chain = new Map<unknown, unknown[]>();
  for (const [tid, ap] of ktiIn((p) => h.chainRows(p), tids)) {
    const list = chain.get(tid);
    if (list) list.push(ap);
    else chain.set(tid, [ap]);
  }
  const ids = new Set<unknown>();
  for (const v of chain.values()) for (const a of v) ids.add(a);
  for (const r of valid) for (const a of r.approver_ids) ids.add(a);
  const names = new Map<unknown, unknown>(ktiIn((p) => h.userNames(p), ids).map((u) => [u.id, u.full_name]));
  const mgr = new Map<unknown, unknown>(ktiIn((p) => h.userManagers(p), sids).map((u) => [u.id, u.manager_id]));
  const nrPeople = new Set(ktiIn((p) => h.nrPeople(cid, p), sids));

  const who = (sid: unknown, ap: unknown[]): string => {
    if (!ap.length) return 'No moderator';
    return ap[0] === mgr.get(sid) ? 'Line manager' : `${pyStr(names.has(ap[0]) ? names.get(ap[0]) : '?')} (matrix manager)`;
  };
  for (const r of valid) {
    const cur = current.get(r.subject_id);
    const t: Rec | undefined = cur && Object.hasOwn(cur, r.kpi_name) ? cur[r.kpi_name] : undefined;
    r.existing_id = t ? t.id : null;
    r.skip = null;
    r.changes = [];
    if (nrPeople.has(r.subject_id)) { r.skip = 'nr'; continue; }
    if (!t) continue;
    if (acted.has(t.id)) { r.skip = 'approved'; continue; }
    if (pyTruthy(t.bu_kpi_id)) { r.skip = 'bu'; continue; }
    const ch: [string, string, string][] = [];
    if (!ktiSameScale(t, r)) ch.push(['Target', ktiScaleText(t, t.unit), ktiScaleText(r, r.unit)]);
    if (ktiNum(t.weightage) !== ktiNum(r.weightage)) {
      ch.push(['Weight', `${fmtG(pyTruthy(t.weightage) ? t.weightage : 0)}%`, `${fmtG(r.weightage)}%`]);
    }
    for (const [field, col] of [['Method', 'method'], ['Unit', 'unit'], ['Category', 'category'], ['Description', 'description'], ['Focus', 'focus']] as const) {
      if (truthyOr(t[col], '') !== truthyOr(r[col], '')) ch.push([field, truthyOr(t[col], '(none)'), truthyOr(r[col], '(none)')]);
    }
    const have = chain.get(t.id) ?? [];
    const want: unknown[] = r.approver_ids;
    if (have.length !== want.length || have.some((a, i) => a !== want[i])) {
      ch.push(['Moderator', who(r.subject_id, have), who(r.subject_id, want)]);
    }
    r.changes = ch;
  }
  return { current };
}

// ---- the matches (47799-48058) -----------------------------------------------------------------------------------------

export type MatchHooks = {
  /** SELECT * FROM pm_bu_kpis WHERE cycle_id=? ORDER BY company, kpi_name. */
  buKpis(cycleId: unknown): Rec[];
  /** SELECT * FROM pm_kpi_aliases. */
  aliases(): Rec[];
  /** SELECT * FROM users WHERE id IN (...). */
  people(ids: unknown[]): Rec[];
  /** SELECT * FROM pm_kpi_library WHERE active=1 AND business_group IN (...), in table order. */
  libraries(groups: unknown[]): Rec[];
  /** SELECT company FROM org_units WHERE business_group=?. */
  orgUnitCompanies(bg: unknown): unknown[];
  /** SELECT DISTINCT company FROM users WHERE business_group=? AND left_at IS NULL AND role!='admin'. */
  peopleCompanies(bg: unknown): unknown[];
  /** SELECT business_group, company FROM org_units. */
  allOrgUnits(): [unknown, unknown][];
  /** `_bu_kpi_state`: [open, note]. */
  buKpiState(period: Rec): [boolean, string | null];
  /** `_bu_add_cycle_refusal`: the refusal, or '' / null. */
  addCycleRefusal(me: Rec, period: Rec, spec: Rec): string | null;
  /** `_bu_kpi_weight(setup, person, line)`: the weight, or null when the person's grade is in no band. */
  kpiWeight(setup: Rec, person: Rec, line: Rec): number | null;
  /** `_bu_kpi_covers`. */
  kpiCovers(setup: Rec, person: Rec): boolean;
  /** `_bu_line_locked`. */
  lineLocked(targetId: unknown): boolean;
  /** `_bu_guest_refusal(me, period, setup, person, weight, held, total)`: the refusal, or '' / null. */
  guestRefusal(me: Rec, period: Rec, setup: Rec, person: Rec, weight: unknown, held: Set<string>, total: number): string | null;
  /** `pm_bu_level_names`: the person's BU-level KPI names (folded keys). */
  buLevelNames(person: Rec): Set<string>;
};

export type Ctx = {
  h: MatchHooks;
  deps: Deps;
  period: Rec;
  me: Rec | null;
  /** (bg, company) -> {folded name: saved setup}; insertion order kept. */
  byUnit: Map<string, { bg: unknown; co: unknown; setups: Map<string, Rec> }>;
  /** (bg, folded root) -> saved setups. */
  byRoot: Map<string, Rec[]>;
  roots: Set<string>;
  units: Map<unknown, Map<string, string>>;
  otherUnits: [unknown, unknown][] | null;
  buNames: Map<unknown, Set<string>>;
  aliases: Map<string, Rec>;
  people: Map<unknown, Rec>;
  holds: Set<string>;
  libs: Record<string, Rec[]>;
  after: Map<unknown, Map<string, [number, string]>>;
  newWhy: string | null;
  open?: boolean;
};

/** 47799: the lookups every row of the file is matched against, read once. */
export function ktiCtx(period: Rec, chk: { valid: Rec[] }, cls: { current: Current }, rows: Rec[], me: Rec | null, h: MatchHooks, deps: Partial<Deps> = {}): Ctx {
  const c: Ctx = {
    h, deps: dep(deps), period, me, byUnit: new Map(), byRoot: new Map(), roots: new Set(), units: new Map(), otherUnits: null,
    buNames: new Map(), aliases: new Map(), people: new Map(), holds: new Set(), libs: {}, after: new Map(), newWhy: null,
  };
  for (const s of h.buKpis(period.id)) {
    const uk = pair(s.business_group, s.company);
    let u = c.byUnit.get(uk);
    if (!u) c.byUnit.set(uk, (u = { bg: s.business_group, co: s.company, setups: new Map() }));
    u.setups.set(kpiKey(s.kpi_name), s);
    const rk = kpiKey(buRoot(s.kpi_name));
    const bk = pair(s.business_group, rk);
    const list = c.byRoot.get(bk);
    if (list) list.push(s);
    else c.byRoot.set(bk, [s]);
    c.roots.add(rk);
  }
  for (const a of h.aliases()) c.aliases.set(pair(a.business_group, a.alias_key), a);
  for (const u of ktiIn((p) => h.people(p), new Set(rows.map((r) => r.subject_id)))) c.people.set(u.id, u);
  for (const [sid, lines] of cls.current) for (const n of Object.keys(lines)) c.holds.add(`${pyStr(sid)}\u0001${kpiKey(n)}`);
  for (const r of chk.valid) c.holds.add(`${pyStr(r.subject_id)}\u0001${kpiKey(r.kpi_name)}`);
  const groups = [...new Set(rows.map((r) => r.business_group))].sort((a, b) => cpCmp(String(a), String(b)));
  for (const lr of h.libraries(groups)) {
    const k = `${lr.business_group}\u0001${kpiKey(lr.kpi_name)}`;
    (c.libs[k] ??= []).push({ ...lr });
  }
  for (const [sid, lines] of cls.current) {
    for (const n of Object.keys(lines)) {
      const t = lines[n];
      let m = c.after.get(sid);
      if (!m) c.after.set(sid, (m = new Map()));
      m.set(n, [pyTruthy(t.weightage) ? t.weightage : 0, kpiKey(kpiLineBase(n, t.focus, deps))]);
    }
  }
  for (const r of chk.valid) {
    if (!r.skip) {
      let m = c.after.get(r.subject_id);
      if (!m) c.after.set(r.subject_id, (m = new Map()));
      m.set(r.kpi_name, [pyTruthy(r.weightage) ? r.weightage : 0, kpiKey(r.base_name)]);
    }
  }
  c.newWhy = me !== null ? h.addCycleRefusal(me, period, { cycle_id: period.id, carriers: 'holders', weight_mode: 'own' }) : 'No one is signed in.';
  return c;
}

/** 47834: {company: display name} of a business group's units: its org units, the companies of its people and of its saved BU KPIs. */
export function ktiUnits(c: Ctx, bg: unknown): Map<string, string> {
  let got = c.units.get(bg);
  if (!got) {
    const cos = new Set<unknown>(c.h.orgUnitCompanies(bg));
    for (const co of c.h.peopleCompanies(bg)) cos.add(co);
    for (const u of c.byUnit.values()) if (u.bg === bg) cos.add(u.co);
    got = new Map();
    for (const co of cos) {
      if (pyStrip(String(co ?? '')) === '') continue;
      got.set(co as string, c.deps.displayCompany(bg, co) || (co as string));
    }
    c.units.set(bg, got);
  }
  return got;
}

/** 47845: the info row of an item. */
export function ktiInfo(item: Rec, kindWhy: string, how: string, unit: string, text: string, gkey: string): Rec {
  Object.assign(item, {
    kind: 'info', status: 'info', why: kindWhy, gkey, target_unit: unit, how, setup_id: null, setup_name: item.kpi_name,
    unit_target: '', same: false, unit_weight: null, weight_rule: '', why_text: text,
  });
  return item;
}

type Opt = ['saved' | 'new', Rec, string, boolean];

/** 47851: the options one file row has: ['item', item], ['library_only', info row] or null (nothing to ask). */
export function ktiRowOptions(c: Ctx, r: Rec): ['item' | 'library_only', Rec] | null {
  const { h, me, period } = c;
  const dc = c.deps.displayCompany;
  const person = c.people.get(r.subject_id);
  if (!person) throw new Error(`KeyError: ${pyStr(r.subject_id)}`);
  const bg = r.business_group;
  const ownCo = r.company;
  const rootsOf = (key: string): Rec[] => c.byRoot.get(pair(bg, key)) ?? [];
  const cand = c.byUnit.get(pair(bg, ownCo))?.setups ?? new Map<string, Rec>();
  const baseKey = kpiKey(r.base_name);
  const al = c.aliases.get(pair(bg, baseKey));
  const item: Rec = {
    key: `${pyStr(r.eid)}|${pyStr(r.kpi_name)}`, row: r.row, eid: r.eid, name: r.subject_name, job: r.job, subject_id: r.subject_id,
    kpi_name: r.kpi_name, unit: dc(bg, ownCo), unit_co: ownCo, file_target: ktiScaleText(r, r.unit), weight: r.weightage, snippet: '',
    options: [], rec: null, alias_of: null, existing_id: r.existing_id,
  };
  const libOf = (key: string): Rec[] => c.libs[`${bg}\u0001${key}`] ?? [];
  const roots = [...new Set([kpiKey(buRoot(r.base_name)), ...(al ? [kpiKey(buRoot(al.into_name))] : [])])]
    .filter((rk) => rootsOf(rk).length > 0 || libOf(rk).some((x) => pyTruthy(x.bu_level)));
  // ---- (1) another unit of the group named ----
  const named: string[] = [];
  let ownNamed = false;
  let rkUsed: string | null = null;
  const fieldOf = new Map<string, string>();
  if (me !== null) {
    for (const rk of roots) {
      const units = [...ktiUnits(c, bg).entries()].sort((a, b) => cpCmp(a[1].toLowerCase(), b[1].toLowerCase()));
      for (const [co] of units) {
        const f = ktiNamedIn(r, ktiUnitTerms(bg, co, rootsOf(rk).filter((x) => x.company === co), c.deps));
        if (!f) continue;
        if (co === ownCo) ownNamed = true;
        else {
          named.push(co);
          fieldOf.set(co, f);
        }
      }
      if (named.length) { rkUsed = rk; break; }
      ownNamed = false;
    }
  }
  let options: Opt[] = [];
  let how = '';
  if (named.length) {
    const targets = [...named];
    if (ownNamed && rootsOf(rkUsed!).some((x) => x.company === ownCo)) targets.push(ownCo);
    const unitName = (co: string) => (ktiUnits(c, bg).get(co) || co).toLowerCase();
    targets.sort((a, b) => cpCmp(unitName(a), unitName(b)));
    let variants: Rec[] = [];
    if (targets.length >= 2) {
      variants = rootsOf(rkUsed!).filter((x) => targets.includes(x.company) && ktiQualifier(x.kpi_name) !== '' && targets.every(
        (co) => [dc(bg, co), co].some((t) => ktiNames(ktiQualifier(x.kpi_name), t))));
    }
    if (variants.length === 1) options = [['saved', variants[0]!, variants[0]!.company, false]];
    else {
      for (const co of targets) {
        const ss = ktiPickSetup(
          [...rootsOf(rkUsed!)].sort((a, b) => cpCmp(kpiKey(a.kpi_name), kpiKey(b.kpi_name))).filter((x) => x.company === co), r);
        if (ss.length) options.push(...ss.map((x): Opt => ['saved', x, co, false]));
        else {
          const [lr, buHere] = ktiLibRow(c.libs, bg, rkUsed!, co);
          if (lr !== null) options.push(['new', lr, co, buHere]);
        }
      }
    }
    const firstUnit = ktiUnits(c, bg).get(named[0]!) || named[0]!;
    const label = fieldOf.get(named[0]!)!;
    how = targets.length === 1 ? `${label} names ${firstUnit}` : `${label} names ${targets.length} units`;
    if (!options.length) {
      return ['item', ktiInfo(item, 'xnone', how, firstUnit,
        `Names ${firstUnit}, which has no BU KPI of that name, and the KPI isn't in the KPI library: it goes in as their own line.`, `info|${rkUsed}`)];
    }
  } else {
    // ---- (2) a unit of ANOTHER business group named: an info row ----
    if (me !== null && (roots.length > 0 || c.roots.has(baseKey) || c.roots.has(kpiKey(buRoot(r.base_name))))) {
      if (c.otherUnits === null) {
        const seen = new Map<string, [unknown, unknown]>();
        for (const x of h.allOrgUnits()) if (pyStrip(String(x[1] ?? '')) !== '') seen.set(pair(x[0], x[1]), x);
        c.otherUnits = [...seen.values()].sort((a, b) => cpCmp((dc(a[0], a[1]) || '').toLowerCase(), (dc(b[0], b[1]) || '').toLowerCase()));
      }
      for (const [b2, co2] of c.otherUnits) {
        const d2 = dc(b2, co2) || (co2 as string);
        const f = b2 !== bg ? ktiNamedIn(r, [d2, co2 as string]) : null;
        if (f) {
          return ['item', ktiInfo(item, 'xgroup', `${f} names ${d2}`, d2, `Names ${d2}, another business group: it goes in as their own line.`,
            `info|${roots.length ? roots[0] : baseKey}`)];
        }
      }
    }
    // ---- (3) naming none: the person's OWN unit's BU KPI by name, library alias or Focus, then the library ----
    let s: Rec | undefined = cand.get(baseKey);
    let how0: string | null = null;
    let aliasOf: string | null = null;
    if (s !== undefined) how0 = pyTruthy(r.focus) ? 'focus' : 'name';
    else if (al !== undefined && cand.has(kpiKey(al.into_name))) {
      s = cand.get(kpiKey(al.into_name))!;
      how0 = 'alias';
      aliasOf = al.into_name;
    }
    if (s !== undefined) {
      options = [['saved', s, ownCo, false]];
      how = how0 === 'focus' ? 'Same KPI with a Focus' : how0 === 'name' ? 'Same name' : `Library alias of ${pyStr(aliasOf || s.kpi_name)}`;
      item.alias_of = aliasOf;
    } else {
      let bn = c.buNames.get(r.subject_id);
      if (!bn) c.buNames.set(r.subject_id, (bn = h.buLevelNames(person)));
      if (!bn.has(baseKey)) return null;
      const [lr, buHere] = ktiLibRow(c.libs, bg, baseKey, ownCo);
      const rk0 = kpiKey(buRoot(r.base_name));
      if (me !== null && lr !== null && !rootsOf(rk0).some((x) => x.company === ownCo)) {
        options = [['new', lr, ownCo, buHere]];
        how = 'BU-level in the library';
      } else {
        return ['library_only', { row: r.row, eid: r.eid, name: r.subject_name, kpi_name: r.kpi_name, unit: dc(bg, ownCo), file_target: ktiScaleText(r, r.unit) }];
      }
    }
  }
  // ---- the options, each one's state the writer's own ----
  item.how = how;
  const mine = c.after.get(r.subject_id) ?? new Map<string, [number, string]>();
  const held = new Set<string>();
  let total = 0;
  for (const [n, [w, b]] of mine) if (n !== r.kpi_name) { held.add(b); total += w; }
  for (const [kind, x, co, buHere] of options) {
    const unit = dc(bg, co) || co;
    let opt: Rec;
    if (kind === 'saved') {
      const ownUnit = co === ownCo;
      let w: number | null;
      let why: string | null;
      let text: string;
      if (ownUnit) {
        w = h.kpiWeight(x, person, { weightage: r.weightage });
        const renamed = kpiKey(r.kpi_name) !== kpiKey(x.kpi_name);
        why = !c.open ? 'closed'
          : pyTruthy(r.existing_id) && h.lineLocked(r.existing_id) ? 'locked'
            : !(h.kpiCovers(x, person) || x.carriers === 'pick' || x.carriers === 'holders') ? 'rule'
              : w === null ? 'band'
                : renamed && c.holds.has(`${pyStr(r.subject_id)}\u0001${kpiKey(x.kpi_name)}`) ? 'clash' : null;
        text = (why !== null && Object.hasOwn(KTI_BU_WHY, why) ? KTI_BU_WHY[why] : '') as string;
      } else {
        w = r.weightage;
        if (pyTruthy(r.existing_id) && h.lineLocked(r.existing_id)) {
          why = 'locked';
          text = KTI_BU_WHY.locked!;
        } else {
          const gw = h.guestRefusal(me!, period, x, person, r.weightage, held, total);
          why = pyTruthy(gw) ? (gw!.includes('already carry') ? 'xclash' : 'xrefused') : null;
          text = pyTruthy(gw) ? `${gw} It goes in as their own line.` : '';
        }
      }
      opt = { kind: 'saved', setup_id: x.id, co, unit, setup_name: x.kpi_name, own_unit: ownUnit, disabled: why !== null, why, why_text: text, weight: w };
    } else {
      const nw = pyTruthy(c.newWhy);
      opt = {
        kind: 'new', setup_id: null, co, unit, setup_name: x.kpi_name, lib_id: x.id, bu_here: buHere, own_unit: co === ownCo, disabled: nw,
        why: nw ? 'xcycle' : null, why_text: nw ? `${c.newWhy} It goes in as their own line.` : '', weight: r.weightage,
        gkey: `new|${pyStr(bg)}|${co}|${kpiKey(x.kpi_name)}`,
      };
    }
    item.options.push(opt);
  }
  const opts: Rec[] = item.options;
  const one = opts.length === 1;
  for (const opt of opts) {
    opt.value = one ? (opt.kind === 'saved' ? 'bu' : 'new') : opt.kind === 'saved' ? `bu:${opt.setup_id}` : `new:${opt.co}`;
  }
  const free = opts.filter((o) => !o.disabled);
  const first = opts[0]!;
  Object.assign(item, {
    kind: first.kind === 'new' ? 'new' : first.own_unit ? 'own' : 'other', setup_id: first.setup_id, setup_name: first.setup_name,
    target_unit: first.unit, gkey: first.kind === 'new' ? first.gkey : `s|${first.setup_id}`,
  });
  if (first.kind === 'saved') {
    const s0 = options.find((o) => o[0] === 'saved')![1];
    Object.assign(item, {
      unit_target: ktiScaleText(s0, s0.unit), same: ktiSameScale(r, s0) && truthyOr(r.unit, '') === truthyOr(s0.unit, ''),
      weight_rule: !first.own_unit ? 'theirs, from the file' : s0.weight_mode === 'own' ? "each person's own" : s0.weight_mode === 'grade' ? 'by grade band'
        : `${fmtG(pyTruthy(s0.weight) ? s0.weight : 0)}% for all`,
      unit_weight: first.weight,
    });
  } else Object.assign(item, { unit_target: '', same: false, weight_rule: "each person's own, from the file", unit_weight: null });
  item.rec = one && free.length ? free[0]!.value : null;
  item.status = free.length ? 'decide' : 'info';
  [item.why, item.why_text] = free.length ? [null, ''] : [first.why, first.why_text];
  if (how.includes('Description') || how.includes('Focus')) {
    const v = how.includes('Description') ? r.description : r.focus;
    item.snippet = tidy(pyTruthy(v) ? pyStr(v) : '');
  }
  return ['item', item];
}

const KIND_ORDER: Record<string, number> = { own: 0, other: 1, new: 2, info: 3 };

/** 48007: the rows that match a BU KPI: {items, library_only, new_groups, open, note}. `me` null keeps today's own-unit rule only. */
export function ktiBuMatches(period: Rec, chk: { valid: Rec[] }, cls: { current: Current }, me: Rec | null, h: MatchHooks, deps: Partial<Deps> = {}): Rec {
  const [isOpen, note] = h.buKpiState(period);
  const rows = chk.valid.filter((r) => !r.skip);
  const out: Rec = { items: [] as Rec[], library_only: [] as Rec[], new_groups: {} as Rec, open: isOpen, note };
  if (!rows.length) return out;
  const c = ktiCtx(period, chk, cls, rows, me, h, deps);
  c.open = isOpen;
  for (const r of rows) {
    const got = ktiRowOptions(c, r);
    if (got === null) continue;
    (got[0] === 'item' ? out.items : out.library_only).push(got[1]);
  }
  const sigs = new Map<string, Map<string, { n: number; row: Rec }>>();
  const byKey = new Map<string, Rec>(rows.map((r) => [pair(r.eid, r.kpi_name), r]));
  for (const it of out.items as Rec[]) {
    for (const o of it.options as Rec[]) {
      if (o.kind !== 'new') continue;
      const r = byKey.get(pair(it.eid, it.kpi_name))!;
      if (!Object.hasOwn(out.new_groups, o.gkey)) {
        out.new_groups[o.gkey] = { gkey: o.gkey, bg: r.business_group, co: o.co, unit: o.unit, kpi: o.setup_name, lib_id: o.lib_id, bu_here: o.bu_here, why: o.why, why_text: o.why_text };
      }
      let m = sigs.get(o.gkey);
      if (!m) sigs.set(o.gkey, (m = new Map()));
      const id = ktiSigId(ktiTargetSig(r, c.deps));
      let sg = m.get(id);
      if (!sg) m.set(id, (sg = { n: 0, row: r }));
      sg.n += 1;
    }
  }
  for (const [gk, g] of Object.entries(out.new_groups) as [string, Rec][]) {
    const ts = [...sigs.get(gk)!.entries()].sort((a, b) => numCmp(b[1].n, a[1].n) || cpCmp(a[0], b[0]));
    g.targets = ts.map(([id, t]) => ({
      id, n: t.n, row: t.row, scale: ktiScaleText(t.row, t.row.unit),
      text: `${ktiScaleText(t.row, t.row.unit)} · ${t.n} line${t.n === 1 ? '' : 's'}`,
    }));
    g.default = ts.length && (ts.length === 1 || ts[0]![1].n > ts[1]![1].n) ? ts[0]![0] : null;
  }
  (out.items as Rec[]).sort((a, b) => numCmp(KIND_ORDER[a.kind]!, KIND_ORDER[b.kind]!)
    || cpCmp(truthyOr(a.target_unit, truthyOr(a.unit, '')), truthyOr(b.target_unit, truthyOr(b.unit, '')))
    || cpCmp(kpiKey(a.setup_name), kpiKey(b.setup_name)) || cpCmp(String(a.eid), String(b.eid)));
  return out;
}
export { BU_SCALE_COLS };
