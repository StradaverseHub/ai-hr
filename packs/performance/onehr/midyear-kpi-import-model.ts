/* eslint-disable @typescript-eslint/no-explicit-any -- OneHR's records keep their Python snake_case keys; they are data, not a typed domain */
/**
 * Mid-Year slice 8: OneHR's KPI targets import (four steps: File, Quality, Changes with the super admin's decisions,
 * final preview and Apply), as a pure model.
 *
 * A port of app.py at cc994df2 (line numbers cite that file), checked case by case against
 * scripts/onehr-parity/fixtures/midyear-8-cc994df2.json, which slice_midyear_8.py derives by running OneHR's own code on
 * synthetic rows. Nothing is read or written here: the database, the line check's lookups, the backup, the metadata
 * store, the redo emails and the audit log are hooks the caller supplies.
 *
 * Ported:
 *  - the shared import engine's pure rules (47084-47349): fingerprint, quality step, error headings, the step-3 items, the
 *    written reason's gates, the undecided list and the POST step machine (`impPost`);
 *  - the KPI targets import (47476-48754): the row check (`ktiCheck`), scale and unit-name tests, the BU KPI setup picker,
 *    the library row, the target signature, the changes fingerprint, the decision readers, the new-BU-KPI plan, routing,
 *    the "after" table and its POST step machine (`ktiPostStep`).
 *
 * `_kti_quality` is in `midyear-kpi-import-quality.ts` (13b part 2). Not ported (database-heavy; they belong to the write-side slice): `_kti_classify`, `_kti_bu_matches`,
 * `_kti_load`, `_kti_ctx`, `_kti_row_options`, `_kti_apply`, `_kti_make_setup`, `_kti_bu_join`, `_kti_bu_guest`,
 * `_kti_log_and_flash`, the route and the views.
 *
 * Quirks kept on purpose (OneHR does them; do not "fix" here): see the numbered notes in the test file header.
 */
import { createHash } from 'node:crypto';
import { kpiUnitNormalise } from './kpi-unit-model';
import { KPI_TARGETS_IMPORT_COLUMNS } from './midyear-kpi-import-columns';
import { pyRe, storedTextRefusal } from './source-screen';
import { pyFloat, pyRound2, pyTruthy } from './source-rules';

export type Rec = Record<string, any>;

/** The caller's refusal of a step ("ValueError" in OneHR): caught only by `impPost`, which rolls back and says why. */
export class ImportRefusal extends Error {}

/** A Python float: a whole one prints with ".0" in a JSON hash, which a plain JS number cannot say. */
export class PyFloat {
  constructor(readonly v: number) {}
}

// ---- Python text and number helpers -----------------------------------------------------------------------------------

const WS = '[\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]';
const WS_ENDS = new RegExp(`^${WS}+|${WS}+$`, 'gu');
const WS_RUN = new RegExp(`${WS}+`, 'u');
/** Python `str.strip()`. */
export const pyStrip = (s: string): string => s.replace(WS_ENDS, '');
/** Python `str.split()`. */
export const pySplit = (s: string): string[] => s.split(WS_RUN).filter((x) => x !== '');
const tidy = (s: unknown): string => pySplit(String(s ?? '')).join(' ');
/** Python `str(v)` for the scalar kinds a row holds. */
export const pyStr = (v: unknown): string =>
  v === null || v === undefined ? 'None' : typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v);
const cmp = (a: any, b: any): number => (a < b ? -1 : a > b ? 1 : 0);
const sha1 = (s: string): string => createHash('sha1').update(s, 'utf8').digest('hex');
const dget = (d: Rec, k: string): any => (Object.hasOwn(d, k) ? d[k] : null);
const nz = (v: unknown): unknown => (v === undefined ? null : v);

/** Python `repr(float)`: the shortest digits that round-trip, exponent form below 1e-4 and from 1e16. */
export function pyFloatRepr(x: number): string {
  if (Number.isNaN(x)) return 'NaN';
  if (!Number.isFinite(x)) return x > 0 ? 'Infinity' : '-Infinity';
  if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0';
  const sign = x < 0 ? '-' : '';
  const [mant, e] = Math.abs(x).toExponential().split('e') as [string, string];
  const digits = mant.replace('.', '');
  const decpt = Number(e) + 1;
  if (decpt <= -4 || decpt > 16) {
    const ex = decpt - 1;
    return `${sign}${digits[0]}${digits.length > 1 ? `.${digits.slice(1)}` : ''}e${ex < 0 ? '-' : '+'}${String(Math.abs(ex)).padStart(2, '0')}`;
  }
  if (decpt <= 0) return `${sign}0.${'0'.repeat(-decpt)}${digits}`;
  if (digits.length <= decpt) return `${sign}${digits}${'0'.repeat(decpt - digits.length)}.0`;
  return `${sign}${digits.slice(0, decpt)}.${digits.slice(decpt)}`;
}

/** Python `"%g" % n`: six significant digits, trailing zeros dropped. */
export function fmtG(n: number): string {
  if (Number.isNaN(n)) return 'nan';
  if (!Number.isFinite(n)) return n > 0 ? 'inf' : '-inf';
  if (n === 0) return Object.is(n, -0) ? '-0' : '0';
  const neg = n < 0;
  const [mant, e] = n.toExponential(5).split('e') as [string, string];
  let digits = mant.replace('-', '').replace('.', '');
  let exp = Number(e);
  // JS rounds an exact tie up; Python's `%g` rounds it half to even (`'%g' % 123456.5` is '123456'). A tie is a double whose
  // exact expansion is the 6 digits, then a 5, then only zeros: when the 6th digit is even, keep the truncated digits.
  const [xm] = Math.abs(n).toExponential(100).split('e') as [string];
  const xd = xm.replace('.', '');
  if (/^50*$/.test(xd.slice(6)) && Number(xd[5]) % 2 === 0) {
    digits = xd.slice(0, 6);
    exp = Number(Math.abs(n).toExponential(100).split('e')[1]);
  }
  const strip = (x: string) => (x.includes('.') ? x.replace(/0+$/, '').replace(/\.$/, '') : x);
  const sign = neg ? '-' : '';
  if (exp < -4 || exp >= 6) {
    return `${sign}${strip(`${digits[0]}.${digits.slice(1)}`)}e${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;
  }
  if (exp >= 0) return sign + strip(`${digits.slice(0, exp + 1)}.${digits.slice(exp + 1)}`);
  return sign + strip(`0.${'0'.repeat(-exp - 1)}${digits}`);
}

/** Python `json.dumps(obj, sort_keys=True, default=str, ensure_ascii=...)`. Whole JS numbers print as ints; a `PyFloat` as a float. */
export function pyJson(v: unknown, ensureAscii: boolean): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (v instanceof PyFloat) return pyFloatRepr(v.v);
  if (typeof v === 'number') return Number.isInteger(v) ? BigInt(v).toString() : pyFloatRepr(v);
  if (typeof v === 'string') {
    const esc = (c: string) => {
      const k = c.charCodeAt(0);
      const m: Rec = { '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\f': '\\f' };
      if (m[c]) return m[c] as string;
      return `\\u${k.toString(16).padStart(4, '0')}`;
    };
    return `"${v.replace(ensureAscii ? /["\\]|[^ -~]/g : /["\\\x00-\x1f]/g, esc)}"`;
  }
  if (Array.isArray(v)) return v.length ? `[${v.map((x) => pyJson(x, ensureAscii)).join(', ')}]` : '[]';
  const keys = Object.keys(v as Rec).sort();
  return keys.length ? `{${keys.map((k) => `${pyJson(k, ensureAscii)}: ${pyJson((v as Rec)[k], ensureAscii)}`).join(', ')}}` : '{}';
}

/** A tree with its `PyFloat`s unwrapped (for comparing a signature with JSON). */
export function toPlain(v: unknown): unknown {
  if (v instanceof PyFloat) return v.v;
  if (Array.isArray(v)) return v.map(toPlain);
  return v;
}

// ---- injected behaviour ------------------------------------------------------------------------------------------------

export type Deps = {
  /** `kpi_unit_normalise` (ported in kpi-unit-model.ts). */
  unitNorm: (raw: string | null | undefined) => string | null;
  /** `ai_draft.stored_text_refusal(text, "manager")`: truthy when a stored note must be refused. */
  refusal: (text: string) => unknown;
  /** `KPI_FOCUS_SEP`. */
  focusSep: string;
  /** `display_company(bg, co)`: owned by the organisation slice; the default is the HRIS name. */
  displayCompany: (bg: unknown, co: unknown) => string;
};
export const defaultDeps: Deps = {
  unitNorm: kpiUnitNormalise,
  refusal: (t) => storedTextRefusal(t, 'manager'),
  focusSep: ' · ',
  displayCompany: (_bg, co) => String(co ?? ''),
};
const dep = (d: Partial<Deps>): Deps => ({ ...defaultDeps, ...d });

// ---- the shared import engine (47084-47349) ---------------------------------------------------------------------------

/** 47084: a fingerprint of what a step showed. */
export const impFp = (obj: unknown): string => sha1(pyJson(obj, false)).slice(0, 16);
/** 47160: who answers step 3's questions. */
export const impAnswers = (spec: Rec, me: Rec, isSuper: (me: Rec) => boolean): boolean =>
  pyTruthy(spec.answers) ? Boolean(spec.answers(me)) : isSuper(me);

/** 47187: the quality step's heading for an error. */
export function impErrKind(spec: Rec, why: string): string {
  if (pyTruthy(spec.err_kind)) return spec.err_kind(why);
  for (const [label, pat] of (spec.fix_kinds ?? []) as [string, string][]) {
    if (pyRe(pat, { i: true }).test(why)) return label;
  }
  return 'Other';
}

/** 47166: the quality step from a spec's check. */
export function impQuality(spec: Rec, ctx: Rec): Rec {
  const fix = new Map<string, number[]>();
  for (const e of ctx.errors as Rec[]) {
    const k = impErrKind(spec, e.why);
    if (!fix.has(k)) fix.set(k, []);
    fix.get(k)!.push(pyTruthy(e.row) ? e.row : 0);
  }
  const fixL = [...fix.entries()]
    .map(([kind, v]) => ({ kind, n: v.length, rows: [...new Set(v.filter((r) => r))].sort((a, b) => a - b) }))
    .sort((a, b) => cmp(-a.n, -b.n) || cmp(a.kind, b.kind));
  const look: Rec = pyTruthy(ctx.look) ? ctx.look : {};
  const lookL = ((spec.look ?? []) as [string, string, string, string][])
    .filter(([k]) => pyTruthy(look[k]))
    .map(([k, one, many, y]) => ({ key: k, what: (look[k] as unknown[]).length === 1 ? one : many, why: y, n: look[k].length, found: look[k] as Rec[] }));
  const skips = (spec.look_skips ?? []) as string[];
  const flagged = new Set<unknown>();
  for (const g of lookL) {
    if (skips.includes(g.key)) continue;
    for (const f of g.found) for (const rw of pyTruthy(f.rows) ? f.rows : [f.row]) if (pyTruthy(rw)) flagged.add(rw);
  }
  const rows = pyTruthy(ctx.rows) ? ctx.rows : 0;
  const bad = new Set<unknown>((ctx.errors as Rec[]).filter((e) => pyTruthy(e.row)).map((e) => e.row));
  const union = new Set<unknown>([...bad, ...flagged]);
  const fp = impFp([fixL, lookL.map((g) => [g.key, g.found.map((f) => [nz(f.eid), f.detail])])]);
  return {
    fix: fixL, look: lookL, rows, n_fix: (ctx.errors as Rec[]).length, n_look: lookL.reduce((s, g) => s + g.n, 0),
    clean: Math.max(0, rows - union.size - (ctx.errors as Rec[]).filter((e) => !pyTruthy(e.row)).length), fingerprint: fp,
  };
}

/** 47196: every item step 3 asks about, each with its form field. Mutates its input, as OneHR does (setdefault). */
export function impItems(ch: Rec): Rec[] {
  const out: Rec[] = [];
  for (const g of (ch.decide ?? []) as Rec[]) {
    if (pyTruthy(g.info)) continue;
    if (pyTruthy(g.reason) && !Object.hasOwn(g.reason, 'fid')) g.reason.fid = `d_${sha1(g.reason.key).slice(0, 10)}`;
    for (const it of g.items as Rec[]) {
      if (!Object.hasOwn(it, 'fid')) it.fid = `d_${sha1(it.key).slice(0, 10)}`;
      if (!Object.hasOwn(it, 'options')) it.options = g.options;
      out.push(it);
    }
  }
  return out;
}

/** 47211: the item keys answered with the option that needs a group's written reason. */
export function impReasonHits(rs: Rec, g: Rec, decisions: Rec): string[] {
  if (pyTruthy(rs.for)) return Object.entries(rs.for as Rec).filter(([k, need]) => dget(decisions, k) === nz(need)).map(([k]) => k);
  const only = Object.hasOwn(rs, 'only') ? rs.only : null;
  const inOnly = (k: string) => (only === null ? true : Array.isArray(only) ? only.includes(k) : Object.hasOwn(only, k));
  return (g.items as Rec[]).filter((it) => inOnly(it.key) && dget(decisions, it.key) === nz(rs.needs)).map((it) => it.key);
}

/** 47220: the sentence why a written reason is not good enough, or null. */
export function impReasonTextIssue(txt: unknown, mx: number, missing: string, deps: Partial<Deps> = {}): string | null {
  const t = pyStrip(pyTruthy(txt) ? String(txt) : '');
  if (!t) return missing;
  if (Array.from(t).length > mx) return `Keep the reason under ${mx} characters.`;
  if (dep(deps).refusal(t)) return 'Reword the reason: it reads like an instruction rather than a reason.';
  return null;
}

/** 47232: why a group's written reason is not good enough yet, or null. */
export function impReasonIssue(ch: Rec, decisions: Rec, deps: Partial<Deps> = {}): string | null {
  for (const g of (ch.decide ?? []) as Rec[]) {
    const rs = g.reason;
    if (!pyTruthy(rs) || !impReasonHits(rs, g, decisions).length) continue;
    const why = impReasonTextIssue(dget(decisions, rs.key), rs.max, rs.missing, deps);
    if (why) return why;
  }
  return null;
}

/** 47310: the items with no answer (an item may carry a `default`, which counts as answered). */
export function impUndecided(ch: Rec, decisions: Rec): Rec[] {
  return impItems(ch).filter((it) => {
    const a = dget(decisions, it.key);
    const v = pyTruthy(a) ? a : nz(it.default);
    return !(it.options as [unknown, unknown][]).some(([o]) => nz(o) === v);
  });
}

export const IMP_STEPS_ONLY_MSG = 'Nothing was imported: choose the file on this page and go through its steps (File, Quality, Changes, Apply).';

export type FormLike = { get(k: string): string | null; has(k: string): boolean };
export type PostIo = {
  form: FormLike;
  urlFor(endpoint: string, kw?: Rec): string;
  flash(msg: string, cat?: string): void;
  redirect(url: string): string;
  metaSet(kind: string, token: string, kw: Rec): void;
  unstage(kind: string, token: string): void;
  /** `_import_backup(kind)`: [path, ''] or [null, why]. */
  backup(kind: string): [string | null, string];
  isSuper(me: Rec): boolean;
  /** `time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime())`. */
  now(): string;
  rollback(): void;
};
export type ImpIo = PostIo & {
  spec(kind: string): Rec;
  load(kind: string, me: Rec, token: string): { spec: Rec; meta: Rec; ctx: Rec; q: Rec } | null;
};

/** 47341: a POST that is neither step 1 nor a later step changes nothing. */
export function impStepsOnly(endpoint: string, io: Pick<PostIo, 'flash' | 'redirect' | 'urlFor'>): string {
  io.flash(IMP_STEPS_ONLY_MSG, 'error');
  return io.redirect(io.urlFor(endpoint));
}

const LOOKED = 'Tick “I\'ve looked at these” to go on, or fix them in your file and choose it again.';
const FIX_FIRST = 'Fix the rows that can\'t be imported in your file and choose it again: nothing was applied.';
const CHANGED = 'Something in OneHR changed since you looked at the changes: look at them again. Nothing was applied.';
const quality1 = (meta: Rec) => `Check the file's quality first: ${pyTruthy(meta.quality) ? 'something in OneHR has changed since you looked.' : 'nothing was applied.'}`;

/** 47349: steps 2 to 4 on a kept file (quality_ok, decide / to_apply, apply); each checks the file again. */
export function impPost(kind: string, me: Rec, io: ImpIo, deps: Partial<Deps> = {}): string {
  let spec = io.spec(kind);
  const token = pyStrip(io.form.get('token') ?? '');
  const action = io.form.get('action') || '';
  const here = (step?: string) => io.redirect(io.urlFor(spec.page, { check: token, ...(spec.page_args ?? {}), ...(step ? { step } : {}) }));
  const got = io.load(kind, me, token);
  if (!got) {
    io.flash("That file's check has expired or isn't yours: choose the file again.", 'error');
    return io.redirect(io.urlFor(spec.page, spec.page_args ?? {}));
  }
  const { meta, ctx, q } = got;
  spec = got.spec;
  if ((ctx.errors as unknown[]).length) {
    io.flash(FIX_FIRST, 'error');
    return here();
  }
  if (action === 'quality_ok') {
    if (pyTruthy(q.n_look) && io.form.get('ack') !== '1') {
      io.flash(LOOKED, 'error');
      return here();
    }
    io.metaSet(kind, token, { quality: q.fingerprint });
    return here('changes');
  }
  if (nz(meta.quality) !== q.fingerprint) {
    io.flash(quality1(meta), 'error');
    return here();
  }
  const decisions: Rec = { ...(meta.decisions ?? {}) };
  let ch = spec.changes(ctx, decisions);
  const items = impItems(ch);
  if (action === 'decide' || action === 'to_apply') {
    if (items.length) {
      if (!impAnswers(spec, me, io.isSuper)) {
        io.flash('The super admin answers these: ask them to import this file.', 'error');
        return here('changes');
      }
      for (const it of items) {
        const val = io.form.get(it.fid);
        if (val !== null && (it.options as [string, string][]).some(([o]) => o === val)) decisions[it.key] = val;
      }
      for (const g of (ch.decide ?? []) as Rec[]) {
        const rs = g.reason;
        if (pyTruthy(rs) && io.form.has(rs.fid)) {
          const txt = pySplit(io.form.get(rs.fid) ?? '').join(' ');
          if (txt) decisions[rs.key] = txt;
          else delete decisions[rs.key];
        }
      }
      io.metaSet(kind, token, { decisions, decided_by: me.id });
      ch = spec.changes(ctx, decisions);
    }
    if (action === 'decide') return here('changes');
    const left = impUndecided(ch, decisions);
    if (left.length) {
      io.flash(`Answer each one to go on: ${left.length} still to answer.`, 'error');
      return here('changes');
    }
    const why = impReasonIssue(ch, decisions, deps);
    if (why) {
      io.flash(why, 'error');
      return here('changes');
    }
    io.metaSet(kind, token, { changes: impFp(ch.fp) });
    return here('apply');
  }
  if (action === 'apply') {
    if (nz(meta.changes) !== impFp(ch.fp) || impUndecided(ch, decisions).length || impReasonIssue(ch, decisions, deps)) {
      io.flash(CHANGED, 'error');
      return here('changes');
    }
    if (items.length && !impAnswers(spec, me, io.isSuper)) {
      io.flash('The super admin answers these: ask them to import this file.', 'error');
      return here('changes');
    }
    const [backup, why] = io.backup(kind);
    if (!pyTruthy(backup)) {
      io.flash(`Not applied: ${why}. Nothing changed; try again in a moment.`, 'error');
      return here('apply');
    }
    let res: Rec;
    try {
      res = spec.apply(ctx, decisions);
    } catch (e) {
      if (!(e instanceof ImportRefusal)) throw e;
      io.rollback();
      io.flash(`Not applied: ${e.message} Nothing changed.`, 'error');
      return here('apply');
    }
    io.metaSet(kind, token, { result: { ...res, at: io.now(), backup, n_decided: items.length } });
    io.unstage(kind, token);
    return io.redirect(io.urlFor(spec.page, { done: token, ...(spec.page_args ?? {}) }));
  }
  return here();
}

// ---- the KPI targets import (47476-48754) ------------------------------------------------------------------------------

export const KTI_KIND = 'kpi_targets';
/** 47477: (key, said of one, said of several, why it matters). */
export const KTI_LOOK: [string, string, string, string][] = [
  ['linked', 'row uses another of the person\'s IDs (a linked ID)', 'rows use another of the person\'s IDs (linked IDs)',
    'The file uses another of their IDs: their lines go in under their main ID.'],
  ['weights', 'person\'s KPI weights don\'t add up to 100%', 'people\'s KPI weights don\'t add up to 100%',
    'Each person\'s KPIs should total 100%, or their score is off. The import doesn\'t stop them.'],
  ['not_part', 'person isn\'t taking part in this cycle', 'people aren\'t taking part in this cycle',
    'Their rows are skipped. Add them on Participants first if they should take part.'],
  ['units', 'unit written another way', 'units written another way', 'They\'re stored in OneHR\'s standard units.'],
  ['library', 'KPI isn\'t in the library', 'KPIs aren\'t in the library', 'They go in as typed. Propose them for the library afterwards.'],
];
/** 47489. */
export const KTI_BU_WHY: Record<string, string> = {
  closed: 'BU KPI setup reads only now, so it goes in as their own line.',
  rule: 'The unit\'s BU KPI doesn\'t cover them (who carries it is set by department or grade), so it goes in as their own line.',
  band: 'Their grade falls in none of the unit\'s weight bands, so it goes in as their own line.',
  clash: 'They already carry the unit\'s KPI by its own name, so this one goes in as their own line.',
  locked: 'Someone has already acted on this line, so it stays as it is.',
};
/** 48754: the file's columns (18: the Focus column is third); defined in midyear-kpi-import-columns.ts. */
export { KPI_TARGETS_IMPORT_COLUMNS };
/** 54153. */
export const BU_SCALE_COLS = ['rate1', 'rate2', 'rate3', 'rate4', 'rate5', 'threshold', 'target', 'multiple', 'excellence'] as const;

/** 47499: the quality step's heading for a row the line check refused. */
export function ktiErrKind(verr: string | null | undefined): string {
  const v = verr || '';
  if (v.includes('Weightage')) return 'A missing or invalid weight';
  if (v.includes('Method must be')) return 'A method that isn\'t More or Less';
  if (v.includes('needs ') || v.includes('invalid Multiple')) return 'A column its scoring needs';
  return 'A scale out of order';
}

/** 146508. */
export const normHeader = (h: string | null | undefined): string => pyStrip(h || '').toLowerCase().replaceAll('_', ' ');
/** 146589: the first present, non-"nan" value among the names (it can be ""). */
export function pick(rec: Rec, ...names: string[]): string {
  for (const n of names) {
    if (Object.hasOwn(rec, n) && rec[n] !== null && rec[n] !== undefined && pyStrip(pyStr(rec[n])).toLowerCase() !== 'nan') return pyStrip(pyStr(rec[n]));
  }
  return '';
}
/** 49415. */
export const kpiKey = (name: string | null | undefined): string => pySplit((name || '').toLowerCase()).join(' ');
/** 141453: a KPI line's name, then the separator and its Focus when it has one. */
export function kpiLineName(base: string | null | undefined, focus: string | null | undefined, deps: Partial<Deps> = {}): string {
  const b = tidy(base || '');
  const f = tidy(focus || '');
  return f ? b + dep(deps).focusSep + f : b;
}
/** 141638. */
export const recordsLeftNote = (left: number | null | undefined): string =>
  !left ? '' : `${left} ${left === 1 ? 'person\'s rating record' : 'people\'s rating records'} will update at the next Capture on Ratings record.`;
/** 127733. */
export const eidSamePerson = (a: string, b: string, row: Rec): string => `${a} and ${b} are the same person (${row.full_name})`;

/** 47612: a figure as a Python float rounded to 6 places, or null. */
export function ktiNum(x: unknown): number | null {
  if (x === null || x === undefined || x === '') return null;
  let f: number;
  if (typeof x === 'number') f = x;
  else if (typeof x === 'boolean') f = x ? 1 : 0;
  else if (typeof x === 'string') {
    try {
      f = pyFloat(x);
    } catch {
      return null;
    }
  } else return null;
  if (!Number.isFinite(f)) return f;
  const a = Math.abs(f);
  if (Number.isInteger(a * 128) && a < 2 ** 40 && a.toFixed(7).endsWith('5')) {
    const n = Math.floor(a * 1e6);
    return (f < 0 ? -1 : 1) * ((n % 2 === 0 ? n : n + 1) / 1e6);
  }
  return Number(f.toFixed(6));
}

/** 47619: a KPI line's target as one line. */
export function ktiScaleText(v: Rec, unit?: string | null): string {
  const u = pyTruthy(unit) ? ` ${unit}` : '';
  const f = (x: unknown) => {
    const n = ktiNum(x);
    return n === null ? '–' : fmtG(n);
  };
  if (['rate1', 'rate2', 'rate3', 'rate4', 'rate5'].some((c) => ktiNum(v[c]) !== null)) {
    return `1–5: ${[1, 2, 3, 4, 5].map((i) => f(v[`rate${i}`])).join(' · ')}${u}`;
  }
  if (ktiNum(v.threshold) !== null || ktiNum(v.target) !== null) {
    let s = `Threshold ${f(v.threshold)} · Target ${f(v.target)}`;
    if (ktiNum(v.excellence) !== null) s += ` · Excellence ${f(v.excellence)}`;
    else {
      const mu = ktiNum(v.multiple);
      if (mu !== null && mu !== 0) s += ` · Multiple ${f(v.multiple)}`;
    }
    return s + u;
  }
  return '–';
}

/** 47638: two rows have the same scale (floats: NaN never equals itself). */
export const ktiSameScale = (a: Rec, b: Rec): boolean => BU_SCALE_COLS.every((c) => ktiNum(a[c]) === ktiNum(b[c]));

/** 47715: `text` names `term` as whole words, any case, white space folded. */
export function ktiNames(text: string | null | undefined, term: string | null | undefined): boolean {
  const t = tidy(term || '');
  if (!t) return false;
  const esc = t.replace(/[\^$\\.*+?()[\]{}|/]/g, '\\$&');
  return new RegExp(`(?<![A-Za-z0-9])${esc}(?![A-Za-z0-9])`, 'iu').test(tidy(text || ''));
}
/** 47721: what follows the first ': ' in a saved BU KPI's name, or ''. */
export function ktiQualifier(name: string | null | undefined): string {
  const s = name || '';
  const i = s.indexOf(': ');
  return i < 0 ? '' : pyStrip(s.slice(i + 2));
}
/** 47727: the words that name a unit in a file's text, deduped without case, none empty. */
export function ktiUnitTerms(bg: unknown, co: unknown, setups: Rec[], deps: Partial<Deps> = {}): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of [dep(deps).displayCompany(bg, co), co, ...setups.map((x) => ktiQualifier(x.kpi_name))]) {
    const t = tidy(raw || '');
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      out.push(t);
    }
  }
  return out;
}
const KTI_FIELDS: [string, string][] = [['Name', 'base_name'], ['Focus', 'focus'], ['Description', 'description']];
/** 47742: the field of a file row that names one of `terms` first, or null. */
export function ktiNamedIn(row: Rec, terms: string[]): string | null {
  for (const [label, col] of KTI_FIELDS) {
    if (terms.some((t) => ktiNames(pyTruthy(row[col]) ? row[col] : '', t))) return label;
  }
  return null;
}
/** 47750: among one unit's saved BU KPIs of the row's root, the one(s) the row follows. */
export function ktiPickSetup(cands: Rec[], row: Rec): Rec[] {
  if (!cands.length) return [];
  const key = kpiKey(row.base_name);
  const exact = cands.filter((x) => kpiKey(x.kpi_name) === key);
  if (exact.length && ktiQualifier(exact[0]!.kpi_name)) return exact.slice(0, 1);
  const text = KTI_FIELDS.map(([, c]) => (pyTruthy(row[c]) ? pyStr(row[c]) : '')).join(' ');
  const named = cands.filter((x) => ktiQualifier(x.kpi_name) && ktiNames(text, ktiQualifier(x.kpi_name)));
  if (named.length) return named;
  if (exact.length) return exact.slice(0, 1);
  const root = cands.filter((x) => !ktiQualifier(x.kpi_name));
  if (root.length) return root.slice(0, 1);
  return [...cands];
}
/** 47773: the library row a new BU KPI of `key` for unit `co` is made from, and whether it is BU-level for that unit already. */
export function ktiLibRow(libs: Record<string, Rec[]>, bg: string, key: string, co: string): [Rec | null, boolean] {
  const rows = libs[`${bg}\u0001${key}`] ?? [];
  if (!rows.some((x) => pyTruthy(x.bu_level))) return [null, false];
  const coOf = (x: Rec) => (pyTruthy(x.company) ? x.company : '*');
  let here = rows.filter((x) => coOf(x) === '*' || coOf(x) === co);
  if (!here.some((x) => pyTruthy(x.bu_level))) {
    here = rows.filter((x) => pyTruthy(x.bu_level)).sort((a, b) => cmp(a.id, b.id));
    return [here[0]!, false];
  }
  here.sort((a, b) => cmp(Number(coOf(a) !== co), Number(coOf(b) !== co)) || cmp(Number(!pyTruthy(a.bu_level)), Number(!pyTruthy(b.bu_level))) || cmp(a.id, b.id));
  return [here[0]!, pyTruthy(here[0]!.bu_level)];
}

/** 47790: what a file row's target is, as one comparable value (the figures are Python floats). */
export function ktiTargetSig(r: Rec, deps: Partial<Deps> = {}): [string, string, (PyFloat | null)[]] {
  return [pyTruthy(r.method) ? r.method : '', dep(deps).unitNorm(r.unit) || '',
    BU_SCALE_COLS.map((c) => { const n = ktiNum(r[c]); return n === null ? null : new PyFloat(n); })];
}
/** 47795. */
export const ktiSigId = (sig: unknown): string => sha1(pyJson(sig, true)).slice(0, 8);

/** 48134: what the changes step showed; Apply refuses if it moved since. */
export function ktiChangesFp(chk: Rec, m: Rec): string {
  return impFp([
    (chk.valid as Rec[]).map((r) => [r.eid, r.kpi_name, r.existing_id, r.skip, r.changes]),
    (m.items as Rec[]).map((i) => [i.key, i.setup_id, i.status, i.why, ((i.options ?? []) as Rec[]).map((o) => [o.value, o.setup_id, o.co, o.disabled])]),
    Object.values((pyTruthy(m.new_groups) ? m.new_groups : {}) as Rec).map((g: Rec) => [g.gkey, g.why, (g.targets as Rec[]).map((t) => [t.id, t.n])]),
  ]);
}
/** 48143: the option a stored decision names for an item, or null. */
export function ktiChoice(it: Rec, v: unknown): Rec | null {
  if (v === 'own') return { kind: 'own', value: 'own' };
  return ((it.options ?? []) as Rec[]).find((o) => o.value === v && !pyTruthy(o.disabled)) ?? null;
}
/** 48151: a decision in words. */
export function ktiChoiceLabel(_it: Rec, ch: Rec | null | undefined): string {
  if (ch === null || ch === undefined) return '';
  if (ch.kind === 'own') return 'Their own';
  if (ch.kind === 'new') return `A new BU KPI for ${pyStr(ch.unit)}`;
  return pyTruthy(ch.own_unit) ? 'The unit\'s BU KPI' : `${pyStr(ch.unit)}'s BU KPI`;
}

/** 48162: the new BU KPIs the decisions set up, in unit then name order. */
export function ktiNewPlan(m: Rec, decisions: Rec | null): Rec[] {
  const dec = decisions ?? {};
  const plan = new Map<string, Rec>();
  const groups: Rec = pyTruthy(m.new_groups) ? m.new_groups : {};
  for (const it of m.items as Rec[]) {
    const ch = ktiChoice(it, dget(dec, it.key));
    if (ch === null || ch.kind !== 'new') continue;
    const g = Object.hasOwn(groups, ch.gkey) ? groups[ch.gkey] : null;
    if (g === null || g === undefined) continue;
    if (!plan.has(ch.gkey)) plan.set(ch.gkey, { ...g, holders: [], guests: [] });
    plan.get(ch.gkey)![it.unit_co === g.co ? 'holders' : 'guests'].push(it);
  }
  for (const pg of plan.values()) {
    const pickId = dget(dec, `target|${pg.gkey}`);
    const byId = new Map<unknown, Rec>((pg.targets as Rec[]).map((t) => [t.id, t]));
    const a = byId.get(pickId);
    const t = pyTruthy(a) ? a : byId.get(pg.default);
    pg.target = t ? t.row : null;
    pg.target_id = t ? t.id : null;
    pg.target_text = t ? t.scale : '';
  }
  return [...plan.values()].sort((a, b) => cmp((a.unit || '').toLowerCase(), (b.unit || '').toLowerCase()) || cmp((a.kpi || '').toLowerCase(), (b.kpi || '').toLowerCase()));
}
/** 48187: what still blocks Next. (Unlike `impUndecided`, no item default counts.) */
export function ktiUndecided(m: Rec, decisions: Rec | null): Rec[] {
  const dec = decisions ?? {};
  const left = (m.items as Rec[]).filter((i) => i.status === 'decide' && ktiChoice(i, dget(dec, i.key)) === null);
  return [...left, ...ktiNewPlan(m, dec).filter((g) => g.target === null).map((g) => ({ key: `target|${g.gkey}`, kind: 'target' }))];
}
/** 48195: who moderates the lines it writes. */
export function ktiRouting(chk: Rec): Rec {
  const people = new Map<unknown, Rec>();
  for (const r of chk.valid as Rec[]) {
    if (pyTruthy(r.skip)) continue;
    if (!people.has(r.subject_id)) people.set(r.subject_id, { eid: r.eid, name: r.subject_name, n: 0, lm: 0, matrix: 0, none: 0, chair: 0, mm: [] });
    const p = people.get(r.subject_id)!;
    p.n += 1;
    p[r.route] += 1;
    if (r.route === 'matrix' && !p.mm.includes(r.moderator_name)) p.mm.push(r.moderator_name);
  }
  const all = [...people.values()];
  const split = all.filter((p) => p.matrix).sort((a, b) => cmp(a.eid, b.eid));
  const sum = (k: string) => all.reduce((s, p) => s + p[k], 0);
  return { split: split.slice(0, 30), split_n: split.length, lm_lines: sum('lm'), matrix_lines: sum('matrix'), none_lines: sum('none'),
    plain_n: all.filter((p) => !p.matrix).length, chair_lines: sum('chair') };
}
/**
 * 48215: each person after the import. `cls.current` is a Map keyed by subject id, as OneHR's int-keyed dict is: a
 * string key never matches an int lookup (kept).
 */
export function ktiAfter(chk: Rec, cls: { current: Map<unknown, Rec> }, m: Rec, decisions: Rec | null): Rec[] {
  const dec = decisions ?? {};
  const byItem = new Map<string, Rec>((m.items as Rec[]).map((i) => [i.key, i]));
  const out = new Map<unknown, Rec>();
  for (const r of chk.valid as Rec[]) {
    const sid = r.subject_id;
    let p = out.get(sid);
    if (!p) {
      const cur = cls.current.get(sid) ?? {};
      p = { eid: r.eid, name: r.subject_name, names: new Set(Object.keys(cur)),
        weights: new Map(Object.entries(cur).map(([n, t]) => [n, pyTruthy((t as Rec).weightage) ? (t as Rec).weightage : 0])), added: 0, updated: 0, notes: [] as string[] };
      out.set(sid, p);
    }
    if (r.skip === 'approved') { p.notes.push(`${pyStr(r.kpi_name)} left as it is (moderated)`); continue; }
    if (r.skip === 'bu') { p.notes.push(`${pyStr(r.kpi_name)} left as it is (the unit's BU KPI)`); continue; }
    if (r.skip === 'nr') { p.notes.push(`${pyStr(r.kpi_name)} left as it is (set as not relevant by their line manager)`); continue; }
    p.names.add(r.kpi_name);
    p.weights.set(r.kpi_name, r.weightage);
    p[pyTruthy(r.existing_id) ? 'updated' : 'added'] += 1;
    if (r.route === 'matrix') p.notes.push(`${pyStr(r.kpi_name)} goes to ${pyStr(r.moderator_name)}`);
    const it = byItem.get(`${pyStr(r.eid)}|${pyStr(r.kpi_name)}`);
    if (it && it.status === 'decide') {
      const ch = ktiChoice(it, dget(dec, it.key));
      if (ch !== null && ch.kind === 'saved' && pyTruthy(ch.own_unit)) {
        p.notes.push(`${pyStr(r.kpi_name)} joins ${pyStr(it.unit)}'s BU KPI`);
        if (ch.weight !== null && ch.weight !== undefined) p.weights.set(r.kpi_name, ch.weight);
      } else if (ch !== null && ch.kind === 'saved') p.notes.push(`${pyStr(r.kpi_name)} joins ${pyStr(ch.unit)}'s BU KPI as a guest`);
      else if (ch !== null && ch.kind === 'new') p.notes.push(`${pyStr(r.kpi_name)} joins a new BU KPI for ${pyStr(ch.unit)}`);
      else if (ch !== null && ch.kind === 'own') p.notes.push(`${pyStr(r.kpi_name)} stays their own line`);
    }
  }
  const res: Rec[] = [];
  for (const p of out.values()) {
    const bits: string[] = [];
    if (p.added) bits.push(`${p.added} added`);
    if (p.updated) bits.push(`${p.updated} updated`);
    // Python 3.11's plain left-to-right sum (3.12+ compensates), as production runs it
    const raw = [...p.weights.values()].reduce((s: number, x: number) => s + x, 0);
    const total = raw < 0 ? -pyRound2(-raw) : pyRound2(raw);
    res.push({ eid: p.eid, name: p.name, lines: p.names.size, weight: total, weight_off: Math.abs(total - 100) > 0.005,
      says: (bits.length ? [bits.join(', '), ...p.notes] : p.notes).join(' · ') });
  }
  return res.sort((a, b) => cmp(a.eid, b.eid));
}
/** 48562: a file still carrying a value in the old Approver 1/2/3 columns (lowercase names only). */
export const ktiOldApproverCols = (records: Rec[]): boolean =>
  records.some((rec) => Object.keys(rec).some((k) => /^approver [123]( employee id)?$/.test(pyStrip(k)) && pyTruthy(pick(rec, k))));

// ---- the row check (47511) ---------------------------------------------------------------------------------------------

export type CheckHooks = {
  /** `_eid_resolve_many`: Employee ID -> [subject, reached through a linked ID]. */
  resolveMany(eids: string[]): Record<string, [Rec, boolean]>;
  canAccess(me: Rec, bg: unknown, co: unknown): boolean;
  isParticipant(subject: Rec, period: Rec): boolean;
  setupReleasedAt(subjectId: unknown, periodId: unknown, kind: string): unknown;
  /** `SELECT * FROM pm_bg_config WHERE business_group=?`: called once per group. */
  bgConfig(bg: unknown): Rec | null;
  kpiValues(rec: Rec, cfg: Rec, kpiName: string): [Rec | null, string | null];
  kpiModerator(subject: Rec, matrixPick: string, kpiName: string): [Rec | null, string | null];
};

/** 47511: the check of a file's rows, read only: {rows, valid, errors, not_part, blank_rows, linked}. */
export function ktiCheck(me: Rec, period: Rec, records: Rec[], h: CheckHooks, deps: Partial<Deps> = {}): Rec {
  const errors: Rec[] = [];
  const valid: Rec[] = [];
  const notPart: Rec[] = [];
  const linked: Rec[] = [];
  const seen = new Map<string, string>();
  const cfgCache = new Map<unknown, Rec | null>();
  let blank = 0;
  let rows = 0;
  const resolved = h.resolveMany(records.map((rec) => pick(rec, 'employee id', 'eid', 'id', 'staff id')));
  const err = (rowN: number, eid: string, kind: string, why: string) => errors.push({ row: rowN, eid: eid || '', kind, why });
  records.forEach((rec, i) => {
    const rowN = i + 2;
    const eid = pick(rec, 'employee id', 'eid', 'id', 'staff id');
    const kpiRaw = pick(rec, 'kpi', 'kpi name');
    if (eid && !kpiRaw && !KPI_TARGETS_IMPORT_COLUMNS.slice(2).some((c) => pick(rec, normHeader(c)))) { blank += 1; return; }
    const focus = tidy(pick(rec, 'focus'));
    const kpiName = kpiRaw && focus ? kpiLineName(kpiRaw, focus, deps) : kpiRaw;
    if (!eid && !kpiName) return;
    rows += 1;
    if (!eid) { err(rowN, '', 'No Employee ID', `Row for KPI '${kpiName}' has no Employee ID.`); return; }
    if (eid.toUpperCase().startsWith('EXAMPLE-')) {
      err(rowN, eid, 'The template\'s example row', `${eid}: this is the template's example row -- replace it with a real Employee ID.`);
      return;
    }
    const fileCycle = tidy(pick(rec, 'cycle'));
    if (fileCycle && fileCycle !== tidy(period.name || '')) {
      err(rowN, eid, 'A different cycle\'s file', `${eid}: this row is from ${fileCycle}, but this import is for ${pyStr(period.name)}.`);
      return;
    }
    if (!kpiName) { err(rowN, eid, 'No KPI name', `${eid}: missing KPI name.`); return; }
    const got = Object.hasOwn(resolved, eid) ? resolved[eid] : undefined;
    const [subject, viaLink] = got && got[0].role !== 'admin' ? [got[0], got[1]] : [null, false];
    const key = JSON.stringify([subject ? subject.id : eid, kpiName]);
    if (seen.has(key)) {
      if (seen.get(key) === eid) err(rowN, eid, 'The same KPI twice for one person', `${eid}: KPI '${kpiName}' appears more than once in the file.`);
      else err(rowN, eid, 'The same KPI twice for one person', `${eidSamePerson(seen.get(key)!, eid, subject!)}: KPI '${kpiName}' appears under both.`);
      return;
    }
    seen.set(key, eid);
    if (!subject) { err(rowN, eid, 'Unknown Employee ID', `${eid}: no such employee.`); return; }
    if (viaLink) linked.push({ row: rowN, eid, main: subject.employee_id, name: subject.full_name });
    if (!h.canAccess(me, subject.business_group, subject.company)) {
      err(rowN, eid, 'Outside the data you manage', `${eid}: outside the data you manage (BG/business unit).`);
      return;
    }
    if (!h.isParticipant(subject, period)) { notPart.push({ row: rowN, eid: subject.employee_id }); return; }
    if (pyTruthy(h.setupReleasedAt(subject.id, period.id, 'pm'))) {
      err(rowN, eid, 'A result already released', `${eid}: their performance result for ${pyStr(period.name)} is released, so their KPI lines are final.`);
      return;
    }
    const bg = subject.business_group;
    if (!cfgCache.has(bg)) cfgCache.set(bg, h.bgConfig(bg));
    const cfg = cfgCache.get(bg);
    if (!pyTruthy(cfg)) {
      err(rowN, eid, 'No scoring set for the group', `${eid}: ${pyStr(bg)} has no scoring mechanism configured yet (Business Group config).`);
      return;
    }
    const [vals, verr] = h.kpiValues(rec, cfg as Rec, kpiName);
    if (verr) { err(rowN, eid, ktiErrKind(verr), `${eid}: ${verr}`); return; }
    const row: Rec = { ...vals, row: rowN, eid: subject.employee_id, subject_id: subject.id, kpi_name: kpiName, base_name: kpiRaw,
      focus: focus || null, business_group: bg, company: subject.company, department: subject.department, subject_name: subject.full_name,
      job: pyTruthy(subject.job_title) ? subject.job_title : '', unit_typed: tidy(pick(rec, 'unit of measure', 'unit')) };
    const [mod, merr] = h.kpiModerator(subject, pick(rec, 'matrix manager id', 'matrix manager employee id', 'matrix manager'), kpiName);
    if (merr) { err(rowN, eid, 'A matrix manager OneHR can\'t use', `${eid}: ${merr}`); return; }
    Object.assign(row, mod);
    valid.push(row);
  });
  return { rows, valid, errors, not_part: notPart, blank_rows: blank, linked };
}

// ---- the KPI targets POST step (48569) -------------------------------------------------------------------------------

export type KtiIo = PostIo & {
  load(me: Rec, period: Rec, token: string): { meta: Rec; chk: Rec; cls: { current: Map<unknown, Rec> }; q: Rec; m: Rec } | null;
  /** `_kti_apply`: writes the lines; a refusal is the caller's own (this step has no rollback path). */
  apply(chk: Rec, m: Rec, decisions: Rec): Rec;
  commit(): void;
  /** `_redo_flush`: one email each to people whose KPI lines changed after they started, in waves. */
  redoFlush(uid: unknown): void;
  logAndFlash(chk: Rec, res: Rec, backup: string | null, m: Rec, decisions: Rec): void;
};

/** 48569: steps 2 to 4 on a kept file. A duplicate of `impPost` with its own words and no ValueError path (kept). */
export function ktiPostStep(me: Rec, period: Rec, token: string, io: KtiIo): string {
  const action = io.form.get('action') || '';
  const here = (step?: string) => io.redirect(io.urlFor('admin_import_kpi_targets', { check: token, ...(step ? { step } : {}) }));
  const got = io.load(me, period, token);
  if (!got) {
    io.flash('That file\'s check has expired, isn\'t yours, or the active cycle changed: choose the file again.', 'error');
    return io.redirect(io.urlFor('admin_import_kpi_targets'));
  }
  const { meta, chk, cls, q, m } = got;
  if ((chk.errors as unknown[]).length) {
    io.flash(FIX_FIRST, 'error');
    return here();
  }
  if (action === 'quality_ok') {
    if (pyTruthy(q.n_look) && io.form.get('ack') !== '1') {
      io.flash(LOOKED, 'error');
      return here();
    }
    io.metaSet(KTI_KIND, token, { quality: q.fingerprint });
    return here('changes');
  }
  if (nz(meta.quality) !== q.fingerprint) {
    io.flash(quality1(meta), 'error');
    return here();
  }
  const decisions: Rec = { ...(meta.decisions ?? {}) };
  if (action === 'decide' || action === 'to_apply') {
    const asked = (m.items as Rec[]).filter((i) => i.status === 'decide');
    if (asked.length) {
      if (!io.isSuper(me)) {
        io.flash('The super admin decides whether these lines join their unit\'s BU KPI: ask them to import this file.', 'error');
        return here('changes');
      }
      for (const i of asked) {
        const v = io.form.get(`d_${sha1(i.key).slice(0, 10)}`);
        if (v !== null && ktiChoice(i, v) !== null) decisions[i.key] = v;
      }
      for (const [gk, g] of Object.entries((pyTruthy(m.new_groups) ? m.new_groups : {}) as Rec)) {
        const v = io.form.get(`t_${sha1(gk).slice(0, 10)}`);
        if (v && (g.targets as Rec[]).some((t) => t.id === v)) decisions[`target|${gk}`] = v;
      }
      io.metaSet(KTI_KIND, token, { decisions, decided_by: me.id });
    }
    if (action === 'decide') return here('changes');
    const left = ktiUndecided(m, decisions);
    if (left.length) {
      io.flash(`Decide every line that matches a BU KPI to go on: ${left.length} still to decide.`, 'error');
      return here('changes');
    }
    io.metaSet(KTI_KIND, token, { changes: ktiChangesFp(chk, m) });
    return here('apply');
  }
  if (action === 'apply') {
    if (nz(meta.changes) !== ktiChangesFp(chk, m) || ktiUndecided(m, decisions).length) {
      io.flash(CHANGED, 'error');
      return here('changes');
    }
    if ((m.items as Rec[]).some((i) => i.status === 'decide') && !io.isSuper(me)) {
      io.flash('The super admin decides whether these lines join their unit\'s BU KPI.', 'error');
      return here('changes');
    }
    const [backup, why] = io.backup(KTI_KIND);
    if (!pyTruthy(backup)) {
      io.flash(`Not applied: ${why}. Nothing changed; try again in a moment.`, 'error');
      return here('apply');
    }
    const res = io.apply(chk, m, decisions);
    io.commit();
    io.redoFlush(me.id);
    io.logAndFlash(chk, res, backup, m, decisions);
    const after = ktiAfter(chk, cls, m, decisions);
    const valid = chk.valid as Rec[];
    io.metaSet(KTI_KIND, token, { result: { ...res, at: io.now(), backup, left: valid.filter((r) => pyTruthy(r.skip)).length,
      skipped: (chk.not_part as unknown[]).length, weights_off: after.filter((p) => p.weight_off).length,
      records_note: recordsLeftNote(res.records_left),
      no_approver: valid.filter((r) => !pyTruthy(r.skip) && !pyTruthy(r.approver_ids) && r.route !== 'chair').length,
      chair_lines: valid.filter((r) => !pyTruthy(r.skip) && r.route === 'chair').length,
      people: after.map((p) => [p.eid, p.name, p.lines, p.weight, p.says]) } });
    io.unstage(KTI_KIND, token);
    return io.redirect(io.urlFor('admin_import_kpi_targets', { done: token }));
  }
  return here();
}
