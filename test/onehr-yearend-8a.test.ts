// Step 8a: the 360 potential score against OneHR's own subject_band (scripts/onehr-parity/yearend_8a.py, invented people).
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import { pot360, type Pot360Rules, type Pot360Row, type Pot360Subject } from '@/packs/performance/onehr/yearend-pot360-model';

interface Case { id: number; rules: Pot360Rules; subjects: Pot360Subject[]; expected: Pot360Row[] }
const { cases } = JSON.parse(readFileSync('scripts/onehr-parity/fixtures/yearend-8a-1b5dee4a.json', 'utf8')) as { cases: Case[] };

describe('pot360', () => {
  it('matches OneHR on every case', () => {
    const wrong = cases.filter((c) => !isDeepStrictEqual(pot360(c.rules, c.subjects), c.expected)).map((c) => c.id);
    expect(wrong).toEqual([]);
  });

  it('the cases reach every band and both validity answers', () => {
    const rows = cases.flatMap((c) => c.expected);
    expect(new Set(rows.map((r) => r.band))).toEqual(new Set(['Low', 'Mid', 'High', null]));
    expect(new Set(rows.map((r) => r.scoreValid))).toEqual(new Set([true, false]));
  });

  it('returns no rater, answer or score', () => {
    const c = cases.find((x) => x.subjects.some((s) => s.ratings.length))!;
    for (const row of pot360(c.rules, c.subjects)) expect(Object.keys(row).sort()).toEqual(['band', 'scoreValid', 'subjectId']);
  });

  it('refuses a threshold setting that is not a number, as OneHR does', () => {
    const c = cases[0]!;
    expect(() => pot360({ ...c.rules, settings: { low_max: 'low' } }, c.subjects)).toThrow('ValueError');
  });
});
