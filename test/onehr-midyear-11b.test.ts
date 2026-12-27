// Mid-Year slice 11b: Ask OneHR's direct answers, part 1. The TS port equals the fixture OneHR's own Python produced (1be8eeee) on
// every case, and Ask OneHR is a guide, never a report: no direct say leaks a result, except the pinned `pinLeak` ones.
/* eslint-disable @typescript-eslint/no-explicit-any -- case data is JSON */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { askIntent, parseWhen, type AskIntentWorld } from '../packs/performance/onehr/midyear-ask-intent';
import { leakHit } from '../packs/performance/onehr/midyear-ask-model';

const fx = JSON.parse(readFileSync('scripts/onehr-parity/fixtures/midyear-11b-1be8eeee.json', 'utf8'));
const cases = JSON.parse(readFileSync('scripts/onehr-parity/cases-midyear-11b.json', 'utf8'));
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
    currentUser: () => null,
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
  } as AskIntentWorld;
}

const isErr = (x: any): boolean => x != null && typeof x === 'object' && !Array.isArray(x) && 'error' in x;
const clone = (x: any) => JSON.parse(JSON.stringify(x ?? null));

function run(c: any): any {
  try {
    return askIntent(worldOf(c.w), c.msg, clone(c.ctx));
  } catch (e) {
    const m = String((e as Error).message);
    return { error: m.startsWith('key not ported') ? 'Error' : m.split(':')[0]! };
  }
}

describe('cases equal the fixture', () => {
  it('has the cases', () => {
    expect(rows.length).toBe(239);
    expect(want.size).toBe(239);
  });
  for (const c of rows) {
    it(c.id, () => {
      expect(JSON.parse(JSON.stringify(run(c)))).toEqual(want.get(c.id));
    });
  }
});

describe('guards', () => {
  it('the error cases raise the same named error, never a silent default', () => {
    const errs = rows.filter((c) => isErr(want.get(c.id)));
    expect(errs.length).toBe(27);
    for (const c of errs) expect(run(c)).toEqual(want.get(c.id));
  });
  it('Ask OneHR is a guide, never a report: no direct say leaks a result', () => {
    const says: { id: string; say: string }[] = [];
    for (const c of rows) {
      if (isErr(want.get(c.id))) continue;
      const out = run(c);
      if (out && typeof out.say === 'string') says.push({ id: c.id, say: out.say });
    }
    expect(says.length).toBeGreaterThan(100);
    const leaking = says.filter((s) => leakHit(s.say));
    // pinLeak: the ids whose fixed words trip `_ASK_LEAK_RE`; reported, not hidden.
    // None trips it today (checked on every direct say); the list is empty on purpose, so a new leak must be named here.
    const pinLeak: string[] = [];
    expect([...new Set(leaking.map((s) => s.id))].sort()).toEqual([...pinLeak].sort());
  });
  it('the leak check bites: a result-shaped line is caught', () => {
    expect(leakHit('Your talent status is Super Star.')).toBeTruthy();
    expect(leakHit('Open the check-in page.')).toBeFalsy();
  });
  it('parseWhen refuses what is not a date', () => {
    expect(parseWhen('2026-02-31 10:00')).toBeNull();
    expect(parseWhen('')).toBeNull();
    expect(parseWhen('2026-12-11T24:00')).toBeNull();
    expect(parseWhen('2026-12-11T10:60')).toBeNull();
    expect(parseWhen('2026-12-11T10:30:60')).toBeNull();
    expect(parseWhen('2026-12-11T10:30')).toBe(Date.UTC(2026, 11, 11, 10, 30));
  });
});
