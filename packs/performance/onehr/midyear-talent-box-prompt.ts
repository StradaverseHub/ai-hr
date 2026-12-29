// Mid-Year slice 12b-ii: the Talent Box assistant's system prompt, ported from OneHR at cc994df2.
//   `_talent_box_system`   app.py 64376-64484   (the BG CEO's prompt; dispatches the two below)
//   `_tb_bu_system`        app.py 64486         (a named calibrator's / BU CEO's third step: theirs to place, never final)
//   `_tb_group_system`     app.py 64543         (a Group Chief's box: the BG CEO's brief for one calibration group)
//   `_tb_limits_bits`      app.py 63981 and `_tb_limits_brief` 63992   (Group People's talent status ratio on the unit on screen)
//   `_tb_round_pat_words` 110304, `_tb_round_brief` 110310             (a pushed Round 2)
//   `_tb_r1_brief`         app.py 64344         (units AI+ pre-calibrated in round 1)
//   `_late_agent_note`     app.py 85076         (imported from midyear-leader-prompt: one owner)
// OneHR's words are NOT typed here: midyear-talent-box-prompt-source.json is written from app.py by
// scripts/onehr-parity/gen_midyear_talent_box_prompt.py (`--check` fails if stale). `_READ_REMARKS_RULE`, `_MOVE_ASK_RULE` and
// `_PAST_TALENT_BRIEF` are read from midyear-leader-prompt-source.json, which already holds them; typed here are only the glue
// (joins, "-", the plural "s", the key names of the JSON the model reads).
//
// What is a HOOK, not ported: `_journey_talent_box_scope` arrives as `tier` (null = no scope; only the tier is read, as in
// OneHR), `_journey_talent_box_overview` as the typed `ov` (null reads as {}), `_late_note_for(...)["until"]` as `lateUntil`, and
// `has_request_context()` (the Group Chief's late note is read only inside a request) as `inRequest`. The caller reads each in ONE
// batched read per request, never per person.
//
// Privacy by construction: `ov` carries bands and sources for the people on screen, exactly what OneHR's prompt shows. Past talent
// status DATA is never an input: only the brief that names the past_talent tool is here, as in OneHR.
// `ref` (the box's reference %) is ALWAYS a Python float in OneHR (`talent_cell_reference`: `round(perf * target / 100.0, 2)`), so
// json.dumps prints a whole one as "49.0" / "0.0": `boxesOf` wraps it in `PyFloat`. `target` (`round(total * tgt / 100.0)`) is an int.
import { jsonDumps, PyFloat } from './midyear-journey-prompt';
import { lateAgentNote } from './midyear-leader-prompt';
import leader from './midyear-leader-prompt-source.json';
import source from './midyear-talent-box-prompt-source.json';

const T = source.text as Record<string, string>;
const SOURCE_LABEL = source.sourceLabel as Record<string, string>;

type Json = null | boolean | number | string | PyFloat | Json[] | { [k: string]: Json };
type Raw = boolean | number | string | null | undefined;

/** Python truthiness for the values `ov` carries. */
function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false;
  // An object or array is truthy when not empty (Python's dict / list); no caller tests an array, so the array case is the object one.
  if (typeof v === 'object') return Object.keys(v as object).length > 0;
  return true;
}

/** Python's `a or b`. */
function or<A, B>(a: A, b: B): A | B {
  return truthy(a) ? a : b;
}

/** What `%s` prints for a Python value (None, True, False). */
function pyStr(v: Raw): string {
  if (v === null || v === undefined) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  return String(v);
}

/** Python's `"..." % args` for `%s`, `%d` (whole numbers) and `%%`: the forms these templates use. */
function fmt(template: string, ...args: Raw[]): string {
  let i = 0;
  return template.replace(/%([sd%])/g, (_m, c: string) => (c === '%' ? '%' : pyStr(args[i++])));
}

export interface TbPerson {
  name: string;
  company?: string | null;
  perf: string;
  pot: string;
  perf_src?: string | null;
  pot_src?: string | null;
  moved: boolean;
  offline?: boolean | null;
  bgc_perf?: string | null;
  bgc_pot?: string | null;
}
export interface TbCell {
  col: string;
  pot: string;
  label: string;
  n: number;
  ref: number | null;
  target: number | null;
  people: TbPerson[];
}
export interface TbCompany {
  label: string;
  tb_locked?: boolean | null;
  tb_gp?: boolean | null;
  locked?: boolean | null;
  tbx_open?: string | null;
  mode_word?: string | null;
}
export interface TbStatus {
  cat: string;
  n: number;
  target: number;
  allow: number;
  need: number;
  over: number;
  full?: boolean | null;
}
export interface TbLimits {
  unit?: string | null;
  curve?: string | null;
  statuses?: TbStatus[] | null;
  free?: Array<{ cat: string; n: number }> | null;
  guide?: string | null;
  curve_pass?: boolean | null;
}
export interface TbRoundUnit {
  label: string;
  state: string;
  due: string | null;
  locked: string | null;
  forecast: string | null;
  actual: string | null;
  before: string | null;
  after: string | null;
}
export interface TbRound2 {
  units: TbRoundUnit[];
  unit: TbRoundUnit | null;
  tab?: string | null;
  r1_day?: string | null;
}
/** `_journey_talent_box_overview` (a hook): only the keys the prompt reads. A missing key and null differ only where OneHR's
 *  `.get(key, default)` has a default (`scope_label`): there a missing key takes the default and null prints "None". */
export interface TbOverview {
  cells?: TbCell[] | null;
  scope_label?: string | null;
  company_label?: string | null;
  companies?: TbCompany[] | null;
  n_bu_locked?: number | null;
  n_bu?: number | null;
  limits?: TbLimits | null;
  round2?: TbRound2 | null;
  r1note?: { label: string; n_moves: number } | null;
  locked?: boolean | null;
  bu_locked?: boolean | null;
  bu_locked_gp?: boolean | null;
  tbx?: boolean | null;
  both_locked?: boolean | null;
  placed?: number | null;
  mode_word?: string | null;
  group_pills?: boolean | null;
}
export interface TalentBoxPromptInput {
  /** `_journey_talent_box_scope(db, u)[0]`; null when there is no scope. "group" and "buceo" dispatch; any other tier is the BG CEO's. */
  tier: string | null;
  ov: TbOverview | null;
  /** `_late_note_for(db, u, "talent_box" | "group_calib")["until"]`: the time in words, or null. */
  lateUntil?: string | null;
  /** `has_request_context()`: the Group Chief's late note is read only inside a request. Default true (the chat route). */
  inRequest?: boolean;
}

/** `_tb_limits_bits` (app.py 63981): the ratio on screen as short phrases. */
function limitsBits(lim: TbLimits | null | undefined): string[] {
  return (lim?.statuses ?? []).map((st) =>
    fmt(
      T.bitFmt,
      st.cat,
      st.n,
      st.target,
      st.allow,
      st.need ? fmt(T.bitNeed, st.need) : st.over ? fmt(T.bitOver, st.over) : st.full ? T.bitFull : T.bitFits,
    ),
  );
}

/** `_tb_limits_brief` (app.py 63992): empty with no ratio on. */
export function tbLimitsBrief(lim: TbLimits | null | undefined): string {
  const bits = limitsBits(lim);
  if (bits.length === 0) return '';
  const l = lim as TbLimits;
  const free = (l.free ?? []).map((f) => fmt(T.limFree, f.cat, f.n)).join(', ');
  return (
    fmt(
      T.limHead,
      or(l.unit, T.limThisUnit),
      l.curve ? ', ' + l.curve + ' curve' : '',
      bits.join('; '),
      free ? fmt(T.limNoLimit, free) : '',
      l.guide ? fmt(T.limToLock, l.guide) : T.limFits,
    ) + (l.curve_pass ? T.limSpecial : '')
  );
}

/** `_tb_round_pat_words` (app.py 110304): one pushed unit's figures, never a person's. */
function patWords(v: TbRoundUnit): string {
  return fmt(
    T.patWords,
    or(v.forecast, T.patNotEntered),
    or(v.before, T.patNormal),
    or(v.actual, T.patNotEntered),
    or(v.after, T.patNormal),
  );
}

/** `_tb_round_brief` (app.py 110310): a pushed Round 2; empty with none. */
export function tbRoundBrief(ov: TbOverview | null | undefined): string {
  const r2 = ov?.round2;
  if (!truthy(r2)) return '';
  const r = r2 as TbRound2;
  const lines = r.units.map((v) =>
    fmt(
      T.r2Line,
      v.label,
      patWords(v),
      v.state === 'open'
        ? fmt(T.r2Open, v.due)
        : v.state === 'due'
          ? fmt(T.r2Due, v.due)
          : fmt(T.r2Locked, or(v.locked, T.r2Day)),
    ),
  );
  const on = r.unit;
  const parts = [fmt(T.r2Intro, r.units.length, lines.join('; ')), T.r2Bar, T.r2Suggest];
  if (on) {
    if (r.tab === '1') {
      parts.push(fmt(T.r2OnTab1, on.label, or(on.before, T.patNormal), r.r1_day ? T.r2OnLocked1 + r.r1_day : ''));
    } else if (on.state === 'open') {
      parts.push(fmt(T.r2OnOpen, on.label, patWords(on)));
    } else if (on.state === 'due') {
      parts.push(fmt(T.r2OnDue, on.label, on.due));
    } else {
      parts.push(fmt(T.r2OnLocked, on.label, or(on.locked, T.r2Day)));
    }
  } else {
    parts.push(T.r2NoUnit);
  }
  return parts.join('\n\n');
}

/** `_tb_r1_brief` (app.py 64344): counts only, never a name; empty when the unit on screen holds no note. */
export function tbR1Brief(ov: TbOverview | null | undefined): string {
  const r = ov?.r1note;
  if (!r || Object.keys(r).length === 0) return '';
  return fmt(T.r1Brief, r.label, r.n_moves, r.n_moves === 1 ? '' : 's');
}

function boxesOf(ov: TbOverview): Json {
  return (ov.cells ?? []).map((c) => ({
    box: fmt(T.boxKey, c.col, c.pot),
    category: c.label,
    n: c.n,
    reference_pct: c.ref === null || c.ref === undefined ? null : new PyFloat(c.ref),
    target_n: c.target,
  }));
}

function peopleOf(ov: TbOverview): Json {
  const out: Json[] = [];
  for (const c of ov.cells ?? []) {
    for (const p of c.people) {
      const ps = p.perf_src ?? null;
      const qs = p.pot_src ?? null;
      out.push({
        name: p.name,
        business_unit: p.company ?? null,
        box: fmt(T.boxKey, c.col, c.pot),
        performance_band: p.perf,
        performance_from: ps !== null && Object.hasOwn(SOURCE_LABEL, ps) ? SOURCE_LABEL[ps] : ps,
        potential_band: p.pot,
        potential_from: qs !== null && Object.hasOwn(SOURCE_LABEL, qs) ? SOURCE_LABEL[qs] : qs,
        moved_here: p.moved,
        ...(p.offline ? { offline: true } : {}),
      });
    }
  }
  return out.slice(0, 150);
}

function defaultCount(ov: TbOverview): number {
  let n = 0;
  for (const c of ov.cells ?? []) for (const p of c.people) if (p.perf_src === 'default' || p.pot_src === 'default') n += 1;
  return n;
}

const rules = (): string[] => [
  source.viewAllBrief as string,
  source.inboxBrief as string,
  leader.moveAskRule,
  leader.readRemarksRule,
];

/** `_tb_bu_system` (app.py 64486): a named calibrator's / BU CEO's third step. No late note, as in OneHR. */
function buSystem(ov: TbOverview, boxes: Json, people: Json, nDflt: number): string {
  const tbx = truthy(ov.tbx);
  const parts = [
    fmt(T.buStage, ov.scope_label === undefined ? T.buScopeDefault : ov.scope_label),
    fmt(T.buOnScreen, or(ov.company_label, T.buWholeGroup), jsonDumps(boxes)),
    T.buPeople + jsonDumps(people),
    fmt(T.buDefault, nDflt),
    tbx ? T.buLockTbx : T.buLockPlain,
    T.buTools,
    ...rules(),
    T.buMoving,
    T.buLocking + (tbx ? T.buFitsTbx : T.buFitsBoth) + T.buLockTail,
    T.buAbout,
    T.buAnon,
    T.buOffline,
  ];
  const lb = tbLimitsBrief(ov.limits);
  if (lb) parts.push(lb);
  if (ov.both_locked) parts.push(T.buBothLocked);
  return parts.join('\n\n');
}

/** `_tb_group_system` (app.py 64543): a Group Chief's box. */
function groupSystem(ov: TbOverview, boxes: Json, people: Json, nDflt: number, lateUntil: string | null, inRequest: boolean): string {
  const bgc: Json[] = [];
  for (const c of ov.cells ?? []) {
    for (const p of c.people) {
      if ((p.bgc_perf ?? null) !== (p.perf ?? null) || (p.bgc_pot ?? null) !== (p.pot ?? null)) {
        bgc.push({ name: p.name, bg_ceo_side: or(p.bgc_perf, '-') + ' / ' + or(p.bgc_pot, '-') });
      }
    }
  }
  // OneHR reads `ov["companies"]` only when `group_pills` is on: a missing key is a KeyError, a null one a TypeError (`len(None)`).
  if (ov.group_pills) {
    if (!Object.hasOwn(ov, 'companies')) throw new Error('KeyError: companies');
    if (ov.companies === null) throw new Error("TypeError: object of type 'NoneType' has no len()");
  }
  const companies = ov.companies ?? [];
  const parts = [
    fmt(T.gStage, ov.scope_label ?? null, or(ov.placed, 0), or(ov.mode_word, '')),
    ...(ov.group_pills
      ? [
          fmt(
            T.gGroups,
            companies.length,
            companies
              .map((c) => fmt(T.gGroupFmt, c.label, or(c.mode_word, ''), c.tb_locked ? T.gGroupLocked : T.gGroupOpen))
              .join('; '),
            ov.scope_label ?? null,
          ),
        ]
      : []),
    T.gBoxes + jsonDumps(boxes),
    T.gPeople + jsonDumps(people),
    T.gDiffers + jsonDumps(bgc.slice(0, 150)),
    fmt(T.gDefault, nDflt),
    T.gLock,
    T.gTools,
    ...rules(),
    T.gMoving,
    T.gLocking,
    T.gAbout,
    T.gAnon,
    T.gOffline,
  ];
  const lb = tbLimitsBrief(ov.limits);
  if (lb) parts.push(lb);
  if (ov.both_locked) parts.push(T.gLockedNote);
  const ln = inRequest ? lateAgentNote(lateUntil) : '';
  if (ln) parts.push(ln);
  return parts.join('\n\n');
}

/** `_talent_box_system` (app.py 64376): the Talent Box assistant's system prompt for the tier on screen. */
export function talentBoxSystem(input: TalentBoxPromptInput): string {
  if (!input.tier) return T.none;
  const ov: TbOverview = input.ov ?? {};
  const boxes = boxesOf(ov);
  const people = peopleOf(ov);
  const nDflt = defaultCount(ov);
  const lateUntil = input.lateUntil ?? null;
  if (input.tier === 'group') return groupSystem(ov, boxes, people, nDflt, lateUntil, input.inRequest ?? true);
  if (input.tier === 'buceo') return buSystem(ov, boxes, people, nDflt);
  const buLine = (ov.companies ?? [])
    .map((c) =>
      fmt(
        T.bgUnitFmt,
        c.label,
        c.tb_locked
          ? c.tb_gp
            ? T.bgUnitGp
            : T.bgUnitYou
          : T.bgUnitOpen + (c.locked ? '' : c.tbx_open ? fmt(T.bgUnitTbx, c.tbx_open) : T.bgUnitBu),
      ),
    )
    .join('; ');
  const parts = [
    fmt(T.bgStage, ov.scope_label === undefined ? T.bgScopeDefault : ov.scope_label),
    fmt(T.bgOnScreen, or(ov.company_label, T.bgWholeBg), jsonDumps(boxes)),
    T.people + jsonDumps(people),
    fmt(T.bgDefault, nDflt),
    T.bgUnits + buLine + '.',
    fmt(T.bgLock, or(ov.n_bu_locked, 0), or(ov.n_bu, 0)),
    T.bgTools,
    leader.pastTalentBrief,
    source.profileToolBrief as string,
    ...rules(),
    T.bgMoving,
    T.bgLocking,
    T.bgSwitching,
    T.bgAbout,
    T.bgAnon,
    T.bgOffline,
  ];
  const lb = tbLimitsBrief(ov.limits);
  if (lb) parts.push(lb);
  const rb = tbRoundBrief(ov);
  if (rb) parts.push(rb);
  const r1 = tbR1Brief(ov);
  if (r1) parts.push(r1);
  if (ov.locked) parts.push(T.bgLockedNote);
  else if (ov.bu_locked) parts.push(fmt(T.bgBuLocked, ov.company_label ?? null, ov.bu_locked_gp ? T.bgBuLockedGp : ''));
  const ln = lateAgentNote(lateUntil);
  if (ln) parts.push(ln);
  return parts.join('\n\n');
}
