/**
 * Python-semantics helpers for the CSF port (slice C1a/C3).
 *
 * The source (OneHR, SHA rev-a, source_module / source_module_checkin) is Python. The port keeps its arithmetic
 * bit for bit, so the few places where Python and JavaScript differ are named here once: banker's rounding of round(), "%g",
 * "{:,.2f}", float() of text, truthiness, sum() (compensated since Python 3.12) and date arithmetic. Pure; no I/O.
 */

/** A Python exception the source would raise; `pyClass` is the class name ("ValueError", "TypeError", "KeyError", "AttributeError"). */
export class PyError extends Error {
  readonly pyClass: string;
  constructor(pyClass: string, message = "") {
    super(`${pyClass}: ${message}`);
    this.pyClass = pyClass;
  }
}

/** A Python float whose value is a whole number (JSON loses the difference between 1 and 1.0; the parity test marks it). */
export class PyFloat {
  readonly v: number;
  constructor(v: number) {
    this.v = v;
  }
}

/** Python isinstance(x, int) and not bool: a JS whole number. A PyFloat is a float, never an int. */
export function isPyInt(x: unknown): x is number {
  return typeof x === "number" && Number.isInteger(x);
}

export type Dict = Record<string, unknown>;

export function isDict(x: unknown): x is Dict {
  return typeof x === "object" && x !== null && !Array.isArray(x) && !(x instanceof Set) && !(x instanceof PyDate) && !(x instanceof PyDateTime) && !(x instanceof PyFloat);
}

/** Python truthiness. */
export function truthy(x: unknown): boolean {
  if (x === null || x === undefined) return false;
  if (typeof x === "boolean") return x;
  if (typeof x === "number") return x !== 0;
  if (typeof x === "string") return x.length > 0;
  if (Array.isArray(x)) return x.length > 0;
  if (x instanceof Set) return x.size > 0;
  if (x instanceof PyFloat) return x.v !== 0;
  if (x instanceof PyDate || x instanceof PyDateTime) return true;
  if (typeof x === "object") return Object.keys(x as object).length > 0;
  return true;
}

const NUM_RE = /^[+-]?(\d(_?\d)*(\.(\d(_?\d)*)?)?|\.\d(_?\d)*)([eE][+-]?\d(_?\d)*)?$/;
const SPECIAL_RE = /^[+-]?(inf|infinity|nan)$/i;

/** Python float(str) for text; throws ValueError as Python does. Returns NaN / +-Infinity for those words. */
export function floatOfText(s: string): number {
  const t = s.trim();
  if (NUM_RE.test(t)) return Number(t.replace(/_/g, ""));
  if (SPECIAL_RE.test(t)) {
    if (/nan/i.test(t)) return NaN;
    return t.startsWith("-") ? -Infinity : Infinity;
  }
  throw new PyError("ValueError", `could not convert string to float: ${JSON.stringify(s)}`);
}

/** Python float(x) of any value the source can hand it. */
export function pyFloat(x: unknown): number {
  if (typeof x === "number") return x;
  if (x instanceof PyFloat) return x.v;
  if (typeof x === "boolean") return x ? 1 : 0;
  if (typeof x === "string") return floatOfText(x);
  throw new PyError("TypeError", "float() argument must be a string or a real number");
}

/** `_num` of the source (source_module:1): a finite float, or null for missing / blank / NaN / infinity / bool / unusable text. */
export function num(x: unknown): number | null {
  if (x === null || x === undefined || typeof x === "boolean") return null;
  let v: number;
  if (typeof x === "number") v = x;
  else if (x instanceof PyFloat) v = x.v;
  else if (typeof x === "string") {
    const t = x.trim();
    if (!NUM_RE.test(t)) return null;
    v = Number(t.replace(/_/g, ""));
  } else return null;
  return Number.isFinite(v) ? v : null;
}

/** `_rowget`: the default for a missing row, key or null value. */
export function rowget(row: unknown, key: string, dflt: unknown = null): unknown {
  if (!isDict(row)) return dflt;
  const v = row[key];
  return v === null || v === undefined ? dflt : v;
}

/** `row[key]` of the source with KeyError when the key is missing (a null value is returned as null). */
export function rowKey(row: unknown, key: string): unknown {
  if (!isDict(row)) throw new PyError("TypeError", "not a mapping");
  if (!(key in row)) throw new PyError("KeyError", key);
  return row[key] === undefined ? null : row[key];
}

/** Python sum() of floats as Python 3.11 does it (OneHR's interpreter): plain left to right. Compensated only from 3.12 on, which the oracles refuse (csf_pin.py). */
export function pySum(xs: readonly number[]): number {
  let f = 0;
  for (const x of xs) f += x;
  return f;
}

/** Exact decimal text of a finite ax >= 0 rounded half-even to nd decimals (what Python's round() and format() do). */
export function fixedHalfEven(ax: number, nd: number): string {
  const extra = Math.min(100, nd + 40);
  const s = ax >= 1e21 ? `${BigInt(ax).toString()}.${"0".repeat(extra)}` : ax.toFixed(extra);
  const dot = s.indexOf(".");
  const ip = s.slice(0, dot);
  const fp = s.slice(dot + 1);
  const keep = ip + fp.slice(0, nd);
  const tail = fp.slice(nd);
  let n = BigInt(keep);
  const first = tail.charAt(0);
  const rest = /[1-9]/.test(tail.slice(1));
  if (first > "5" || (first === "5" && (rest || n % BigInt(2) === BigInt(1)))) n += BigInt(1);
  const str = n.toString().padStart(nd + 1, "0");
  return nd > 0 ? `${str.slice(0, -nd)}.${str.slice(-nd)}` : str;
}

/** Python round(x, nd) for a float: half-even on the exact value, sign kept. */
export function pyRound(x: number, nd: number): number {
  if (!Number.isFinite(x)) return x;
  const neg = x < 0 || Object.is(x, -0);
  const r = Number(fixedHalfEven(Math.abs(x), nd));
  return neg ? -r : r;
}

/** Decimal(repr(float(v))).quantize(1, ROUND_HALF_UP) as a number (half away from zero on the shortest repr). */
export function halfUpInt(v: number): number {
  const neg = v < 0;
  const [mant, expText] = Math.abs(v).toExponential().split("e");
  const digits = (mant ?? "0").replace(".", "");
  const x = Number(expText ?? "0");
  let intText: string;
  let first = "0";
  if (x >= 0) {
    if (digits.length - 1 <= x) intText = digits + "0".repeat(x - (digits.length - 1));
    else {
      intText = digits.slice(0, x + 1);
      first = digits.charAt(x + 1);
    }
  } else {
    intText = "0";
    first = x === -1 ? digits.charAt(0) : "0";
  }
  let n = Number(intText);
  if (first >= "5") n += 1;
  return neg && n !== 0 ? -n : n;
}

/** Python "%g" % v (six significant digits, trailing zeros stripped). */
export function pyG(v: number): string {
  if (Number.isNaN(v)) return "nan";
  if (!Number.isFinite(v)) return v < 0 ? "-inf" : "inf";
  if (v === 0) return Object.is(v, -0) ? "-0" : "0";
  const sign = v < 0 ? "-" : "";
  const [mant, expText] = Math.abs(v).toExponential(60).split("e");
  const all = (mant ?? "0").replace(".", "");
  let x = Number(expText ?? "0");
  let keep = BigInt(all.slice(0, 6));
  const tail = all.slice(6);
  const rest = /[1-9]/.test(tail.slice(1));
  const first = tail.charAt(0);
  if (first > "5" || (first === "5" && (rest || keep % BigInt(2) === BigInt(1)))) keep += BigInt(1);
  let kd = keep.toString();
  if (kd.length > 6) {
    kd = kd.slice(0, 6);
    x += 1;
  }
  if (x < -4 || x >= 6) {
    const frac = kd.slice(1).replace(/0+$/, "");
    const e = Math.abs(x).toString().padStart(2, "0");
    return `${sign}${kd.charAt(0)}${frac ? `.${frac}` : ""}e${x < 0 ? "-" : "+"}${e}`;
  }
  let ip: string;
  let fp: string;
  if (x >= 0) {
    ip = kd.slice(0, x + 1);
    fp = kd.slice(x + 1);
  } else {
    ip = "0";
    fp = "0".repeat(-x - 1) + kd;
  }
  fp = fp.replace(/0+$/, "");
  return `${sign}${ip}${fp ? `.${fp}` : ""}`;
}

/** "{:,.2f}".format(float(v)).rstrip("0").rstrip(".") with "-0" and "" read as "0" (ap_fig, source_module:984ff). */
export function apFigText(v: unknown): string {
  if (v === null || v === undefined) return "";
  const f = pyFloat(v);
  if (Number.isNaN(f)) return "nan";
  if (!Number.isFinite(f)) return f < 0 ? "-inf" : "inf";
  const neg = f < 0 || Object.is(f, -0);
  const fixed = fixedHalfEven(Math.abs(f), 2);
  const [ip = "0", fp = "00"] = fixed.split(".");
  const withCommas = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const s = `${neg ? "-" : ""}${withCommas}.${fp}`.replace(/0+$/, "").replace(/\.+$/, "");
  return s === "-0" || s === "" ? "0" : s;
}

const MONTH_LEN = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function monthLength(y: number, m: number): number {
  return m === 2 && isLeap(y) ? 29 : (MONTH_LEN[m - 1] ?? 31);
}

/** A Python datetime.date. */
export class PyDate {
  readonly y: number;
  readonly m: number;
  readonly d: number;
  constructor(y: number, m: number, d: number) {
    if (!(y >= 1 && y <= 9999) || !(m >= 1 && m <= 12) || !(d >= 1 && d <= monthLength(y, m))) {
      throw new PyError("ValueError", "day is out of range for month");
    }
    this.y = y;
    this.m = m;
    this.d = d;
  }
  /** date.fromisoformat for YYYY-MM-DD and YYYYMMDD (the forms the source's [:10] slice can meet). */
  static fromIso(text: string): PyDate {
    const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    const b = /^(\d{4})(\d{2})(\d{2})$/.exec(text);
    const g = a ?? b;
    if (!g) throw new PyError("ValueError", `Invalid isoformat string: ${JSON.stringify(text)}`);
    return new PyDate(Number(g[1]), Number(g[2]), Number(g[3]));
  }
  key(): number {
    return this.y * 372 + this.m * 31 + this.d;
  }
  /** 0 = Monday, as date.weekday(). */
  weekday(): number {
    return (new Date(Date.UTC(this.y, this.m - 1, this.d)).getUTCDay() + 6) % 7;
  }
  addDays(n: number): PyDate {
    const t = new Date(Date.UTC(this.y, this.m - 1, this.d + n));
    return new PyDate(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  withDay(d: number): PyDate {
    return new PyDate(this.y, this.m, d);
  }
  isoformat(): string {
    return `${String(this.y).padStart(4, "0")}-${String(this.m).padStart(2, "0")}-${String(this.d).padStart(2, "0")}`;
  }
}

/** A Python datetime.datetime (only its date part is ever read). */
export class PyDateTime {
  readonly iso: string;
  constructor(iso: string) {
    this.iso = iso;
  }
  date(): PyDate {
    return PyDate.fromIso(this.iso.slice(0, 10));
  }
}

/** Python str(x) for the values the source passes to str(). */
export function pyStr(x: unknown): string {
  if (typeof x === "string") return x;
  if (x === null || x === undefined) return "None";
  if (typeof x === "boolean") return x ? "True" : "False";
  if (x instanceof PyDate) return x.isoformat();
  if (x instanceof PyFloat) return Number.isInteger(x.v) ? `${x.v}.0` : String(x.v);
  return String(x);
}
