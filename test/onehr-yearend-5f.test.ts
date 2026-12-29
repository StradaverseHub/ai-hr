import { describe, expect, it } from 'vitest';
import { talentReleaseUrl } from '../packs/performance/onehr/yearend-release-route';
import { loadCases, loadExpected, run } from './support/yearend-5f-world';

// Year-End slice 5f: the viewed cycle, the minimum rating count and the safe `next` path match OneHR at f17ddf0.
const CASES = loadCases();
const EXPECTED = loadExpected();

describe('Year-End slice 5f: viewed cycle and minimum match OneHR', () => {
  it('has every oracle case', () => {
    expect(CASES.length).toBe(40);
    expect(EXPECTED.size).toBe(40);
  });
  it.each(CASES.map((c) => [c.id, c] as const))('%s', (_id, c) => { expect(run(c)).toEqual(EXPECTED.get(c.id)); });
});

describe('Year-End slice 5f: the back URL is Werkzeug url_for', () => {
  // expected strings printed by Flask 3.1.3 / Werkzeug 3.1.9 (OneHR's pins)
  it('drops None, keeps the order and the empty string, and escapes as Werkzeug does', () => {
    expect(talentReleaseUrl({ period: 8, bg: "A & B=+ c%d#e?f/g:h@i!j$k'l(m)n*o,p;q~r.s-t_u", bu: '', dept: 'é"<>[]{}|\\^`', status: null }))
      .toBe("/admin/talent-release?period=8&bg=A+%26+B%3D%2B+c%25d%23e?f/g:h@i!j$k'l(m)n*o,p;q~r.s-t_u&bu=&dept=%C3%A9%22%3C%3E%5B%5D%7B%7D%7C%5C%5E%60");
  });
  it('has no query when everything is None', () => {
    expect(talentReleaseUrl({ period: null, bg: null, bu: null, dept: null, status: null })).toBe('/admin/talent-release');
  });
});
