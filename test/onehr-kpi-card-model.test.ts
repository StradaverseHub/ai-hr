import { describe, expect, it } from 'vitest';
import { ownKpiCard } from '@/packs/performance/onehr/kpi-card-model';
import type { KPI, Policy } from '@/packs/performance/onehr/model';

const company = '00000000-0000-4000-8000-000000000001';
const policy: Pick<Policy, 'aBands' | 'bBands'> = { aBands: [1, 1.51, 2.51, 3.51, 4.51], bBands: [] };
const kpi = (id: string, weightBp: number, more: Partial<KPI> = {}) => ({
  id, title: `Line ${id}`, category: 'Delivery', description: '', unit: 'sites', weightBp, setting: 'approved',
  scoring: { mechanism: 'A', method: 'more', rates: [1, 2, 3, 4, 5] }, actual: null, note: '', ...more,
}) as KPI;
const draft = (lines: { id: string; actual: number | null; note: string }[]) => ({ lines, remark: 'Draft words' });
const card = (kpis: KPI[], over: Partial<Parameters<typeof ownKpiCard>[0]> = {}) =>
  ownKpiCard({ kpis, policy, companyId: company, draft: null, submitted: false, remark: '', filed: [], evidence: true, ...over });

describe('the employee\'s own KPI card', () => {
  it('lists the heaviest line first', () => {
    expect(card([kpi('light', 2000), kpi('heavy', 8000)]).lines.map(l => l.id)).toEqual(['heavy', 'light']);
  });

  it('scores the typed draft on the server, and totals it only when every line has a figure', () => {
    const kpis = [kpi('a', 5000), kpi('b', 5000)];
    const half = card(kpis, { draft: draft([{ id: 'a', actual: 5, note: '' }]) });
    expect(half.lines.map(l => [l.actual, l.score, l.band])).toEqual([[5, 5, 'OU'], [null, null, null]]);
    expect(half.overall.score).toBeNull();
    expect(half.blocked).toBe('1 of 2 KPIs has no result yet.');
    const all = card(kpis, { draft: draft([{ id: 'a', actual: 5, note: '' }, { id: 'b', actual: 3, note: '' }]) });
    expect([all.overall.score, all.overall.band, all.remark]).toEqual([4, 'AE', 'Draft words']);
  });

  it('never lets a draft overwrite a company line', () => {
    const view = card([kpi('co', 10000, { hrOwned: true, actual: 2 })], { draft: draft([{ id: 'co', actual: 5, note: '' }]) });
    expect([view.lines[0].actual, view.lines[0].byPeople]).toEqual([2, true]);
  });

  it('after submit reads the saved figures and remark, not an old draft', () => {
    const view = card([kpi('a', 10000, { actual: 3 })], { submitted: true, remark: 'Sent', draft: draft([{ id: 'a', actual: 5, note: '' }]) });
    expect([view.lines[0].actual, view.remark, view.editable]).toEqual([3, 'Sent', false]);
  });

  it('asks for a file on a standout own line that has none, only where evidence is on', () => {
    const kpis = [kpi('a', 10000)], typed = draft([{ id: 'a', actual: 4, note: '' }]);
    expect(card(kpis, { draft: typed }).lines[0].needsFile).toBe(true);
    expect(card(kpis, { draft: typed, filed: ['a'] }).lines[0].needsFile).toBe(false);
    expect(card(kpis, { draft: typed, evidence: false }).lines[0].needsFile).toBe(false);
    expect(card(kpis, { draft: draft([{ id: 'a', actual: 3, note: '' }]) }).lines[0].needsFile).toBe(false);
  });

  it('names a missing band setting instead of guessing a band', () => {
    const view = card([kpi('a', 10000, { scoring: { mechanism: 'B', method: 'more', variant: 'base', threshold: 50, target: 100, multiple: 0 } })],
      { draft: draft([{ id: 'a', actual: 100, note: '' }]) });
    expect([view.lines[0].band, view.overall.band]).toEqual([null, null]);
    expect(view.blocked).toBe('The achievement bands are not set for this company.');
  });
});
