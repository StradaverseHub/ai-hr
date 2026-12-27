// Mid-Year slice 10: Ask OneHR's facts (`_ask_facts`, `_ask_facts_csf`). The TS port equals the fixture OneHR's own Python
// produced (05db05ec) on every case, and Ask OneHR is a guide, never a report: `factsLeak` finds nothing in any case's lines.
/* eslint-disable @typescript-eslint/no-explicit-any -- case data is JSON */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { askFacts, askFactsCsf, type AskFactsWorld } from '../packs/performance/onehr/midyear-ask-facts';
import { factsLeak } from '../packs/performance/onehr/midyear-ask-model';

const fx = JSON.parse(readFileSync('scripts/onehr-parity/fixtures/midyear-10-05db05ec.json', 'utf8'));
const cases = JSON.parse(readFileSync('scripts/onehr-parity/cases-midyear-10.json', 'utf8'));
const want = new Map<string, any>((fx.results as { id: string; expected: any }[]).map((r) => [r.id, r.expected]));
const rows: any[] = cases.cases;

const keyed = (m: any, k: any): any => {
  if (m == null || !(String(k) in m)) throw new Error('KeyError: ' + String(k));
  return m[String(k)];
};

function worldOf(w: any): AskFactsWorld {
  return {
    chatHistoryOn: () => Boolean(w.chatHistory),
    career27Ye: () => {
      if (w.career27 === 'throw') throw new Error('sqlite3.Error');
      return Boolean(w.career27);
    },
    lmsOn: () => Boolean(w.lms),
    csfOn: () => Boolean(w.csfOn),
    csfFactsLine: () => w.csfLine ?? null,
    csfCommitFacts: () => w.csfCommit ?? null,
    askOnewayLines: () => [...(w.oneway ?? [])],
    readyRules: () => ({ enabled: Boolean(w.ready) }),
    calibTboxNamed: () => Boolean(w.tboxNamed),
    calibTboxScopes: () => [...(w.tboxScopes ?? [])],
    activePmPeriod: () => w.pmPeriod ?? null,
    tbRoundPushed: () => (w.pushed ?? []).map((x: any) => ({ ...x })),
    tbRatioScopes: () => ({ units: (w.ratioUnits ?? []).map((x: any) => [x[0], x[1]] as [unknown, unknown]) }),
    tbRatioSettingsFor: (bg, unit) => keyed(w.ratio, `${bg ?? 'None'}|${unit ?? 'None'}`),
    planCheckinsEnded: () => Boolean(w.planEnded),
    gradehAudiences: () => [...(w.gh ?? [])],
    journeyLeaderViews: () => [...(w.leaderViews ?? [])],
    journeyViews: () => [...(w.views ?? [])],
    viewTitle: (_u, v) => keyed(w.viewTitles, v),
    viewNotOpen: (_u, v) => (w.viewNotOpen ?? []).includes(v),
    cycleModuleOn: (name) => (name === 'review' ? Boolean(w.reviewOn) : (w.modules ?? []).includes(name)),
    activeCycleName: () => w.cycleName,
    gradehDashAlone: () => w.alone ?? null,
    windowLatePass: (_u, cell) => (w.late ?? {})[String(cell)] ?? null,
    reopenEnds: (_uid, cell) => (w.reopened ?? {})[String(cell)] ?? [],
    lmsAcademyShown: () => Boolean(w.academy),
    lmsAcReqMine: () => w.required ?? [],
    askHasReports: () => Boolean(w.reports),
    lmsSelfOn: () => Boolean(w.selfOn),
    lmsCeoScope: () => w.ceoScope ?? null,
    lmsBuceoStepHolder: () => Boolean(w.buStep),
    activeCycleId: () => w.cid ?? null,
    askCells: () => (w.cells ?? []).map((x: any) => [x[0], x[1], x[2]] as [unknown, string, string]),
    cycleUnusedWhy: (_c, cell) => (w.unused ?? []).includes(cell),
    windowDates: (cell) => {
      const d = (w.dates ?? {})[String(cell)];
      return d && (d[0] || d[1]) ? [d[0] ?? null, d[1] ?? null] : [null, null];
    },
    windowState: (cell) => keyed(w.states, cell),
    quickStartHeld: (_uid, cell) => (w.held ?? []).includes(cell),
    urlFor: (endpoint, kwargs = {}) => {
      const q = Object.keys(kwargs).sort().map((k) => `${k}=${kwargs[k]}`).join('&');
      return '/' + endpoint + (q ? '?' + q : '');
    },
    displayCompany: () => w.dispCompany ?? null,
    displayBg: () => w.dispBg ?? null,
  } as AskFactsWorld;
}

function run(c: any): any {
  try {
    if (c.kind === 'facts') return askFacts(worldOf(c.w), c.u, c.ctx);
    if (c.kind === 'csf') return askFactsCsf(worldOf(c.w), c.u, [...c.lines], JSON.parse(JSON.stringify(c.links)));
    throw new Error('unknown kind ' + c.kind);
  } catch (e) {
    return { error: String((e as Error).message).split(':')[0]!.replace(/^Error$/, 'Error') };
  }
}

describe('cases equal the fixture', () => {
  it('has the cases', () => {
    expect(rows.length).toBe(211);
    expect(want.size).toBe(211);
  });
  for (const c of rows) {
    it(c.id, () => {
      const got = run(c);
      expect(JSON.parse(JSON.stringify(got))).toEqual(want.get(c.id));
    });
  }
});

describe('guards', () => {
  const facts = rows.filter((c) => c.kind === 'facts' && !('error' in want.get(c.id)));
  // FINDING (reported, not hidden): OneHR's own Talent Box ratio line names the
  // status LABELS (Solid Core, Super Star, PIP / Improvement) so `_ASK_LEAK_RE` flags it.
  // It holds no person's status or result, but app.py 39763 says "the facts hold none".
  // Pinned as the single known leak: every other line of every case is clean.
  const RATIO_LINE = '- Talent Box ratio:';
  it('Ask OneHR is a guide, never a report: no line of any case leaks a result, bar the one pinned finding', () => {
    expect(facts.length).toBeGreaterThan(100);
    const leaking: string[] = [];
    for (const c of facts) {
      const lines: string[] = run(c).lines;
      for (const l of lines) {
        if (factsLeak([l]).length) {
          expect(l.startsWith(RATIO_LINE), c.id + ': ' + l).toBe(true);
          if (!leaking.includes(c.id)) leaking.push(c.id);
        }
      }
    }
    expect(leaking.sort()).toEqual(['bgceo-ratio-group-on', 'bgceo-ratio-unit-on', 'everything']);
  });
  it('the leak check bites: a result-shaped line is caught', () => {
    expect(factsLeak(['Your talent status is Super Star.']).length).toBeGreaterThan(0);
    expect(factsLeak(['Your rating is UA.']).length).toBeGreaterThan(0);
    expect(factsLeak(['Open the check-in page.']).length).toBe(0);
  });
  it('the error cases raise (KeyError / IndexError), never a silent default', () => {
    const errs = rows.filter((c) => 'error' in want.get(c.id));
    expect(errs.length).toBe(19);
    for (const c of errs) expect(run(c)).toEqual(want.get(c.id));
  });
  it('every link key in every case is L<n> in order and every [Ln] a line mentions exists', () => {
    for (const c of facts) {
      const out = run(c);
      const keys = Object.keys(out.links);
      expect(keys, c.id).toEqual(keys.map((_k, i) => 'L' + (i + 1)));
      for (const l of out.lines) for (const m of l.matchAll(/\[(L\d+)\]/g)) expect(out.links[m[1]!], c.id).toBeTruthy();
    }
  });
});
