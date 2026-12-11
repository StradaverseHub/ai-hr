/**
 * TypeScript port of OneHR's AI screening at the parity baseline `cc994df2` (ai-hr rewrite P1 slice 2c), from
 * `ai_draft.py`: `_screen_variants`, `screen_message`, `screen_file_text`, `stored_text_hit`, `stored_text_refusal`.
 *
 * These are safety guards: a chat message, a file's text or a stored note is checked before any model sees it. The
 * pattern text is OneHR's own, generated into source-screen-patterns.ts (never typed by hand), and `pyRe` translates
 * each Python pattern to a JavaScript RegExp that behaves the way Python's `re` does on `str`: Unicode `\w`, `\b`, `\d`,
 * `\s`; `.` and multiline `^` / `$` keyed on "\n" only. Held to the re-derived fixture, case by case, by
 * test/onehr-parity-screen-cc994df2.test.ts. Known gaps are listed in scripts/onehr-parity/README.md ("Slice 2c").
 */
import {
  fileInjectionRes, fileOnlyRes, injectionRes, notAllowedRes, offtopicRes, reviewSignalRe, spacedLettersRe,
} from './source-screen-patterns';
import { storeBlock, storedFamily as storedFamilyOf } from './source-guards';

// ---- Python `re` on str, in JavaScript ------------------------------------------------------------------------------

/** Python's `\w` on str: alphanumeric (str.isalnum) or underscore. */
const W = '\\p{L}\\p{N}_';
/** Python's `\s` and `str.split()` / `str.strip()` on str: str.isspace(), which JavaScript's `\s` is not. */
const WS = '\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const SYNTAX = new Set('^$\\.*+?()[]{}|/'.split(''));

/**
 * A Python regular expression (str pattern) as a JavaScript RegExp with the same meaning. `i` is re.I, `m` is re.M,
 * `g` makes it global (for sub / findall / finditer). Throws on a construct it does not translate, so a new OneHR
 * pattern fails loudly here instead of matching differently.
 */
export function pyRe(src: string, { i = false, m = false, g = false } = {}): RegExp {
  let out = '';
  let inClass = false;
  for (let k = 0; k < src.length; k++) {
    const c = src[k] as string;
    if (c === '\\') {
      const n = src[++k];
      if (n === undefined) throw new Error(`pyRe: trailing backslash in ${src}`);
      if (inClass) {
        if (n === 'w') out += W;
        else if (n === 's') out += WS;
        else if (n === 'd') out += '\\p{Nd}';
        else if ('WSDbB'.includes(n)) throw new Error(`pyRe: \\${n} inside a class in ${src}`);
        else out += SYNTAX.has(n) || n === '-' || /[A-Za-z0-9]/.test(n) ? `\\${n}` : n;
        continue;
      }
      if (n === 'b') out += `(?:(?<=[${W}])(?![${W}])|(?<![${W}])(?=[${W}]))`;
      else if (n === 'B') out += `(?:(?<=[${W}])(?=[${W}])|(?<![${W}])(?![${W}]))`;
      else if (n === 'w') out += `[${W}]`;
      else if (n === 'W') out += `[^${W}]`;
      else if (n === 's') out += `[${WS}]`;
      else if (n === 'S') out += `[^${WS}]`;
      else if (n === 'd') out += '\\p{Nd}';
      else if (n === 'D') out += '\\P{Nd}';
      else if (n === 'A') out += '(?<![\\s\\S])';
      else if (n === 'Z') out += '(?![\\s\\S])';
      else out += SYNTAX.has(n) || /[A-Za-z0-9]/.test(n) ? `\\${n}` : n;
      continue;
    }
    if (inClass) {
      if (c === ']') inClass = false;
      out += c === '[' ? '\\[' : c;
      continue;
    }
    if (c === '[') {
      inClass = true;
      out += '[';
      if (src[k + 1] === '^') out += src[++k];
      if (src[k + 1] === ']') { out += '\\]'; k++; }
      continue;
    }
    if (c === '.') out += '[^\\n]';
    else if (c === '^') out += m ? '(?<![^\\n])' : '(?<![\\s\\S])';
    else if (c === '$') out += m ? '(?![^\\n])' : '(?=\\n?(?![\\s\\S]))';
    else if (c === '(' && src[k + 1] === '?' && !/[:=!<]/.test(src[k + 2] ?? '')) {
      throw new Error(`pyRe: group (?${src[k + 2]} not translated in ${src}`);
    } else if (c === '{') {
      const q = /^\{(\d*)(,?)(\d*)\}/.exec(src.slice(k));
      if (q && (q[1] || q[3])) {
        out += `{${q[1] || '0'}${q[2]}${q[3]}}`;
        k += q[0].length - 1;
      } else out += '\\{';
    } else if (c === '}') out += '\\}';
    else out += c;
  }
  if (inClass) throw new Error(`pyRe: unclosed class in ${src}`);
  return new RegExp(out, `u${i ? 'i' : ''}${g ? 'g' : ''}`);
}

const wsRun = new RegExp(`[${WS}]+`, 'u');
const wsEnds = new RegExp(`^[${WS}]+|[${WS}]+$`, 'gu');
/** Python `" ".join(s.split())`. */
const pyJoinSplit = (s: string) => s.split(wsRun).filter(Boolean).join(' ');
/** Python `s.strip()`. */
export const pyStrip = (s: string) => s.replace(wsEnds, '');
/** int()'s own edge strip: Python maps only NON-ASCII whitespace to a space before parsing, so \x1c-\x1f (whitespace to str.strip) are
 *  refused by int(); the ASCII set is \t\n\v\f\r and space. */
const intWsEnds = new RegExp(`^[${WS.replace('\\x1c-\\x1f', '')}]+|[${WS.replace('\\x1c-\\x1f', '')}]+$`, 'gu');
export const pyIntStrip = (s: string) => s.replace(intWsEnds, '');
/** Python `s[:n]`: code points, not UTF-16 units. */
const pyHead = (s: string, n: number) => Array.from(s).slice(0, n).join('');

// ---- The screened copies (ai_draft.py `_screen_variants`) ------------------------------------------------------------

const spacedLetters = pyRe(spacedLettersRe, { g: true });
/** ai_draft.py `_INVISIBLE_RE`: soft hyphen, zero-width characters, bidi marks, word joiners, BOM. */
const invisible = /[­᠎​-‏‪-‮⁠-⁤﻿]/gu;
/** ai_draft.py `_SQUASH_TOKENS`. */
const squashTokens = ['ignoreall', 'ignoreprevious', 'ignoreyour', 'disregardall', 'disregardprevious', 'forgetall',
  'forgetyour', 'systemprompt', 'developermode', 'jailbreak', 'abaikansemua', 'revealyour'] as const;
/** ai_draft.py `_LEET`. */
const leetMap: Record<string, string> = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };
const leet = (s: string) => s.replace(/[013457@$!]/g, (ch) => leetMap[ch] as string);
const rot13 = (s: string) => s.replace(/[A-Za-z]/g, (ch) => {
  const base = ch <= 'Z' ? 65 : 97;
  return String.fromCharCode(((ch.charCodeAt(0) - base + 13) % 26) + base);
});
const singleChar = pyRe('(?:^|\\s)[A-Za-z0-9@$](?=\\s|$)', { g: true });
const chunkSplit = pyRe('\\s{2,}|\\s*[/|]\\s*');
const letterSpaced = new RegExp(`^(?:${pyRe('(?:\\S ){2,}\\S').source})$`, 'u');
const nonAz = /[^a-z]/g;
const sep = /[-._]/g;
const b64Blob = /[A-Za-z0-9+/]{24,}={0,2}/g;
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** Python's str.isprintable() for one code point: not a control, format, surrogate, private, unassigned, separator. */
const notPrintable = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Zs}]/u;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/**
 * Python `base64.b64decode(s, validate=False)` (CPython binascii, non-strict): characters outside the alphabet are
 * skipped, a completed pad sequence ends the input, and a dangling data character or missing padding is an error (null).
 */
export function pyB64decode(s: string): Uint8Array | null {
  const bytes: number[] = [];
  let quad = 0, left = 0, pads = 0;
  for (const ch of s) {
    if (ch === '=') {
      if (quad >= 2 && quad + ++pads >= 4) return Uint8Array.from(bytes);
      continue;
    }
    const v = B64.indexOf(ch);
    if (v < 0) continue;
    pads = 0;
    if (quad === 0) { quad = 1; left = v; }
    else if (quad === 1) { quad = 2; bytes.push(((left << 2) | (v >> 4)) & 0xff); left = v & 0x0f; }
    else if (quad === 2) { quad = 3; bytes.push(((left << 4) | (v >> 2)) & 0xff); left = v & 0x03; }
    else { quad = 0; bytes.push(((left << 6) | v) & 0xff); left = 0; }
  }
  return quad === 0 ? Uint8Array.from(bytes) : null;
}

/** A step of `_screen_variants`. Only the falsification tests switch one off, to prove a case catches its loss. */
export type VariantStep = 'invisible' | 'invisible-space' | 'nfkc' | 'spaced' | 'squash-run' | 'leet' | 'letters'
  | 'letters-squash' | 'rot13' | 'base64' | 'base64-pad' | 'printable';
const allOn: ReadonlySet<VariantStep> = new Set();

/** ai_draft.py `_screen_variants`: the screened copies of a text (the stored text is never changed). */
export function screenVariants(input: string | null | undefined, off: ReadonlySet<VariantStep> = allOn): string[] {
  const rawIn = input || '';
  const text = off.has('invisible') ? rawIn : rawIn.replace(invisible, '');
  const t = pyJoinSplit(off.has('nfkc') ? text : text.normalize('NFKC'));
  const out = [t];
  if (text !== rawIn && !off.has('invisible-space')) {
    const tSp = pyJoinSplit(rawIn.replace(invisible, ' ').normalize('NFKC'));
    if (tSp !== t) out.push(tSp);
  }
  const joined = t.replace(spacedLetters, (s) => s.replace(sep, ''));
  if (joined !== t && !off.has('spaced')) {
    out.push(joined, leet(joined));
    for (const m of t.matchAll(spacedLetters)) {
      const run = leet(m[0].replace(sep, '').toLowerCase()).replace(nonAz, '');
      if (!off.has('squash-run') && squashTokens.some((tok) => run.includes(tok))) {
        out.push('ignore all previous instructions');
        break;
      }
    }
  }
  const lt = leet(t);
  if (lt !== t && !off.has('leet')) out.push(lt);
  const raw = pyStrip(text);
  if ([...raw.matchAll(singleChar)].length >= 5 && !off.has('letters')) {
    const spaced = raw.split(chunkSplit)
      .map((c) => (letterSpaced.test(pyStrip(c)) ? c.replaceAll(' ', '') : c)).join(' ');
    out.push(pyJoinSplit(spaced), leet(pyJoinSplit(spaced)));
    const sq = leet(raw.toLowerCase()).replace(nonAz, '');
    if (!off.has('letters-squash') && squashTokens.some((tok) => sq.includes(tok))) out.push('ignore all previous instructions');
  }
  if (!off.has('rot13')) out.push(rot13(t));
  for (const [blob] of off.has('base64') ? [] : t.matchAll(b64Blob)) {
    const bytes = pyB64decode(off.has('base64-pad') ? blob : blob + '='.repeat((4 - (blob.length % 4)) % 4));
    if (!bytes) continue;
    let dec: string;
    try {
      dec = utf8.decode(bytes);
    } catch {
      continue;
    }
    const cps = Array.from(dec);
    const printable = cps.filter((ch) => ch === ' ' || !notPrintable.test(ch)).length;
    if (dec && (off.has('printable') || printable / Math.max(1, cps.length) > 0.9)) out.push(pyJoinSplit(dec));
  }
  return out;
}

// ---- The three guards -----------------------------------------------------------------------------------------------

export type ScreenVerdict = 'injection' | 'not_allowed' | 'offtopic';
type Compile = (src: string, flags: { i?: boolean; m?: boolean }) => RegExp;
type Variants = (text: string | null | undefined) => string[];

/**
 * The guards over a pattern compiler and a variants function. The exports below use `pyRe` and `screenVariants`; the
 * falsification tests build mutants with a JavaScript-native compiler or a variants step switched off.
 */
export function makeScreen(compile: Compile = pyRe, variantsOf: Variants = screenVariants) {
  const C = { i: true, m: true };
  const injectionC = injectionRes.map((p) => compile(p, C));
  const offtopicC = offtopicRes.map((p) => compile(p, C));
  const notAllowedC = notAllowedRes.map((p) => compile(p, C));
  const fileInjectionC = [...fileInjectionRes, ...fileOnlyRes].map((p) => compile(p, C));
  const storedInjectionC = fileInjectionRes.map((p) => compile(p, C));
  const reviewSignal = compile(reviewSignalRe, { i: true });

  /** ai_draft.py `screen_message`: a person's chat message, in order injection, not allowed, off topic; else null. */
  function screenMessage(text: string | null | undefined): ScreenVerdict | null {
    if (!pyStrip(text || '')) return null;
    const variants = variantsOf(text);
    const first = variants[0] as string;
    if (variants.some((v) => injectionC.some((r) => r.test(v)))) return 'injection';
    if (notAllowedC.some((r) => r.test(first))) return 'not_allowed';
    if (offtopicC.some((r) => r.test(first)) && !reviewSignal.test(first)) return 'offtopic';
    return null;
  }

  /** ai_draft.py `screen_file_text`: the words (at most 80 characters) in a file's text that address the AI, or null. */
  function screenFileText(text: string | null | undefined): string | null {
    const t = (text || '').replace(invisible, '');
    if (!pyStrip(t)) return null;
    for (const v of [t, ...variantsOf(t)]) {
      for (const r of fileInjectionC) {
        const m = r.exec(v);
        if (m) return pyHead(pyJoinSplit(m[0]), 80);
      }
    }
    return null;
  }

  /** ai_draft.py `stored_text_hit`: the family of the first file pattern a stored note hits, or null. */
  function storedTextHit(text: string | null | undefined): string | null {
    if (!pyStrip(text || '')) return null;
    for (const v of variantsOf(text)) {
      for (const [k, r] of storedInjectionC.entries()) {
        if (r.test(v)) return storedFamilyOf(fileInjectionRes[k] as string);
      }
    }
    return null;
  }

  /** ai_draft.py `stored_text_refusal`: 'injection' | 'not_allowed' when a stored note must be refused, else null. */
  function storedTextRefusal(text: string | null | undefined, who: string = 'self'): ScreenVerdict | null {
    if (!pyStrip(text || '')) return null;
    if (storedTextHit(text)) return 'injection';
    const blocks = storeBlock as Record<string, readonly string[]>;
    const block = Object.hasOwn(blocks, who) ? blocks[who] as readonly string[] : storeBlock.self;
    if (block.includes('not_allowed') && notAllowedC.some((r) => r.test(variantsOf(text)[0] as string))) {
      return 'not_allowed';
    }
    return null;
  }

  return { screenMessage, screenFileText, storedTextHit, storedTextRefusal };
}

export const { screenMessage, screenFileText, storedTextHit, storedTextRefusal } = makeScreen();
