// Mid-Year slice 11c: Ask OneHR's direct answers, part 2 (kpis27, setting, report, targets, comps, gradeh, learning, card, plan,
// history, records, team, dept, calib, led). The TS port equals the fixture OneHR's own Python produced (1be8eeee) on every case,
// and Ask OneHR is a guide, never a report: no direct say of 11a, 11b or 11c leaks a result, except the pinned ones.
/* eslint-disable @typescript-eslint/no-explicit-any -- case data is JSON */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PORTED_KEYS, askIntent, type AskIntentWorld } from '../packs/performance/onehr/midyear-ask-intent';
import { askTurn, leakHit } from '../packs/performance/onehr/midyear-ask-model';

const load = (n: string) => ({
  fx: JSON.parse(readFileSync(`scripts/onehr-parity/fixtures/midyear-${n}-1be8eeee.json`, 'utf8')),
  cases: JSON.parse(readFileSync(`scripts/onehr-parity/cases-midyear-${n}.json`, 'utf8')),
});
const { fx, cases } = load('11c');
const want = new Map<string, any>((fx.results as { id: string; expected: any }[]).map((r) => [r.id, r.expected]));
const rows: any[] = cases.cases;

function worldOf(w: any): AskIntentWorld {
  w = w || {};
  const csfRe = w.csfRe ? new RegExp(w.csfRe) : null;
  return {
    s27EmailOn: () => Boolean(w.mailOn),
    urlFor: (endpoint: string, kwargs: Record<string, unknown> = {}) => {
      const q = Object.keys(kwargs)
        .sort()
        .map((k) => `${k}=${kwargs[k]}`)
        .join('&');
      return '/' + endpoint + (q ? '?' + q : '');
    },
    csfOn: () => Boolean(w.csfOn),
    lmsOn: () => Boolean(w.lmsOn),
    twostepOpen: () => Boolean(w.twostep),
    gradehAudiences: () => w.gradehAud,
    gradehHeldSay: () => w.gradehHeld,
    csfCommitAnswer: (m: string) => (!w.csfCommitMsg || m.includes(w.csfCommitMsg) ? (w.csfCommit ?? null) : null),
    csfSwitchIntent: () => w.csfSwitch ?? null,
    csfAskCsfMatch: (m: string) => Boolean(csfRe && csfRe.test(m)),
    csfVisible: () => Boolean(w.csfVisible),
    csfAskAnswer: () => w.csfAnswer ?? null,
    noticeNext: () => w.notice ?? null,
    nowMyt: () => w.now,
    releaseRules: () => w.rules,
    s27FlowActive: (cid: unknown) => cid === w.flowCycle,
    askAip: () => w.aip ?? null,
    pastYearRef: () => w.cycleYear ?? 2026,
    lmsFitAsk: (uid: unknown, sid: unknown) => (uid ? { say: `fit ${uid} ${sid}`, cards: [] } : null),
    lmsFitTyped: (m: string) => (w.fitTyped?.msg === m ? w.fitTyped.got : null),
    askRequiredLead: (m: string) => (w.requiredLead?.msg === m ? w.requiredLead.got : null),
    askLearnStaffWhat: (m: string) => (w.staffWhat?.msg === m ? w.staffWhat.got : null),
    lmsStaffAsk: (what: string, _m: string, aip: unknown) => ({ ...w.staffAsk, say: `staff:${what}:${aip ? 'aip' : 'typed'}` }),
    lmsLeadAsk: (what: string) => (w.leadAsk === undefined ? null : { say: `lead:${what}`, cards: w.leadAsk }),
    lmsAcademyShown: () => Boolean(w.academy),
    lmsAcReqMine: () => w.required ?? [],
    askHasReports: () => Boolean(w.reports),
    lmsBuceoStepHolder: () => Boolean(w.buStep),
    currentUser: () => w.user ?? null,
    journeyLeaderViews: () => w.leaderViews ?? [],
  } as AskIntentWorld;
}

const isErr = (x: any): boolean => x != null && typeof x === 'object' && !Array.isArray(x) && 'error' in x;
const clone = (x: any) => JSON.parse(JSON.stringify(x ?? null));

function run(c: any): any {
  try {
    return askIntent(worldOf(c.w), c.msg, clone(c.ctx));
  } catch (e) {
    return { error: String((e as Error).message).split(':')[0]! };
  }
}

describe('cases equal the fixture', () => {
  it('has the cases', () => {
    expect(rows.length).toBe(322);
    expect(want.size).toBe(322);
  });
  for (const c of rows) {
    it(c.id, () => {
      expect(JSON.parse(JSON.stringify(run(c)))).toEqual(want.get(c.id));
    });
  }
});

describe('guards', () => {
  it('every key of the oracle is ported: none throws "key not ported"', () => {
    for (const k of ['kpis27', 'setting', 'report', 'targets', 'comps', 'gradeh', 'learning', 'card', 'plan', 'history', 'records', 'team', 'dept', 'calib', 'led'])
      expect(PORTED_KEYS).toContain(k);
    for (const c of rows) expect(JSON.stringify(run(c))).not.toContain('key not ported');
  });
  it('the error cases raise the same named error, never a silent default', () => {
    const errs = rows.filter((c) => isErr(want.get(c.id)));
    expect(errs.length).toBeGreaterThan(20);
    for (const c of errs) expect(run(c)).toEqual(want.get(c.id));
  });
  it('Ask OneHR is a guide, never a report: no direct say of 11a, 11b or 11c leaks a result', () => {
    const says: { id: string; say: string }[] = [];
    for (const n of ['11b', '11c']) {
      const l = load(n);
      for (const r of l.fx.results as { id: string; expected: any }[]) {
        const e = r.expected;
        if (e && typeof e.say === 'string') says.push({ id: n + ':' + r.id, say: e.say });
      }
    }
    const a = load('11a');
    const aCases = new Map<string, any>((a.cases.cases as any[]).map((c) => [c.id, c]));
    for (const r of a.fx.results as { id: string; expected: any }[]) {
      const e = r.expected;
      const kind = aCases.get(r.id)?.kind;
      if (Array.isArray(e)) for (const t of e) says.push({ id: '11a:' + r.id, say: String(t) });
      else if (typeof e === 'string') says.push({ id: '11a:' + r.id, say: e });
      else if (e && typeof e.say === 'string' && kind) says.push({ id: '11a:' + r.id, say: e.say });
    }
    expect(says.length).toBeGreaterThan(400);
    const leaking = says.filter((s) => leakHit(s.say));
    // Pinned (reported, not hidden): 11a's four chair texts name the Talent Box status LABELS (Stars, Super Stars) with no person
    // and no result; 11b and 11c add none, so a new hit must be named here.
    expect([...new Set(leaking.map((s) => s.say))].sort()).toEqual(
      [
        "Here is the Group Talent Box on Alpha Group's Stars and Super Stars. It is read only; open a name for a short summary. I don't read the people out here.",
        "Here is the Group Talent Box on the Stars and Super Stars. It is read only; open a name for a short summary. I don't read the people out here.",
        'Show the Super Stars in Alpha Group',
        'Which group has the most Stars?',
      ].sort(),
    );
  });
  it('the leak check bites: a result-shaped line is caught', () => {
    expect(leakHit('Your talent status is Super Star.')).toBeTruthy();
    expect(leakHit('Open the check-in page.')).toBeFalsy();
  });
});

describe('askTurn wiring', () => {
  const base = (c: any, extra: object = {}) => ({
    msg: c.msg, recent: 0, ctx: clone(c.ctx), facts: [], links: {}, guide: [], today: '2026-12-11',
    intent: (m: string) => askIntent(worldOf(c.w), m, clone(c.ctx)),
    model: () => ({ kind: 'off' as const }), ...extra,
  });
  it('a direct 11c answer is returned as mode direct, with no model call', () => {
    const c = rows.find((r) => r.id === 'led-yes');
    let called = false;
    const out = askTurn(base(c, { model: () => { called = true; return { kind: 'off' as const }; } }) as any);
    expect(called).toBe(false);
    expect(out.mode).toBe('direct');
    expect(out.say).toBe(want.get('led-yes').say);
    expect(out.mark).toBe('led');
  });
  it('an unanswered 11c ask falls to the model path', () => {
    const c = rows.find((r) => r.id === 'dept-norow');
    expect(want.get('dept-norow')).toBeNull();
    let called = false;
    const out = askTurn(base(c, { model: () => { called = true; return { kind: 'off' as const }; } }) as any);
    expect(called).toBe(true);
    expect(out.mode).toBe('search');
  });
});
