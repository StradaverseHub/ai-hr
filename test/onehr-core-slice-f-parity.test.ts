// Performance Core slice F parity: OneHR's own leader_role_of, final_result (pin) and early_year_sql at cc994df2, run on
// synthetic rows by scripts/onehr-parity/slice_f.py; the TypeScript port must give the same answer for every case.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { IntakeSnapshot } from '../packs/performance/onehr/core-intake';
import { createIntake } from '../packs/performance/onehr/core-intake';
import { isEarlyYear, pinResult } from '../packs/performance/onehr/core-intake-import';

type Rel = 'admin' | 'bgceo' | 'group' | 'buceo' | 'hod' | 'lm' | null;
interface RelationCase {
  id: string; group: 'relation'; viewer: number; subject: number; viewerIsAdmin: boolean;
  people: { id: number; companyId: string; businessGroup: string; managerId: number | null; hodId: number | null }[];
  buCeoSeats: { holderId: number; companyId: string; businessGroup: string }[];
  bgCeoSeats: { holderId: number; businessGroup: string }[];
  groupChiefGroups: { groupId: number; calibratorId: number; members: number[] }[];
  expected: Rel;
}
interface PinCase { id: string; group: 'pin'; pin: { band: string | null; stage: string | null; detail: string | null }; expected: { band: string; stage: string; score_valid: boolean } | null }
interface EarlyCase { id: string; group: 'early_year'; kind: string | null; half: number | null; expected: boolean }
type Case = RelationCase | PinCase | EarlyCase;

const fixture = JSON.parse(readFileSync(join(__dirname, '../scripts/onehr-parity/fixtures/slice-f-cc994df2.json'), 'utf8')) as { results: Case[] };
const of = <G extends Case['group']>(g: G) => fixture.results.filter((c): c is Extract<Case, { group: G }> => c.group === g);

const T = 't';
function snapshotOf(c: RelationCase): IntakeSnapshot {
  const s = (n: number | null) => (n === null ? null : `P${n}`);
  const companies = new Map<string, string | null>();
  const addCo = (company: string, bg: string) => { companies.set(bg, null); if (company !== bg) companies.set(company, bg); };
  for (const p of c.people) addCo(p.companyId, p.businessGroup);
  for (const x of c.buCeoSeats) addCo(x.companyId, x.businessGroup);
  for (const x of c.bgCeoSeats) companies.set(x.businessGroup, null);
  const ids = new Set<number>([c.viewer, ...c.people.map((p) => p.id), ...c.buCeoSeats.map((x) => x.holderId), ...c.bgCeoSeats.map((x) => x.holderId), ...c.groupChiefGroups.map((g) => g.calibratorId)]);
  const companyOf = new Map(c.people.map((p) => [p.id, p.companyId]));
  const anyCo = [...companies.keys()][0];
  return {
    tenantId: T,
    companies: [...companies].map(([id, parentId]) => ({ tenantId: T, id, name: id, parentId })),
    employments: [...ids].map((n) => ({ tenantId: T, id: `P${n}`, employeeCode: `ZZ${n}`, name: `P${n}`, companyId: companyOf.get(n) ?? anyCo, departmentId: null, departmentName: null, terminated: false })),
    lmLines: c.people.filter((p) => p.managerId !== null).map((p) => ({ tenantId: T, subordinateId: `P${p.id}`, managerId: s(p.managerId)! })),
    hodLinks: c.people.filter((p) => p.hodId !== null).map((p) => ({ tenantId: T, subjectId: `P${p.id}`, hodId: s(p.hodId)! })),
    seats: [
      ...c.buCeoSeats.map((x) => ({ tenantId: T, seatType: 'bu_ceo' as const, companyId: x.companyId, calibrationGroupId: null, holderId: `P${x.holderId}` })),
      ...c.bgCeoSeats.map((x) => ({ tenantId: T, seatType: 'bg_ceo' as const, companyId: x.businessGroup, calibrationGroupId: null, holderId: `P${x.holderId}` })),
      ...c.groupChiefGroups.map((g) => ({ tenantId: T, seatType: 'group_chief' as const, companyId: null, calibrationGroupId: `G${g.groupId}`, holderId: `P${g.calibratorId}` })),
    ],
    groupMembers: c.groupChiefGroups.flatMap((g) => g.members.map((m) => ({ tenantId: T, groupId: `G${g.groupId}`, employmentId: `P${m}` }))),
  };
}

describe('slice F parity: leader_role_of (OneHR app.py:43466 at cc994df2)', () => {
  const cases = of('relation');
  it('the fixture holds every relation and the null answer', () => {
    expect(cases.length).toBeGreaterThanOrEqual(20);
    expect(new Set(cases.map((c) => c.expected))).toEqual(new Set(['admin', 'bgceo', 'group', 'buceo', 'hod', 'lm', null]));
  });
  it.each(cases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const grants = c.viewerIsAdmin ? [{ role: 'super_admin', companyId: null }] : [];
    expect(createIntake(snapshotOf(c)).leaderRelationOf(`P${c.viewer}`, `P${c.subject}`, grants)).toBe(c.expected);
  });
});

describe('slice F parity: final_result reading a pin (app.py:43110)', () => {
  it.each(of('pin').map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const r = pinResult({ cycle_id: 1, subject_id: 1, kind: 'pm', ...c.pin });
    expect(r && { band: r.band, stage: r.stage, score_valid: r.scoreValid }).toEqual(c.expected && { band: c.expected.band, stage: c.expected.stage, score_valid: c.expected.score_valid });
  });
});

describe('slice F parity: early_year_sql', () => {
  it.each(of('early_year').map((c) => [c.id, c] as const))('%s', (_id, c) => {
    expect(isEarlyYear({ id: 1, code: 'c', name: 'c', year: 2027, half: c.half, kind: c.kind })).toBe(c.expected);
  });
});
