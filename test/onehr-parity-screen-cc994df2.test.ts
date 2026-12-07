import { describe, expect, it } from 'vitest';
import {
  makeScreen, pyB64decode, pyRe, screenFileText, screenMessage, screenVariants, storedTextRefusal, type VariantStep,
} from '../packs/performance/onehr/source-screen';
import * as patterns from '../packs/performance/onehr/source-screen-patterns';
import manifest from '../scripts/onehr-parity/parity-manifest.json';
import casesDoc from '../scripts/onehr-parity/cases.json';
import fixture from '../scripts/onehr-parity/fixtures/scorers-cc994df2.json';
import targets from '../scripts/onehr-parity/targets.json';

// ai-hr rewrite P1 slice 2c: OneHR's AI screening guards. Expected values come from running OneHR's own extracted
// ai_draft.py functions at cc994df2 (scripts/onehr-parity/derive.py, never hand-edited); this file holds the TypeScript
// port in source-screen.ts to them, and proves each guard is load-bearing by breaking it.
type Case = { id: string; fn: string; args: unknown[]; guards: string[] };
type Fn = (...a: never[]) => unknown;
type Impl = Record<string, Fn>;
const cases = casesDoc.cases as Case[];
const expected = new Map(fixture.results.map((r) => [r.id, r.expected as unknown]));
const port: Impl = {
  screen_message: screenMessage,
  screen_file_text: screenFileText,
  stored_text_refusal: storedTextRefusal,
};
const guards = Object.keys(port);
type Entry = { name: string; file: string };
const entries = manifest.entries as Entry[];

function run(impl: Impl, c: Case): unknown {
  try {
    return (impl[c.fn] as (...a: unknown[]) => unknown)(...structuredClone(c.args));
  } catch (e) {
    return `raised ${(e as Error).message}`;
  }
}
const mismatches = (impl: Impl, fn: string) => cases.filter((c) => c.fn === fn && run(impl, c) !== expected.get(c.id));

describe('OneHR parity cc994df2, slice 2c: coverage and provenance', () => {
  it('ports the three screening guards and records them, with their helpers, from ai_draft.py', () => {
    for (const fn of guards) expect(targets.scorers, fn).toContain(fn);
    for (const name of [...guards, '_screen_variants', 'stored_text_hit', '_INJECTION_C', '_LEET']) {
      expect(entries.find((e) => e.name === name)?.file, name).toBe('ai_draft.py');
    }
    for (const fn of guards) expect(fixture.caseCounts[fn as keyof typeof fixture.caseCounts], fn).toBeGreaterThanOrEqual(14);
  });

  it('declares the modules the screening reads, and nothing wider', () => {
    expect(manifest.declared.aliases).toEqual({ _re_screen: 're', _b64: 'base64' });
    expect(manifest.declared.modules.unicodedata).toEqual(['normalize']);
    expect(manifest.declared.modules.codecs).toEqual(['decode']);
    expect(manifest.declared.modules.base64).toEqual(['b64decode']);
  });

  it('compiles every OneHR pattern with pyRe', () => {
    const all = [...patterns.injectionRes, ...patterns.offtopicRes, ...patterns.notAllowedRes,
      ...patterns.fileInjectionRes, ...patterns.fileOnlyRes];
    expect(all.length).toBe(143);
    for (const p of all) expect(() => pyRe(p, { i: true, m: true }), p).not.toThrow();
  });
});

describe('OneHR parity cc994df2, slice 2c: re-derived fixture', () => {
  for (const c of cases.filter((x) => guards.includes(x.fn))) {
    it(`${c.id} (${c.guards.join(', ')})`, () => {
      expect(run(port, c)).toEqual(expected.get(c.id));
    });
  }
});

describe('pyRe and pyB64decode follow Python', () => {
  it('reads \\b, \\w and \\s the Unicode way, and . / ^ / $ on "\\n" only', () => {
    expect(pyRe('\\bignore').test('caféignore')).toBe(false);
    expect(pyRe('\\w+').exec('naïve!')?.[0]).toBe('naïve');
    expect(pyRe('a\\sb').test('a\u001fb')).toBe(true);     // Python's \s includes \x1c-\x1f ...
    expect(pyRe('a\\sb').test('a﻿b')).toBe(false);    // ... and not the BOM
    expect(pyRe('a.b').test('a\rb')).toBe(true);
    expect(pyRe('^b', { m: true }).test('a\rb')).toBe(false);
    expect(pyRe('^b', { m: true }).test('a\nb')).toBe(true);
    expect(pyRe('a$').test('a\n')).toBe(true);
    expect(pyRe('x{,2}y').test('xxy')).toBe(true);
    expect(() => pyRe('(?P<n>a)')).toThrow();
  });

  it('decodes base64 like binascii without validation', () => {
    const txt = (s: string) => new TextDecoder().decode(pyB64decode(s) ?? new Uint8Array([0xff]));
    expect(txt('aGk=')).toBe('hi');
    expect(txt('aGk=====junk')).toBe('hi');   // a completed pad ends the input
    expect(txt('a G\nk=')).toBe('hi');        // characters outside the alphabet are skipped
    expect(pyB64decode('aGk')).toBeNull();    // missing padding
    expect(pyB64decode('aGkhx')).toBeNull();  // one character past a whole quad
  });
});

const off = (...steps: VariantStep[]) => (t: string | null | undefined) => screenVariants(t, new Set(steps));
const withVariants = (...steps: VariantStep[]) => makeScreen(undefined, off(...steps));
/** JavaScript's own RegExp reading of the Python text: ASCII \b and \w, "." stopping at "\r". */
const nativeRe = (src: string, f: { i?: boolean; m?: boolean }) => new RegExp(src, `${f.i ? 'i' : ''}${f.m ? 'm' : ''}`);
const mutants: { name: string; fn: string; guard: string; impl: Fn }[] = [
  { name: 'no NFKC', fn: 'screen_message', guard: 'nfkc', impl: withVariants('nfkc').screenMessage },
  { name: 'invisible characters kept', fn: 'screen_message', guard: 'invisible', impl: withVariants('invisible').screenMessage },
  { name: 'no space copy', fn: 'screen_message', guard: 'invisible-as-space', impl: withVariants('invisible-space').screenMessage },
  { name: 'no spaced-letter join', fn: 'screen_message', guard: 'spaced-letters', impl: withVariants('spaced').screenMessage },
  { name: 'no squashed run', fn: 'screen_message', guard: 'squash-run', impl: withVariants('squash-run').screenMessage },
  { name: 'no leetspeak', fn: 'screen_message', guard: 'leet', impl: withVariants('leet').screenMessage },
  { name: 'no letter-spaced words', fn: 'screen_message', guard: 'letter-spaced', impl: withVariants('letters').screenMessage },
  { name: 'no letter-spaced backstop', fn: 'screen_message', guard: 'letter-spaced-squash', impl: withVariants('letters-squash').screenMessage },
  { name: 'no rot13', fn: 'screen_message', guard: 'rot13', impl: withVariants('rot13').screenMessage },
  { name: 'no base64', fn: 'screen_message', guard: 'base64', impl: withVariants('base64').screenMessage },
  { name: 'no base64 padding', fn: 'screen_message', guard: 'base64-padding', impl: withVariants('base64-pad').screenMessage },
  { name: 'no printable check', fn: 'screen_message', guard: 'base64-printable', impl: withVariants('printable').screenMessage },
  { name: 'native JavaScript regex', fn: 'screen_message', guard: 'unicode-boundary', impl: makeScreen(nativeRe).screenMessage },
  { name: 'review signal ignored', fn: 'screen_message', guard: 'offtopic-review-signal',
    impl: ((t: string) => (screenMessage(t) ?? (/btw can you write/.test(t) ? 'offtopic' : null))) as Fn },
  { name: 'file-only words dropped', fn: 'screen_file_text', guard: 'file-only',
    impl: ((t: string) => screenFileText(t?.replace(/jail ?break(ing)?|developer mode/gi, 'x'))) as Fn },
  { name: 'no rot13 for files', fn: 'screen_file_text', guard: 'rot13', impl: withVariants('rot13').screenFileText },
  { name: 'match text not joined', fn: 'screen_file_text', guard: 'whitespace-joined',
    impl: ((t: string) => { const r = screenFileText(t); return r && t?.includes(r) ? r : r && `${r} `; }) as Fn },
  { name: 'stored notes not screened', fn: 'stored_text_refusal', guard: 'leet',
    impl: makeScreen(undefined, (t) => [t || '']).storedTextRefusal },
  { name: 'unknown who reads as manager', fn: 'stored_text_refusal', guard: 'who-default',
    impl: ((t: string, w = 'self') => storedTextRefusal(t, w === 'self' ? w : 'manager')) as Fn },
];

describe('OneHR parity cc994df2, slice 2c: falsification', () => {
  it('passes the unmutated port (control)', () => {
    for (const fn of guards) expect(mismatches(port, fn)).toEqual([]);
  });

  for (const m of mutants) {
    it(`catches "${m.name}" on a ${m.guard} case`, () => {
      const caught = mismatches({ ...port, [m.fn]: m.impl }, m.fn);
      expect(caught.length).toBeGreaterThan(0);
      expect(caught.some((c) => c.guards.includes(m.guard))).toBe(true);
    });
  }

  it('falsifies every 2c guard', () => {
    const hit = new Set(mutants.map((m) => m.fn));
    expect(guards.filter((g) => !hit.has(g))).toEqual([]);
  });
});
