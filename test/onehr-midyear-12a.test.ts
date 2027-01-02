// Mid-Year slice 12a: the team chat's fact readers. The TS port equals the fixture OneHR's own Python produced (1be8eeee) on
// synthetic worlds; a draft remark, a draft plan and an unshared self-assessment never reach the manager; the profile read is ONE
// batched call over exactly this review's people (plus direct reports on the Team view's own parts).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  PM_BAND_ORDER, PM_CAREER_MOBILITY, TC_ANSWER_LABELS, TEAM_DIRECT_STAGES,
  pmPartialCounts, idpRemarkOwner, idpVisibleToManager, pmApproverDone, pmBandDistance, pmLineActionableBy, readPlan, readPm, readSubmittedRemark,
  pyInt, readTeamProfiles, readTm, teamProfilesWithDirect,
  type PlanReadHooks, type PmReadHooks, type PmTarget, type TmReadHooks,
} from '../packs/performance/onehr/midyear-team-readers';
import { journeyTeamProfiles, type TeamProfileRow } from '../packs/performance/onehr/midyear-team-prompt';

const fx = JSON.parse(readFileSync('scripts/onehr-parity/fixtures/midyear-12a-1be8eeee.json', 'utf8'));
const cases = JSON.parse(readFileSync('scripts/onehr-parity/cases-midyear-12a.json', 'utf8'));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any> & { id: string; kind: string };
const want = new Map<string, unknown>((fx.results as { id: string; expected: unknown }[]).map((r) => [r.id, r.expected]));
const rows: Row[] = cases.cases;
const UID = 1;
const RID = 5;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function pmHooks(w: Record<string, any>): PmReadHooks {
  const ratingIds: unknown[] = w.ratingIds ?? [];
  return {
    activePeriod: () => w.period ?? null,
    takesPart: () => w.takesPart ?? true,
    memberPreviews: () => ({ mine: w.mine ?? [], minePrev: w.minePrev ?? null, selfPrev: w.selfPrev ?? null }),
    kpiCounts: (period, ids) => {
      const n = new Map<number, number>();
      for (const r of (w.targetRows ?? []) as { cycle: number; subject: number }[]) {
        if (r.cycle === period && ids.includes(r.subject)) n.set(r.subject, (n.get(r.subject) ?? 0) + 1);
      }
      return n;
    },
    isRatingLine: (t) => ratingIds.includes(t.id),
    managerRemark: () => (w.managerRemark === undefined ? null : w.managerRemark),
    aiSummary: () => w.aiSummary ?? null,
    remarkApplies: () => Boolean(w.remarkApplies),
    overallRemarks: () => w.remarkRows ?? [],
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function tmHooks(w: Record<string, any>): TmReadHooks {
  return {
    cycleId: () => w.cid ?? 3,
    assessment: () => w.assessment ?? null,
    behalfState: () => (w.behalfWhy === undefined ? null : w.behalfWhy),
    rows: () => {
      const groups = (w.groups ?? []) as { rows: [] }[];
      return { rows: groups.flatMap((g) => g.rows), groups };
    },
    remarks: () => w.remarks ?? null,
    summary: () => ({ summary: w.summary?.summary ?? null, data: w.summary?.data ?? null }),
    reportUser: () => ((w.reportUser ?? true) ? { id: RID } : null),
    potential: () => w.potential ?? null,
    band: (_r, _c, which) => w.bands?.[which] ?? null,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function planHooks(w: Record<string, any>): PlanReadHooks {
  return {
    activePeriod: () => w.period ?? null,
    planYear: () => w.planYear ?? null,
    idpFor: () => w.idp ?? null,
    careerProfile: () => w.career ?? null,
    summary: () => ({ summary: w.summary?.summary ?? null, data: w.summary?.data ?? null }),
    lineManagerId: () => w.lineManagerId ?? null,
    isReviewerOf: () => Boolean(w.isReviewer),
    behalfPartClosed: () => Boolean(w.behalfClosed),
  };
}

function profiles(c: Row): unknown {
  try {
    return profilesRaw(c);
  } catch (e) {
    return { error: String((e as Error).message).split(':')[0] };
  }
}

function profilesRaw(c: Row): { params: number[] | null; out: unknown } {
  let params: number[] | null = null;
  const got = readTeamProfiles({
    directReportIds: () => c.w.direct ?? [],
    profileRows: (ids) => { params = [...ids]; return c.w.rows as TeamProfileRow[]; },
  }, UID, c.reportIds ?? null, c.withDirect ?? true);
  return { params, out: journeyTeamProfiles(got) };
}

function helper(c: Row): unknown {
  const a = c.args;
  if (c.fn === 'band_distance') return pmBandDistance(a[0], a[1]);
  if (c.fn === 'actionable') return pmLineActionableBy(a[0] as PmTarget, a[1]);
  if (c.fn === 'approver_done') return pmApproverDone(a[0], a[1] as PmTarget[]);
  if (c.fn === 'idp_visible') return idpVisibleToManager(a[0]);
  throw new Error(`unknown helper ${c.fn}`);
}

function run(c: Row): unknown {
  switch (c.kind) {
    case 'pm': return readPm(pmHooks(c.w), UID, RID);
    case 'partial': return Object.fromEntries(pmPartialCounts(pmHooks(c.w), c.cycle,
      new Map(Object.entries(c.held as Record<string, number>).map(([s, n]) => [Number(s), n]))));
    case 'remark': return readSubmittedRemark(pmHooks(c.w), RID);
    case 'tm': return readTm(tmHooks(c.w), UID, RID);
    case 'plan': return readPlan(planHooks(c.w), UID, RID);
    case 'profiles': return profiles(c);
    case 'helper': return helper(c);
    case 'constants': return { PM_BAND_ORDER, PM_CAREER_MOBILITY, TC_ANSWER_LABELS, TEAM_DIRECT_STAGES };
    default: throw new Error(`unknown kind ${c.kind}`);
  }
}

describe('cases equal the fixture', () => {
  it('has 138 cases', () => {
    expect(rows.length).toBe(138);
    expect(want.size).toBe(138);
  });
  for (const c of rows) {
    it(c.id, () => {
      expect(run(c)).toEqual(want.get(c.id));
    });
  }
});

describe('privacy and the batched read', () => {
  it('a draft overall remark is never returned, whatever the hook hands back', () => {
    const w = { period: { id: 1 }, remarkRows: [{ draft: 1, remark: 'secret' }, { draft: true, remark: 'also secret' }] };
    expect(readSubmittedRemark(pmHooks(w), RID)).toBe('');
    expect(readPm(pmHooks({ ...w, takesPart: false }), UID, RID).submittedRemark).toBe('');
  });

  it("an unshared self-assessment's answers and remark stay hidden", () => {
    const w = {
      assessment: { id: 1, status: 'draft' }, behalfWhy: 'still open',
      groups: [{ rows: [{ assignment_id: 1, title: 'A', answer: 'yes', manager_answer: null }] }],
      remarks: { overall_remark: 'private', manager_overall_remark: null },
    };
    const d = readTm(tmHooks(w), UID, RID);
    expect(d.groups[0].items[0].report_answer_label).toBeNull();
    expect(d.reportRemark).toBe('');
  });

  it('a draft plan shows no goals', () => {
    const d = readPlan(planHooks({ period: { id: 1 }, planYear: 2026, idp: { status: 'draft', goals: [{ area: 'x' }] } }), UID, RID);
    expect(d.goals).toEqual([]);
  });

  it('no ids = no profile query; with ids, ONE call', () => {
    let calls = 0;
    const h = { directReportIds: () => [] as number[], profileRows: () => { calls += 1; return []; } };
    expect(readTeamProfiles(h, UID, [], true)).toEqual([]);
    expect(calls).toBe(0);
    readTeamProfiles(h, UID, [9, 2, 9], true);
    expect(calls).toBe(1);
  });

  it('how many KPIs each person has is ONE read for the team, and none when this approver holds nothing', () => {
    const asked: number[][] = [];
    const h = { kpiCounts: (_p: number, ids: readonly number[]) => { asked.push([...ids]); return new Map([[21, 4], [22, 2]]); } };
    expect([...pmPartialCounts(h, 7, new Map([[21, 1], [22, 2], [23, 0]]))]).toEqual([[21, 1]]);
    expect(asked).toEqual([[21, 22]]);
    expect(pmPartialCounts(h, 7, new Map([[23, 0]])).size).toBe(0);
    expect(asked).toHaveLength(1);
  });

  it('no active line manager: the reviewer check is never asked (OneHR returns before it)', () => {
    let asked = 0;
    const h = { ...planHooks({ period: { id: 1 }, lineManagerId: null }), isReviewerOf: () => { asked += 1; return true; } };
    expect(idpRemarkOwner(h, RID)).toBeNull();
    expect(asked).toBe(0);
  });

  it('direct reports join only on the Team view parts', () => {
    for (const s of TEAM_DIRECT_STAGES) expect(teamProfilesWithDirect(s)).toBe(true);
    for (const s of ['talent_box', 'calibration', 'dept_review', '', null, undefined]) expect(teamProfilesWithDirect(s)).toBe(false);
  });

  it('pyInt refuses what Python int() refuses (NaN and infinity cannot be in the JSON cases)', () => {
    expect(() => pyInt(Number.NaN)).toThrow(/^ValueError/);
    expect(() => pyInt(Infinity)).toThrow(/^OverflowError/);
    expect(() => pyInt(-Infinity)).toThrow(/^OverflowError/);
    expect(() => pyInt(undefined)).toThrow(/^TypeError/);
    expect(() => pyInt('')).toThrow(/^ValueError/);
    expect(() => pyInt('5.0')).toThrow(/^ValueError/);
    expect(pyInt(' 7 ')).toBe(7);
    expect(pyInt('1_0')).toBe(10);
    expect(pyInt(-5.9)).toBe(-5);
    expect(pyInt(true)).toBe(1);
  });
});
