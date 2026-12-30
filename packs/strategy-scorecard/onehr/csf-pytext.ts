/**
 * Python text semantics for the CSF port (slice C4a): str.split()/strip(), and `re` patterns with str (Unicode) semantics.
 *
 * The source's regexes run under Python's `re` on str: `\d` is any Unicode decimal digit, `\w`/`\b` count every letter and number,
 * `\s` is Python's whitespace set (which includes \x1c-\x1f and \x85, unlike JavaScript's), and `$` also matches before one final
 * newline. float()/int() of text accept any Unicode decimal digits. Each pattern ported from the source is written with the tokens
 * below so those rules hold. Pure; no I/O.
 */
import { PyError } from "./csf-py";

/** Python's whitespace (str.isspace / str.split() / str.strip() / re `\s` on str). */
export const WS = "\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
/** Python re `\s` on str. */
export const S = `[${WS}]`;
/** Python re `\w` on str (letters, every number category, underscore). */
export const W = "[\\p{L}\\p{N}_]";
/** Python re `\d` on str (Unicode decimal digits). */
export const D = "\\p{Nd}";
/** Python re `\b` on str. */
export const B = `(?:(?<=${W})(?!${W})|(?<!${W})(?=${W}))`;
/** Python re `$` without MULTILINE: the end, or just before a final newline. */
export const END = "(?=\\n?$)";

const WS_RUN = new RegExp(`${S}+`, "u");
const LEAD = new RegExp(`^${S}+`, "u");
const TRAIL = new RegExp(`${S}+$`, "u");

/** str.strip() */
export function pyStrip(s: string): string {
  return s.replace(LEAD, "").replace(TRAIL, "");
}

/** str.rstrip() */
export function pyRstrip(s: string): string {
  return s.replace(TRAIL, "");
}

/** str.split() with no separator. */
export function pySplit(s: string): string[] {
  return pyStrip(s).split(WS_RUN).filter((x) => x.length > 0);
}

/** len(s) in code points. */
export function pyLen(s: string): number {
  return [...s].length;
}

/** s[:n] in code points. */
export function pyHead(s: string, n: number): string {
  return [...s].slice(0, n).join("");
}

const ND = /\p{Nd}/u;

/** Unicode decimal digits as ASCII ("٣" -> "3"): every Nd block is a run of tens starting at its zero. */
export function asciiDigits(s: string): string {
  let out = "";
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp > 0x7f && ND.test(ch)) {
      let start = cp;
      while (start > 0 && ND.test(String.fromCodePoint(start - 1))) start -= 1;
      out += String((cp - start) % 10);
    } else out += ch;
  }
  return out;
}

/** int(text) of a digit string (Unicode digits allowed), as Python; ValueError otherwise. */
export function pyIntOfText(s: string): number {
  const t = asciiDigits(pyStrip(s));
  if (!/^[+-]?\d+(_\d+)*$/.test(t)) throw new PyError("ValueError", `invalid literal for int() with base 10: ${JSON.stringify(s)}`);
  return Number(t.replace(/_/g, ""));
}

/** "{:,}".format(n) for a whole number. */
export function commaInt(n: number): string {
  const neg = n < 0;
  const body = BigInt(Math.abs(Math.trunc(n))).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (neg ? "-" : "") + body;
}
