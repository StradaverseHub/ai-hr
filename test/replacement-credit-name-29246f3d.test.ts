/**
 * 29246f3d stage 1 — "Leave Credit" is called "Replacement Credit" on every screen, card and guide.
 *
 * Only message VALUES and three guide lines changed. Keys, routes (/leave/credit, /admin/leave-config/leave-credit),
 * ICU select codes (leave_credit), permission keys and stored ledger text are untouched, so this file pins:
 *   · every locale (messages/*.json and messages/ai-centre/*.json) keeps the same key set as English;
 *   · no live English value says "Leave Credit"/"leave credit" any more — retired notes keep their history, and one
 *     value about opening leave balances of a new employee (not this feature) is left alone on purpose;
 *   · each renamed key carries the new name in every locale (non-English names are drafts for translator review:
 *     ms Kredit Ganti, zh 替假额度, ta மாற்று வரவு, th เครดิตทดแทน, vi tín dụng nghỉ bù);
 *   · the ICU select code `leave_credit` is still the selector, only its label changed;
 *   · the three help guides use the new name and still link to the unchanged addresses;
 *   · the assistant recognises both the old and the new Malay approval phrase.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolvePrivateAssistantProposal } from '../lib/ai/provider-assistant-policy';

const ROOT = path.resolve(__dirname, '..');
const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const;
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
type Flat = Record<string, unknown>;
const flat = (o: Record<string, unknown>, p = '', r: Flat = {}): Flat => {
  for (const [k, v] of Object.entries(o)) {
    const key = p ? `${p}.${k}` : k;
    if (v && typeof v === 'object') flat(v as Record<string, unknown>, key, r);
    else r[key] = v;
  }
  return r;
};
const catalogue = (dir: string, locale: string) => flat(JSON.parse(read(`${dir}/${locale}.json`)));

/** The renamed keys, by catalogue. */
const RENAMED: Record<string, readonly string[]> = {
  messages: [
    'nav.leaveCredit', 'nav.leaveCreditHistory',
    'leave.breakdown.replacement.empty', 'leave.breakdown.explain.creditItem', 'leave.breakdown.explain.takenOtherItem',
    'admin.entitlementTemplates.healthReplacementLeaveHasEntitlementTable',
    'admin.leaveCredit.addButton', 'admin.leaveCredit.moduleOffTitle', 'admin.leaveCredit.moduleOffBody', 'admin.leaveCredit.windDown',
    'admin.leaveCredit.empty', 'admin.leaveCredit.reverse.title', 'admin.leaveCredit.banner.granted', 'admin.leaveCredit.banner.reversed',
    'admin.leaveCredit.add.title', 'admin.leaveCredit.add.workingDay', 'admin.leaveCredit.add.alreadyCredited', 'admin.leaveCredit.add.policyOff',
    'admin.leaveCredit.add.firstScheduleBlocked', 'admin.leaveCredit.add.extendedShort', 'admin.leaveCredit.add.ownRecord', 'admin.leaveCredit.rulesIntro',
    'admin.leaveManagement.details.credit_leave_credit', 'admin.leaveManagement.details.deduction_credit_expired',
    'admin.leaveManagement.details.deduction_credit_paid_out', 'admin.leaveManagement.details.deduction_credit_reversed',
    'admin.leaveManagement.details.src_leave_credit',
    'replacementRequest.formulaReview.subjectToApproval', 'replacementRequest.formulaReview.errors.fractional',
    'replacementRequest.formulaReview.errors.ordinaryDisabled', 'replacementRequest.submittedToast',
    'leaveCreditHistory.title', 'leaveCreditHistory.description', 'leaveCreditHistory.viewAria', 'leaveCreditHistory.cancelTitle',
    'leaveCreditHistory.cancelledToast', 'leaveCreditHistory.cancelNotPending', 'leaveCreditHistory.emptyFiltered',
    'assistant.workspace.specialistFindings.credit_recorded_not_new_eligibility', 'assistant.workspace.jobs.module_toil',
    'assistant.workspace.decisionActions.toil.consequence', 'assistant.workspace.nativeOutcomes.action_toil_credit_grant',
    'assistant.workspace.hrActions.creditFlow', 'assistant.workspace.hrActions.credit.title', 'assistant.workspace.hrActions.credit.description',
    'assistant.workspace.hrActions.credit.intro', 'assistant.workspace.hrActions.credit.consequence', 'assistant.workspace.hrActions.creditDays',
    'assistant.workspace.hrActions.doneCredit', 'attendanceHistory.cancellationHelp',
    'bulkJobs.notification.toilSweep.completed.body',
  ],
  'messages/ai-centre': [
    'aiCentre.conversation.toilRequestTitle', 'aiCentre.conversation.actions.toil_replacement_request',
    'aiCentre.conversation.checks.leave_credit_offered', 'aiCentre.conversation.checks.leave_credit_rules',
  ],
};
/** The new name as each locale writes it (drafts outside English, pending translator review). */
const NEW_NAME: Record<(typeof LOCALES)[number], RegExp> = {
  en: /[Rr]eplacement [Cc]redit/,
  ms: /[Kk]redit [Gg]anti/,
  zh: /替假额度/,
  ta: /மாற்று வரவ/,
  th: /เครดิตทดแทน/,
  vi: /[Tt]ín dụng nghỉ bù/,
};
/** The old name as each locale wrote it — none may remain in a renamed value. */
const OLD_NAME: Record<(typeof LOCALES)[number], RegExp> = {
  en: /leave[- ]?credit/i,
  ms: /kredit cuti/i,
  zh: /假期额度|假期积分|假期抵扣|补假额度|补休额度|休假额度/,
  ta: /விடுப்பு வரவ|விடுப்புக் கிரெடிட்/,
  th: /เครดิตวันลา|เครดิตการลา|เครดิตวันหยุดชดเชย/,
  vi: /[Tt]ín dụng nghỉ phép|phép bù/,
};
/** Live English values that still say "leave credit" on purpose: opening leave balances of a new employee. */
const NOT_THIS_FEATURE = new Set(['assistant.workspace.employeeDraftActivation.leave']);

describe('29246f3d — Replacement Credit in every catalogue', () => {
  for (const dir of Object.keys(RENAMED)) {
    it(`${dir}: every locale keeps exactly the English key set`, () => {
      const en = Object.keys(catalogue(dir, 'en')).sort();
      expect(en.length).toBeGreaterThan(0);
      for (const locale of LOCALES) expect(Object.keys(catalogue(dir, locale)).sort(), locale).toEqual(en);
    });

    it(`${dir}: no live value in any locale says "Leave Credit" in English, outside retired notes`, () => {
      for (const locale of LOCALES) {
        const left = Object.entries(catalogue(dir, locale)).filter(
          ([key, value]) => typeof value === 'string' && /leave[- ]?credit/i.test(value) && !value.startsWith('[retired') && !NOT_THIS_FEATURE.has(key),
        );
        expect(left, locale).toEqual([]);
      }
    });

    it(`${dir}: each renamed key carries the new name, and not the old one, in all six locales`, () => {
      expect(RENAMED[dir].length).toBeGreaterThan(0);
      for (const locale of LOCALES) {
        const messages = catalogue(dir, locale);
        for (const key of RENAMED[dir]) {
          const value = messages[key];
          expect(typeof value, `${locale} ${key}`).toBe('string');
          expect(value, `${locale} ${key}`).toMatch(NEW_NAME[locale]);
          expect(value, `${locale} ${key}`).not.toMatch(OLD_NAME[locale]);
        }
      }
    });
  }

  it('the renamed English labels read as approved', () => {
    const en = catalogue('messages', 'en');
    expect(en['nav.leaveCredit']).toBe('Replacement Credit');
    // c507f512 — the employee's one screen, and the short button on it, as its approved plan names them.
    expect(en['nav.leaveCreditHistory']).toBe('Replacement Credit Request');
    expect(en['leaveCreditHistory.title']).toBe('Replacement Credit Request');
    expect(en['nav.leaveCreditDetails']).toBeUndefined();
    expect(en['admin.leaveCredit.addButton']).toBe('+ Add Replacement Credit');
    // 2af612d5, decision D2 — the button and the form it opens are named by what the employee does; the empty list says so too.
    expect(en['replacementRequest.trigger']).toBe('Apply Credit');
    expect(en['replacementRequest.title']).toBe('Apply Credit');
    expect(en['leaveCreditHistory.empty']).toBe('No records yet.');
    expect(en['leaveCreditHistory.emptyHint']).toBe('Select {button} to ask for credit for a day you worked.');
    // Mid-sentence lower case stays lower case.
    expect(en['admin.replacementLeave.footnote']).toMatch(/^Replacement credits are granted /);
  });

  it('the ICU selector leave_credit is unchanged; only its label is renamed', () => {
    for (const locale of LOCALES) {
      const value = String(catalogue('messages', locale)['leave.breakdown.explain.creditItem']);
      expect(value, locale).toMatch(new RegExp(`leave_credit \\{[^}]*${NEW_NAME[locale].source}[^}]*\\}`));
    }
  });

  it('opening leave balances of a new employee are a different thing and keep their wording', () => {
    expect(catalogue('messages', 'en')['assistant.workspace.employeeDraftActivation.leave']).toMatch(/opening leave credits/);
  });
});

describe('29246f3d — help guides', () => {
  // c507f512: the employee's own screen is named Replacement Credit Request now, still at /leave/credit.
  const guides = {
    'content/guides/admin-leave-attendance.md': ['## Requests, corrections and replacement credit', '[Replacement credit](/admin/leave-config/leave-credit)'],
    'content/guides/employee-leave.md': ['## Replacement credit and details', '[Replacement Credit Request](/leave/credit)', 'a replacement-credit award'],
    'content/guides/employee-overview.md': ['| Review requests and replacement credit |', '[Replacement Credit Request](/leave/credit)'],
  } as const;
  for (const [file, lines] of Object.entries(guides)) {
    it(`${file} uses the new name and keeps its links`, () => {
      const body = read(file);
      expect(body.length).toBeGreaterThan(0);
      for (const line of lines) expect(body).toContain(line);
      // Addresses are unchanged, so "leave-credit" survives only inside a link target.
      expect(body.replace(/\]\([^)]*\)/g, '](…)')).not.toMatch(/leave[- ]credit/i);
    });
  }
});

describe('29246f3d — the assistant knows both Malay forms', () => {
  it.each(['semak kelulusan kredit gantian', 'semak kelulusan kredit ganti', 'review replacement credit approvals'])('%s → review Replacement Credit approvals', (q) => {
    expect(resolvePrivateAssistantProposal(q)?.action).toBe('approvals.toil.decide');
  });
});
