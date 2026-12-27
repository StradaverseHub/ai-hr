/* eslint-disable @typescript-eslint/no-explicit-any -- a JSON tree holds any value */
/**
 * Python `json.loads` / `json.dumps` as OneHR's stored JSON columns use them, for the Mid-Year ports that read a column, change one key
 * and write it back (`carriers_json`, and whatever other stored JSON the 13c-ii writers rewrite):
 *
 *  - an object is a `Map` (insertion order kept: a plain JS object moves integer-like keys such as an Employee ID "12345" to the front);
 *  - a number with a "." or an exponent, and NaN / Infinity / -Infinity (which `json.loads` accepts), is a `PyFloat`, so `10.0` is written
 *    back as `10.0` and not `10`; a plain integer is a JS number;
 *  - `pyJsonDumps` writes `json.dumps(obj)`: ", " and ": ", ASCII only, insertion order, NOT sorted.
 *
 * A bad text raises a `PyError('JSONDecodeError')`. Python's grammar is followed (only " \t\n\r" is whitespace, no control character in a
 * string, "-Infinity" but not "+Infinity", no leading zeros, no trailing commas).
 */
import { PyFloat, pyFloatRepr, pyJson } from './midyear-kpi-import-model';

/** Python exceptions the port must raise by name (the oracle compares the class name). */
export class PyError extends Error {
  constructor(name: string, msg = '') {
    super(msg);
    this.name = name;
  }
}

/** A JSON integer too large for a double (309+ digits): Python keeps it exact; here it is kept as a BigInt so it never reads as Infinity. */
export class PyBigInt {
  constructor(readonly v: bigint) {}
}
/** Python's recursion limit (1000) as the C scanner meets it: nesting deeper than this is a RecursionError, not a JSONDecodeError. */
// Approximate: Python 3.11's real limit depends on the caller's stack (993 at top level, 943 under 50 frames, 899 under 500).
const MAX_DEPTH = 990;

const bad = (): PyError => new PyError('JSONDecodeError', 'bad JSON');
const NUM = /^-?(?:0|[1-9]\d*)(\.\d+)?([eE][-+]?\d+)?/;

/** `json.loads(text)`. */
export function pyJsonLoads(text: string): any {
  let i = 0;
  const ws = (): void => {
    while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) i += 1;
  };
  const str = (): string => {
    i += 1; // the opening quote
    let out = '';
    for (;;) {
      if (i >= text.length) throw bad();
      const ch = text[i] as string;
      if (ch === '"') {
        i += 1;
        return out;
      }
      if (ch < ' ') throw bad();
      if (ch !== '\\') {
        out += ch;
        i += 1;
        continue;
      }
      const e = text[i + 1];
      const simple: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
      if (e !== undefined && Object.hasOwn(simple, e)) {
        out += simple[e];
        i += 2;
      } else if (e === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) {
        out += String.fromCharCode(Number.parseInt(text.slice(i + 2, i + 6), 16));
        i += 6;
      } else throw bad();
    }
  };
  let depth = 0;
  const value = (): any => {
    ws();
    if (text[i] !== '{' && text[i] !== '[') return value1();
    depth += 1;
    if (depth > MAX_DEPTH) throw new PyError('RecursionError', 'maximum recursion depth exceeded');
    try {
      return value1();
    } finally {
      depth -= 1;
    }
  };
  const value1 = (): any => {
    ws();
    const ch = text[i];
    if (ch === '"') return str();
    if (ch === '{') {
      i += 1;
      const m = new Map<string, any>();
      ws();
      if (text[i] === '}') {
        i += 1;
        return m;
      }
      for (;;) {
        ws();
        if (text[i] !== '"') throw bad();
        const k = str();
        ws();
        if (text[i] !== ':') throw bad();
        i += 1;
        m.set(k, value());
        ws();
        if (text[i] === ',') i += 1;
        else if (text[i] === '}') {
          i += 1;
          return m;
        } else throw bad();
      }
    }
    if (ch === '[') {
      i += 1;
      const a: any[] = [];
      ws();
      if (text[i] === ']') {
        i += 1;
        return a;
      }
      for (;;) {
        a.push(value());
        ws();
        if (text[i] === ',') i += 1;
        else if (text[i] === ']') {
          i += 1;
          return a;
        } else throw bad();
      }
    }
    for (const [word, v] of [['true', true], ['false', false], ['null', null], ['NaN', new PyFloat(NaN)], ['Infinity', new PyFloat(Infinity)], ['-Infinity', new PyFloat(-Infinity)]] as const) {
      if (text.startsWith(word, i)) {
        i += word.length;
        return v;
      }
    }
    const m = NUM.exec(text.slice(i));
    if (!m) throw bad();
    i += m[0].length;
    if (m[1] !== undefined || m[2] !== undefined) return new PyFloat(Number(m[0]));
    const digits = m[0].replace('-', '').length;
    if (digits > 4300) throw new PyError('ValueError', 'Exceeds the limit (4300 digits) for integer string conversion');
    const n = Number(m[0]);
    return Number.isFinite(n) ? n : new PyBigInt(BigInt(m[0]));
  };
  const v = value();
  ws();
  if (i !== text.length) throw bad();
  return v;
}

/** `json.dumps(v)`: insertion order, ", " and ": ", ASCII only. A plain object is read in its key order (use a `Map` where order matters). */
export function pyJsonDumps(v: unknown): string {
  if (Array.isArray(v)) return v.length ? `[${v.map(pyJsonDumps).join(', ')}]` : '[]';
  if (v instanceof Map) return v.size ? `{${[...v].map(([k, x]) => `${pyJson(String(k), true)}: ${pyJsonDumps(x)}`).join(', ')}}` : '{}';
  if (v instanceof PyFloat) return pyFloatRepr(v.v);
  if (v instanceof PyBigInt) return v.v.toString();
  if (typeof v === 'object' && v !== null) return pyJsonDumps(new Map(Object.entries(v)));
  return pyJson(v, true);
}

/** `bool(v)` for a parsed JSON value (a NaN float is truthy, an empty map or list is not). */
export function truthyJ(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false;
  if (v instanceof PyFloat) return v.v !== 0 || Number.isNaN(v.v);
  if (Array.isArray(v)) return v.length > 0;
  if (v instanceof Map) return v.size > 0;
  return true;
}

/** `d.get(key)` where `d` came from `json.loads`: a non-map has no `.get` (AttributeError); a missing key is None. */
export function getJ(d: unknown, key: string): any {
  if (!(d instanceof Map)) throw new PyError('AttributeError', "object has no attribute 'get'");
  return d.has(key) ? d.get(key) : null;
}

/** The elements `set(v)` or `list(v)` would walk: a string's characters, a list's items, a map's keys; anything else is not iterable. */
export function pyIter(v: unknown): any[] {
  if (typeof v === 'string') return Array.from(v);
  if (Array.isArray(v)) return v;
  if (v instanceof Map) return [...v.keys()];
  throw new PyError('TypeError', 'object is not iterable');
}
/** `set(v)`: the same, but a list or map element is unhashable (TypeError). */
export function pySetOf(v: unknown): any[] {
  const xs = pyIter(v);
  for (const x of xs) if (Array.isArray(x) || x instanceof Map) throw new PyError('TypeError', 'unhashable type');
  return xs;
}
/** `a == b` for parsed JSON scalars where `a` is a str: a str equals only the same str. */
export const strIn = (needle: string, xs: any[]): boolean => xs.some((x) => x === needle);

/** A parsed number as a Python number: an int, a float, or a bool (a number in a comparison); anything else is not comparable (TypeError). */
export function numJ(v: unknown): number {
  if (typeof v === 'boolean') return Number(v);
  if (typeof v === 'number') return v;
  if (v instanceof PyFloat) return v.v;
  throw new PyError('TypeError', 'not a number');
}
