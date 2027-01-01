/**
 * OneHR KPI scoring and scale check: ai-hr's answers, in TypeScript and in the database, against what OneHR's own
 * Python answered on invented numbers (scripts/onehr-parity/kpi_scoring.py).
 */
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { scaleError } from '../packs/performance/onehr/kpi-scale';
import { bandFor, overallScore, scoreKPI, type Scoring } from '../packs/performance/onehr/model';
import { ratingMechanismA } from '../packs/performance/onehr/source-scorers';
import fixture from './fixtures/onehr/kpi-scoring.json';

type Case = { actual: number | null; scoring: Scoring; expected: number | null };
const cases = fixture.scoring as unknown as Case[];
const scored = cases.filter((c): c is Case & { actual: number; expected: number } => c.actual != null);
type Overall = { value: number; band: string | null } | null;
type Card = { case: string; minima: number[] | null; official: Overall; provisional: Overall; lines: { scoring: Scoring; weightBp: number; actual: number | null }[] };
const cards = fixture.overall as unknown as Card[];
/** A score on, just under or just over a band's start, with the band OneHR gives it. */
type Edge = { minima: number[]; start: number; value: number; band: string | null };
const edges = fixture.bands as unknown as Edge[];
const names = ['UA', 'BE', 'ME', 'AE', 'OU'];
const owner = postgres(process.env.TEST_MIGRATION_DATABASE_URL!, { max: 1 });
afterAll(async () => { await owner.end(); });

describe('OneHR KPI scoring parity', () => {
  it('has a missing result for every missing value, and no score in the database either', async () => {
    const missing = cases.filter((c) => c.actual == null);
    expect(missing.length).toBeGreaterThan(0);
    expect(missing.every((c) => c.expected == null)).toBe(true);
    const [row] = await owner`SELECT app.assessment_kpi_score(NULL, ${owner.json(missing[0]!.scoring as never)}) AS score`;
    expect(row!.score).toBeNull();
  });

  it('scores every recorded line as OneHR does', () => {
    for (const c of scored) {
      // Two equal or wrong-way ratings still score in OneHR; ai-hr's schema refuses only the wrong way.
      const s = c.scoring;
      const got = s.mechanism === 'A' ? ratingMechanismA(c.actual, s.method, ...(s.rates as [number, number, number, number, number])) : scoreKPI(c.actual, s);
      expect(got, JSON.stringify(c)).toBe(c.expected);
    }
  });

  it('scores every recorded line the same in the database', async () => {
    const rows = await owner`
      SELECT (app.assessment_kpi_score((c->>'actual')::numeric, c->'scoring'))::float8 AS score
      FROM jsonb_array_elements(${owner.json(scored as never)}) WITH ORDINALITY q(c, i) ORDER BY i`;
    expect(rows).toHaveLength(scored.length);
    scored.forEach((c, i) => expect(rows[i]!.score as number, JSON.stringify(c)).toBe(c.expected));
  });

  it('refuses a scale in the words OneHR uses', () => {
    for (const c of fixture.scales as unknown as { scoring: Scoring; error: string | null }[]) {
      expect(scaleError(c.scoring, 'Line one'), JSON.stringify(c)).toBe(c.error);
    }
  });

  it('records every kind of card, and a missing total only where one is due', () => {
    expect(cards.length).toBeGreaterThan(50);
    expect(new Set(cards.filter((c) => c.provisional).map((c) => c.provisional!.band))).toEqual(new Set(['UA', 'BE', 'ME', 'AE', 'OU', null]));
    for (const c of cards) {
      if (c.lines.some((l) => l.actual == null)) expect(c.official, c.case).toBeNull();
      else expect(c.official, c.case).toEqual(c.provisional);
    }
  });

  it('totals and bands every recorded card as OneHR does, to the last digit', () => {
    for (const c of cards) {
      const value = overallScore(c.lines.map((l) => ({ mechanism: l.scoring.mechanism, weightBp: l.weightBp, score: l.actual == null ? null : scoreKPI(l.actual, l.scoring) })));
      const band = value == null || !c.minima ? null : bandFor(value, c.minima as [number, number, number, number, number]);
      expect(value == null ? null : { value, band }, c.case).toEqual(c.provisional);
    }
  });

  it('totals and bands every recorded card the same in the database', async () => {
    const rows = await owner`
      SELECT s.value, app.assessment_band_for(s.value, nullif(c->'minima', 'null'::jsonb)) AS band
      FROM jsonb_array_elements(${owner.json(cards as never)}) WITH ORDINALITY q(c, i),
        LATERAL (SELECT app.assessment_kpi_overall(c->'lines') AS value) s ORDER BY i`;
    expect(rows).toHaveLength(cards.length);
    cards.forEach((c, i) => {
      const { value, band } = rows[i]!;
      expect(value == null ? null : { value, band }, c.case).toEqual(c.provisional);
    });
  });

  it('was recorded from the OneHR commit that compares bands at 9 decimals', () => {
    expect(fixture.commit).toBe('e5074ef7');
  });

  it('records scores on, just under and just over every band start, and a truly lower one below it', () => {
    for (const minima of [...new Set(edges.map((e) => JSON.stringify(e.minima)))].map((m) => JSON.parse(m) as number[])) {
      minima.forEach((start, i) => {
        const at = edges.filter((e) => e.start === start && JSON.stringify(e.minima) === JSON.stringify(minima));
        const lower = names[i - 1] ?? null;
        expect(at.filter((e) => e.value === start).map((e) => e.band), `${start}`).toEqual([names[i]]);
        const tail = at.filter((e) => e.value !== start && Math.abs(e.value - start) < 1.5e-10);
        expect(tail.some((e) => e.value < start) && tail.some((e) => e.value > start), `${start}`).toBe(true);
        for (const e of tail) expect(e.band, JSON.stringify(e)).toBe(names[i]);
        const below = at.filter((e) => start - e.value > 9e-10);
        expect(below.length, `${start}`).toBeGreaterThan(3);
        for (const e of below) expect(e.band, JSON.stringify(e)).toBe(lower);
      });
    }
  });

  it('bands every score beside a band start as OneHR does', () => {
    for (const e of edges) expect(bandFor(e.value, e.minima), JSON.stringify(e)).toBe(e.band);
  });

  it('bands every score beside a band start the same in the database', async () => {
    const rows = await owner`
      SELECT app.assessment_band_for((c->>'value')::float8, c->'minima') AS band
      FROM jsonb_array_elements(${owner.json(edges as never)}) WITH ORDINALITY q(c, i) ORDER BY i`;
    expect(rows).toHaveLength(edges.length);
    edges.forEach((e, i) => expect(rows[i]!.band, JSON.stringify(e)).toBe(e.band));
  });

  it('gives no score in the database for a scale with a figure missing, or a target of 0', async () => {
    const s = { mechanism: 'B', method: 'more', variant: 'base', threshold: 0, target: 100, multiple: 100, excellence: null };
    const ladder = { mechanism: 'A', method: 'more', rates: [10, 20, null, 40, 50] };
    for (const wrong of [ladder, { ...ladder, rates: null }, { ...s, target: null }, { ...s, threshold: null }, { ...s, target: 0, threshold: -1 }, { ...s, variant: 'excellence' }]) {
      const [row] = await owner`SELECT app.assessment_kpi_score(50, ${owner.json(wrong as never)}) AS score`;
      expect(row!.score, JSON.stringify(wrong)).toBeNull();
    }
  });
});
