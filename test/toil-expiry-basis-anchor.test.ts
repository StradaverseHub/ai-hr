/**
 * Board 29246f3d stage 2 — Replacement Credit "Expiry Date Basis", the pure half: which date an expiry is counted
 * from (`expiryAnchor`), the arithmetic on top of it (`resolveExpiry`), and the refusal sentence for a credit that had
 * already expired on its approval day (owner decision D2, 21 December 2026). No database.
 *
 * Every expected date below is written out by hand, never recomputed with the code under test.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  expiryAnchor,
  grantEachOrRefuseExpired,
  resolveExpiry,
  ToilCreditExpiredOnApprovalError,
  ToilNotEligibleError,
  TOIL_EXPIRY_BASES,
} from '../core/toil';
import { readReplacementCreditDraft } from '../lib/replacement-credit-settings';

const days = (n: number) => ({ expiryUnit: 'days' as const, expiryDays: n, expiryMonths: 3 });
const months = (n: number) => ({ expiryUnit: 'months' as const, expiryDays: 90, expiryMonths: n });
// Three different dates, so a basis that read the wrong one cannot pass by coincidence.
const DATES = { workedDate: '2026-07-04', requestedOn: '2026-07-20', approvedOnDate: '2026-07-25' };

describe('expiryAnchor: the one place the basis picks a date', () => {
  it('has exactly the three choices the migration creates, Approval Date first', () => {
    expect(TOIL_EXPIRY_BASES).toEqual(['approval_date', 'worked_date', 'applied_date']);
  });

  it('Approval Date counts from the approval day; so does a policy with no basis (every company on release, D3)', () => {
    expect(expiryAnchor({ expiryBasis: 'approval_date' }, DATES)).toBe('2026-07-25');
    expect(expiryAnchor({}, DATES)).toBe('2026-07-25');
    expect(expiryAnchor({ expiryBasis: null }, DATES)).toBe('2026-07-25');
  });

  it('Overtime Date counts from the day worked', () => {
    expect(expiryAnchor({ expiryBasis: 'worked_date' }, DATES)).toBe('2026-07-04');
  });

  it('Applied Date counts from the day the employee applied', () => {
    expect(expiryAnchor({ expiryBasis: 'applied_date' }, DATES)).toBe('2026-07-20');
  });

  it('Applied Date where nobody applied (roster election, HR grant) is the day worked: callers pass it as requestedOn', () => {
    const noRequest = { ...DATES, requestedOn: DATES.workedDate };
    expect(expiryAnchor({ expiryBasis: 'applied_date' }, noRequest)).toBe('2026-07-04');
  });
});

describe('resolveExpiry on each basis × days and months', () => {
  const cases: [string, ReturnType<typeof days> | ReturnType<typeof months>, Record<string, string>][] = [
    ['90 days', days(90), { approval_date: '2026-10-23', worked_date: '2026-10-02', applied_date: '2026-10-18' }],
    ['3 months', months(3), { approval_date: '2026-10-25', worked_date: '2026-10-04', applied_date: '2026-10-20' }],
  ];
  for (const [label, period, expected] of cases)
    for (const basis of TOIL_EXPIRY_BASES)
      it(`${label}, ${basis}`, () => {
        expect(resolveExpiry(expiryAnchor({ expiryBasis: basis }, DATES), period)).toBe(expected[basis]);
      });

  it('month end clamps on every basis: 31 January + 1 month is 28 February', () => {
    const d = { workedDate: '2026-01-31', requestedOn: '2026-01-31', approvedOnDate: '2026-03-31' };
    expect(resolveExpiry(expiryAnchor({ expiryBasis: 'worked_date' }, d), months(1))).toBe('2026-02-28');
    expect(resolveExpiry(expiryAnchor({ expiryBasis: 'applied_date' }, d), months(1))).toBe('2026-02-28');
    expect(resolveExpiry(expiryAnchor({ expiryBasis: 'approval_date' }, d), months(1))).toBe('2026-04-30');
  });

  it('leap year: 31 January 2028 + 1 month is 29 February; 29 February + 12 months is 28 February 2029', () => {
    const d = { workedDate: '2028-01-31', requestedOn: '2028-02-29', approvedOnDate: '2028-03-01' };
    expect(resolveExpiry(expiryAnchor({ expiryBasis: 'worked_date' }, d), months(1))).toBe('2028-02-29');
    expect(resolveExpiry(expiryAnchor({ expiryBasis: 'applied_date' }, d), months(12))).toBe('2029-02-28');
    expect(resolveExpiry(expiryAnchor({ expiryBasis: 'worked_date' }, d), days(30))).toBe('2028-03-01');
    expect(resolveExpiry(expiryAnchor({ expiryBasis: 'approval_date' }, d), days(365))).toBe('2029-03-01');
  });
});

describe('the refusal for a credit already expired on approval (D2)', () => {
  it('one credit reads as the approved plan sentence, and is a not-eligible refusal', () => {
    const e = new ToilCreditExpiredOnApprovalError([{ workedDate: '2026-04-02', expiresOn: '2026-06-01' }], '2026-06-03');
    expect(e.message).toBe(
      "Under this company's rule this credit expired on 01-Jun. Reject it, or HR can add it by hand from Add Replacement Credit.",
    );
    // A ToilNotEligibleError: the attendance auto path swallows it, so the approval goes through and the overtime
    // stays payable, exactly as for any other credit that is not granted.
    expect(e).toBeInstanceOf(ToilNotEligibleError);
  });

  it('adds the year when the expiry falls in another year', () => {
    const e = new ToilCreditExpiredOnApprovalError([{ workedDate: '2025-11-02', expiresOn: '2025-12-02' }], '2026-01-05');
    expect(e.message).toContain('expired on 02-Dec-2025.');
  });

  it('a set of dates is refused as a whole, naming every expired date', async () => {
    const grant = async (d: { workedDate: string; expiresOn: string | null }) => {
      if (d.expiresOn) throw new ToilCreditExpiredOnApprovalError([{ workedDate: d.workedDate, expiresOn: d.expiresOn }], '2026-07-25');
      return d.workedDate;
    };
    const two = await grantEachOrRefuseExpired(
      [
        { workedDate: '2026-07-04', expiresOn: '2026-07-14' },
        { workedDate: '2026-07-11', expiresOn: null },
        { workedDate: '2026-07-12', expiresOn: '2026-07-22' },
      ],
      grant,
    ).catch((e: unknown) => e);
    expect(two).toBeInstanceOf(ToilCreditExpiredOnApprovalError);
    expect((two as Error).message).toBe(
      "Under this company's rule the credits for 04-Jul (expired on 14-Jul), 12-Jul (expired on 22-Jul) have already expired, so nothing in this request is granted. Reject it, or HR can add them by hand from Add Replacement Credit.",
    );

    // One expired date out of several still names its date, since "this credit" would not say which.
    const one = await grantEachOrRefuseExpired(
      [
        { workedDate: '2026-07-04', expiresOn: '2026-07-14' },
        { workedDate: '2026-07-11', expiresOn: null },
      ],
      grant,
    ).catch((e: unknown) => e);
    expect((one as Error).message).toBe(
      "Under this company's rule the credit for 04-Jul (expired on 14-Jul) has already expired, so nothing in this request is granted. Reject it, or HR can add it by hand from Add Replacement Credit.",
    );

    await expect(grantEachOrRefuseExpired([{ workedDate: '2026-07-11', expiresOn: null }], grant)).resolves.toEqual(['2026-07-11']);
  });

  it('any other refusal still stops at once (it is not collected)', async () => {
    const calls: number[] = [];
    const out = grantEachOrRefuseExpired([1, 2, 3], async (n) => {
      calls.push(n);
      if (n === 2) throw new Error('payroll started');
      return n;
    });
    await expect(out).rejects.toThrow('payroll started');
    expect(calls).toEqual([1, 2]);
  });
});

describe('the configuration form, the save action and the messages', () => {
  const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
  const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'];
  const KEYS = [
    'expiryBasis', 'expiryBasisApproval', 'expiryBasisWorked', 'expiryBasisApplied',
    'expiryBasisApprovalHint', 'expiryBasisWorkedHint', 'expiryBasisAppliedHint',
    'expiryHint', 'footnote',
  ];

  it('the drop-down offers the three choices, shows a one-line hint per choice and one short note', () => {
    // cc6006e7: the Credit Expiry section of the page (what it draws and sends is driven in
    // test/replacement-credit-configuration-cc6006e7.dom.test.tsx).
    const src = read('app/admin/leave-config/leave-credit/rules/configuration.tsx');
    expect(src).toContain("select('expiryBasis', tf('expiryBasis'), [");
    for (const v of TOIL_EXPIRY_BASES) expect(src).toContain(`['${v}', tf('expiryBasis`);
    for (const k of ['expiryBasisApprovalHint', 'expiryBasisWorkedHint', 'expiryBasisAppliedHint', 'expiryHint'])
      expect(src).toContain(`tf('${k}')`);
    // 75bdb706 — the shorter-life warning and the "counted from" sentence became the one note, `expiryHint`.
    expect(src).not.toContain('expiryBasisWarning');
  });

  it('a save that names no basis is refused by the page\'s reader, and a caller that omits it keeps the stored basis', () => {
    const empty = readReplacementCreditDraft({});
    expect(empty.ok ? [] : empty.problems).toContainEqual({ field: 'expiryBasis', code: 'choice' });
    expect(read('core/toil.ts')).toContain('...(p.expiryBasis !== undefined ? { expiryBasis: p.expiryBasis } : {}),');
  });

  it('every locale has every string, the merged warning is gone, and English reads Submitted Date (75bdb706)', () => {
    for (const locale of LOCALES) {
      const rl = (JSON.parse(read(`messages/${locale}.json`)) as { admin: { replacementLeave: Record<string, string> } }).admin
        .replacementLeave;
      for (const k of KEYS) expect(rl[k]?.trim(), `${locale} ${k}`).toBeTruthy();
      expect(rl.expiryBasisWarning, locale).toBeUndefined();
      // The note is a plain sentence now: a leftover placeholder would be printed as text or refused at render.
      expect(rl.expiryHint, locale).not.toContain('{');
      // The hints and the note name the choices by the labels the drop-down shows.
      expect(rl.expiryBasisApprovalHint.startsWith(rl.expiryBasisApproval), locale).toBe(true);
      expect(rl.expiryBasisWorkedHint.startsWith(rl.expiryBasisWorked), locale).toBe(true);
      expect(rl.expiryBasisAppliedHint.startsWith(rl.expiryBasisApplied), locale).toBe(true);
      expect(rl.expiryHint.toLowerCase(), locale).toContain(rl.expiryBasisApplied.toLowerCase());
    }
    const en = (JSON.parse(read('messages/en.json')) as { admin: { replacementLeave: Record<string, string> } }).admin.replacementLeave;
    expect(en.expiryBasisApplied).toBe('Submitted Date');
    expect(en.expiryBasisApprovalHint).toBe('Approval Date: from the day the credit is approved.');
    expect(en.expiryBasisWorkedHint).toBe('Overtime Date: from the day the overtime was worked.');
    expect(en.expiryBasisAppliedHint).toBe('Submitted Date: from the day the employee submitted the request (the day worked when HR or a manager adds the credit).');
    expect(en.expiryHint).toBe("Overtime Date and Submitted Date shorten a credit's life when approval is slow. Changes apply to credits granted afterwards.");
  });
});

describe('hrGrantExpiry: what HR\'s Add would freeze, and whether the form warns', () => {
  it('Applied Date on HR\'s Add counts from the day worked; past expiry warns, today does not', async () => {
    const { hrGrantExpiry } = await import('../lib/replacement-credit-expiry');
    expect(hrGrantExpiry({ expiryBasis: 'applied_date', expiryUnit: 'days', expiryDays: 30 }, '2026-08-09', '2026-09-17')).toEqual({ expiresOn: '2026-09-08', expired: true });
    expect(hrGrantExpiry({ expiryBasis: 'worked_date', expiryUnit: 'days', expiryDays: 30 }, '2026-08-18', '2026-09-17')).toEqual({ expiresOn: '2026-09-17', expired: false });
    expect(hrGrantExpiry({ expiryBasis: 'approval_date', expiryUnit: 'days', expiryDays: 1 }, '2026-01-04', '2026-09-17')).toEqual({ expiresOn: '2026-09-18', expired: false });
    expect(hrGrantExpiry({ expiryBasis: 'worked_date', expiryUnit: 'months', expiryDays: 90, expiryMonths: 1 }, '2026-01-31', '2026-03-01')).toEqual({ expiresOn: '2026-02-28', expired: true });
  });
});
