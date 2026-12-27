/**
 * Python 3.11 text rules the Mid-Year ports need, with tables generated on 3.11.18 (Unicode 14) so they do not follow Node's newer Unicode:
 * `str.isdecimal()` / `int()` digits, `str.isdigit()` (decimals plus superscripts, circled digits and the like, which `int()` then refuses),
 * and Python `ja_eid` / `grade_num` helpers built on them.
 */

/** Python's `str.isspace()` set (Unicode 14), as a regex class body. */
export const PY_WS_BODY = '\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
export const PY_WS = `[${PY_WS_BODY}]`;
const WS_ENDS = new RegExp(`^${PY_WS}+|${PY_WS}+$`, 'gu');
/** Python `str.strip()`. */
export const pyStrip = (s: string): string => s.replace(WS_ENDS, '');
/** The ASCII whitespace `int()` / `float()` strip at their own edges (`\\x1c-\\x1f` are whitespace to `str.strip` but int() refuses them; non-ASCII whitespace was turned into a space first). */
const INT_WS_BODY = PY_WS_BODY.replace('\\x1c-\\x1f', '');
const INT_WS_ENDS = new RegExp(`^[${INT_WS_BODY}]+|[${INT_WS_BODY}]+$`, 'gu');
/** int()'s own edge strip (Python maps only NON-ASCII whitespace to a space before parsing). */
export const pyIntStrip = (s: string): string => s.replace(INT_WS_ENDS, '');
/** Python `str.split()` with no argument: runs of `str.isspace()` characters separate words. */
export const pySplitWs = (s: string): string[] => s.split(new RegExp(`${PY_WS}+`, 'u')).filter((w) => w !== '');

const DECIMAL: [number, number][] = [
  [0x30, 0x39], [0x660, 0x669], [0x6f0, 0x6f9], [0x7c0, 0x7c9], [0x966, 0x96f], [0x9e6, 0x9ef],
  [0xa66, 0xa6f], [0xae6, 0xaef], [0xb66, 0xb6f], [0xbe6, 0xbef], [0xc66, 0xc6f], [0xce6, 0xcef],
  [0xd66, 0xd6f], [0xde6, 0xdef], [0xe50, 0xe59], [0xed0, 0xed9], [0xf20, 0xf29], [0x1040, 0x1049],
  [0x1090, 0x1099], [0x17e0, 0x17e9], [0x1810, 0x1819], [0x1946, 0x194f], [0x19d0, 0x19d9], [0x1a80, 0x1a89],
  [0x1a90, 0x1a99], [0x1b50, 0x1b59], [0x1bb0, 0x1bb9], [0x1c40, 0x1c49], [0x1c50, 0x1c59], [0xa620, 0xa629],
  [0xa8d0, 0xa8d9], [0xa900, 0xa909], [0xa9d0, 0xa9d9], [0xa9f0, 0xa9f9], [0xaa50, 0xaa59], [0xabf0, 0xabf9],
  [0xff10, 0xff19], [0x104a0, 0x104a9], [0x10d30, 0x10d39], [0x11066, 0x1106f], [0x110f0, 0x110f9], [0x11136, 0x1113f],
  [0x111d0, 0x111d9], [0x112f0, 0x112f9], [0x11450, 0x11459], [0x114d0, 0x114d9], [0x11650, 0x11659], [0x116c0, 0x116c9],
  [0x11730, 0x11739], [0x118e0, 0x118e9], [0x11950, 0x11959], [0x11c50, 0x11c59], [0x11d50, 0x11d59], [0x11da0, 0x11da9],
  [0x16a60, 0x16a69], [0x16ac0, 0x16ac9], [0x16b50, 0x16b59], [0x1d7ce, 0x1d7ff], [0x1e140, 0x1e149], [0x1e2f0, 0x1e2f9],
  [0x1e950, 0x1e959], [0x1fbf0, 0x1fbf9],
];
const DIGIT_ONLY: [number, number][] = [
  [0xb2, 0xb3], [0xb9, 0xb9], [0x1369, 0x1371], [0x19da, 0x19da], [0x2070, 0x2070], [0x2074, 0x2079],
  [0x2080, 0x2089], [0x2460, 0x2468], [0x2474, 0x247c], [0x2488, 0x2490], [0x24ea, 0x24ea], [0x24f5, 0x24fd],
  [0x24ff, 0x24ff], [0x2776, 0x277e], [0x2780, 0x2788], [0x278a, 0x2792], [0x10a40, 0x10a43], [0x10e60, 0x10e68],
  [0x11052, 0x1105a], [0x1f100, 0x1f10a],
];
const ZEROS: number[] = [0x30, 0x660, 0x6f0, 0x7c0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xde6, 0xe50, 0xed0, 0xf20, 0x1040, 0x1090, 0x17e0, 0x1810, 0x1946, 0x19d0, 0x1a80, 0x1a90, 0x1b50, 0x1bb0, 0x1c40, 0x1c50, 0xa620, 0xa8d0, 0xa900, 0xa9d0, 0xa9f0, 0xaa50, 0xabf0, 0xff10, 0x104a0, 0x10d30, 0x11066, 0x110f0, 0x11136, 0x111d0, 0x112f0, 0x11450, 0x114d0, 0x11650, 0x116c0, 0x11730, 0x118e0, 0x11950, 0x11c50, 0x11d50, 0x11da0, 0x16a60, 0x16ac0, 0x16b50, 0x1d7ce, 0x1d7d8, 0x1d7e2, 0x1d7ec, 0x1d7f6, 0x1e140, 0x1e2f0, 0x1e950, 0x1fbf0];

const inRanges = (rs: [number, number][], c: number): boolean => {
  let lo = 0;
  let hi = rs.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [a, b] = rs[mid] as [number, number];
    if (c < a) hi = mid - 1;
    else if (c > b) lo = mid + 1;
    else return true;
  }
  return false;
};
/** `str.isdigit()`: non-empty, every character a decimal digit or one of the other Digit-type characters. */
export function pyIsDigit(s: string): boolean {
  if (s === '') return false;
  for (const ch of s) {
    const c = ch.codePointAt(0) as number;
    if (!inRanges(DECIMAL, c) && !inRanges(DIGIT_ONLY, c)) return false;
  }
  return true;
}
/** `int(s)` for a string `isdigit()` accepted: its decimal digits as a number; a Digit-only character (a superscript) is a ValueError. */
export function pyIntOfDigits(s: string): number {
  let v = BigInt(0);
  for (const ch of s) {
    const c = ch.codePointAt(0) as number;
    if (!inRanges(DECIMAL, c)) return Number.NaN;
    let z = ZEROS[0] as number;
    for (const x of ZEROS) if (x <= c) z = x;
    v = v * BigInt(10) + BigInt(c - z);
  }
  return Number(v);
}

/** The ASCII text of a string whose decimal digits (any script) are mapped to 0-9, as Python's `float()` reads them. */
function decimalsToAscii(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0) as number;
    if (c > 0x7f && inRanges(DECIMAL, c)) {
      let z = ZEROS[0] as number;
      for (const x of ZEROS) if (x <= c) z = x;
      out += String(c - z);
    } else out += ch;
  }
  return out;
}
/**
 * Python 3.11 `float(text)` for a str: ASCII whitespace stripped and non-ASCII Python whitespace read as a space (a BOM is not whitespace), decimal digits of any script, underscores
 * between digits, "inf" / "infinity" / "nan" in any case with an optional sign. Anything else raises `ValueError`.
 */
export function pyFloatParse(text: string): number {
  // non-ASCII Unicode whitespace becomes a space first; the C strip after it trims ASCII whitespace only (\x1c-\x1f stay)
  const sp = [...text].map((ch) => (ch.charCodeAt(0) > 127 && pyStrip(ch) === '' ? ' ' : ch)).join('');
  const s = decimalsToAscii(sp.replace(/^[ \t\n\v\f\r]+|[ \t\n\v\f\r]+$/g, ''));
  if (/^[+-]?(inf|infinity)$/i.test(s)) return s.startsWith('-') ? -Infinity : Infinity;
  if (/^[+-]?nan$/i.test(s)) return Number.NaN;
  const d = '[0-9](?:_?[0-9])*';
  if (!new RegExp(`^[+-]?(?:${d}(?:\\.(?:${d})?)?|\\.${d})(?:[eE][+-]?${d})?$`).test(s)) throw new Error('ValueError');
  return Number(s.replaceAll('_', ''));
}

/**
 * Python 3.11 `int(s)` on text that is ALREADY stripped (callers strip with `pyIntStrip`): an optional sign, then decimal digits of any script
 * (Unicode 14 `Nd`, not this Node's newer table) with single underscores between digits. `null` is a ValueError. A value beyond a double is
 * +-Infinity (it equals no real id; Python's int() of more than 4300 digits is also a ValueError, `null` here).
 */
export function pyIntDecimal(s: string): number | null {
  let i = 0;
  let neg = false;
  if (s[0] === '+' || s[0] === '-') {
    neg = s[0] === '-';
    i = 1;
  }
  let v = BigInt(0);
  let digits = 0;
  let prevUnderscore = true; // an underscore may not lead
  for (const ch of s.slice(i)) {
    if (ch === '_') {
      if (prevUnderscore) return null;
      prevUnderscore = true;
      continue;
    }
    const c = ch.codePointAt(0) as number;
    if (!inRanges(DECIMAL, c)) return null;
    let z = ZEROS[0] as number;
    for (const x of ZEROS) if (x <= c) z = x;
    v = v * BigInt(10) + BigInt(c - z);
    digits += 1;
    prevUnderscore = false;
  }
  if (digits === 0 || prevUnderscore || digits > 4300) return null;
  const n = Number(v);
  return neg ? -n : n;
}
