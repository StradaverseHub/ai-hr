/**
 * Android's touch-target minimum is 48 dp (Play's pre-launch accessibility report measures the drawn control, so
 * hitSlop does not count). Every tappable element in the mobile app sizes itself to at least 48; 48 also meets
 * Apple's 44 pt.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const MIN = 48;
const TAPPABLE = /<(Pressable|Tactile|TextInput|Switch)\b/g;
const SIZE = /\b(minHeight|minWidth|height|width)\s*:\s*(\d+(?:\.\d+)?)\b/g;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [path] : [];
  });
}

/** The opening tag only (attributes, not children): up to the first `>` outside braces and quotes. */
function openingTag(source: string, start: number): string {
  let depth = 0; let quote = '';
  for (let i = start + 1; i < source.length; i++) {
    const c = source[i];
    if (quote) { if (c === quote && source[i - 1] !== '\\') quote = ''; continue; }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0) return source.slice(start, i + 1);
  }
  throw new Error(`unterminated tag at ${start}`);
}

function tappables() {
  const found: { where: string; kind: string; tag: string }[] = [];
  for (const file of [...sources('mobile/app'), ...sources('mobile/lib')]) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(TAPPABLE)) {
      const line = source.slice(0, match.index).split('\n').length;
      found.push({ where: `${file}:${line}`, kind: match[1], tag: openingTag(source, match.index!) });
    }
  }
  return found;
}

describe('mobile touch targets', () => {
  it('sizes every Pressable, Tactile and TextInput to at least 48', () => {
    const all = tappables();
    expect(all.length).toBeGreaterThan(40);
    const small = all.flatMap(({ where, tag }) => [...tag.matchAll(SIZE)]
      .filter(([, property, value]) => Number(value) < MIN && !(property === 'minWidth' && Number(value) === 0))
      .map(([text]) => `${where} ${text}`));
    expect(small).toEqual([]);
  });

  it('gives every native Switch a 48 touch area (Android draws it about 46×27 dp)', () => {
    const switches = tappables().filter(({ kind }) => kind === 'Switch');
    expect(switches.length).toBeGreaterThan(0);
    expect(switches.filter(({ tag }) => !/minWidth: MIN_TOUCH, minHeight: MIN_TOUCH/.test(tag)).map(({ where }) => where)).toEqual([]);
  });

  it('keeps the shared minimum at 48 and uses it for buttons, chips and the back control', () => {
    const ui = readFileSync('mobile/lib/ui.tsx', 'utf8');
    expect(ui).toMatch(/export const MIN_TOUCH = 48;/);
    for (const style of ['button', 'chip', 'back']) {
      expect(ui).toMatch(new RegExp(`\\b${style}: \\{[^}]*minHeight: MIN_TOUCH, [^}]*\\}`));
    }
    // A negative margin let a list header clip the back control to 42 dp.
    expect(ui).not.toMatch(/\bback: \{[^}]*marginLeft: -/);
  });

  it('reads a size it should reject', () => {
    const tag = openingTag('<Pressable style={{ minHeight: 44 }} onPress={() => go()}><Text>x</Text></Pressable>', 0);
    expect([...tag.matchAll(SIZE)].map(m => Number(m[2]))).toEqual([44]);
  });
});
