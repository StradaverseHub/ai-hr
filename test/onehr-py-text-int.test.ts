// Python 3.11 int(str) / json.loads rules shared by Mid-Year and Year-End ports (midyear-py-text.ts, midyear-py-json.ts).
import { describe, expect, it } from 'vitest';
import { PyBigInt, PyError, pyJsonDumps, pyJsonLoads } from '../packs/performance/onehr/midyear-py-json';
import { pyIntDecimal, pyIntStrip, pySplitWs, pyStrip } from '../packs/performance/onehr/midyear-py-text';
import { PyFloat } from '../packs/performance/onehr/midyear-kpi-import-model';
import { OverflowError, pyIntLoose } from '../packs/performance/onehr/yearend-tbox-round2-fit-service';

const int = (s: string): number | null => pyIntDecimal(pyIntStrip(s));

describe('int(str) as Python 3.11 reads it', () => {
  it('reads ASCII, signs, underscores and Unicode decimal digits', () => {
    expect(int('12')).toBe(12);
    expect(int(' -7 ')).toBe(-7);
    expect(int('+1_000')).toBe(1000);
    expect(int('\u0661\u0662')).toBe(12); // Arabic-Indic "١٢"
    expect(int('\uff11\uff12')).toBe(12); // fullwidth
  });
  it('refuses what int() refuses', () => {
    for (const bad of ['', '+', '1__0', '_1', '1_', '1.0', '1e3', '\u00b2', '\u2460', '1 2', '\x1c12']) expect(int(bad), JSON.stringify(bad)).toBeNull();
  });
  it('uses the Unicode 14 digit table of 3.11, not this Node\'s', () => {
    // U+1E4F0 NAG MUNDARI DIGIT ZERO is Nd from Unicode 15; Python 3.11 (Unicode 14) refuses it.
    expect(/^\p{Nd}$/u.test('\u{1e4f0}')).toBe(true); // Node knows it
    expect(int('\u{1e4f0}')).toBeNull();
    expect(int('\u{16ac0}')).toBe(0); // TANGSA digit zero is Unicode 14
  });
  it('a huge int is not a double and more than 4300 digits is a ValueError', () => {
    expect(int('9'.repeat(400))).toBe(Infinity);
    expect(int('9'.repeat(4301))).toBeNull();
    expect(int('9'.repeat(4300))).toBe(Infinity);
  });
  it('int()\'s edge strip keeps \\x1c-\\x1f and strips the rest; str.strip strips all', () => {
    expect(pyIntStrip('\x1c1\x1c')).toBe('\x1c1\x1c');
    expect(pyStrip('\x1c1\x1c')).toBe('1');
    expect(pyIntStrip('\u00a01\u3000')).toBe('1');
    expect(pySplitWs('a\x1cb\u00a0c\ufeffd')).toEqual(['a', 'b', 'c\ufeffd']);
  });
});

describe('pyIntLoose over parsed JSON', () => {
  const j = (t: string): unknown => pyJsonLoads(t);
  it('follows int() on each JSON type', () => {
    expect(pyIntLoose(j('7'))).toBe(7);
    expect(pyIntLoose(j('7.9'))).toBe(7);
    expect(pyIntLoose(j('true'))).toBe(1);
    expect(pyIntLoose(j('"\u0661\u0662"'))).toBe(12);
    expect(() => pyIntLoose(j('NaN'))).toThrow(TypeError);
    expect(() => pyIntLoose(j('Infinity'))).toThrow(OverflowError);
    expect(() => pyIntLoose(j('1e400'))).toThrow(OverflowError);
    expect(() => pyIntLoose(j('null'))).toThrow(TypeError);
    expect(() => pyIntLoose(j('[1]'))).toThrow(TypeError);
  });
  it('a 400-digit JSON int is exact, never Infinity, and is no id', () => {
    const v = j('1' + '0'.repeat(400));
    expect(v).toBeInstanceOf(PyBigInt);
    expect(pyIntLoose(v)).toBe(Infinity);
  });
});

describe('json.loads edge cases of the port', () => {
  it('a NaN inside a string is text, never the constant', () => {
    expect(pyJsonLoads('"a\\"NaN"')).toBe('a"NaN');
    expect(pyJsonLoads('["NaN", NaN]')).toEqual(['NaN', new PyFloat(NaN)]);
    expect(pyJsonLoads('"\\u0000py:NaN"')).toBe('\u0000py:NaN');
  });
  it('a NaN key is refused', () => {
    expect(() => pyJsonLoads('{NaN: 1}')).toThrow(PyError);
  });
  it('depth: 100 deep reads, 5000 deep is a RecursionError, an int over 4300 digits a ValueError', () => {
    expect(() => pyJsonLoads('['.repeat(100) + ']'.repeat(100))).not.toThrow();
    expect(() => pyJsonLoads('['.repeat(5000) + ']'.repeat(5000))).toThrow(/recursion/);
    try { pyJsonLoads('1'.repeat(4301)); expect.unreachable(); } catch (e) { expect((e as PyError).name).toBe('ValueError'); }
  });
});

describe('json.dumps of a parsed big int', () => {
  it('writes a 309+-digit int back as its digits, not as an object', () => {
    const digits = '1' + '0'.repeat(399);
    expect(pyJsonLoads('{"v": ' + digits + '}')).toEqual(new Map([['v', new PyBigInt(BigInt(digits))]]));
    expect(pyJsonDumps(pyJsonLoads('{"v": ' + digits + '}'))).toBe('{"v": ' + digits + '}');
    expect(pyJsonDumps(pyJsonLoads('[-' + digits + ']'))).toBe('[-' + digits + ']');
  });
});
