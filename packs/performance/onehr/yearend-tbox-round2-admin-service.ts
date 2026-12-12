import { KeyError } from './yearend-tbox-enforce-model';
import { PM_BAND_ORDER, SUPER_BAND_REMARK_MAX, TALENT_POTENTIAL_ORDER } from './yearend-talent-move-model';
import {
  TALENT_PERF_GROUP_OF, ValueError, dueOn, isSuper, tbR2MovesSinceRound1, tbR2On, tbR2When, todayMyt, type R2Ctx, type R2User,
} from './yearend-tbox-round2-model';
import {
  PM_CURVE_LABELS, loadCalibRule, tbR2AsRound1, tbRound1View, tbRoundPerfCurve, type ReadStore,
} from './yearend-tbox-round2-read-service';
import { round2BuLabel, round2R1SuperMoveRefusal, round2Row, type Round2Env, type Round2Store } from './yearend-tbox-round2-service';
import { pyTruthy } from './source-rules';

// Year-End slice 3b-3 part 2b: Talent Box Round 2's DECORATE and the admin Round 1 / Round 2 toggle (OneHR app.py @ cc994df2),
// held to OneHR's own Python (scripts/onehr-parity/yearend_3b3c.py derives the fixture; synthetic rows only).
//   `_tb_round_decorate(db, u, out, r2)`  -> `tbRoundDecorate(store, out, r2)`
//   `_tb_admin_round(db, me, ctx, bg, company, round_n, rs, payload, ceo_names, picked)` -> `tbAdminRound(store, r2store, env, ...)`
// Both MUTATE their inputs in place, as OneHR does (decorate: `out`, and `r2` loses `_marks`; admin: `payload`), and return `out` / the new dict.
// Nothing is written. Reads: decorate one calibration-rule read (tab 1 only); admin the Round 1 record of the unit's rounds (one read for the
// rounds, one for the marks), the unit's round row and two user reads, all behind the 2a / 3b-1 stores.
// `_talent_box_bu_label`'s `has_request_context()` is taken as true (the admin page always runs in a request): no fixture claim for the other arm.

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const has = (o: object, k: unknown): boolean => typeof k === 'string' && Object.hasOwn(o, k);
const indexOf = (list: readonly string[], v: string): number => {
  const i = list.indexOf(v);
  if (i < 0) throw new ValueError(`'${v}' is not in list`);
  return i;
};
const bump = (o: Record<string, number>, k: unknown, by = 1): void => {
  if (!has(o, k)) throw new KeyError(String(k));
  o[k as string] += by;
};
/** colof = TALENT_PERF_GROUP_OF.get(b, b). */
const colof = (b: any): any => (has(TALENT_PERF_GROUP_OF, b) ? TALENT_PERF_GROUP_OF[b] : b); // eslint-disable-line @typescript-eslint/no-explicit-any

/** _tb_round_decorate (L110220): the BG CEO's overview with `round2`, the pushed units' pills and, for the unit on screen, the Round 1 record (tab 1) or the moves since it (tab 2). */
export async function tbRoundDecorate(store: ReadStore, out: Obj, r2: Obj): Promise<Obj> {
  const marks: Obj = r2._marks ?? {};
  delete r2._marks;
  out.round2 = r2;
  const byCo = new Map<string, Obj>();
  for (const v of r2.units) for (const m of v.members) byCo.set(m, v);
  for (const c of out.companies || []) {
    const v = byCo.get(c.key);
    if (v) c.round = { state: v.state, forecast: v.forecast, actual: v.actual };
  }
  const on = r2.unit;
  if (!on || !Object.keys(marks).length) return out;
  const cols: string[] = out.cols.map((c: Obj) => c.key);
  const cells = new Map<string, Obj>(out.cells.map((c: Obj) => [c.key, c]));
  const labelOf = new Map<string, string>([...cells].map(([k, c]) => [k, c.label]));
  const pots = [...TALENT_POTENTIAL_ORDER].reverse() as string[]; // the rows, High first
  const members = new Set<string>(on.members);
  if (r2.tab === '1') {
    const fresh = new Map<string, Obj>([...cells].map(([k, c]) => [k, { ...c, people: [], n: 0 }]));
    const unplaced: Obj[] = [...(out.unplaced || [])];
    const rowsN: Record<string, number> = Object.fromEntries(pots.map((p) => [p, 0]));
    const colsN: Record<string, number> = Object.fromEntries(cols.map((c) => [c, 0]));
    const pd: Record<string, number> = Object.fromEntries(PM_BAND_ORDER.map((b) => [b, 0]));
    for (const c of out.cells) {
      for (const p of c.people) {
        let mk: Obj | undefined = marks[p.id];
        if (p.offline && !mk) mk = { perf: p.perf ?? null, pot: p.pot ?? null }; // rated offline (26 Nov 2026): no Round 1 mark; they stand where their result puts them
        const key = mk && pyTruthy(mk.perf) && pyTruthy(mk.pot) ? `${colof(mk.perf)}|${mk.pot}` : '';
        if (!members.has(p.company || '') || !fresh.has(key)) {
          unplaced.push({ id: p.id, name: p.name, dept: p.dept ?? null, missing: ['not in the Round 1 record'] });
          continue;
        }
        const q = { ...p, perf: mk!.perf, pot: mk!.pot, category: labelOf.get(key), moved: false, up: false, from_cat: null, from_key: null, locked: true };
        const f = fresh.get(key)!;
        f.people.push(q);
        f.n += 1;
        bump(rowsN, mk!.pot);
        bump(colsN, colof(mk!.perf));
        if (has(pd, mk!.perf)) pd[mk!.perf] += 1;
      }
    }
    out.cells = out.cells.map((c: Obj) => fresh.get(c.key));
    for (const c of out.cols) c.n = has(colsN, c.key) ? colsN[c.key] : 0;
    for (const r of out.rows) r.n = has(rowsN, r.key) ? rowsN[r.key] : 0;
    out.placed = Object.values(colsN).reduce((s, n) => s + n, 0);
    out.unplaced = unplaced;
    out.perf_curve = tbRoundPerfCurve(await loadCalibRule(store), pd, on.before_key, on.forecast_pct);
    if (!has(PM_CURVE_LABELS, on.before_key)) throw new KeyError(String(on.before_key));
    out.curve = { label: PM_CURVE_LABELS[on.before_key] };
    out.pat = on.forecast_pct;
    for (const c of out.companies) if (members.has(c.key)) { c.pat = on.forecast_pct; c.tb_locked = true; }
    out.locked = out.both_locked = out.bu_locked = true;
    out.cap_on = false;
    delete out.limits;
    return out;
  }
  // tab 2: the live box. A move is a move since Round 1; a unit whose round is open is outside the moves cap for its round.
  for (const c of out.cells) {
    for (const p of c.people) {
      const mk: Obj | undefined = marks[p.id];
      if (!mk || !members.has(p.company || '')) continue;
      const was = pyTruthy(mk.perf) && pyTruthy(mk.pot) ? `${colof(mk.perf)}|${mk.pot}` : '';
      const now = pyTruthy(p.perf) && pyTruthy(p.pot) ? `${colof(p.perf)}|${p.pot}` : '';
      const mv = !!(was && now && was !== now && labelOf.has(was));
      let delta = 0;
      if (mv) {
        const [nc, np] = now.split('|'), [wc, wp] = was.split('|');
        delta = indexOf(cols, nc) - indexOf(cols, wc) + indexOf(pots, wp) - indexOf(pots, np);
      }
      p.moved = mv;
      p.up = !!(mv && delta > 0);
      p.from_cat = mv ? labelOf.get(was) ?? null : null;
      p.from_key = mv ? was : null;
      if (on.state === 'due') p.locked = true; // past its lock-by day: Group People finish it
    }
  }
  if (on.state === 'open') {
    out.cap_on = false;
    out.cap_usage = {}; // the talent status ratio (out.limits) counts in round 2 as in round 1
  }
  return out;
}

// ------------------------------------------------------------------------------------------------------------ the admin toggle
/** What the admin toggle reads beyond the 2a reads: a person's name and role (one read each, only for a round row that names one). */
export interface AdminStore extends ReadStore {
  /** users.full_name and role of one id, or null when there is no such user. */
  userRow(id: number): Promise<{ full_name: string | null; role: string | null } | null>;
}

/** _tb_admin_round (L105772): {n, state, ...} for the strip, foot and confirm boxes of the admin Talent Box's Round 1 / Round 2 toggle; the card's `payload` is reworked in place. */
export async function tbAdminRound(
  store: AdminStore, r2s: Round2Store, env: Round2Env, me: R2User | null, ctx: R2Ctx, bg: string, company: string, roundN: number, rs: Obj, payload: Obj,
  ceoNames: unknown, picked: unknown,
): Promise<Obj> {
  const pid = ctx.period!.id;
  const sup = isSuper(me as never);
  const ru: Obj | null = rs.units.find((x: Obj) => x.members.includes(company)) ?? null;
  const state: string = ru ? ru.state : 'none';
  const r: Obj = {
    n: roundN, sup, state, unit: ru ? ru.label : await round2BuLabel(r2s, env, bg, company), bg, bg_label: env.displayBg(bg), ceo: ceoNames, picked: pyTruthy(picked as never), ru,
    mode: ru ? ru.mode : null, bg_locked: !!(ru && ru.bg_locked), released: !!(ru && ru.released), company: ru ? ru.company : company, key: ru ? ru.key : company,
    round_id: ru && pyTruthy(ru.round_ids) ? ru.round_ids[0] : null, shifted: !!(ru && ru.shifted), forecast: ru ? ru.forecast_text : '', actual: ru ? ru.actual_text : '',
    before: ru ? ru.curve_before_label : '', after: ru ? ru.curve_after_label : '', remark_max: SUPER_BAND_REMARK_MAX, hold: rs.hold, moved_n: 0,
    can_write: !!(sup && roundN === 2), editable: false, opened: '', opened_by: '', locked: '', locked_by: '', due_on: '', due_text: '', due_default: '', due_min: '',
    reminded: '', emailed: false,
  };
  if (ru && !r.before) { // a unit with no round row yet reads the curve its live PAT picks
    const live = (pyTruthy(payload.perf_curve) ? payload.perf_curve : {}).curve;
    r.before = (pyTruthy(live) ? live : {}).label || '';
  }
  if (ru && pyTruthy(ru.round_ids) && state !== 'none') {
    const marks: Obj = {};
    for (const v of Object.values(await tbRound1View(store, ru.round_ids))) Object.assign(marks, v.marks);
    if (roundN === 1) tbR2AsRound1(await loadCalibRule(store), payload, marks, ru);
    else tbR2MovesSinceRound1(payload as never, new Map(Object.entries(marks).map(([k, v]) => [Number(k), v])) as never);
    const row = await round2Row(r2s, env, pid, bg, ru.key);
    const nm = async (uid: unknown): Promise<unknown> => { if (!pyTruthy(uid as never)) return ''; const u = await store.userRow(uid as number); return u ? u.full_name : ''; };
    if (row) {
      r.opened = tbR2When(row.opened_at, true);
      r.opened_by = await nm(row.opened_by);
      r.locked = tbR2When(row.locked_at, true);
      r.locked_by = await nm(row.locked_by);
      const lr = pyTruthy(row.locked_by) ? await store.userRow(row.locked_by as number) : null;
      r.locked_gp = !!(lr && lr.role === 'admin'); // finished by Group People, not by the BG CEO
      r.emailed = !!row.emailed_at;
      r.reminded = tbR2When(row.reminded_at, true);
      r.remark = row.remark || '';
    }
  }
  r.moved_n = roundN === 2 ? ('moved_n' in payload ? payload.moved_n : 0) : 0;
  if (ru && ru.due_on) { r.due_on = ru.due_on; r.due_text = tbR2On(ru.due_on); }
  if (sup && roundN === 2) {
    const [d] = dueOn(env, '');
    r.due_default = d;
    r.due_min = todayMyt(env);
    r.editable = !!(ru && ((state === 'open' && ru.mode === 'admin') || state === 'due') && !ru.released);
  }
  // Round 1 · Forecast: the super admin's Move once the unit is locked, until release, while no actual PAT is in (Chris 25 Nov).
  r.r1_move = !!(sup && roundN === 1 && ru && state === 'none' && (await round2R1SuperMoveRefusal(r2s, env, me, ctx, ru.key)) === null);
  // the foot's one line: the lock state in words (the tone is the pill's border / tint)
  let ft: [string, string] | null = null;
  if (roundN === 2 && ru) {
    if (state === 'none' && !ru.bg_locked) ft = ['', 'Round 2 starts after the BG CEO locks this unit'];
    else if (state === 'none') ft = ['ok', 'Round 1 locked by the BG CEO · Round 2 not started'];
    else if (state === 'same') ft = ['ok', 'Round 1 stands: the curve did not change'];
    else if (state === 'waiting') ft = ['warn', 'Round 1 locked · Round 2 not started'];
    else if (state === 'open' && ru.mode === 'bgceo') ft = ['warn', 'With the BG CEO: not locked yet'];
    else if ((state === 'open' || state === 'due') && !r.editable) {
      ft = ['warn', state === 'open' ? 'Round 2 is open: Group People are placing this unit' : 'Past its lock-by day: Group People finish it'];
    } else if (state === 'locked') {
      ft = ['ok', `Round 2 locked by ${ru.mode === 'admin' || r.locked_gp ? 'Group People' : 'the BG CEO'}${ru.locked_at ? ', ' + tbR2When(ru.locked_at) : ''}`];
    }
  }
  r.foot = ft;
  return r;
}
