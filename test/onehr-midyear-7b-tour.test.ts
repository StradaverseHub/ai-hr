// Mid-Year slice 7b: the tour's stops. The fixture is OneHR's own onboarding.js run in node (slice_midyear_tour.py).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import source from '../packs/performance/onehr/midyear-tour-source.json';
import { tourKey, tourStops, type TourPage, type TourParams } from '../packs/performance/onehr/midyear-tour-model';

const dir = join(__dirname, '..', 'scripts', 'onehr-parity');
const cases = JSON.parse(readFileSync(join(dir, 'cases-midyear-tour.json'), 'utf8')) as {
  cases: { id: string; world: { running?: boolean; csf?: boolean; f27?: string; chat?: boolean; mail?: boolean; tight?: boolean; phone?: boolean; present: Record<string, number>; hidden?: Record<string, boolean> } }[];
};
const fixture = JSON.parse(readFileSync(join(dir, 'fixtures', 'midyear-tour-1be8eeee.json'), 'utf8')) as { results: { id: string; expected: unknown }[] };
const expectedOf = new Map(fixture.results.map((r) => [r.id, r.expected]));

function run(c: (typeof cases.cases)[number]) {
  const w = c.world;
  const p: TourParams = { csfSigningOnly: !!w.csf, running: !!w.running, flow27: w.f27 ? w.f27 : null, chatHistory: !!w.chat, idpMail: !!w.mail, askTight: !!w.tight };
  const page: TourPage = { present: w.present, hidden: w.hidden, phone: !!w.phone };
  return tourStops(p, page);
}

describe('tour stops equal OneHR onboarding.js at 1be8eeee', () => {
  it('has every page in the fixture', () => expect(cases.cases.length).toBe(fixture.results.length));
  for (const c of cases.cases) it(c.id, () => expect(run(c)).toEqual(expectedOf.get(c.id)));
});

describe('tour words', () => {
  const all = { present: Object.fromEntries(source.stops.flatMap((s) => [...s.sel, ...((s as { phone?: string[] }).phone ?? [])]).map((s) => [s, 1])) };
  it('every combination has a variant for each varying stop', () => {
    for (const s of source.stops as { variants?: unknown[]; variantBy?: Record<string, number> }[]) {
      if (!s.variants) continue;
      expect(Object.keys(s.variantBy ?? {}).length).toBe(96);
      for (const i of Object.values(s.variantBy ?? {})) expect(s.variants[i]).toBeDefined();
    }
  });
  it('the key reads CSF, running, 2027 flag, chat history, IDP emails, small screen', () => {
    expect(tourKey({ csfSigningOnly: true, running: false, flow27: '1', chatHistory: true, idpMail: false, askTight: true })).toBe('101101');
    expect(tourKey({ csfSigningOnly: false, running: true, flow27: null, chatHistory: false, idpMail: true, askTight: false })).toBe('01-010');
  });
  it('the 2027 words only where the dashboard is in the one-way flow; the email promise only when switched on', () => {
    const text = (f: string | null) => tourStops({ csfSigningOnly: false, running: true, flow27: f, chatHistory: false, idpMail: false, askTight: false }, { ...all }).map((s) => s.text).join(' ');
    expect(text(null)).not.toContain('2027');
    expect(text('0')).toContain('once it\'s final');
    expect(text('1')).toContain('you\'ll get an email');
  });
  it('mutation check: a stop with a missing `only` node must drop, and a hidden node must not count', () => {
    const p: TourParams = { csfSigningOnly: false, running: true, flow27: null, chatHistory: false, idpMail: false, askTight: false };
    const withOnly = (source.stops as { only?: string; sel: string[] }[]).find((s) => s.only);
    expect(withOnly).toBeDefined();
    const sel = (withOnly as { sel: string[] }).sel[0] as string;
    const on = tourStops(p, { present: { ...all.present, [(withOnly as { only: string }).only]: 0 } }).flatMap((s) => s.nodes);
    expect(on).not.toContain(`${sel}#0`);
    const hid = tourStops(p, { present: { [sel]: 1 }, hidden: { [`${sel}#0`]: true } }).flatMap((s) => s.nodes);
    expect(hid).not.toContain(`${sel}#0`);
  });
});
