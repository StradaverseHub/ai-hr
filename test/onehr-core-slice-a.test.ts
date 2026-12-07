import { describe, expect, it } from 'vitest';
import {
  PARTICIPATION_STEPS, autoFull, belowMinGrade, bgCeoRoleModules, careerPlanWith, gradeNumber, hrMasterLeaving, isGradeH,
  participation, participationWith, unitLeftOut,
  type ParticipationInput, type ParticipationStep, type ReviewModule,
} from '../packs/performance/onehr/core-participation';
import {
  SEAT_RULES, calibrationTiers, gradeHHodHasRole, hodHasRole, isBgLeader, leaderRolesOf,
  type CalibrationTier, type SeatRules, type SeatWorld,
} from '../packs/performance/onehr/core-seats';
import {
  CORE_ABILITIES, CORE_PERMISSIONS, CORE_ROLES, LEADER_SEES_AT_ONCE, ROLE_SOURCE, can, coreRolesOf, leaderSeesFinal, scopesFor,
  type CoreAbility, type CoreRole, type CoreScope, type LeaderRelation, type LeaderResultKind,
} from '../packs/performance/onehr/core-permissions';
import casesDoc from '../scripts/onehr-parity/cases-slice-a.json';
import fixture from '../scripts/onehr-parity/fixtures/slice-a-cc994df2.json';

// Performance Core slice A. Expected values come from scripts/onehr-parity/slice_a.py running OneHR's own
// participation and seat code at cc994df2 on these synthetic rows (SQL predicate and Python mirror agreeing); never
// hand-edited. Case dates are relative: T = the derive day, so any asOf reproduces them.
type Row = Record<string, unknown>;
type World = {
  cycle?: { min_job_grade: number | null } | null; service_counts?: boolean; users: Row[];
  exclusions?: { business_group: string; company: string; department: string }[];
  overrides?: { subject_id: number; mode?: 'add' | 'remove'; idp_out?: number }[]; offline?: number[];
  buceo_seats?: { business_group: string; company: string; user_id: number }[];
  bu_groups?: { id: number; name: string; business_group: string; company: string; calibrator_id: number; active?: number }[];
  gc_groups?: { id: number; calibrator_id: number }[];
};
type Case = { id: string; kind: 'participation' | 'seats'; guards: string[]; uid: number; module?: ReviewModule | null; world: World };
const cases = casesDoc.cases as unknown as Case[];
const expected = new Map(fixture.results.map((r) => [r.id, r.expected as Row]));
const roles = fixture.userRoles as Record<'full' | 'basic' | 'bgceo' | 'none', string[]>;
const AS_OF = '2027-02-22';

function day(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  if (!v.startsWith('T')) return v;
  const d = new Date(`${AS_OF}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + (v.length > 1 ? Number(v.slice(1)) : 0));
  return d.toISOString().slice(0, 10);
}

function participationInput(c: Case): ParticipationInput {
  const w = c.world, u = w.users.find((x) => x.id === c.uid)!;
  const ov = (w.overrides ?? []).find((o) => o.subject_id === c.uid);
  const hand = u.hand_role as keyof typeof roles | undefined;
  return {
    person: {
      leftAt: (u.left_at as string | undefined) ?? null, jobGrade: u.job_grade as string | number | null,
      businessGroup: u.business_group as string, company: u.company as string, department: u.department as string,
      confirmationDate: day(u.confirmation_date), yearsOfService: (u.years_of_service as number | undefined) ?? null,
      handRoleModules: hand ? roles[hand] : null,
    },
    cycle: w.cycle === null ? null : {
      minJobGrade: w.cycle?.min_job_grade ?? null,
      exclusions: (w.exclusions ?? []).map((x) => ({ businessGroup: x.business_group, company: x.company, department: x.department })),
    },
    facts: { offline: (w.offline ?? []).includes(c.uid), override: ov?.mode ?? null, careerPlanExcluded: !!ov?.idp_out },
    policy: { fullModules: roles.full, basicModules: roles.basic, serviceCounts: !!w.service_counts },
    asOf: AS_OF, module: c.module ?? null,
  };
}

function seatWorld(w: World): SeatWorld {
  const s = (v: unknown) => (v === undefined || v === null ? null : String(v));
  return {
    people: w.users.map((u) => ({
      id: String(u.id), isAdmin: u.role === 'admin', hodId: s(u.hod_id), bgCeoOf: s(u.bgceo_bg), buCeoBg: s(u.buceo_bg), buCeoCompany: s(u.buceo_company),
    })),
    buCeoSeats: (w.buceo_seats ?? []).map((x) => ({ businessGroup: x.business_group, company: x.company, holderId: String(x.user_id) })),
    buCalibrationGroups: (w.bu_groups ?? []).map((g) => ({
      id: String(g.id), name: g.name, businessGroup: g.business_group, company: g.company, calibratorId: String(g.calibrator_id), active: (g.active ?? 1) === 1,
    })),
    groupChiefGroups: (w.gc_groups ?? []).map((g) => ({ id: String(g.id), calibratorId: String(g.calibrator_id) })),
  };
}

type SeatImpl = { rules: SeatRules; tiers: (w: SeatWorld, id: string, r: SeatRules) => CalibrationTier[] };
const SEATS: SeatImpl = { rules: SEAT_RULES, tiers: calibrationTiers };

function runCase(c: Case, steps: readonly ParticipationStep[] = PARTICIPATION_STEPS, seats: SeatImpl = SEATS): Row {
  if (c.kind === 'participation') {
    const input = participationInput(c);
    const p = participationWith(steps, input), plan = careerPlanWith(steps, input);
    return { takingPart: p.takingPart, why: p.why, careerPlan: plan.hasPlan, careerWhy: plan.why };
  }
  const w = seatWorld(c.world), id = String(c.uid);
  const tiers = seats.tiers(w, id, seats.rules);
  return {
    hodHasRole: hodHasRole(w, id, seats.rules), gradeHHodHasRole: gradeHHodHasRole(w, id, seats.rules),
    tiers: [...new Set(tiers.map((t) => t.kind))].sort(),
    bgLeader: tiers.some((t) => t.kind === 'bgceo') || w.groupChiefGroups.some((g) => g.calibratorId === id),
  };
}

const caught = (got: (c: Case) => Row, guard: string) =>
  cases.filter((c) => c.guards.includes(guard) && JSON.stringify(got(c)) !== JSON.stringify(expected.get(c.id)));

describe('slice A fixture provenance', () => {
  it('is derived from OneHR cc994df2 and covers every case once', () => {
    expect(fixture.provenance.onehrCommit).toBe('cc994df2');
    expect(Object.keys(fixture.provenance.definitions)).toEqual(expect.arrayContaining(['participation', 'participant_sql', 'hod_has_role', 'gradeh_hod_has_role']));
    expect(fixture.results.map((r) => r.id)).toEqual(cases.map((c) => c.id));
    expect(cases.length).toBeGreaterThanOrEqual(45);
  });
});

describe('participation and seats match OneHR', () => {
  it.each(cases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    expect(runCase(c)).toEqual(expected.get(c.id));
  });
  it('the wrapper functions agree with the step runner', () => {
    for (const c of cases.filter((x) => x.kind === 'participation')) expect(participation(participationInput(c)).why).toBe(expected.get(c.id)!.why);
    for (const c of cases.filter((x) => x.kind === 'seats')) {
      const w = seatWorld(c.world);
      expect(isBgLeader(w, String(c.uid))).toBe(expected.get(c.id)!.bgLeader);
    }
  });
});

// Falsification: each mutant removes or weakens one rule; a fixture case tagged with that guard must fail.
const without = (guard: string) => PARTICIPATION_STEPS.filter((s) => s.guard !== guard);
const replace = (guard: string, decide: ParticipationStep['decide']) => PARTICIPATION_STEPS.map((s) => (s.guard === guard ? { guard, decide } : s));
const role = PARTICIPATION_STEPS.find((s) => s.guard === 'user-role')!;
const PARTICIPATION_MUTANTS: [string, string, readonly ParticipationStep[]][] = [
  ['left removed', 'left', without('left')],
  ['Grade H removed', 'grade-h-first', without('grade-h-first')],
  ['floor removed', 'floor-before-override', without('jg-floor')],
  ['floor exclusive', 'jg-floor', replace('jg-floor', (c) => {
    const n = gradeNumber(c.person.jobGrade), mg = c.cycle?.minJobGrade ?? null;
    return mg !== null && (n === null || n <= mg) ? { takingPart: false, why: 'below_min_grade' } : null;
  })],
  ['letter grade read as a number', 'letter-grade', replace('jg-floor', (c) => {
    const mg = c.cycle?.minJobGrade ?? null, n = Number.parseInt(String(c.person.jobGrade), 10);
    return mg !== null && !Number.isNaN(n) && n < mg ? { takingPart: false, why: 'below_min_grade' } : null;
  })],
  ['offline removed', 'offline', without('offline')],
  ['offline after unit', 'offline-before-unit', [...without('offline').slice(0, 4), PARTICIPATION_STEPS[3], ...without('offline').slice(4)]],
  ['unit rule ignores department', 'unit-out', replace('unit-out', (c) => (c.cycle?.exclusions.some((x) => x.businessGroup === c.person.businessGroup && x.company === c.person.company && !x.department) ? { takingPart: false, why: 'unit_out' } : null))],
  ['unit rule removed', 'unit-before-override', without('unit-out')],
  ['override removed', 'override', without('override')],
  ['confirmed only after the day', 'confirm-by-day', replace('user-role', (c) => role.decide({ ...c, asOf: new Date(Date.parse(`${c.asOf}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) }))],
  ['a year of service counts', 'service-switch', replace('user-role', (c) => role.decide({ ...c, person: { ...c.person, yearsOfService: (c.person.yearsOfService ?? 0) + (c.policy.serviceCounts ? 0.5 : 0) } }))],
  ['hand role ignored', 'bgceo-role', replace('user-role', (c) => role.decide({ ...c, person: { ...c.person, handRoleModules: null } }))],
];

describe('every participation guard is falsified', () => {
  it.each(PARTICIPATION_MUTANTS)('%s', (_name, guard, steps) => {
    expect(caught((c) => runCase(c, steps), guard).length).toBeGreaterThan(0);
  });
  it('the Career Plan Exclude is falsified', () => {
    const plan = (c: Case) => {
      const i = participationInput(c);
      const r = careerPlanWith(PARTICIPATION_STEPS, { ...i, facts: { ...i.facts, careerPlanExcluded: false } });
      return { ...runCase(c), careerPlan: r.hasPlan, careerWhy: r.why };
    };
    expect(caught(plan, 'career-excluded').length).toBeGreaterThan(0);
  });
});

describe('every seat guard is falsified', () => {
  const m: [string, string, SeatImpl][] = [
    ['a calibrator keeps the HOD role', 'hod-calibrator', { ...SEATS, rules: { ...SEAT_RULES, hodBlockedBy: ['ceo'] } }],
    ['Grade H drops a calibrator HOD too', 'gradeh-calibrator-keeps', { ...SEATS, rules: { ...SEAT_RULES, gradeHHodBlockedBy: ['ceo', 'calibrator'] } }],
    ['Grade H ignores CEO seats', 'gradeh-ceo', { ...SEATS, rules: { ...SEAT_RULES, gradeHHodBlockedBy: [] } }],
    ['one seat kind only', 'both-seats', { ...SEATS, tiers: (w, id, r) => calibrationTiers(w, id, r).slice(0, 1) }],
    ['inactive groups count', 'active-groups', { ...SEATS, tiers: (w, id, r) => calibrationTiers({ ...w, buCalibrationGroups: w.buCalibrationGroups.map((g) => ({ ...g, active: true })) }, id, r) }],
    ['HOD tier without a report', 'hod-tier-needs-report', { ...SEATS, tiers: (w, id, r) => [...(hodHasRole(w, id, r) && !calibrationTiers(w, id, r).length ? [{ kind: 'hod', hodId: id } as const] : []), ...calibrationTiers(w, id, r)] }],
  ];
  it.each(m)('%s', (_name, guard, impl) => {
    const got = (c: Case) => {
      if (c.kind !== 'seats') return expected.get(c.id)!;
      const r = runCase(c, PARTICIPATION_STEPS, impl);
      // the "inactive groups count" mutant must also reach hod_has_role, which reads the world itself
      if (guard === 'active-groups') {
        const w = seatWorld(c.world), all = { ...w, buCalibrationGroups: w.buCalibrationGroups.map((g) => ({ ...g, active: true })) };
        return { ...r, hodHasRole: hodHasRole(all, String(c.uid)) };
      }
      return r;
    };
    expect(caught(got, guard).length).toBeGreaterThan(0);
  });
});

describe('participation helpers (hand-checked against app.py)', () => {
  it('grade_num: numbers and digit-only text; letters and blanks are not grades', () => {
    expect([gradeNumber(12), gradeNumber(' 13 '), gradeNumber('H'), gradeNumber('GM'), gradeNumber(''), gradeNumber(null), gradeNumber(true)])
      .toEqual([12, 13, null, null, null, null, null]);
    expect([isGradeH(' h'), isGradeH('GM'), isGradeH(null)]).toEqual([true, false, false]);
    expect([belowMinGrade('GM', 12), belowMinGrade('GM', null), belowMinGrade(12, 12), belowMinGrade(11, 12)]).toEqual([true, false, false, true]);
  });
  it('the unit rule and the automatic Full rule', () => {
    expect(unitLeftOut({ businessGroup: 'A', company: 'B', department: ' D ' }, [{ businessGroup: 'A', company: 'B', department: 'D' }])).toBe(true);
    expect(autoFull({ confirmationDate: '2027-02-22 09:00', yearsOfService: 0 }, '2027-02-22', false)).toBe(true);
    expect(autoFull({ confirmationDate: null, yearsOfService: 1.01 }, '2027-02-22', true)).toBe(true);
  });
  it('BG CEO user role: Full minus competency and the Career Plan, as the fixture role', () => {
    expect(bgCeoRoleModules(roles.full).sort()).toEqual([...roles.bgceo].sort());
  });
  it('leaving needs a Terminate Reason, never a date alone (OneHR CLAUDE.md, Chris 2026-10-29)', () => {
    expect(hrMasterLeaving({ terminateReason: null, terminateDate: '2026-12-31' })).toEqual({ leaving: false, leftAt: null });
    expect(hrMasterLeaving({ terminateReason: '  ', terminateDate: '2026-12-31' })).toEqual({ leaving: false, leftAt: null });
    expect(hrMasterLeaving({ terminateReason: 'VOL_RESIGN', terminateDate: '2026-12-31' })).toEqual({ leaving: true, leftAt: '2026-12-31' });
    expect(hrMasterLeaving({ terminateReason: 'Serving notice', terminateDate: null })).toEqual({ leaving: true, leftAt: null });
  });
});

describe('seat roles for the permission table', () => {
  it('a BG CEO who is also a BU CEO holds both; a BU group calibrator is a Calibrator, not a BU CEO', () => {
    const c6 = cases.find((c) => c.id === 's06-bgceo-and-buceo')!, c12 = cases.find((c) => c.id === 's12-two-units-and-group')!;
    expect(leaderRolesOf(seatWorld(c6.world), '1')).toEqual(['bu_ceo', 'bg_ceo']);
    expect(leaderRolesOf(seatWorld(c12.world), '1')).toEqual(['bu_ceo', 'calibrator']);
    const c4 = cases.find((c) => c.id === 's04-group-chief')!;
    expect(leaderRolesOf(seatWorld(c4.world), '1')).toEqual(['group_chief']);
  });
});

describe('the permission table', () => {
  const abilities = Object.keys(CORE_ABILITIES) as CoreAbility[];
  it('only the super admin holds a writing ability', () => {
    for (const r of CORE_ROLES) {
      const writes = CORE_PERMISSIONS[r].filter(([a]) => CORE_ABILITIES[a].write);
      expect(writes.length > 0, r).toBe(r === 'super_admin');
    }
  });
  it('BG and BU admins are view only, within their own scope', () => {
    expect(scopesFor(['bg_admin'], 'performance.admin_kpis.view')).toEqual(['business_group']);
    expect(scopesFor(['bu_admin'], 'performance.admin_history.view')).toEqual(['unit']);
    expect(can(['bg_admin', 'bu_admin', 'employee'], 'performance.kpi_record.correct')).toBe(false);
  });
  it('history beyond their own: admins by grant, leaders only through people_history', () => {
    for (const r of CORE_ROLES) {
      for (const [a, sc] of CORE_PERMISSIONS[r]) {
        if (a === 'performance.own_history.view') expect(sc, r).toBe('self');
        if (a === 'performance.admin_history.view') expect(ROLE_SOURCE[r], r).toBe('grant');
        if (a === 'performance.people_history.view') expect(ROLE_SOURCE[r], r).not.toBe('grant');
      }
    }
  });
  it('every person has Help and their own KPIs; every row names a known ability; every ability is held', () => {
    const anyone = coreRolesOf({ leaderRoles: [], managesSomeone: false, adminGrants: [] });
    expect(anyone).toEqual(['employee']);
    expect(can(anyone, 'performance.help.view') && can(anyone, 'performance.own_kpis.view')).toBe(true);
    const held = new Set(CORE_ROLES.flatMap((r) => CORE_PERMISSIONS[r].map(([a]) => a)));
    expect([...held].sort()).toEqual([...abilities].sort());
  });
  it('roles combine: an HOD who manages someone and holds a BG admin grant', () => {
    const r = coreRolesOf({ leaderRoles: ['hod'], managesSomeone: true, adminGrants: ['bg_admin'] });
    expect(r).toEqual(['bg_admin', 'hod', 'line_manager', 'employee']);
    expect(scopesFor(r, 'performance.people_kpis.view')).toEqual(['department']);
    expect(can(r, 'performance.team_kpis.view')).toBe(true);
    expect(can(['group_chief'], 'performance.people_kpis.view')).toBe(false);
  });
});

// Chris 7 Dec 2026, "Yes, everything follows our setting in OneHR". The expected leader grants are written out here
// from OneHR's code (app.py at cc994df2), independently of the table, so a table that drifts from OneHR fails.
type Table = Readonly<Record<CoreRole, ReadonlyArray<readonly [CoreAbility, CoreScope]>>>;
const ONEHR_LEADERS: { role: CoreRole; scope: CoreScope; kpiView: boolean; source: string }[] = [
  { role: 'line_manager', scope: 'reports', kpiView: false, source: "leader_role_of 'lm' (43466)" },
  { role: 'hod', scope: 'department', kpiView: true, source: "leader_role_of 'hod'; hod.kpi_view (13677)" },
  { role: 'bu_ceo', scope: 'unit', kpiView: true, source: "leader_role_of 'buceo'; bu.kpi_view (13683)" },
  { role: 'calibrator', scope: 'calibration_group', kpiView: false, source: "leader_role_of 'buceo' via bu_groups_of_person; no cg.kpi_view" },
  { role: 'bg_ceo', scope: 'business_group', kpiView: true, source: "leader_role_of 'bgceo'; bg.kpi_view (13697)" },
  { role: 'group_chief', scope: 'calibration_group', kpiView: false, source: "leader_role_of 'group'; no gc.kpi_view" },
];
function driftFromOneHR(t: Table): string[] {
  const out: string[] = [];
  const has = (r: CoreRole, a: CoreAbility, sc: CoreScope) => t[r].some(([x, y]) => x === a && y === sc);
  const any = (r: CoreRole, a: CoreAbility) => t[r].some(([x]) => x === a);
  for (const l of ONEHR_LEADERS) {
    if (!has(l.role, 'performance.people_history.view', l.scope)) out.push(`${l.role} lacks people_history (${l.source})`);
    if (l.kpiView !== any(l.role, 'performance.people_kpis.view')) out.push(`${l.role} people_kpis should be ${l.kpiView} (${l.source})`);
  }
  for (const r of ['employee', 'super_admin', 'bg_admin', 'bu_admin'] as CoreRole[]) {
    if (any(r, 'performance.people_history.view') || any(r, 'performance.people_kpis.view')) out.push(`${r} holds a leader ability`);
  }
  return out;
}
const edit = (role: CoreRole, f: (rows: ReadonlyArray<readonly [CoreAbility, CoreScope]>) => ReadonlyArray<readonly [CoreAbility, CoreScope]>): Table =>
  ({ ...CORE_PERMISSIONS, [role]: f(CORE_PERMISSIONS[role]) });
const drop = (role: CoreRole, a: CoreAbility) => edit(role, (rows) => rows.filter(([x]) => x !== a));
const add = (role: CoreRole, a: CoreAbility, sc: CoreScope) => edit(role, (rows) => [...rows, [a, sc] as const]);

describe('leader grants follow OneHR (Chris 7 Dec 2026)', () => {
  it('the table matches OneHR\'s leader settings', () => {
    expect(driftFromOneHR(CORE_PERMISSIONS)).toEqual([]);
    expect(scopesFor(['line_manager', 'employee'], 'performance.people_history.view')).toEqual(['reports']);
    expect(can(['group_chief'], 'performance.people_kpis.view') || can(['calibrator'], 'performance.people_kpis.view')).toBe(false);
  });
  it.each([
    ['line manager loses team history', drop('line_manager', 'performance.people_history.view')],
    ['line manager history widened to the department', edit('line_manager', (rows) => rows.map(([a, sc]) => [a, a === 'performance.people_history.view' ? 'department' : sc] as const))],
    ['Group Chief gets 2027 KPIs', add('group_chief', 'performance.people_kpis.view', 'calibration_group')],
    ['calibrator gets 2027 KPIs', add('calibrator', 'performance.people_kpis.view', 'calibration_group')],
    ['calibrator loses history', drop('calibrator', 'performance.people_history.view')],
    ['HOD loses 2027 KPIs', drop('hod', 'performance.people_kpis.view')],
    ['employee reads others\' history', add('employee', 'performance.people_history.view', 'department')],
  ] as const)('falsified: %s', (_n, mutant) => {
    expect(driftFromOneHR(mutant).length).toBeGreaterThan(0);
  });
});

describe('leaderSeesFinal mirrors OneHR leader_sees_final', () => {
  const rel: LeaderRelation[] = ['admin', 'bgceo', 'group', 'buceo', 'hod', 'lm'];
  // app.py 43292 / 43493: admin, BG CEO, Group Chief at once; LM, HOD, BU CEO after release 1; no relation never
  const want = (r: LeaderRelation | null, kind: LeaderResultKind, rel1: boolean) =>
    kind !== 'talent' && r !== null && (['admin', 'bgceo', 'group'].includes(r) || rel1);
  const grid = [...rel, null].flatMap((r) => (['pm', 'pot', 'talent'] as const).flatMap((k) => [true, false].map((x) => [r, k, x] as const)));
  it('every relation, kind and release state', () => {
    for (const [r, k, x] of grid) expect(leaderSeesFinal(r, k, x), `${r} ${k} ${x}`).toBe(want(r, k, x));
    expect([...LEADER_SEES_AT_ONCE].sort()).toEqual(['admin', 'bgceo', 'group']);
    expect(leaderSeesFinal('lm', 'pm', false)).toBe(false);
    expect(leaderSeesFinal('lm', 'pm', true)).toBe(true);
  });
  const mutants: [string, typeof leaderSeesFinal][] = [
    ['line manager sees at once', (r, k, x) => leaderSeesFinal(r, k, x) || (r === 'lm' && k !== 'talent')],
    ['release ignored', (r, k) => leaderSeesFinal(r, k, false)],
    ['talent shown', (r, k, x) => (k === 'talent' ? leaderSeesFinal(r, 'pm', x) : leaderSeesFinal(r, k, x))],
    ['no relation reads after release', (r, k, x) => (r === null ? x && k !== 'talent' : leaderSeesFinal(r, k, x))],
  ];
  it.each(mutants)('falsified: %s', (_n, f) => {
    expect(grid.some(([r, k, x]) => f(r, k, x) !== want(r, k, x))).toBe(true);
  });
});
