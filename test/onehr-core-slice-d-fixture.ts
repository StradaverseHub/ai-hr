// Performance Core slice D: a synthetic in-memory store for the view and download tests (no real names or IDs).
import type { KpiRecord, KpiRecordLine } from '../packs/performance/onehr/core-kpi-record';
import type { CoreScope, LeaderRelation } from '../packs/performance/onehr/core-permissions';
import type { CoreHistoryRow, CorePerson, CoreReadStore } from '../packs/performance/onehr/core-read-service';

export const TALENT = 'Star-Talent-Marker';
export const KPI_TOTAL = 87.5;

export function line(i: number, o: Partial<KpiRecordLine> = {}): KpiRecordLine {
  return { id: `L${i}`, position: i, kpiName: `KPI ${i}`, description: null, method: 'more', unit: 'RM', weight: 50, midYearTarget: 1, yearEndTarget: 2, buKpiRef: null, buLevel: false, csfLabel: null, ...o };
}

const REL: Partial<Record<CoreScope, LeaderRelation>> = { reports: 'lm', department: 'hod', unit: 'buceo', calibration_group: 'group', business_group: 'bgceo' };

export interface FixtureOpts { releasedToPerson?: boolean; releasedToLeaders?: boolean; firstKpiName?: string; calls?: string[] }

/** E0 is the viewer; E1..E3 are in every reach. E1 and E3 have a record, E1 a plan. Every person has a pm and pot row. */
export function fixtureStore(o: FixtureOpts = {}): CoreReadStore & { calls: string[] } {
  const calls = o.calls ?? [];
  const people: CorePerson[] = [1, 2, 3].map((i) => ({
    employmentId: `E${i}`, employeeNo: `ZZ-T${i}`, name: `Person ${i}`, businessGroup: 'BG1', company: 'Co1', department: `Dept ${i % 2}`, leaderRelation: null,
  }));
  const records = new Map<string, KpiRecord>([
    ['E0', { employmentId: 'E0', year: 2027, lines: [line(1, { kpiName: o.firstKpiName ?? 'Own KPI one' }), line(2, { kpiName: 'Own KPI two' })], plan: { id: 'P0', experience70: 'exp', exposure20: 'expo', education10: 'edu' } }],
    ['E1', { employmentId: 'E1', year: 2027, lines: [line(1, { kpiName: o.firstKpiName ?? 'Team KPI one' })], plan: { id: 'P1', experience70: 'a', exposure20: null, education10: null } }],
    ['E3', { employmentId: 'E3', year: 2027, lines: [line(1, { kpiName: 'Team KPI three' })], plan: null }],
  ]);
  const history = (id: string): (CoreHistoryRow & { talentStatus: string })[] => [
    { employmentId: id, cycleLabel: '2026 Year-End', kind: 'pm', band: 'ME', stage: 'Final', scoreValid: true, kpiTotal: KPI_TOTAL, releasedToPerson: Boolean(o.releasedToPerson), releasedToLeaders: Boolean(o.releasedToLeaders), talentStatus: TALENT },
    { employmentId: id, cycleLabel: '2026 Year-End', kind: 'pot', band: 'High', stage: 'Final', scoreValid: true, kpiTotal: null, releasedToPerson: Boolean(o.releasedToPerson), releasedToLeaders: Boolean(o.releasedToLeaders), talentStatus: TALENT },
  ];
  return {
    calls,
    async peopleInReach(viewer, reach, basis) {
      calls.push(`people:${reach}`);
      return [...people.map((p) => ({ ...p, leaderRelation: basis === 'admin' ? 'admin' as const : REL[reach] ?? null })), { ...people[0], employmentId: viewer }];
    },
    async kpiRecords(ids) { calls.push(`records:${ids.length}`); return ids.flatMap((id) => records.get(id) ?? []); },
    async history(ids) { calls.push(`history:${ids.length}`); return ids.flatMap(history); },
  };
}
